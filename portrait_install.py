"""Opt-in portrait runtime for the Windows desktop. Never install into Python or user data."""
import ctypes
import functools
import hashlib
import http.client
import os
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request
import zipfile

from portrait_files import ASSETS, WHEELS, POSE_FILES

HOME = Path(os.getenv('PERSONAL_WORKBENCH_AVATAR_HOME') or
            Path(os.getenv('LOCALAPPDATA') or Path.home()) / 'WorkNotes' / 'portraits') / 'v1'
SUPPORTED = sys.platform == 'win32' and sys.version_info[:2] == (3, 14) and sys.maxsize > 2**32


class Stopped(Exception):
    pass


class AcceleratorUnavailable(Exception):
    pass


@functools.lru_cache(maxsize=1)
def accelerated():
    if not SUPPORTED:
        return False
    try:
        driver = ctypes.WinDLL('nvcuda.dll', winmode=0x800)
        version, major = ctypes.c_int(), ctypes.c_int()
        return (driver.cuInit(0) == 0 and driver.cuDriverGetVersion(ctypes.byref(version)) == 0
                and version.value >= 12080 and driver.cuDeviceGetAttribute(ctypes.byref(major), 75, 0) == 0
                and major.value >= 7)
    except (AttributeError, OSError):
        return False


def files(engine):
    if engine == 'dog':
        shared = ('msvc','numpy','onnxruntime','packaging','flatbuffers','protobuf')
        return {**{k:v for k,v in POSE_FILES.items() if k != 'weights/bodypose.zip'},
                **{k:WHEELS[k] for k in shared}}
    return {**ASSETS, 'weights/bodypose.zip':POSE_FILES['weights/bodypose.zip'], **{k: v for k, v in WHEELS.items()
                        if k != ('torch' if engine == 'cuda' else 'cuda')}}


def destination(name):
    return HOME / ('libs/' + name if name in WHEELS else name)


def size(path):
    try:
        return path.stat().st_size
    except OSError:
        return 0


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def present(name, spec):
    path = destination(name)
    if name in WHEELS:
        entry = {
            'torch': 'torch/__init__.py', 'cuda': 'torch/lib/torch_cuda.dll',
            'msvc': 'msvc_runtime-14.51.36231.data/data/msvcp140.dll',
            'PyYAML': 'yaml/__init__.py', 'protobuf': 'google/protobuf/__init__.py',
        }.get(name, name + '/__init__.py')
        return (path / spec[2]).is_file() and (path / entry).is_file()
    return size(path) == spec[1]


def marker(kind):
    return HOME / ('ready-dog' if kind == 'dog' else 'ready')


def ready(kind='human'):
    try:
        engine = marker(kind).read_text('ascii')
        if engine in (('dog',) if kind == 'dog' else ('cpu', 'cuda')) and all(present(k, v) for k, v in files(engine).items()):
            return engine
    except (OSError, UnicodeError):
        pass
    return ''


def part(name):
    return HOME / (name.replace('/', '-') + '.part')


def estimate(engine):
    specs = files(engine)
    missing = [(n, s) for n, s in specs.items() if not present(n, s)]
    remaining = sum(max(0, s[1] - size(part(n))) for n, s in missing)
    # Include room to unpack wheels and render an atlas.
    space = remaining + sum(s[1] * (2 if n == 'cuda' else 4) for n, s in missing if n in WHEELS)
    return remaining, space + 100 * 1024**2


class SecureRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.lower().startswith('https://'):
            raise ValueError('下载地址不安全，已停止。')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(name, spec, update, stop):
    url, length, sha = spec
    path = part(name)
    opener = urllib.request.build_opener(SecureRedirect())
    for attempt in range(6):
        if stop.is_set():
            raise Stopped
        pos = size(path)
        if pos > length:
            path.unlink()
            pos = 0
        try:
            if pos < length:
                headers = {'User-Agent': 'PuppyAssistant/Portrait', 'Accept-Encoding': 'identity'}
                if pos:
                    headers['Range'] = f'bytes={pos}-'
                with opener.open(urllib.request.Request(url, headers=headers), timeout=30) as response:
                    if response.status == 200:
                        pos = 0
                    elif response.status != 206 or not response.headers.get('Content-Range', '').startswith(f'bytes {pos}-'):
                        raise OSError('invalid range')
                    with path.open('ab' if pos else 'wb') as f:
                        while chunk := response.read(256 * 1024):
                            if stop.is_set():
                                raise Stopped
                            pos += len(chunk)
                            if pos > length:
                                raise ValueError('下载的文件大小异常，请稍后重试。')
                            f.write(chunk)
                            update(pos)
            if size(path) != length:
                raise OSError('incomplete')
            if digest(path) != sha:
                path.unlink()
                raise ValueError('文件校验失败，已丢弃损坏的文件。请重新下载。')
            return path
        except (OSError, http.client.HTTPException) as error:
            if getattr(error, 'errno', None) == 28:
                raise
            if attempt == 5:
                raise ValueError('下载暂时中断，请检查网络后继续。已保留下载进度。') from None
            if stop.wait(min(4, attempt + 1)):
                raise Stopped


def unpack(name, spec, path, stop):
    target = destination(name)
    target.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=HOME) as scratch, zipfile.ZipFile(path) as wheel:
        library = Path(scratch) / 'lib'
        for entry in wheel.infolist():
            if stop.is_set():
                raise Stopped
            if entry.is_dir():
                continue
            item = library / entry.filename
            if not item.resolve().is_relative_to(library):
                raise ValueError('组件路径校验失败。')
            item.parent.mkdir(parents=True, exist_ok=True)
            with wheel.open(entry) as source, item.open('wb') as out:
                while chunk := source.read(1024 * 1024):
                    if stop.is_set():
                        raise Stopped
                    out.write(chunk)
        (library / spec[2]).touch()
        if target.exists():
            target.rename(Path(scratch) / 'old')
        library.rename(target)
    path.unlink()


def prepare(engine, notify, stop, allow_download):
    HOME.mkdir(parents=True, exist_ok=True)
    specs = files(engine)
    total = sum(v[1] for v in specs.values())
    done = 0
    for name, spec in specs.items():
        if stop.is_set():
            raise Stopped
        exists = present(name, spec)
        if exists and name not in WHEELS and digest(destination(name)) != spec[2]:
            # A same-size corrupt asset must no longer count as installed in the next estimate.
            destination(name).unlink()
            exists = False
        if not exists:
            if not allow_download:
                marker(engine).unlink(missing_ok=True)
                raise ValueError('本机组件不完整，请点击安装修复。')
            if shutil.disk_usage(HOME).free < estimate(engine)[1]:
                raise ValueError('磁盘剩余空间不足，请清理系统盘后继续。')
            label = '正在下载运行组件' if name in WHEELS else '正在下载伙伴模型'
            def progress(n):
                notify(label, done + n, total)
            progress(size(part(name)))
            try:
                path = fetch(name, spec, progress, stop)
            except (ValueError, OSError) as exc:
                if name == 'cuda':
                    raise AcceleratorUnavailable from exc
                raise
            if name in WHEELS:
                notify('正在安装运行组件', done + spec[1], total)
                unpack(name, spec, path, stop)
            else:
                target = destination(name)
                target.parent.mkdir(exist_ok=True)
                path.replace(target)
        done += spec[1]
        notify('正在校验本机文件', done, total)
