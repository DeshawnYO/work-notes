"""Single-user local HTTP server. The desktop launcher opens it in an app window."""
from __future__ import annotations

import io
import html
import json
import os
import secrets
import re
import threading
import time
import traceback
import urllib.parse
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import core
import ai_archive
import project_dossier
import app_version
import workbench_v2
import v22_services
import project_requirements
import report_generation
import daily_organization
import dog_assistant
import mcp_tools
import notes
import desktop_startup
import app_updater

HOST = "127.0.0.1"
PORT = int(os.environ.get("PERSONAL_WORKBENCH_PORT", "18763"))
TOKEN = secrets.token_urlsafe(32)
MCP_TOKEN = secrets.token_urlsafe(32)
STATIC = core.HERE / "static"

APPEARANCE_OPTIONS = {
    'theme': ('workbench', 'light', 'tahoe', 'prism', 'celadon', 'ink-paper', 'dark', 'ocean', 'forest', 'sand', 'garden', 'auto'),
    'density': ('regular', 'comfy', 'compact'),
    'motion': ('full', 'reduced'),
}

FLOATING_BUTTON_IDS = ('task', 'note', 'requirement')
FLOATING_ORIENTATIONS = ('horizontal', 'vertical')


def floating_widget_settings(data=None):
    """Preferences for the desktop pet; stored in settings."""
    try:
        saved = json.loads(core.setting('floating_widget', '{}'))
    except (TypeError, ValueError):
        saved = {}
    if not isinstance(saved, dict):
        saved = {}
    raw_buttons = saved.get('buttons')
    if isinstance(raw_buttons, list):
        buttons = [b for b in FLOATING_BUTTON_IDS if b in raw_buttons]
    else:
        buttons = list(FLOATING_BUTTON_IDS)
    if not buttons:
        buttons = list(FLOATING_BUTTON_IDS)
    current = {
        'enabled': saved.get('enabled') if isinstance(saved.get('enabled'), bool) else True,
        'buttons': buttons,
        'orientation': saved.get('orientation') if saved.get('orientation') in FLOATING_ORIENTATIONS else 'horizontal',
        'last_project_id': str(saved.get('last_project_id') or '')[:120],
    }
    if data is None:
        return current
    if not isinstance(data, dict) or not data or any(k not in current for k in data):
        raise ValueError('悬浮窗设置字段无效')
    merged = dict(current)
    if 'enabled' in data:
        if type(data['enabled']) is not bool:
            raise ValueError('悬浮窗开关参数无效')
        merged['enabled'] = data['enabled']
    if 'buttons' in data:
        if not isinstance(data['buttons'], list) or any(b not in FLOATING_BUTTON_IDS for b in data['buttons']):
            raise ValueError('悬浮窗按钮选项无效')
        chosen = [b for b in FLOATING_BUTTON_IDS if b in data['buttons']]
        if not chosen:
            raise ValueError('请至少保留 1 个展示按钮；如需隐藏整个组件请关闭悬浮窗总开关')
        merged['buttons'] = chosen
    if 'orientation' in data:
        if data['orientation'] not in FLOATING_ORIENTATIONS:
            raise ValueError('悬浮窗排列方向无效')
        merged['orientation'] = data['orientation']
    if 'last_project_id' in data:
        merged['last_project_id'] = str(data['last_project_id'] or '').strip()[:120]
    core.put_setting('floating_widget', json.dumps(merged, ensure_ascii=False))
    return merged


def appearance_settings(data=None):
    """Only presentation preferences; stored in the existing local settings table."""
    if data is None:
        try:
            saved = json.loads(core.setting('appearance', '{}'))
        except (TypeError, ValueError):
            saved = {}
        if not isinstance(saved, dict):
            saved = {}
        return {key: saved.get(key, values[0]) if saved.get(key) in values else values[0]
                for key, values in APPEARANCE_OPTIONS.items()}
    if not isinstance(data, dict) or set(data) != set(APPEARANCE_OPTIONS):
        raise ValueError('外观设置字段不完整')
    if any(data[key] not in values for key, values in APPEARANCE_OPTIONS.items()):
        raise ValueError('外观设置选项无效')
    core.put_setting('appearance', json.dumps(data, ensure_ascii=False))
    return data


def run_scheduled():
    """Do one catch-up pass, then check for nightly work while the server runs."""
    while True:
        try:
            daily_organization.scheduled_once()
        except Exception:
            pass
        time.sleep(60)


def desktop_busy():
    jobs = core.one("SELECT 1 FROM ai_archive_jobs WHERE status IN ('排队中','运行中','取消中') LIMIT 1")
    jobs = jobs or core.one("SELECT 1 FROM dossier_jobs WHERE status='整理中' LIMIT 1")
    jobs = jobs or core.one("SELECT 1 FROM report_jobs WHERE status IN ('排队中','运行中','取消中') LIMIT 1")
    return bool(jobs) or daily_organization.RUN_LOCK.locked() or dog_assistant.busy()


def run_dog_assistant():
    while True:
        try:
            dog_assistant.tick()
        except Exception:
            print("Dog Assistant 后台暂时无法处理任务，将在下次循环重试")
        time.sleep(4)


class Handler(BaseHTTPRequestHandler):
    server_version = "PersonalWorkbench/2.0"

    def log_message(self, fmt, *args):
        try:
            with (core.DATA / "server.log").open("a", encoding="utf-8") as log:
                message = re.sub(r'([?&]token=)[^ &\"]+', r'\1[redacted]', fmt % args)
                log.write(f"{core.now()} {message}\n")
        except OSError:
            pass

    def send_data(self, value, status=200, content_type="application/json; charset=utf-8", extra=None):
        if isinstance(value, (dict, list)):
            payload = json.dumps(value, ensure_ascii=False, default=str).encode("utf-8")
        elif isinstance(value, str):
            payload = value.encode("utf-8")
        else:
            payload = value
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if not extra or "Content-Security-Policy" not in extra:
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-src 'self' blob:; object-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'")
        if extra:
            for key, item in extra.items():
                if item is not None:
                    self.send_header(key, item)
        self.end_headers()
        self.wfile.write(payload)

    def error(self, exc):
        status = 404 if isinstance(exc, FileNotFoundError) else 400 if isinstance(exc, ValueError) else 500
        message = str(exc) if status != 500 else "操作未完成，请检查本地文件与服务状态"
        self.log_message("error %s %s", type(exc).__name__, str(exc)[:200])
        self.send_data({"error": message}, status)

    def get_query(self):
        parsed = urllib.parse.urlsplit(self.path)
        query = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query, keep_blank_values=True).items()}
        return parsed.path, query

    def read_body(self, max_bytes=25 * 1024 * 1024):
        size = int(self.headers.get("Content-Length", "0"))
        if size > max_bytes or size < 0:
            raise ValueError("文件超过本次操作允许大小")
        return self.rfile.read(size)

    def read_json(self):
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            raise ValueError("请求格式不正确")
        return json.loads(self.read_body().decode("utf-8"))

    def authorized(self):
        host = self.headers.get("Host", "")
        if host not in (f"{HOST}:{PORT}", f"localhost:{PORT}"):
            self.send_data({"error": "无效的访问地址"}, 403)
            return False
        if self.command in ("POST", "PATCH", "DELETE"):
            origin = self.headers.get("Origin", "")
            if origin and origin not in (f"http://{HOST}:{PORT}", f"http://localhost:{PORT}"):
                self.send_data({"error": "请求来源不可信"}, 403)
                return False
            if self.headers.get("X-Workbench-Token") != TOKEN:
                self.send_data({"error": "会话已失效，请刷新工作台"}, 403)
                return False
        return True

    def do_GET(self):
        if not self.authorized():
            return
        path, query = self.get_query()
        try:
            if path.startswith('/api/dog-assistant') and self.headers.get("X-Workbench-Token") != TOKEN:
                return self.send_data({"error": "会话已失效，请刷新工作台"}, 403)
            if path in ("/", "/floating"):
                template = "index.html" if path == "/" else "floating.html"
                page = (STATIC / template).read_text(encoding="utf-8").replace("__SESSION_TOKEN__", TOKEN).replace("__PRODUCT_VERSION__", app_version.VERSION)
                page = page.replace('__APPEARANCE__', html.escape(json.dumps(appearance_settings()), quote=True))
                return self.send_data(page, content_type="text/html; charset=utf-8")
            if path == '/mist.svg':
                return self.send_data((STATIC/'mist.svg').read_bytes(), content_type='image/svg+xml')
            if path in ('/app-icon.png', '/dog-assistant.png', '/puppy-welcome.png'):
                return self.send_data((STATIC/path[1:]).read_bytes(),content_type='image/png')
            if path in ('/dog-assistant.js','/puppy.js','/reminder-actions.js','/home-guide.js'):
                return self.send_data((STATIC/path[1:]).read_bytes(),content_type='text/javascript; charset=utf-8')
            if path == '/api/dog-assistant':
                return self.send_data(dog_assistant.list_state())
            if path == '/api/dog-assistant/export':
                fmt = query.get('format', 'md')
                value, mime = dog_assistant.export(query.get('id', ''), fmt)
                name = urllib.parse.quote('Puppy-Assistant-秘书成果.' + fmt)
                return self.send_data(value, content_type=mime, extra={'Content-Disposition': "attachment; filename*=UTF-8''" + name})
            if re.fullmatch(r'/floating-pet/(real-(?:sit|sad|lie|happy|walk|run|curious|down|turn|play|sleep|stretch|yawn|lick)|sit|think|lie|walk|run|play|ring|icon-bone|icon-ball|icon-treat)\.png', path):
                return self.send_data((STATIC / path[1:]).read_bytes(), content_type='image/png')
            if path == '/floating-pet/manifest.json':
                return self.send_data((STATIC / path[1:]).read_bytes(), content_type='application/json; charset=utf-8')
            if path in ("/app.js", "/v2.js", "/v22.js", "/v23.js", "/report-jobs.js", "/v25.js", "/appearance.js", "/pearl.js", "/workspace.js", "/notes.js", "/git-workspace.js", "/note-markdown.js", "/note-preview-editor.js", "/task-reminders.js", "/agent-settings.js", "/app-updater.js", "/companion.js", "/portrait.js", "/floating-settings.js", "/floating.js", "/floating.css", "/gsap.min.js", "/style.css", "/writing.js"):
                mime = "text/javascript; charset=utf-8" if path.endswith(".js") else "text/css; charset=utf-8"
                return self.send_data((STATIC / path[1:]).read_bytes(), content_type=mime)
            if re.fullmatch(r'/note-vendor/[a-z-]+\.js', path):
                return self.send_data((STATIC / path[1:]).read_bytes(), content_type="text/javascript; charset=utf-8")
            if path == "/api/health":
                return self.send_data({"app": "personal-workbench", "version": 2, "product_version":app_version.VERSION, "schema_version":app_version.SCHEMA_VERSION, "revision": app_version.REVISION, "installation": str(core.HERE), "data_dir": str(core.DATA)})
            if path == '/api/appearance':
                return self.send_data(appearance_settings())
            if path == '/api/floating-widget':
                import companion
                import portrait
                return self.send_data({
                    'portrait': portrait.active(), 'partners': portrait.choices(),
                    'companion':companion.desktop(),
                    'settings': floating_widget_settings(),
                    'appearance': appearance_settings(),
                    'projects': core.rows("SELECT id,name,local_only FROM projects WHERE deleted_at IS NULL ORDER BY name"),
                    'active_model': core.setting('active_model'),
                    'models': core.model_list(),
                    'today': core.today(),
                })
            if path == '/api/notes/pdf':
                if not secrets.compare_digest(query.get('token', '').encode('utf-8'), TOKEN.encode('ascii')):
                    return self.send_data({'error': '会话已失效，请刷新工作台'}, 403)
                body, mime = notes.raw_pdf(query)
                return self.send_data(body, content_type=mime, extra={
                    'Content-Disposition': 'inline',
                    'Content-Security-Policy': None,
                })
            if path == '/api/notes/image':
                if not secrets.compare_digest(query.get('token', '').encode('utf-8'), TOKEN.encode('ascii')):
                    return self.send_data({'error': '会话已失效，请刷新工作台'}, 403)
                with notes.LOCK:
                    body, mime = notes.image(query)
                extra = None
                if mime == 'image/svg+xml':
                    extra = {'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"}
                return self.send_data(body, content_type=mime, extra=extra)
            if path == '/api/requirements':
                return self.send_data(project_requirements.list_items(query))
            if path in ('/api/requirements/export', '/api/requirements/template', '/api/requirements/errors'):
                if path.endswith('/errors'):
                    body, name = project_requirements.error_workbook(query.get('project_id',''), query.get('token',''))
                else:
                    body, name = project_requirements.export(query, template=path.endswith('/template'))
                return self.send_data(body, content_type=project_requirements.XLSX_MIME,
                                      extra={'Content-Disposition': "attachment; filename*=UTF-8''" + urllib.parse.quote(name)})
            if path == '/api/desktop/busy':
                return self.send_data({"busy": desktop_busy() or app_updater.is_busy()})
            if path == '/api/update/status':
                return self.send_data(app_updater.public_status())
            if path == '/api/update/install-plan':
                return self.send_data(app_updater.install_plan())
            if path == '/api/report-jobs':
                return self.send_data(report_generation.list_jobs())
            if path == '/api/report-jobs/status':
                return self.send_data(report_generation.get_job(query.get('id','')))
            if path == '/api/reports/list':
                return self.send_data({'reports':core.rows('SELECT * FROM reports ORDER BY created_at DESC,rowid DESC')})
            if path == "/api/organization":
                return self.send_data(daily_organization.list_runs(query))
            if path == "/api/organization/run":
                return self.send_data(daily_organization.get_run(query.get("id", "")))
            if path == "/api/bootstrap":
                result = {"today": core.today(), "week_start": core.week_start(),
                          "removed_projects":core.rows('SELECT id,name FROM projects WHERE deleted_at IS NOT NULL'),
                          "projects": core.rows("SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY name"),
                          "goals": core.rows("SELECT * FROM goals ORDER BY week_start DESC,created_at DESC"),
                          "tasks": core.rows("""SELECT id,title,details,details_html,project_id,goal_id,important,urgent,
                                              status,planned_date,due_date,followup_date,is_interrupt,created_at,completed_at
                                              FROM tasks ORDER BY updated_at DESC"""),
                          "carryover": core.carryover_state(),
                          "task_reminder_schedule": core.task_reminder_settings(),
                          "logs": core.rows("SELECT * FROM logs ORDER BY event_date DESC,created_at DESC LIMIT 200"),
                          "project_items": core.rows("SELECT * FROM project_items ORDER BY updated_at DESC"),
                          "reports": core.rows("SELECT * FROM reports ORDER BY created_at DESC,rowid DESC"),
                          "models": core.model_list(),
                          "active_model": core.setting("active_model"),
                          "archive_hour": core.setting("archive_hour", "21"),
                          "auto_organize": daily_organization.settings(),
                          "portable_mode": core.PORTABLE_MODE, "data_dir": str(core.DATA),
                          "subtasks":core.rows('SELECT * FROM subtasks ORDER BY created_at,id'),
                          "scratch_notes":notes.home_notes(),
                          "scratch_pending":notes.migration_pending(),
                          "product_version":app_version.VERSION,
                          "guide_seen":core.setting("home_guide_version")==app_version.VERSION,
                          "mcp_access": mcp_tools.settings(), "desktop_startup": desktop_startup.settings(),
                          "floating_widget": floating_widget_settings(),
                          "app_update": app_updater.public_status()}
                return self.send_data(result)
            if path == '/api/templates':
                return self.send_data(v22_services.templates(query.get('project_id') or None))
            if path == '/api/reports/preview':
                return self.send_data(v22_services.report_preview(query.get('kind'),query.get('start'),query.get('end')))
            if path == '/api/reports/sources':
                return self.send_data(v22_services.report_sources(query.get('id','')))
            if path == '/api/dossier/generate-preview':
                return self.send_data(v22_services.dossier_preview(query.get('project_id','')))
            if path == '/api/dossier':
                return self.send_data(project_dossier.read(query.get('project_id','')))
            if path == '/api/dossier/job':
                return self.send_data(project_dossier.status(query.get('id','')))
            if path == "/api/logs/month":
                month = query.get("month", core.today()[:7])
                project_id = query.get("project_id", "")
                return self.send_data({"month": month, "logs": core.month_logs(month, project_id),
                                       "tasks": core.month_task_activity(month, project_id)})
            if path == "/api/logs/export":
                start, end = query.get('start'), query.get('end')
                if not start or not end:raise ValueError('请明确选择导出的开始日期与结束日期')
                body = core.range_logs_markdown(start, end, query.get("project_id", ""))
                name = f"工作日志-{start}-至-{end}.md"
                return self.send_data(body, content_type="text/markdown; charset=utf-8",
                                      extra={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}"})
            if path == "/api/files":
                return self.send_data(core.file_tree(query.get("project_id", ""), query.get("dir", "")))
            if path == "/api/file":
                return self.send_data(core.read_file(query.get("project_id", ""), query.get("path", "")))
            if path == "/api/archives":
                project = core.one("SELECT * FROM projects WHERE id=?", (query.get("project_id", ""),))
                if not project:
                    raise FileNotFoundError("项目不存在")
                archive = Path(project["root"]) / core.ARCHIVE_DIR
                main = archive / "项目档案.md"
                manual = archive / "人工补充.md"
                index = archive / "文件索引.md"
                return self.send_data({"body": main.read_text(encoding="utf-8") if main.exists() else "",
                                       "manual": manual.read_text(encoding="utf-8") if manual.exists() else "",
                                       "status": project["archive_status"], "updated_at": project["last_archive_at"],
                                       "has_index": index.is_file()})
            if path == "/api/archive/ai/index":
                project = core.one("SELECT * FROM projects WHERE id=?", (query.get("project_id", ""),))
                if not project:
                    raise FileNotFoundError("项目不存在")
                index = Path(project["root"]) / core.ARCHIVE_DIR / "文件索引.md"
                if not index.is_file():
                    raise FileNotFoundError("尚未生成文件索引")
                name = f"{project['name']}-文件索引.md"
                return self.send_data(index.read_bytes(), content_type="text/markdown; charset=utf-8",
                                      extra={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}"})
            if path == "/api/archive/ai/preview":
                return self.send_data(ai_archive.preview(query.get("project_id", ""), query.get("mode", "")))
            if path == "/api/archive/ai/status":
                pid = query.get("project_id", "")
                if not core.one("SELECT id FROM projects WHERE id=?", (pid,)):
                    raise FileNotFoundError("项目不存在")
                return self.send_data({"job": ai_archive.latest_job(pid)})
            if path == "/api/ollama/models":
                return self.send_data({"models": core.available_ollama()})
            if path.startswith("/api/report-export/"):
                rid = path.rsplit("/", 1)[1]
                report = core.one("SELECT * FROM reports WHERE id=?", (rid,))
                if not report:
                    raise FileNotFoundError("报告不存在")
                name = f"{report['kind']}-{report['period_start']}.md"
                return self.send_data(report["body"], content_type="text/markdown; charset=utf-8",
                                      extra={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}"})
            if path.startswith("/api/report-export-docx/"):
                rid = path.rsplit("/", 1)[1]
                report = core.one("SELECT * FROM reports WHERE id=?", (rid,))
                if not report:
                    raise FileNotFoundError("报告不存在")
                name = f"{report['kind']}-{report['period_start']}.docx"
                return self.send_data(core.report_docx(report), content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                      extra={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}"})
            raise FileNotFoundError("页面不存在")
        except Exception as exc:
            self.error(exc)

    def do_POST(self):
        if self.path == '/api/mcp/invoke':
            self.invoke_mcp()
        else:
            self.mutate()

    def invoke_mcp(self):
        # The connector gets a dedicated local credential with access to this route only.
        token = self.headers.get('X-WorkNotes-MCP', '')
        if (self.headers.get('Host') != f'{HOST}:{PORT}' or self.headers.get('Origin') is not None
                or self.headers.get('Sec-Fetch-Site') is not None or not token.isascii()
                or not secrets.compare_digest(token, MCP_TOKEN)):
            return self.send_data({'error': 'Puppy Assistant MCP 连接校验失败，请重新连接'}, 403)
        try:
            if self.headers.get_content_type() != 'application/json':
                raise ValueError('MCP 请求格式无效')
            result = mcp_tools.invoke(json.loads(self.read_body(256 * 1024).decode('utf-8')))
            self.send_data(result)
        except PermissionError as exc:
            self.send_data({'error': str(exc)}, 403)
        except (ValueError, FileNotFoundError) as exc:
            self.send_data({'error': str(exc)}, 400)
        except Exception as exc:
            self.error(exc)

    def do_PATCH(self):
        self.mutate()

    def do_DELETE(self):
        self.mutate()

    def mutate(self):
        if not self.authorized():
            return
        path, query = self.get_query()
        try:
            if path == '/api/requirements/preview' and self.command == 'POST':
                mapping = json.loads(query['mapping']) if 'mapping' in query else None
                return self.send_data(project_requirements.preview(query.get('project_id',''), query.get('name',''), self.read_body(10*1024*1024), mapping,query.get('month')))
            if path == "/api/folders/list":
                data = self.read_json()
                return self.send_data(core.browse_folders(str(data.get("path") or "")))
            if path == "/api/file/upload":
                pid = query.get("project_id", "")
                rel = query.get("path", "")
                return self.send_data(core.save_file(pid, rel, self.read_body(), overwrite=False))
            if path == '/api/dossier/upload':
                project_dossier.project(query.get('project_id',''))
                return self.send_data(project_dossier.extract_upload(query.get('name',''),self.read_body()))
            data = self.read_json() if self.command != "DELETE" else {}
            if self.command == "POST" and path == "/api/git":
                import git_workspace
                return self.send_data(git_workspace.dispatch(data))
            if self.command == "POST" and path == "/api/writing":
                import writing
                try:
                    return self.send_data(writing.dispatch(data))
                except writing.Conflict as exc:
                    return self.send_data({"error": str(exc)}, 409)
            if self.command == "POST" and path == "/api/dog-assistant/setup":
                return self.send_data(dog_assistant.agent_setup(data))
            if self.command == "POST" and path == "/api/dog-assistant/login-agent":
                return self.send_data(dog_assistant.agent_setup({"agent":data.get("agent"),"step":"login"}))
            if self.command == "POST" and path == "/api/dog-assistant/probe":
                return self.send_data(dog_assistant.probe_agent(data))
            if self.command == "POST" and path == "/api/portrait":
                import portrait
                return self.send_data(portrait.dispatch(data))
            if self.command == "POST" and path == "/api/companion":
                import companion
                return self.send_data(companion.dispatch(data))
            if self.command == "POST" and path == "/api/dog-assistant/puppy":
                import puppy
                try:
                    return self.send_data(puppy.dispatch(data))
                except puppy.ChatUnavailable as exc:
                    return self.send_data({"error":str(exc),"code":"chat_unavailable"},502)
            if self.command == "POST" and path == "/api/dog-assistant/check":
                return self.send_data(dog_assistant.check_tools())
            if self.command == "POST" and path == "/api/dog-assistant/settings":
                return self.send_data(dog_assistant.save_settings(data))
            if self.command == "POST" and path == "/api/dog-assistant/action":
                return self.send_data(dog_assistant.action(data))
            if path == '/api/notes/search' and self.command == 'POST':
                words = notes.search_words(data)
                self.send_response(200)
                self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Connection', 'close')
                self.end_headers()
                self.close_connection = True
                try:
                    for batch in notes.search_files(words, bool(data.get('show_hidden'))):
                        self.wfile.write((json.dumps(batch, ensure_ascii=False) + '\n').encode('utf-8'))
                except (ConnectionError, OSError):
                    pass
                return
            if path == '/api/report-word' and self.command == 'POST':
                report = core.one('SELECT * FROM reports WHERE id=?', (data['id'],))
                if not report:
                    raise FileNotFoundError('报告不存在')
                directory = notes.verify_path(core.DATA / 'exports')
                directory.mkdir(exist_ok=True)
                prefix = ('月报' if report['kind'] == '月报' else '周报') + '-' + date.fromisoformat(report['period_start']).isoformat()
                if 'open' in data:
                    token = data['open']
                    if not isinstance(token, str) or not re.fullmatch(r'[0-9a-f]{32}', token):
                        raise ValueError('无效的导出文件')
                    target = notes.at(directory, f'{prefix}-{token}.docx')
                    if not target.is_file():
                        raise FileNotFoundError('导出文件已移动，请重新生成')
                    if os.name == 'nt':
                        os.startfile(str(target))
                    elif core.sys.platform == 'darwin':
                        from macos_services import open_file
                        open_file(target)
                    else:
                        raise ValueError('请从导出目录打开文件')
                    return self.send_data({'opened': True})
                token = core.uid()
                target = notes.at(directory, f'{prefix}-{token}.docx')
                notes.atomic_write(target, core.report_docx(report))
                return self.send_data({'token': token, 'path': str(target)})
            if path == '/api/notes/export-word' and self.command == 'POST':
                from note_export import word_export
                body, name = word_export(data)
                return self.send_data(body, content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                      extra={"Content-Disposition": "attachment; filename*=UTF-8''" + urllib.parse.quote(name)})
            if path.startswith('/api/notes/') and self.command == 'POST':
                return self.send_data(notes.dispatch(path.rsplit('/', 1)[-1], data))
            if path == '/api/home-guide' and self.command == 'POST':
                if data.get("version")!=app_version.VERSION:
                    raise ValueError("版本已更新，请重新打开工作台")
                core.put_setting("home_guide_version",app_version.VERSION)
                return self.send_data({"ok":True})
            if path == '/api/task-reminders/close' and self.command == 'POST':
                return self.send_data(core.close_date_reminder(data))
            if path == '/api/task-reminders/status' and self.command == 'POST':
                return self.send_data(core.task_reminder_state())
            if path == '/api/task-reminders/settings' and self.command == 'POST':
                return self.send_data(core.task_reminder_settings(data))
            if path == '/api/task-reminders/ack' and self.command == 'POST':
                return self.send_data(core.acknowledge_task_reminder(data))
            if path == '/api/task-reminders/ack-deadlines' and self.command == 'POST':
                return self.send_data(core.acknowledge_deadlines(data))
            if path == '/api/task-reminders/ack-followups' and self.command == 'POST':
                return self.send_data(core.acknowledge_followups(data))
            if path == '/api/reports/start' and self.command == 'POST':
                return self.send_data(report_generation.start_report(data))
            if path == '/api/reports/manual' and self.command == 'POST':
                return self.send_data(report_generation.save_manual_report(data))
            if path == '/api/report-jobs/cancel' and self.command == 'POST':
                return self.send_data(report_generation.cancel_job(data))
            if path == '/api/requirements' and self.command == 'POST':
                return self.send_data(project_requirements.save(data))
            if path == '/api/requirements/delete' and self.command == 'POST':
                return self.send_data(project_requirements.remove_or_restore(data))
            if path == '/api/requirements/restore' and self.command == 'POST':
                return self.send_data(project_requirements.remove_or_restore(data, restore=True))
            if path == '/api/requirements/commit' and self.command == 'POST':
                return self.send_data(project_requirements.commit(data))
            if path == '/api/requirements/ai' and self.command == 'POST':
                return self.send_data(project_requirements.create_with_ai(data))
            if path == '/api/requirements/carryover' and self.command == 'POST':
                return self.send_data(project_requirements.carryover(data))
            if path == '/api/subtasks' and self.command=='POST':
                return self.send_data(workbench_v2.subtask(data))
            if path.startswith('/api/subtasks/') and self.command=='PATCH':
                return self.send_data(workbench_v2.subtask(data,path.rsplit('/',1)[-1]))
            if path.startswith('/api/subtasks/') and self.command=='DELETE':
                return self.send_data(workbench_v2.delete_subtask(path.rsplit('/',1)[-1]))
            if path.startswith('/api/models/') and self.command=='DELETE':
                return self.send_data(workbench_v2.delete_model(path.rsplit('/',1)[-1]))
            if path.startswith('/api/projects/') and self.command=='DELETE':
                return self.send_data(core.delete_project(path.rsplit('/',1)[-1]))
            if path == '/api/templates':
                return self.send_data(v22_services.save_template(data))
            if path == '/api/dossier/save':
                return self.send_data(project_dossier.save(data['project_id'],data['body'],data['expected_digest']))
            if path == '/api/dossier/delete':
                return self.send_data(v22_services.delete_dossier(data['project_id'],data['expected_digest']))
            if path == '/api/dossier/restore':
                return self.send_data(v22_services.restore_dossier(data['project_id'],data['expected_digest']))
            if path == '/api/dossier/generate':
                return self.send_data(v22_services.start_dossier(data['project_id'],data['expected_digest']))
            if path == '/api/dossier/section':
                return self.send_data(project_dossier.save_section(data['project_id'],data['index'],data['body'],data['expected_digest']))
            if path == '/api/dossier/start':
                return self.send_data(project_dossier.start(data['project_id'],data['kind'],data['text']))
            if path == "/api/projects" and self.command == "POST":
                return self.send_data(core.create_project(data))
            if path.startswith("/api/projects/") and self.command == "PATCH":
                return self.send_data(core.update_project(path.rsplit("/", 1)[1], data))
            if path == "/api/goals" and self.command == "POST":
                return self.send_data(core.create_goal(data))
            if path.startswith("/api/goals/") and self.command == "PATCH":
                return self.send_data(core.update_goal(path.rsplit("/", 1)[1], data))
            if path == "/api/tasks" and self.command == "POST":
                return self.send_data(core.create_task(data))
            if path == "/api/tasks/carryover" and self.command == "POST":
                return self.send_data(core.confirm_carryover(data))
            if path.startswith("/api/tasks/") and self.command == "PATCH":
                return self.send_data(core.update_task(path.rsplit("/", 1)[1], data))
            if path.startswith("/api/tasks/") and self.command == "DELETE":
                options = self.read_json() if int(self.headers.get('Content-Length', '0')) else {}
                if not isinstance(options, dict):
                    raise ValueError('删除请求格式不正确')
                try:
                    result = core.delete_task(path.rsplit('/', 1)[1], expected_subtask_ids=options.get('expected_subtask_ids'))
                except core.TaskDeleteConflict as conflict:
                    return self.send_data({'error': str(conflict), 'subtask_ids': conflict.subtask_ids}, 409)
                return self.send_data(result)
            if path == "/api/logs" and self.command == "POST":
                return self.send_data(core.create_log(data))
            if path.startswith("/api/logs/") and self.command == "PATCH":
                return self.send_data(core.update_log(path.rsplit("/", 1)[1], data))
            if path == "/api/project-items" and self.command == "POST":
                return self.send_data(core.create_project_item(data))
            if path.startswith("/api/project-items/") and self.command == "PATCH":
                return self.send_data(core.update_project_item(path.rsplit("/", 1)[1], data))
            if path == "/api/file/save":
                return self.send_data(core.save_file(data["project_id"], data["path"], data["body"].encode("utf-8"), expected_ns=data.get("expected_ns")))
            if path == "/api/file/new":
                return self.send_data(core.create_document(data["project_id"], data["path"]))
            if path == "/api/file/mkdir":
                return self.send_data(core.create_folder(data["project_id"], data["path"]))
            if path == "/api/file/rename":
                return self.send_data(core.rename_file(data["project_id"], data["old"], data["new"]))
            if path == "/api/file/delete":
                return self.send_data(core.delete_file(data["project_id"], data["path"]))
            if path == "/api/file/open":
                return self.send_data(core.open_native(data["project_id"], data["path"]))
            if path == "/api/scan":
                return self.send_data(core.scan_project(data["project_id"]))
            if path == "/api/archive/run":
                return self.send_data(core.update_archive(data["project_id"], force=bool(data.get("force"))))
            if path == "/api/archive/ai/start":
                return self.send_data(ai_archive.start(data["project_id"], data["mode"]))
            if path == "/api/archive/ai/cancel":
                return self.send_data(ai_archive.cancel(data["project_id"]))
            if path == "/api/archive/manual":
                project = core.one("SELECT * FROM projects WHERE id=?", (data["project_id"],))
                if not project:
                    raise FileNotFoundError("项目不存在")
                target = Path(project["root"]) / core.ARCHIVE_DIR / "人工补充.md"
                core.atomic_write(target, str(data.get("body") or "").encode("utf-8"))
                return self.send_data({"saved": True})
            if path == "/api/reports":
                return self.send_data(core.generate_report(data["kind"], period_start=data.get("start"), period_end=data.get("end"), use_ai=data.get("use_ai", True)))
            if path.startswith("/api/reports/") and self.command == "PATCH":
                rid = path.rsplit("/", 1)[1]
                with core.db() as con:
                    con.execute("UPDATE reports SET body=? WHERE id=?", (str(data.get("body") or ""), rid))
                return self.send_data(core.one("SELECT * FROM reports WHERE id=?", (rid,)))
            if path == "/api/models":
                return self.send_data(core.create_profile(data))
            if path == "/api/models/activate":
                if data.get("id") and not core.one("SELECT id FROM model_profiles WHERE id=?", (data["id"],)):
                    raise ValueError("模型配置不存在")
                core.put_setting("active_model", data.get("id") or "")
                return self.send_data({"active_model": core.setting("active_model")})
            if path == "/api/models/test":
                profile = core.one("SELECT * FROM model_profiles WHERE id=?", (data.get("id"),))
                if not profile:
                    raise FileNotFoundError("模型配置不存在")
                answer = core.call_model(profile, "请仅回复：连接成功")
                return self.send_data({"answer": answer[:200]})
            if path == "/api/organization/settings" and self.command == "POST":
                return self.send_data(daily_organization.save_settings(data))
            if path == "/api/organization/run" and self.command == "POST":
                return self.send_data(daily_organization.run())
            if path == '/api/appearance' and self.command == 'POST':
                return self.send_data(appearance_settings(data))
            if path == '/api/floating-widget' and self.command == 'POST':
                return self.send_data(floating_widget_settings(data))
            if path == '/api/mcp/settings' and self.command == 'POST':
                return self.send_data(mcp_tools.settings(data))
            if path == '/api/mcp/config' and self.command == 'POST':
                return self.send_data(mcp_tools.client_config())
            if path == '/api/desktop/startup' and self.command == 'POST':
                return self.send_data(desktop_startup.settings(data))
            if path == '/api/update/check' and self.command == 'POST':
                return self.send_data(app_updater.check_for_updates(force=bool(data.get('force'))))
            if path == '/api/update/download' and self.command == 'POST':
                return self.send_data(app_updater.start_download())
            if path == '/api/update/cancel' and self.command == 'POST':
                return self.send_data(app_updater.cancel_download())
            if path == '/api/update/skip' and self.command == 'POST':
                return self.send_data(app_updater.skip_version(data.get('version', '')))
            if path == '/api/update/settings' and self.command == 'POST':
                return self.send_data(app_updater.save_settings(data))
            if path == "/api/settings":
                hour = int(data.get("archive_hour"))
                if hour < 0 or hour > 23:
                    raise ValueError("晚间更新时间应在 0 至 23 点")
                core.put_setting("archive_hour", str(hour))
                return self.send_data({"archive_hour": str(hour)})
            if path == "/api/backup":
                return self.send_data(core.backup_data())
            if path == "/api/shutdown":
                self.send_data({"stopping": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            raise FileNotFoundError("接口不存在")
        except Exception as exc:
            self.error(exc)


def create_server():
    global PORT
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    try:
        core.init_db()
        report_generation.recover_jobs()
        dog_assistant.recover()
        notes.recover()
    except BaseException:
        server.server_close()
        raise
    PORT = server.server_port
    return server


def serve(server):
    try:
        mcp_tools.publish_endpoint(server.server_port, MCP_TOKEN)
    except OSError as exc:
        print(f'无法发布 Puppy Assistant MCP 连接：{exc}')
    desktop_startup.initialize()
    if os.environ.get('PERSONAL_WORKBENCH_DISABLE_SCHEDULER') != '1':
        threading.Thread(target=run_scheduled, daemon=True).start()
        threading.Thread(target=run_dog_assistant, daemon=True).start()
    try:
        server.serve_forever()
    finally:
        server.server_close()
        mcp_tools.clear_endpoint(MCP_TOKEN)


def main():
    serve(create_server())


if __name__ == "__main__":
    main()
