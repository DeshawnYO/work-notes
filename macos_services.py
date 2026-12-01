"""macOS file and credential operations. Imported only on macOS."""
from uuid import uuid4

import objc
import Security
from AppKit import NSWorkspace
from Foundation import NSData, NSFileManager, NSURL


def open_file(path):
    with objc.autorelease_pool():
        if not NSWorkspace.sharedWorkspace().openURL_(NSURL.fileURLWithPath_(str(path))):
            raise ValueError('无法用系统默认应用打开此文件或文件夹')


def trash_file(path):
    with objc.autorelease_pool():
        ok, _, _ = NSFileManager.defaultManager().trashItemAtURL_resultingItemURL_error_(
            NSURL.fileURLWithPath_(str(path)), None, None
        )
        if not ok:
            raise ValueError('未能移入废纸篓，请检查该位置的权限或是否支持废纸篓')


def _key_query(account):
    return {
        Security.kSecClass: Security.kSecClassGenericPassword,
        Security.kSecAttrService: 'com.deshawnyo.worknotes.model',
        Security.kSecAttrAccount: account,
    }


def save_key(secret):
    account = uuid4().hex
    raw = secret.encode('utf-8')
    with objc.autorelease_pool():
        query = _key_query(account)
        query[Security.kSecValueData] = NSData.dataWithBytes_length_(raw, len(raw))
        status, _ = Security.SecItemAdd(query, None)
        if status != Security.errSecSuccess:
            raise ValueError('无法将 API Key 保存到 macOS 钥匙串，请检查登录钥匙串')
    return 'keychain:' + account


def load_key(reference):
    prefix, _, account = reference.partition(':')
    if prefix != 'keychain' or len(account) != 32:
        raise ValueError('此 API Key 需要在当前 Mac 重新配置')
    with objc.autorelease_pool():
        query = _key_query(account)
        query[Security.kSecReturnData] = True
        status, data = Security.SecItemCopyMatching(query, None)
        if status != Security.errSecSuccess or data is None:
            raise ValueError('无法从 macOS 钥匙串读取 API Key，请检查授权或重新配置')
        return bytes(data).decode('utf-8')
