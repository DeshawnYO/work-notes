"""Non-interactive CLI adapters for Dog Assistant."""
import os
import re
import agent_install
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile
from xml.etree import ElementTree as ET

TOOLS = {"Antigravity": "agy", "Qoder": "qoder", "Codex": "codex"}


def _windows_tools(agent):
    home = Path.home()
    programs = Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
    local = Path(os.environ.get("LOCALAPPDATA", home / "AppData/Local"))
    yield agent_install.destination(agent)
    if agent == "Qoder":
        for base in (programs, local / "Programs", local):
            for folder in ("QoderWork/QoderWork", "QoderWork"):
                yield base / folder / "resources/bin/qodercli.exe"
        yield home / ".qoder/bin/qodercli.exe"
        yield home / ".qoder/bin/qoder.exe"
        yield home / ".local/bin/qodercli.exe"
    if agent == "Antigravity":
        yield local / "agy/bin/agy.exe"
        yield home / "AppData/Local/WorkNotes/agents/agy.exe"
        yield home / "AppData/Local/agy/bin/agy.exe"
        yield home / ".antigravity/antigravity/bin/agy.exe"
        yield home / ".antigravity/bin/agy.exe"
    if agent == "Codex":
        yield local / "Programs/OpenAI/Codex/codex.exe"
        yield home / ".codex/bin/codex.exe"
        for package in (Path(os.environ.get("APPDATA",home / "AppData/Roaming")) / "npm/node_modules/@openai/codex",
                        programs / "nodejs/node_modules/@openai/codex"):
            for base in (package,package / "node_modules/@openai/codex-win32-x64"):
                yield base / "vendor/x86_64-pc-windows-msvc/codex/codex.exe"
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                    r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages") as key:
                for i in range(winreg.QueryInfoKey(key)[0]):
                    package = winreg.EnumKey(key, i)
                    if package.startswith("OpenAI.Codex_") and package.endswith("__2p2nqsd0c76g0"):
                        yield programs / "WindowsApps" / package / "app/resources/codex.exe"
        except OSError:
            pass
    yield home / ".local/bin" / (TOOLS[agent] + ".exe")


def executable(agent, configured=""):
    if agent not in TOOLS:
        raise ValueError("请选择支持的助手")
    names = ["qodercli","qoder"] if agent=="Qoder" else [TOOLS[agent]]
    candidates = [Path(configured).expanduser()] if configured else []
    if os.name=="nt":
        candidates.extend(_windows_tools(agent))
    for name in names:
        located = shutil.which(name + (".exe" if os.name=="nt" else ""))
        if located:
            candidates.append(Path(located))
    for path in candidates:
        if path.is_absolute() and path.is_file() and (os.name!="nt" or path.suffix.lower()==".exe"):
            return str(path.resolve())
    raise ValueError(f"未检测到 {agent}，可以先用本机整理。安装后点重新检测。")


def login_status(agent, configured=""):
    """Keep credentials and account identifiers out of the application and logs."""
    exe=executable(agent, configured)
    args={"Qoder":["status"],"Codex":["login","status"],"Antigravity":["login","--status"]}[agent]
    try:
        with tempfile.TemporaryDirectory() as folder:
            result=subprocess.run([exe,*args],cwd=folder,stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=12 if agent=="Qoder" else 7,
                creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            summary=re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]","",result.stdout[:16384].decode("utf8","ignore")).lower()
    except (OSError,subprocess.TimeoutExpired):
        return "unknown"
    if any(word in summary for word in ("not logged","not signed","not authenticated","please log in","please login",
                                        "unauthenticated","logged out","未登录","未登陆","请先登录","已过期")):
        return "out"
    if (agent=="Qoder" and result.returncode==0 and
            re.search(r"(?m)^[ \t│]*username[ \t]*:[ \t]*[^\s│-]",summary) and
            re.search(r"(?m)^[ \t│]*email[ \t]*:[ \t]*[^\s@]+@[^\s@]+",summary)):
        return "in"
    if result.returncode==0 and (agent=="Codex" or any(word in summary for word in
            ("logged in","signed in","authenticated as","login: true","已登录","已登陆","登录成功"))):
        return "in"
    return "unknown"


def login_agent(agent, configured=""):
    if agent not in TOOLS:
        raise ValueError("请先安装对应助手")
    exe = executable(agent, configured)
    with tempfile.TemporaryDirectory() as folder:
        try:
            result = subprocess.run([exe, "login"], cwd=folder, stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=150,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.TimeoutExpired):
            raise ValueError("登录未完成，请重试")
    if result.returncode:
        raise ValueError("登录未完成，请重试")
    return {"message":agent + " 已完成登录，接下来验证连接。"}


def run(agent, path, prompt, directory, *, ppt=False, active=lambda: True):
    exe = executable(agent, path)
    if agent == "Codex":
        cmd = [exe, "-a", "never", "exec", "--skip-git-repo-check", "--ephemeral",
               "--sandbox", "workspace-write" if ppt else "read-only",
               "--output-last-message", "last-message.txt", "-"]
    elif agent == "Antigravity":
        cmd = [exe, "-p", "--input-format", "text", "--output-format", "text", "--sandbox"]
    else:
        cmd = [exe, "-p", "--input-format", "text", "--output-format", "text"]
        if ppt:
            cmd += ["--permission-mode", "accept_edits"]
        else:
            cmd += ["--tools", ""]
    if not active():
        raise ValueError("任务已经停止")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with tempfile.TemporaryFile() as request, tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
        request.write(prompt.encode("utf-8"))
        request.seek(0)
        try:
            with subprocess.Popen(cmd, cwd=directory, stdin=request, stdout=output,
                                  stderr=errors, creationflags=flags) as proc:
                import time
                deadline = time.monotonic() + (720 if ppt else 100)
                while proc.poll() is None:
                    if not active() or time.monotonic() >= deadline or output.tell() > 4_000_000:
                        proc.kill()
                        raise ValueError(f"{agent} 已取消、超时或输出过大")
                    time.sleep(0.4)
                if proc.returncode:
                    errors.seek(0)
                    output.seek(0)
                    reason = (errors.read(32000)+output.read(32000)).lower()
                    if b"not logged" in reason or b"please login" in reason or b"please log in" in reason:
                        raise ValueError(f"请先登录 {agent}")
                    raise ValueError(f"{agent} 执行失败（退出码 {proc.returncode}），请检查登录和权限")
                output.seek(0)
                stdout = output.read(4_000_001).decode("utf-8", "replace")
        except OSError as exc:
            raise ValueError(f"无法启动 {agent}，请检查本机 CLI 安装") from exc
    final = directory / "last-message.txt"
    if agent == "Codex" and final.is_file() and not final.is_symlink() and final.stat().st_size < 4_000_000:
        stdout = final.read_text(encoding="utf-8")
    return stdout.strip()


def skill_directory(configured=""):
    candidates = [Path(configured).expanduser()] if configured else [
        Path.home() / ".agents" / "skills" / "yto-ppt",
        Path.home() / ".codex" / "skills" / "yto-ppt",
    ]
    for candidate in candidates:
        if candidate.is_absolute() and (candidate / "SKILL.md").is_file():
            return candidate.resolve()
    raise ValueError("未找到 yto-ppt，请在设置中选择技能目录")


def check_pptx(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 45 * 1024**2:
        raise ValueError("CLI 尚未生成有效的汇报.pptx")
    try:
        with ZipFile(path) as package:
            import re
            files = [x for x in package.infolist() if re.fullmatch(r"ppt/slides/slide[1-9]\d*\.xml", x.filename)]
            if not files or len(files) > 100 or any(x.file_size > 3 * 1024**2 for x in files):
                raise ValueError("PPTX 页数或体积异常")
            ET.fromstring(package.read("ppt/presentation.xml"))
            namespace = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
            if any(not any((tag.text or "").strip() for tag in ET.fromstring(package.read(x)).findall(".//a:t", namespace))
                   for x in files):
                raise ValueError("PPTX 有页面缺少可编辑文本")
            return len(files)
    except (OSError, KeyError, ET.ParseError, ValueError) as exc:
        raise ValueError("PPTX 结构检查未通过，已保留逐页稿") from exc
