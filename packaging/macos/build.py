"""Build a local DMG on macOS, or export the same allowlisted source on Windows."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
import tempfile
from importlib import metadata
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

PACKAGING = Path(__file__).resolve().parent
ROOT = PACKAGING.parents[1]
sys.path.insert(0, str(ROOT))
import app_version

BACKEND = (
    'ai_archive.py', 'app_updater.py', 'app_version.py', 'core.py', 'daily_organization.py', 'data_storage.py',
    'dog_assistant.py', 'dog_cli.py', 'agent_install.py', 'puppy.py', 'companion.py',
    'portrait.py', 'portrait_install.py', 'portrait_files.py', 'portrait_worker.py', 'portrait_rig.py', 'portrait_cloud.py',
    'default_templates.py', 'macos_services.py', 'notes.py', 'git_workspace.py', 'writing.py', 'note_export.py', 'office_preview.py',
    'project_dossier.py', 'project_requirements.py',
    'report_generation.py', 'richtext.py', 'server.py', 'v22_services.py', 'v2_data.py',
    'workbench_v2.py', 'mcp_bridge.py', 'mcp_tools.py', 'desktop_startup.py',
)
CONFIG = ('build.py', 'build.sh', 'desktop.py', 'README.md',
          'requirements.txt', 'work-notes.spec')
WEB = (
    'app-icon.png', 'app-updater.js', 'app.js', 'appearance.js', 'companion.js', 'portrait.js', 'floating-settings.js', 'floating.css', 'floating.html', 'floating.js', 'gsap.min.js', 'index.html', 'notes.js', 'git-workspace.js', 'writing.js', 'note-markdown.js', 'note-preview-editor.js', 'task-reminders.js', 'reminder-actions.js', 'home-guide.js',
    'pearl.js', 'report-jobs.js', 'style.css', 'v2.js', 'v22.js',
    'v23.js', 'v25.js', 'workspace.js', 'agent-settings.js',
)


def program_files():
    files = [ROOT / file for file in (*BACKEND, 'requirements.txt', 'LICENSE', 'NOTICE.md',
                                        'assets/brand/work-notes.png')]
    files.extend(PACKAGING / file for file in CONFIG)
    files.extend(ROOT / 'static' / file for file in WEB)
    files.extend((ROOT / 'static/licenses').glob('*.txt'))
    files.extend((ROOT / 'static/note-vendor').glob('*.js'))
    files.extend(p for p in (ROOT / 'static/floating-pet').glob('*') if p.suffix in ('.png', '.json'))
    for file in files:
        if not file.is_file() or file.is_symlink() or not file.resolve().is_relative_to(ROOT):
            raise ValueError(f'程序文件缺失或为外部链接：{file}')
    return sorted(files)


def export_source(target):
    files = program_files()
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, 'x', compression=ZIP_DEFLATED) as archive:
        prefix = f'Work-Notes-{app_version.VERSION}-macOS-source'
        for file in files:
            archive.write(file, f'{prefix}/{file.relative_to(ROOT).as_posix()}')
    print(target)


def run(*command, **kwargs):
    subprocess.run(command, check=True, **kwargs)


def make_icon(directory):
    iconset = directory / 'work-notes.iconset'
    iconset.mkdir()
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            pixels = str(size * scale)
            suffix = '@2x' if scale == 2 else ''
            target = iconset / f'icon_{size}x{size}{suffix}.png'
            run('/usr/bin/sips', '-z', pixels, pixels, ROOT / 'assets/brand/work-notes.png',
                '--out', target, stdout=subprocess.DEVNULL)
    icon = directory / 'work-notes.icns'
    run('/usr/bin/iconutil', '-c', 'icns', '-o', icon, iconset)
    return icon


def build():
    if sys.platform != 'darwin':
        raise SystemExit('此命令需要在 Mac 上执行。Windows 可用 --export-source 导出本地构建源码。')
    if sys.version_info[:2] != (3, 13) or sys.abiflags:
        raise SystemExit('请用标准版 Python 3.13（非 free-threaded）运行构建。')
    architecture = platform.machine()
    if architecture not in ('arm64', 'x86_64'):
        raise SystemExit(f'不支持当前架构：{architecture}')

    files = program_files()
    version = app_version.VERSION
    area = ROOT / 'releases' / 'macos' / version / architecture
    name = f'Work-Notes-{version}-macOS-{architecture}'
    if area.exists():
        raise SystemExit(f'输出目录已存在，不能覆盖：{area}')

    scratch = ROOT / '.local'
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch, prefix='macos-build-') as temp:
        stage = Path(temp)
        clean = stage / 'source'
        for file in files:
            dest = clean / file.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(file.read_bytes())

        icon = make_icon(stage)
        env = {**os.environ, 'WORK_NOTES_MACOS_BUILD_ICON': str(icon), 'PYTHONDONTWRITEBYTECODE': '1'}
        run(sys.executable, '-m', 'PyInstaller', '--noconfirm',
            '--workpath', stage / 'build', '--distpath', stage / 'dist',
            clean / 'packaging/macos/work-notes.spec', env=env, cwd=clean)
        app = stage / 'dist/工作笔记.app'
        run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)
        qa = stage / 'verification'
        qa.mkdir()
        run(app / 'Contents/MacOS/WorkNotes', '--verify-backend', qa)

        image = stage / 'image'
        image.mkdir()
        run('/usr/bin/ditto', app, image / app.name)
        (image / 'Applications').symlink_to('/Applications')
        dmg = stage / (name + '.dmg')
        run('/usr/bin/hdiutil', 'create', '-srcfolder', image, '-volname', '工作笔记',
            '-format', 'UDZO', dmg)
        run('/usr/bin/hdiutil', 'verify', dmg)

        # Publish to a fresh local directory only after building and checking the image.
        delivery = stage / 'delivery'
        delivery.mkdir()
        dmg.rename(delivery / dmg.name)
        with (delivery / dmg.name).open('rb') as package:
            sha = hashlib.file_digest(package, 'sha256').hexdigest()
        (delivery / 'SHA256.txt').write_text(f'{sha}  {dmg.name}\n', encoding='utf-8')
        info = {'version': version, 'revision': app_version.REVISION,
                'schema_version': app_version.SCHEMA_VERSION, 'architecture': architecture,
                'macos': platform.mac_ver()[0], 'python': platform.python_version(),
                'signing': 'configured identity' if env.get('WORK_NOTES_MACOS_SIGNING_IDENTITY') else 'ad hoc',
                'notarized': False, 'source_commit': None,
                'dependencies': {dist.metadata['Name']: dist.version for dist in metadata.distributions()},
                'program_files': {file.relative_to(clean).as_posix(): hashlib.sha256(file.read_bytes()).hexdigest()
                                  for file in sorted(clean.rglob('*')) if file.is_file()}}
        (delivery / 'build-info.json').write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding='utf-8')
        area.parent.mkdir(parents=True, exist_ok=True)
        # Refuse even an empty directory created by a concurrent build.
        area.mkdir(exist_ok=False)
        for file in delivery.iterdir():
            file.rename(area / file.name)
    print(area / dmg.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--export-source', type=Path, metavar='ZIP')
    args = parser.parse_args()
    if args.export_source:
        export_source(args.export_source.resolve())
    else:
        build()


if __name__ == '__main__':
    main()
