"""Per-user login launch for the installed Windows desktop application."""
import os
from pathlib import Path
from threading import Lock

import core

EXECUTABLE = os.environ.get('PERSONAL_WORKBENCH_DESKTOP_EXE')
PREFERENCE = Path(os.environ.get('PERSONAL_WORKBENCH_STARTUP_PREF', core.DATA / '.startup-preference'))
RUN_KEY = r'Software\Microsoft\Windows\CurrentVersion\Run'
VALUE = 'WorkNotes'
LOCK = Lock()
startup_error = ''


def registration_supported():
    return os.name == 'nt' and bool(EXECUTABLE) and Path(EXECUTABLE).is_file()


def apply_registration(enabled):
    import winreg

    command = f'"{EXECUTABLE}" --startup'
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN_KEY, 0,
                            winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE) as key:
        try:
            existing = winreg.QueryValueEx(key, VALUE)[0]
        except FileNotFoundError:
            existing = None
        same = isinstance(existing, str) and existing.casefold() == command.casefold()
        if enabled and not same:
            winreg.SetValueEx(key, VALUE, 0, winreg.REG_SZ, command)
        elif not enabled and same:
            winreg.DeleteValue(key, VALUE)


def settings(change=None):
    global startup_error
    with LOCK:
        try:
            enabled = PREFERENCE.read_text(encoding='ascii').strip() != '0'
        except FileNotFoundError:
            enabled = True
        except (OSError, UnicodeError):
            return {'enabled': False, 'supported': False, 'error': '无法读取本机启动偏好。'}
        supported = registration_supported()
        if change is not None:
            if not isinstance(change, dict) or set(change) != {'enabled'} or type(change['enabled']) is not bool:
                raise ValueError('请指定是否随 Windows 登录启动')
            if not supported:
                raise ValueError('开机启动可在 Windows 安装版中设置')
            try:
                apply_registration(change['enabled'])
            except OSError as exc:
                raise ValueError('开机启动设置保存失败，请检查 Windows 启动项权限') from exc
            try:
                core.atomic_write(PREFERENCE, b'1' if change['enabled'] else b'0')
            except OSError as exc:
                try:
                    apply_registration(enabled)
                except OSError:
                    startup_error = '请检查 Windows 启动项设置'
                raise ValueError('本机启动偏好保存失败，请重试') from exc
            enabled, startup_error = change['enabled'], ''
        return {'enabled': enabled, 'supported': supported, 'error': startup_error}


def initialize():
    global startup_error
    if registration_supported():
        try:
            preference = settings()
            if preference['supported']:
                apply_registration(preference['enabled'])
        except OSError:
            startup_error = '无法更新 Windows 启动项，请检查系统权限后重试。'
