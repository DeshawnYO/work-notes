"""GitHub Releases update checker and verified Windows installer downloader."""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

import app_version
import core

GITHUB_REPO = "DeshawnYO/work-notes"
RELEASE_API_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
RELEASES_PAGE_URL = f"https://github.com/{GITHUB_REPO}/releases/latest"
ALLOWED_GITHUB_HOSTS = {
    "api.github.com",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
    "raw.githubusercontent.com",
}
CHECK_INTERVAL_SECONDS = 6 * 3600
MAX_INSTALLER_BYTES = 200 * 1024 * 1024
MAX_META_BYTES = 1024 * 1024
HEX64_RE = re.compile(r"\b([0-9a-fA-F]{64})\b")
VER_RE = re.compile(r"^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.\-]+))?$")
UPDATE_DIR = Path(tempfile.gettempdir()) / "WorkNotes-Updates"

_LOCK = threading.RLock()
_CANCEL = threading.Event()
_LAST_CHECK_MONOTONIC = 0.0
_STATE: dict = {
    "state": "idle",
    "latest_version": "",
    "release_name": "",
    "notes": "",
    "published_at": "",
    "html_url": RELEASES_PAGE_URL,
    "asset_name": "",
    "asset_url": "",
    "asset_size": 0,
    "sha256": "",
    "downloaded_bytes": 0,
    "progress": 0,
    "installer_path": "",
    "backup_path": "",
    "error": "",
    "checked_at": "",
}


def parse_version(raw: str):
    text = str(raw or "").strip()
    m = VER_RE.match(text)
    if not m:
        return None
    major, minor, patch = int(m.group(1)), int(m.group(2)), int(m.group(3))
    pre = m.group(4) or ""
    if not pre:
        return ((major, minor, patch), 1, ())
    parts = tuple((0, int(tok)) if tok.isdigit() else (1, tok.lower()) for tok in pre.split("."))
    return ((major, minor, patch), 0, parts)


def is_newer_version(latest: str, current: str | None = None) -> bool:
    a = parse_version(latest)
    b = parse_version(current or app_version.VERSION)
    if not a or not b:
        return False
    return a > b


def _normalize_mirror(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    parsed = urllib.parse.urlparse(text)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
        raise ValueError("镜像加速地址必须为有效的 https:// 网址，或留空使用 GitHub 直连")
    if parsed.hostname in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("镜像地址不能指向本机回环地址")
    return text.rstrip("/") + "/"


def _test_api_override() -> str:
    raw = os.environ.get("PERSONAL_WORKBENCH_UPDATE_API_URL", "").strip()
    if not raw:
        return ""
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme != "http" or parsed.hostname not in ("127.0.0.1", "localhost"):
        return ""
    return raw


def _desktop_supported() -> bool:
    if sys.platform != "win32":
        return False
    if os.environ.get("PERSONAL_WORKBENCH_DESKTOP_EXE"):
        return True
    if os.environ.get("PERSONAL_WORKBENCH_ALLOW_TEST_UPDATE") == "1":
        return True
    return (core.HERE / "installed.marker").is_file()


def get_settings() -> dict:
    auto_check = core.setting("update_auto_check", "1") != "0"
    skipped = core.setting("update_skipped_version", "") or ""
    mirror = core.setting("update_mirror_base", "") or ""
    return {
        "auto_check": auto_check,
        "skipped_version": skipped,
        "mirror_base": mirror,
        "repo": GITHUB_REPO,
        "releases_url": RELEASES_PAGE_URL,
    }


def save_settings(data: dict) -> dict:
    if not isinstance(data, dict):
        raise ValueError("更新配置格式无效")
    if "auto_check" in data:
        core.put_setting("update_auto_check", "1" if data.get("auto_check") else "0")
    if "mirror_base" in data:
        mirror = _normalize_mirror(data.get("mirror_base", ""))
        core.put_setting("update_mirror_base", mirror)
    if "skipped_version" in data:
        val = str(data.get("skipped_version") or "").strip()[:40]
        core.put_setting("update_skipped_version", val)
    return public_status()


def skip_version(version: str) -> dict:
    ver = str(version or "").strip()
    if ver and not parse_version(ver):
        raise ValueError("版本号格式无效")
    core.put_setting("update_skipped_version", ver.lstrip("vV"))
    return public_status()


def is_busy() -> bool:
    with _LOCK:
        return _STATE["state"] in ("downloading", "verifying")


def public_status() -> dict:
    cfg = get_settings()
    with _LOCK:
        st = dict(_STATE)
    desktop = _desktop_supported()
    has_newer = bool(st["latest_version"] and is_newer_version(st["latest_version"]))
    can_auto = bool(desktop and has_newer and st["asset_url"] and len(st["sha256"]) == 64)
    return {
        "state": st["state"],
        "current_version": app_version.VERSION,
        "latest_version": st["latest_version"],
        "has_update": has_newer,
        "release_name": st["release_name"],
        "notes": st["notes"],
        "published_at": st["published_at"],
        "html_url": st["html_url"] or RELEASES_PAGE_URL,
        "asset_name": st["asset_name"],
        "asset_size": st["asset_size"],
        "sha256": st["sha256"],
        "downloaded_bytes": st["downloaded_bytes"],
        "progress": st["progress"],
        "ready": st["state"] == "ready" and bool(st["installer_path"]),
        "backup_path": st["backup_path"],
        "error": st["error"],
        "checked_at": st["checked_at"],
        "can_auto_install": can_auto,
        "desktop_supported": desktop,
        **cfg,
    }


def install_plan() -> dict:
    with _LOCK:
        st = dict(_STATE)
    if st["state"] != "ready" or not st["installer_path"] or len(st["sha256"]) != 64:
        return {"ready": False, "error": "尚无已校验通过的安装包"}
    path = Path(st["installer_path"]).resolve()
    if path.parent != UPDATE_DIR.resolve() or path.suffix.lower() != ".exe" or not path.is_file():
        return {"ready": False, "error": "安装包文件不存在或位置无效"}
    return {
        "ready": True,
        "version": st["latest_version"],
        "path": str(path),
        "sha256": st["sha256"],
        "backup_path": st["backup_path"],
    }


def _allowed_hosts(mirror_base: str) -> tuple[set[str], str | None]:
    test_override = _test_api_override()
    if test_override:
        p = urllib.parse.urlparse(test_override)
        return {p.netloc.lower()}, "http"
    hosts = set(ALLOWED_GITHUB_HOSTS)
    if mirror_base:
        mp = urllib.parse.urlparse(mirror_base)
        if mp.hostname:
            hosts.add(mp.hostname.lower())
    return hosts, "https"


def _validate_url(url: str, mirror_base: str) -> str:
    parsed = urllib.parse.urlparse(url)
    hosts, required_scheme = _allowed_hosts(mirror_base)
    if required_scheme == "http":
        if parsed.scheme != "http" or parsed.netloc.lower() not in hosts:
            raise ValueError("更新地址不在允许的本地测试白名单内")
        return url
    if parsed.scheme != "https" or not parsed.hostname or parsed.hostname.lower() not in hosts:
        raise ValueError(f"拒绝访问未受信任的更新域名：{parsed.hostname or '未知'}")
    return url


def _apply_mirror(url: str, mirror_base: str) -> str:
    if not mirror_base or _test_api_override():
        return url
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme == "https" and parsed.hostname and parsed.hostname.lower() in ("github.com", "raw.githubusercontent.com"):
        return mirror_base.rstrip("/") + "/" + url
    return url


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, mirror_base: str):
        super().__init__()
        self.mirror_base = mirror_base

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urljoin(req.full_url, newurl)
        _validate_url(target, self.mirror_base)
        return super().redirect_request(req, fp, code, msg, headers, target)


def _open_url(url: str, mirror_base: str, *, accept: str = "*/*", timeout: int = 12):
    _validate_url(url, mirror_base)
    opener = urllib.request.build_opener(_SafeRedirectHandler(mirror_base))
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": f"WorkNotes/{app_version.VERSION}",
            "Accept": accept,
        },
    )
    return opener.open(req, timeout=timeout)


def _read_small(url: str, mirror_base: str, *, accept: str = "*/*", timeout: int = 10) -> bytes:
    with _open_url(url, mirror_base, accept=accept, timeout=timeout) as resp:
        chunks = []
        total = 0
        while True:
            chunk = resp.read(16384)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_META_BYTES:
                raise ValueError("更新元数据体积超出限制")
            chunks.append(chunk)
        return b"".join(chunks)


def _pick_installer_asset(assets: list[dict]) -> dict | None:
    exe_assets = [a for a in assets if isinstance(a, dict) and str(a.get("name", "")).lower().endswith(".exe")]
    if not exe_assets:
        return None
    for a in exe_assets:
        name = str(a.get("name", ""))
        if "Windows-x64.exe" in name or name.startswith(("Puppy-Assistant-安装包-", "Puppy Assistant-安装包-", "工作笔记-安装包-")):
            return a
    return exe_assets[0]


def _extract_sha256(asset: dict, assets: list[dict], release_body: str, mirror_base: str) -> str:
    # 1. Native GitHub Releases asset digest field ("sha256:<64hex>")
    digest = str(asset.get("digest") or "").strip()
    if digest.lower().startswith("sha256:"):
        cand = digest.split(":", 1)[1].strip()
        if re.fullmatch(r"[0-9a-fA-F]{64}", cand):
            return cand.lower()

    asset_name = str(asset.get("name") or "")

    # 2. Attached 发布信息.json / release.json in the same release
    for item in assets:
        name = str(item.get("name") or "")
        url = str(item.get("browser_download_url") or "")
        if not url:
            continue
        if name in ("发布信息.json", "release.json"):
            try:
                raw = _read_small(_apply_mirror(url, mirror_base), mirror_base, timeout=8)
                info = json.loads(raw.decode("utf-8"))
                cand = str(info.get("sha256") or "").strip()
                pkg = str(info.get("package") or "")
                if re.fullmatch(r"[0-9a-fA-F]{64}", cand) and (not pkg or pkg == asset_name):
                    return cand.lower()
            except Exception:
                pass

    # 3. Attached SHA256.txt in the same release
    for item in assets:
        name = str(item.get("name") or "")
        url = str(item.get("browser_download_url") or "")
        if not url:
            continue
        if name.upper() == "SHA256.TXT" or "sha256" in name.lower():
            try:
                text = _read_small(_apply_mirror(url, mirror_base), mirror_base, timeout=8).decode("utf-8", errors="replace")
                lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
                for ln in lines:
                    if asset_name and asset_name in ln:
                        m = HEX64_RE.search(ln)
                        if m:
                            return m.group(1).lower()
                if len(lines) == 1:
                    m = HEX64_RE.search(lines[0])
                    if m:
                        return m.group(1).lower()
            except Exception:
                pass

    # 4. Release body SHA256 annotation fallback
    if release_body:
        m = re.search(r"SHA-?256[^\n0-9a-fA-F]{1,16}([0-9a-fA-F]{64})", release_body, re.IGNORECASE)
        if m:
            return m.group(1).lower()

    return ""


def _summarize_notes(body: str) -> str:
    text = str(body or "").replace("\r\n", "\n").strip()
    if len(text) > 1600:
        text = text[:1600].rstrip() + "\n…"
    return text


def check_for_updates(force: bool = False) -> dict:
    global _LAST_CHECK_MONOTONIC
    cfg = get_settings()
    if not force and not cfg["auto_check"]:
        return public_status()
    with _LOCK:
        if _STATE["state"] in ("downloading", "verifying", "ready"):
            return public_status()
        now_m = time.monotonic()
        if not force and _LAST_CHECK_MONOTONIC and (now_m - _LAST_CHECK_MONOTONIC) < CHECK_INTERVAL_SECONDS:
            return public_status()
        _STATE["state"] = "checking"
        _STATE["error"] = ""

    api_url = _test_api_override() or RELEASE_API_URL
    mirror = cfg["mirror_base"]
    checked_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        raw = _read_small(api_url, mirror, accept="application/vnd.github+json", timeout=10)
        release = json.loads(raw.decode("utf-8"))
        if not isinstance(release, dict):
            raise ValueError("GitHub 返回格式异常")
        tag = str(release.get("tag_name") or "").strip()
        latest = tag.lstrip("vV")
        if not parse_version(latest):
            raise ValueError(f"无法识别发布版本号：{tag or '空'}")
        assets = release.get("assets") if isinstance(release.get("assets"), list) else []
        installer = _pick_installer_asset(assets)
        body = str(release.get("body") or "")
        html_url = str(release.get("html_url") or RELEASES_PAGE_URL)
        if not html_url.startswith(("https://github.com/", "http://127.0.0.1:", "http://localhost:")):
            html_url = RELEASES_PAGE_URL
        sha256 = _extract_sha256(installer, assets, body, mirror) if installer else ""
        has_newer = is_newer_version(latest)
        with _LOCK:
            _LAST_CHECK_MONOTONIC = time.monotonic()
            _STATE.update({
                "state": "available" if has_newer else "up_to_date",
                "latest_version": latest,
                "release_name": str(release.get("name") or f"V{latest}"),
                "notes": _summarize_notes(body),
                "published_at": str(release.get("published_at") or ""),
                "html_url": html_url,
                "asset_name": str(installer.get("name") or "") if installer else "",
                "asset_url": str(installer.get("browser_download_url") or "") if installer else "",
                "asset_size": int(installer.get("size") or 0) if installer else 0,
                "sha256": sha256,
                "downloaded_bytes": 0,
                "progress": 0,
                "installer_path": "",
                "error": "",
                "checked_at": checked_at,
            })
    except urllib.error.HTTPError as exc:
        msg = "仓库暂未发布公开 Release 版本" if exc.code == 404 else (
            "GitHub API 访问频率受限，请稍后再试或直接前往发布页" if exc.code == 403 else f"检查更新失败（HTTP {exc.code}）"
        )
        with _LOCK:
            _STATE["state"] = "error" if force else "idle"
            _STATE["error"] = msg if force else ""
            _STATE["checked_at"] = checked_at
    except Exception as exc:
        with _LOCK:
            _STATE["state"] = "error" if force else "idle"
            _STATE["error"] = (f"无法连接 GitHub 检查更新：{exc}" if force else "")
            _STATE["checked_at"] = checked_at
    return public_status()


def _safe_filename(name: str, version: str) -> str:
    cleaned = re.sub(r"[^0-9A-Za-z._\-\u4e00-\u9fff]+", "_", Path(name).name)
    if not cleaned.lower().endswith(".exe"):
        cleaned = f"WorkNotes-Setup-{version}.exe"
    return cleaned


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().lower()


def _download_worker(url: str, target: Path, expected_sha256: str, total_size: int, mirror_base: str):
    part = target.with_suffix(".exe.part")
    try:
        UPDATE_DIR.mkdir(parents=True, exist_ok=True)
        # Auto-backup database before updating so user data is always recoverable.
        backup_path = ""
        try:
            bk = core.backup_data()
            backup_path = str(bk.get("path") or "")
        except Exception:
            backup_path = ""
        with _LOCK:
            _STATE["backup_path"] = backup_path

        # Reuse already-verified installer if present on disk.
        if target.is_file() and _file_sha256(target) == expected_sha256:
            size = target.stat().st_size
            with _LOCK:
                _STATE.update({
                    "state": "ready",
                    "downloaded_bytes": size,
                    "asset_size": size,
                    "progress": 100,
                    "installer_path": str(target.resolve()),
                    "error": "",
                })
            return

        download_url = _apply_mirror(url, mirror_base)
        hasher = hashlib.sha256()
        downloaded = 0
        with _open_url(download_url, mirror_base, timeout=30) as resp:
            content_len = int(resp.headers.get("Content-Length") or total_size or 0)
            if content_len > MAX_INSTALLER_BYTES:
                raise ValueError("安装包体积超出安全限制")
            with _LOCK:
                if content_len > 0:
                    _STATE["asset_size"] = content_len
            with part.open("wb") as out:
                while True:
                    if _CANCEL.is_set():
                        raise InterruptedError("已取消下载")
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    downloaded += len(chunk)
                    if downloaded > MAX_INSTALLER_BYTES:
                        raise ValueError("安装包体积超出安全限制")
                    out.write(chunk)
                    hasher.update(chunk)
                    pct = int(min(99, downloaded * 100 // content_len)) if content_len > 0 else 0
                    with _LOCK:
                        _STATE["downloaded_bytes"] = downloaded
                        _STATE["progress"] = pct

        with _LOCK:
            _STATE["state"] = "verifying"
            _STATE["progress"] = 99

        actual = hasher.hexdigest().lower()
        if actual != expected_sha256.lower():
            part.unlink(missing_ok=True)
            raise ValueError("安装包 SHA-256 校验未通过，已自动删除异常文件，请重试或前往 GitHub 手动下载")

        os.replace(part, target)
        with _LOCK:
            _STATE.update({
                "state": "ready",
                "downloaded_bytes": downloaded,
                "progress": 100,
                "installer_path": str(target.resolve()),
                "error": "",
            })
    except InterruptedError:
        part.unlink(missing_ok=True)
        with _LOCK:
            _STATE.update({
                "state": "available",
                "downloaded_bytes": 0,
                "progress": 0,
                "installer_path": "",
                "error": "",
            })
    except Exception as exc:
        part.unlink(missing_ok=True)
        with _LOCK:
            _STATE.update({
                "state": "error",
                "downloaded_bytes": 0,
                "progress": 0,
                "installer_path": "",
                "error": f"下载更新失败：{exc}",
            })


def start_download() -> dict:
    cfg = get_settings()
    with _LOCK:
        st = dict(_STATE)
        if st["state"] in ("downloading", "verifying", "ready"):
            return public_status()
        if not st["latest_version"] or not is_newer_version(st["latest_version"]):
            raise ValueError("当前没有可下载的新版本，请先检查更新")
        if not _desktop_supported():
            raise ValueError("自动安装仅适用于 Windows 安装版，请前往 GitHub 页面手动下载")
        if not st["asset_url"]:
            raise ValueError("该版本未附带 Windows 安装包，请前往 GitHub 页面查看")
        if len(st["sha256"]) != 64:
            raise ValueError("该版本缺少 SHA-256 校验值，为保证安全请前往 GitHub 页面手动下载")
        target = (UPDATE_DIR / _safe_filename(st["asset_name"], st["latest_version"])).resolve()
        if target.parent != UPDATE_DIR.resolve():
            raise ValueError("安装包保存路径无效")
        _CANCEL.clear()
        _STATE.update({
            "state": "downloading",
            "downloaded_bytes": 0,
            "progress": 0,
            "installer_path": "",
            "error": "",
        })
        worker = threading.Thread(
            target=_download_worker,
            args=(st["asset_url"], target, st["sha256"], st["asset_size"], cfg["mirror_base"]),
            daemon=True,
        )
        worker.start()
    return public_status()


def cancel_download() -> dict:
    _CANCEL.set()
    with _LOCK:
        if _STATE["state"] in ("downloading", "verifying"):
            _STATE["state"] = "available"
            _STATE["downloaded_bytes"] = 0
            _STATE["progress"] = 0
    return public_status()
