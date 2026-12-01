# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
import os
import sys

from PyInstaller.utils.hooks import copy_metadata

packaging_dir = Path(SPECPATH)
root = packaging_dir.parents[1]
sys.path.insert(0, str(root))
from app_version import VERSION

identity = os.environ.get('WORK_NOTES_MACOS_SIGNING_IDENTITY') or None
icon = os.environ['WORK_NOTES_MACOS_BUILD_ICON']
assets = [(str(root / 'static'), 'static'),
          (str(root / 'LICENSE'), '.'), (str(root / 'NOTICE.md'), '.')]
for dependency in ('python-docx', 'python-pptx', 'openpyxl', 'xlrd', 'pypdf', 'certifi',
                   'pyobjc-framework-Cocoa', 'pyobjc-framework-Security', 'pyobjc-framework-WebKit'):
    assets += copy_metadata(dependency, recursive=True)

analysis = Analysis([str(packaging_dir / 'desktop.py')], pathex=[str(root)], datas=assets,
                    excludes=['tkinter'])
pyz = PYZ(analysis.pure)
exe = EXE(pyz, analysis.scripts, [], exclude_binaries=True, name='WorkNotes', console=False,
          codesign_identity=identity, icon=icon)
collect = COLLECT(exe, analysis.binaries, analysis.datas, name='WorkNotes')
app = BUNDLE(collect, name='工作笔记.app', icon=icon, version=VERSION,
             bundle_identifier='com.deshawnyo.worknotes', info_plist={
                 'CFBundleDisplayName': '工作笔记',
                 'CFBundleName': '工作笔记',
                 'CFBundleVersion': VERSION,
                 'LSMinimumSystemVersion': '13.0',
                 'NSAppTransportSecurity': {'NSAllowsLocalNetworking': True},
                 'NSHighResolutionCapable': True,
             })
