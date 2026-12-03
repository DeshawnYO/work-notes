"""Build a clean offline Windows installer without copying private data/projects."""
from pathlib import Path
import hashlib,json,shutil,subprocess,sys,re
from datetime import datetime
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
import build_portable
import app_version

def main():
    output=ROOT/'releases/windows'/app_version.VERSION
    package=output/('工作笔记-安装包-'+app_version.VERSION+'-Windows-x64.exe')
    if package.exists(): raise RuntimeError('此版本安装包已存在，请增加版本号，不能覆盖：'+str(package))
    stage=ROOT/('build/windows-app-'+app_version.VERSION+'-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
    stage.mkdir(parents=True,exist_ok=False)
    backend=stage/'backend';backend.mkdir(exist_ok=True)
    for name in ('core.py','server.py','ai_archive.py','project_dossier.py','desktop_backend.py','data_storage.py','app_version.py','v2_data.py','richtext.py','notes.py','note_export.py','office_preview.py','workbench_v2.py','v22_services.py','default_templates.py','project_requirements.py','report_generation.py','daily_organization.py','mcp_bridge.py','mcp_tools.py','desktop_startup.py','app_updater.py'):
        shutil.copy2(ROOT/name,backend/name)
    static = backend / 'static'
    static.mkdir()
    for name in ('index.html', 'floating.html', 'app-icon.png', 'style.css', 'floating.css', 'app.js', 'v2.js', 'v22.js',
                 'v23.js', 'v25.js', 'report-jobs.js', 'appearance.js', 'pearl.js',
                 'workspace.js', 'notes.js', 'note-markdown.js', 'task-reminders.js', 'agent-settings.js', 'app-updater.js', 'floating-settings.js', 'floating.js', 'gsap.min.js'):
        shutil.copy2(ROOT / 'static' / name, static / name)
    shutil.copytree(ROOT / 'static/note-vendor', static / 'note-vendor')
    shutil.copytree(ROOT / 'vendor', backend / 'vendor',
                    ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
    (backend/'installed.marker').write_text('Work Notes installed application. Data lives outside this directory.\n',encoding='utf-8')
    versions=build_portable.copy_runtime(backend/'runtime')
    shutil.copy2(ROOT/'assets/brand/work-notes.ico', stage/'work-notes.ico')
    # A content-addressed shortcut icon avoids stale Shell images across upgrades.
    brand_icon_name='work-notes-'+hashlib.sha256((stage/'work-notes.ico').read_bytes()).hexdigest()[:16]+'.ico'
    shutil.copy2(stage/'work-notes.ico',stage/brand_icon_name)
    tools=ROOT/'build/tools/webview2'
    for name in ('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'):
        shutil.copy2(tools/name,stage/name)
    compiler=Path(r'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe')
    generated=stage/'WorkNotes.generated.cs'
    source=(ROOT/'packaging/windows/WorkNotes.cs').read_text(encoding='utf-8-sig')
    source=source.replace('__PRODUCT_VERSION__',app_version.VERSION)
    source=re.sub(r'(Assembly(?:File)?Version\(")[^"]+("\))',lambda m:m[1]+app_version.ASSEMBLY_VERSION+m[2],source)
    generated.write_text(source,encoding='utf-8-sig')
    subprocess.run([str(compiler),'/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
        '/win32icon:'+str(stage/'work-notes.ico'),'/out:'+str(stage/'工作笔记.exe'),
        '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.Net.Http.dll',
        '/r:'+str(stage/'Microsoft.Web.WebView2.Core.dll'),'/r:'+str(stage/'Microsoft.Web.WebView2.WinForms.dll'),
        str(generated)],check=True)
    generated.unlink()
    (stage/'工作笔记.exe.config').write_text('''<?xml version="1.0" encoding="utf-8"?><configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.6.2"/></startup></configuration>''',encoding='utf-8')
    notice=f"""工作笔记 {app_version.VERSION}

适用 Windows 10（1607 及以上）及 Windows 11 x64。
安装需 Microsoft Edge WebView2 Runtime。若此电脑尚未安装，请先通过 Microsoft 安装。
已有 WebView2 的电脑可离线安装工作笔记。

新增桌面全局液态玻璃悬浮组件（支持录入待办、随手记录与一句话需求，右键可关闭，后台「设置 → 桌面悬浮窗」可自由勾选展示按钮）。
随手记录支持离线预览 Word、Excel、PPT、PDF 文档内容，并提供「在WPS中打开」一键唤起本机 WPS Office。
首页「今日工作」右上角日期胶囊支持点击展开日历选择器，待判断事项支持直接勾选完成或恢复。
设置 → 外观设置提供三套可切换的液态玻璃风格（晴光浮岛 / 曜石棱镜 / 水墨琉璃），原有经典主题全部保留。

升级前先退出旧程序并备份数据库、外部笔记、录音和项目文件。
从旧版升级时，原首页随手记转为 Markdown，直接显示在随手记录的文件树中。
数据库备份不含外部目录和 Markdown 文件。卸载保留应用数据目录。
本安装包只包含程序和依赖。
"""
    (stage/'安装说明.txt').write_text(notice,encoding='utf-8-sig')
    for notice_name in ('LICENSE','NOTICE.md'):
        shutil.copy2(ROOT/notice_name,stage/notice_name)
    licenses=stage/'第三方许可';licenses.mkdir(exist_ok=True)
    for license_file in (ROOT/'static/licenses').glob('*'):
        if license_file.is_file():shutil.copy2(license_file,licenses/license_file.name)
    if (tools/'LICENSE.txt').exists():shutil.copy2(tools/'LICENSE.txt',licenses/'WebView2-SDK.txt')
    shutil.copy2(backend/'runtime/LICENSE.txt',licenses/'Python.txt')
    (licenses/'说明.txt').write_text('运行环境依赖的许可证和包元数据位于 backend/runtime/Lib/site-packages/*dist-info。WebView2 运行环境由用户从 Microsoft 获取，遵循其许可条款。\n',encoding='utf-8')
    # Fail closed if a future change accidentally adds private databases or project folders.
    for file in stage.rglob('*'):
        if file.suffix.lower() in ('.sqlite','.sqlite3','.db') or file.name in ('portable.marker','projects','data'):
            raise RuntimeError('发布目录含用户数据或项目：'+str(file.relative_to(stage)))
    manifest={str(file.relative_to(stage)).replace('\\','/'):{'size':file.stat().st_size,'sha256':hashlib.sha256(file.read_bytes()).hexdigest()}
              for file in sorted(stage.rglob('*')) if file.is_file()}
    output.mkdir(parents=True,exist_ok=True)
    (output/'程序文件清单.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    (output/'构建信息.json').write_text(json.dumps({'version':app_version.VERSION,'revision':app_version.REVISION,'schema_version':app_version.SCHEMA_VERSION,'stage':str(stage),'python':sys.version,'source_commit':None,'dependencies':versions},ensure_ascii=False,indent=2),encoding='utf-8')
    if '--stage-only' in sys.argv:
        print(json.dumps({'stage':str(stage),'installer_rebuilt':False},ensure_ascii=False));return
    with (output/'构建日志.txt').open('w',encoding='utf-8') as log:
        subprocess.run([str(ROOT/'build/tools/Inno/ISCC.exe'),'/DAppSource='+str(stage),'/DOutputPath='+str(output),
            '/DProductVersion='+app_version.VERSION,
            '/DBrandIconName='+brand_icon_name,
            str(ROOT/'packaging/windows/work-notes.iss')],check=True,stdout=log,stderr=subprocess.STDOUT)
    print(json.dumps({'stage':str(stage),'output':str(output),'private_data_included':False},ensure_ascii=False))

if __name__=='__main__':main()
