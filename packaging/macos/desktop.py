"""Native WebKit window around the local Work Notes service."""
from __future__ import annotations

import fcntl
import json
import os
import sqlite3
import sys
import tempfile
import threading
import traceback
from pathlib import Path
from urllib.parse import urlsplit

import AppKit as NS
import WebKit as WK
import objc
from Foundation import NSObject, NSURL, NSURLRequest


DATA_HOME = Path.home() / 'Library/Application Support/Work Notes'

# The web app's beforeunload checks cover notes, reports and its editors.
EXIT_STATE = '''(() => ({
  dirty: !window.dispatchEvent(new Event('beforeunload', {cancelable: true})) ||
    Boolean(typeof state !== 'undefined' && (state.quickDraft || state.homeLogDraft) ||
      typeof V25 !== 'undefined' && (v25SettingsDirty() || V25.busy) ||
      document.querySelector('.daily-task-edit, dialog[open]'))
}))()'''


def alert(message, detail='', buttons=('确定',)):
    panel = NS.NSAlert.alloc().init()
    panel.setMessageText_(message)
    panel.setInformativeText_(detail)
    for label in buttons:
        panel.addButtonWithTitle_(label)
    return panel.runModal() - NS.NSAlertFirstButtonReturn


def choose_data_folder():
    from data_storage import inspect_data, writable_folder

    DATA_HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    config = DATA_HOME / 'location.json'
    if config.exists():
        try:
            saved = json.loads(config.read_text(encoding='utf-8'))['path']
            return writable_folder(inspect_data(saved)['data_dir'])
        except (KeyError, ValueError, OSError, sqlite3.Error):
            alert('上次的数据位置不可用', '请重新选择数据副本所在的文件夹。')

    while True:
        choice = alert('选择工作笔记数据位置', '新建数据使用本机应用支持目录。也可以打开此 Mac 上已有的工作笔记数据副本。',
                       ('使用默认位置', '选择文件夹…', '取消'))
        if choice not in (0, 1):
            return None
        path = DATA_HOME / 'Data'
        if choice == 1:
            panel = NS.NSOpenPanel.openPanel()
            panel.setCanChooseDirectories_(True)
            panel.setCanChooseFiles_(False)
            panel.setCanCreateDirectories_(True)
            panel.setPrompt_('选择')
            if panel.runModal() != NS.NSModalResponseOK:
                continue
            path = Path(panel.URL().path())
        try:
            path = path.resolve()
            if any(parent.suffix.lower() == '.app' for parent in (path, *path.parents)):
                raise ValueError('请选择应用程序之外的文件夹')
            if (path / 'workbench.sqlite3').exists():
                inspect_data(path)
            return writable_folder(path)
        except (ValueError, OSError, sqlite3.Error) as exc:
            alert('无法使用所选数据位置', str(exc))


def remember_data_folder(path):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=DATA_HOME, delete=False) as file:
        try:
            json.dump({'path': str(path)}, file, ensure_ascii=False)
            file.close()
            os.replace(file.name, DATA_HOME / 'location.json')
        finally:
            Path(file.name).unlink(missing_ok=True)


def lock_file(path):
    lock = path.open('a+b')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BaseException:
        lock.close()
        raise
    return lock


def install_menu(app):
    menu = NS.NSMenu.alloc().init()
    for title, commands in (
        ('工作笔记', [('隐藏工作笔记', 'hide:', 'h'), ('退出工作笔记', 'terminate:', 'q')]),
        ('编辑', [('撤销', 'undo:', 'z'), ('剪切', 'cut:', 'x'), ('拷贝', 'copy:', 'c'),
                ('粘贴', 'paste:', 'v'), ('全选', 'selectAll:', 'a')]),
        ('窗口', [('最小化', 'performMiniaturize:', 'm'), ('关闭窗口', 'performClose:', 'w')]),
    ):
        item = NS.NSMenuItem.alloc().init()
        menu.addItem_(item)
        submenu = NS.NSMenu.alloc().initWithTitle_(title)
        for label, action, key in commands:
            submenu.addItemWithTitle_action_keyEquivalent_(label, action, key)
        item.setSubmenu_(submenu)
    app.setMainMenu_(menu)


class DesktopDelegate(NSObject, protocols=[
    WK.WKNavigationDelegate, WK.WKUIDelegate, WK.WKDownloadDelegate,
    NS.NSApplicationDelegate, NS.NSWindowDelegate,
]):
    def applicationDidFinishLaunching_(self, _notification):
        try:
            self.start()
        except BlockingIOError:
            alert('工作笔记正在使用这份数据', '请回到已经打开的工作笔记，或先退出正在使用该目录的程序。')
            NS.NSApplication.sharedApplication().terminate_(None)
        except Exception:
            traceback.print_exc()
            alert('工作笔记启动失败', '请检查数据目录是否可访问，或查看所选数据目录下的 logs/desktop-macos.log。')
            NS.NSApplication.sharedApplication().terminate_(None)

    @objc.python_method
    def start(self):
        DATA_HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.app_lock = lock_file(DATA_HOME / 'app.lock')
        path = choose_data_folder()
        if path is None:
            NS.NSApplication.sharedApplication().terminate_(None)
            return
        self.data_lock = lock_file(path / '.worknotes-macos.lock')
        logs = path / 'logs'
        logs.mkdir(exist_ok=True)
        sys.stdout = sys.stderr = (logs / 'desktop-macos.log').open('a', encoding='utf-8', buffering=1)
        os.environ['PERSONAL_WORKBENCH_DATA_DIR'] = str(path)
        os.environ['PERSONAL_WORKBENCH_PORT'] = '0'
        os.environ['PERSONAL_WORKBENCH_MCP_ENDPOINT'] = str(DATA_HOME / 'mcp-endpoint.json')
        import certifi
        os.environ.setdefault('SSL_CERT_FILE', certifi.where())
        import server
        from app_version import VERSION

        self.http = server.create_server()
        self.busy = server.desktop_busy
        self.http_thread = threading.Thread(target=server.serve, args=(self.http,), daemon=True)
        self.http_thread.start()
        remember_data_folder(path)
        self.port = self.http.server_port
        self.origin = f'http://127.0.0.1:{self.port}'

        app = NS.NSApplication.sharedApplication()
        install_menu(app)
        rect = NS.NSMakeRect(0, 0, 1200, 800)
        style = NS.NSWindowStyleMaskTitled | NS.NSWindowStyleMaskClosable | NS.NSWindowStyleMaskMiniaturizable | NS.NSWindowStyleMaskResizable
        self.window = NS.NSWindow.alloc().initWithContentRect_styleMask_backing_defer_(rect, style, NS.NSBackingStoreBuffered, False)
        self.window.setTitle_('工作笔记 ' + VERSION)
        self.window.setReleasedWhenClosed_(False)
        self.window.setDelegate_(self)
        config = WK.WKWebViewConfiguration.alloc().init()
        self.web = WK.WKWebView.alloc().initWithFrame_configuration_(rect, config)
        self.web.setNavigationDelegate_(self)
        self.web.setUIDelegate_(self)
        self.window.setContentView_(self.web)
        self.window.center()
        self.web.loadRequest_(NSURLRequest.requestWithURL_(NSURL.URLWithString_(self.origin + '/')))
        self.window.makeKeyAndOrderFront_(None)
        app.activateIgnoringOtherApps_(True)

    def windowShouldClose_(self, window):
        window.orderOut_(None)
        return False

    def applicationShouldHandleReopen_hasVisibleWindows_(self, _app, _visible):
        if hasattr(self, 'window'):
            self.window.makeKeyAndOrderFront_(None)
        return True

    def applicationShouldTerminate_(self, app):
        if not hasattr(self, 'web'):
            return NS.NSTerminateNow
        if getattr(self, 'checking_quit', False):
            return NS.NSTerminateLater
        self.checking_quit = True

        def finish(result, error):
            allow = False
            try:
                if error or not result:
                    alert('暂时无法检查窗口状态', '请回到工作笔记确认草稿和录音状态后再退出。')
                elif self.busy():
                    alert('本机任务正在处理', '请等待处理完成后再退出。')
                else:
                    allow = not result.get('dirty') or alert(
                        '有尚未保存的输入', '退出会放弃尚未保存的输入。', ('返回保存', '放弃并退出')
                    ) == 1
            except Exception:
                traceback.print_exc()
                alert('暂时无法检查本机任务状态', '请稍后再退出。')
            finally:
                self.checking_quit = False
                app.replyToApplicationShouldTerminate_(allow)

        self.web.evaluateJavaScript_completionHandler_(EXIT_STATE, finish)
        return NS.NSTerminateLater

    def applicationWillTerminate_(self, _notification):
        if hasattr(self, 'http_thread'):
            self.http.shutdown()
            self.http_thread.join()

    @objc.python_method
    def is_local_url(self, url):
        parsed = urlsplit(url.absoluteString() if url else '')
        return parsed.scheme == 'http' and parsed.netloc == f'127.0.0.1:{self.port}'

    @objc.python_method
    def is_local_blob(self, url):
        return bool(url and url.absoluteString().startswith('blob:' + self.origin + '/'))

    def webView_decidePolicyForNavigationAction_decisionHandler_(self, _web, action, decide):
        url = action.request().URL()
        if action.shouldPerformDownload() and (self.is_local_url(url) or self.is_local_blob(url)):
            decide(WK.WKNavigationActionPolicyDownload)
        elif self.is_local_url(url):
            decide(WK.WKNavigationActionPolicyAllow)
        else:
            decide(WK.WKNavigationActionPolicyCancel)

    def webView_decidePolicyForNavigationResponse_decisionHandler_(self, _web, navigation, decide):
        response = navigation.response()
        disposition = (response.valueForHTTPHeaderField_('Content-Disposition') or ''
                       if response.respondsToSelector_('valueForHTTPHeaderField:') else '')
        if self.is_local_blob(response.URL()):
            decide(WK.WKNavigationResponsePolicyDownload)
        elif not self.is_local_url(response.URL()):
            decide(WK.WKNavigationResponsePolicyCancel)
        elif disposition.lower().startswith('attachment') or not navigation.canShowMIMEType():
            decide(WK.WKNavigationResponsePolicyDownload)
        else:
            decide(WK.WKNavigationResponsePolicyAllow)

    def webView_navigationResponse_didBecomeDownload_(self, _web, _response, download):
        download.setDelegate_(self)

    def webView_navigationAction_didBecomeDownload_(self, _web, _action, download):
        download.setDelegate_(self)

    def download_decideDestinationUsingResponse_suggestedFilename_completionHandler_(self, _download, _response, name, complete):
        folder = Path.home() / 'Downloads'
        try:
            folder.mkdir(exist_ok=True)
            name = Path(name).name
            path = folder / (name if name not in ('', '.', '..') else '工作笔记导出')
            stem, suffix = path.stem, path.suffix
            i = 1
            while os.path.lexists(path):
                path = folder / f'{stem} ({i}){suffix}'
                i += 1
            complete(NSURL.fileURLWithPath_(str(path)))
        except OSError:
            complete(None)
            alert('无法保存下载', '请检查“下载”文件夹的权限。')

    def download_didFailWithError_resumeData_(self, _download, error, _resume_data):
        alert('下载失败', error.localizedDescription())

    def webView_runOpenPanelWithParameters_initiatedByFrame_completionHandler_(self, _web, params, frame, complete):
        if not frame.isMainFrame() or not self.is_local_url(frame.request().URL()):
            complete(None)
            return
        panel = NS.NSOpenPanel.openPanel()
        panel.setAllowsMultipleSelection_(params.allowsMultipleSelection())
        panel.setCanChooseDirectories_(params.allowsDirectories())
        panel.beginSheetModalForWindow_completionHandler_(self.window, lambda result: complete(
            panel.URLs() if result == NS.NSModalResponseOK else None
        ))


def verify_backend(directory):
    """Exercise the frozen interpreter, resources and loopback API with disposable data."""
    import certifi
    import docx
    import openpyxl
    import pptx
    import pypdf
    import xlrd
    import macos_services
    from http.client import HTTPConnection
    from app_version import SCHEMA_VERSION, VERSION

    with tempfile.TemporaryDirectory(dir=directory, prefix='isolated-') as temp:
        root = Path(temp)
        (root / 'projects').mkdir()
        os.environ['PERSONAL_WORKBENCH_DATA_DIR'] = str(root / 'data')
        os.environ['PERSONAL_WORKBENCH_PORT'] = '0'
        os.environ['PERSONAL_WORKBENCH_DISABLE_SCHEDULER'] = '1'
        import server

        assert Path(certifi.where()).is_file()
        assert all(module.__file__ for module in (docx, openpyxl, pptx, pypdf, xlrd, macos_services))
        http = server.create_server()
        thread = threading.Thread(target=server.serve, args=(http,), daemon=True)
        thread.start()
        conn = HTTPConnection('127.0.0.1', http.server_port, timeout=5)

        def request(method, url, headers=None, body=None, status=200):
            conn.request(method, url, body, headers or {})
            response = conn.getresponse()
            payload = response.read()
            assert response.status == status, (url, response.status)
            return payload

        try:
            health = json.loads(request('GET', '/api/health'))
            assert health['product_version'] == VERSION and health['schema_version'] == SCHEMA_VERSION
            assert Path(health['data_dir']) == (root / 'data').resolve()
            request('GET', '/', {'Host': 'untrusted.example'}, status=403)
            assert b'workbench-token' in request('GET', '/')
            for asset in ('style.css', 'app.js', 'workspace.js', 'notes.js', 'task-reminders.js', 'app-icon.png'):
                assert request('GET', '/' + asset)
            payload = json.dumps({'title': '离线安装包检查'})
            headers = {'Content-Type': 'application/json'}
            request('POST', '/api/tasks', headers, payload, status=403)
            headers['X-Workbench-Token'] = server.TOKEN
            request('POST', '/api/tasks', {**headers, 'Origin': 'https://untrusted.example'}, payload, status=403)
            task = json.loads(request('POST', '/api/tasks', headers, payload))
            assert task['title'] == '离线安装包检查'
            assert server.core.one('SELECT title FROM tasks WHERE id=?', (task['id'],))['title'] == task['title']
        finally:
            conn.close()
            http.shutdown()
            thread.join()
    print('随包运行时、静态资源、SQLite 和本机接口检查通过')


def main():
    app = NS.NSApplication.sharedApplication()
    app.setActivationPolicy_(NS.NSApplicationActivationPolicyRegular)
    delegate = DesktopDelegate.alloc().init()
    app.setDelegate_(delegate)
    app.run()


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--mcp-stdio':
        import mcp_bridge
        mcp_bridge.main(sys.argv[2:])
    elif len(sys.argv) == 3 and sys.argv[1] == '--verify-backend':
        verify_backend(sys.argv[2])
    else:
        main()
