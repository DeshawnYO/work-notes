"""User-initiated, per-user Windows CLI installation. No shell, PATH edits or elevation."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit
import urllib.request
from zipfile import ZipFile

QODER = "https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/"
GITHUB = "https://api.github.com/repos/openai/codex/releases/latest"
GOOGLE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json"
NAMES = {"Qoder":"qodercli.exe", "Codex":"codex.exe", "Antigravity":"agy.exe"}
MAX_BYTES = 640 * 1024 * 1024
_locks = {name:threading.Lock() for name in NAMES}
_progress = {}


def destination(agent):
    return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local")) / "WorkNotes/agents" / NAMES[agent]


def busy():
    return any(lock.locked() for lock in _locks.values())


def progress(agent):
    return _progress.get(agent, {})


class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parts = urlsplit(newurl)
        if (urlsplit(req.full_url).hostname != "github.com" or
                parts.scheme != "https" or parts.netloc != "release-assets.githubusercontent.com"):
            raise ValueError("下载地址已变更，请稍后重试")
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def _open(url):
    req = urllib.request.Request(url, headers={"User-Agent":"Puppy-Assistant-Windows"})
    return urllib.request.build_opener(_Redirect).open(req, timeout=35)


def _manifest(url):
    with _open(url) as response:
        data = response.read(2_000_001)
    if len(data)>2_000_000:
        raise ValueError()
    return json.loads(data)


def release(agent, build):
    if agent=="Qoder":
        entries=_manifest(QODER+"channels/manifest.json")["files"]
        matches=[item for item in entries if item["os"]=="windows" and item["arch"]=="amd64"
                 and int(item.get("min_windows_build",0))<=build]
        item=min(matches,key=lambda entry:entry.get("variant")=="legacy")
        url, algorithm, digest=item["url"],"sha256",item["sha256"]
        prefix=QODER+"releases/"
    elif agent=="Codex":
        name="codex-x86_64-pc-windows-msvc.exe.zip"
        item=next(x for x in _manifest(GITHUB)["assets"] if x["name"]==name)
        url,algorithm,digest=item["browser_download_url"],"sha256",item["digest"].removeprefix("sha256:")
        prefix="https://github.com/openai/codex/releases/download/"
        if not url.endswith("/"+name):
            raise ValueError()
    elif agent=="Antigravity":
        item=_manifest(GOOGLE)
        url,algorithm,digest=item["url"],"sha512",item["sha512"]
        prefix="https://storage.googleapis.com/antigravity-public/antigravity-cli/"
    else:
        raise ValueError()
    if not url.startswith(prefix) or not re.fullmatch("[a-fA-F0-9]{"+str(hashlib.new(algorithm).digest_size*2)+"}",digest):
        raise ValueError()
    return url,algorithm,digest.lower()


def _download(agent, file, spec):
    url,algorithm,expected=spec
    deadline=time.monotonic()+600
    digest=hashlib.new(algorithm)
    count=0
    with _open(url) as response, file.open("xb") as out:
        total=int(response.headers.get("Content-Length") or 0)
        if total>MAX_BYTES:
            raise ValueError()
        while chunk:=response.read(256*1024):
            count+=len(chunk)
            if count>MAX_BYTES or time.monotonic()>deadline:
                raise ValueError()
            out.write(chunk)
            digest.update(chunk)
            _progress[agent]={"stage":"download","mb":count//1048576,"total":total//1048576}
    _progress[agent]={"stage":"check"}
    if not count or digest.hexdigest()!=expected:
        raise ValueError()


def _extract(agent, archive, target):
    if agent=="Antigravity":
        archive.rename(target)
    else:
        # Copy only the expected native executable, never extract archive paths.
        allowed={"Qoder":{"qoder.exe","qodercli.exe"},"Codex":{"codex-x86_64-pc-windows-msvc.exe","codex.exe"}}
        with ZipFile(archive) as z:
            candidates=[i for i in z.infolist() if PurePosixPath(i.filename).name.lower() in allowed[agent]]
            if not candidates or candidates[0].file_size>MAX_BYTES:
                raise ValueError()
            with z.open(candidates[0]) as src,target.open("xb") as out:
                shutil.copyfileobj(src,out)
    with target.open("rb") as stream:
        if stream.read(2)!=b"MZ":
            raise ValueError()


def install(agent):
    if agent not in NAMES or sys.platform!="win32":
        raise ValueError("目前支持在 Windows 电脑上一键安装")
    if not _locks[agent].acquire(blocking=False):
        raise ValueError("正在安装，请稍候")
    try:
        target=destination(agent)
        if target.is_file():
            return
        _progress[agent]={"stage":"prepare"}
        spec=release(agent,sys.getwindowsversion().build)
        target.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target.parent) as folder:
            archive=Path(folder)/"download"
            candidate=Path(folder)/target.name
            _download(agent,archive,spec)
            _extract(agent,archive,candidate)
            # On Windows rename refuses to overwrite an existing file.
            candidate.rename(target)
    except Exception:
        raise ValueError("安装没完成。请检查网络和磁盘空间，再试一次。") from None
    finally:
        _progress.pop(agent,None)
        _locks[agent].release()
