"""Build a clean offline Windows installer without copying private data/projects."""
from pathlib import Path
import hashlib,json,shutil,subprocess,sys,re
from datetime import datetime
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
import build_portable
import app_version
import installer_art

def main():
    output=ROOT/'releases/windows'/app_version.VERSION
    package=output/('Puppy-Assistant-安装包-'+app_version.VERSION+'-Windows-x64.exe')
    if package.exists(): raise RuntimeError('此版本安装包已存在，请增加版本号，不能覆盖：'+str(package))
    stage=ROOT/('build/windows-app-'+app_version.VERSION+'-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
    stage.mkdir(parents=True,exist_ok=False)
    backend=stage/'backend';backend.mkdir(exist_ok=True)
    wizard_art=stage.parent/(stage.name+'-wizard')
    wizard_art.mkdir()
    installer_art.render(ROOT, wizard_art)
    for name in ('core.py','server.py','ai_archive.py','project_dossier.py','desktop_backend.py','data_storage.py','app_version.py','v2_data.py','richtext.py','notes.py', 'git_workspace.py', 'writing.py','note_export.py','office_preview.py','workbench_v2.py','v22_services.py','default_templates.py','project_requirements.py','report_generation.py','daily_organization.py','mcp_bridge.py','mcp_tools.py','desktop_startup.py','app_updater.py','dog_assistant.py','dog_cli.py', 'agent_install.py', 'portrait.py', 'portrait_install.py', 'portrait_files.py', 'portrait_worker.py', 'portrait_rig.py', 'portrait_cloud.py', 'portrait_motion.py', 'puppy.py','companion.py'):
        shutil.copy2(ROOT/name,backend/name)
    static = backend / 'static'
    static.mkdir()
    for name in ('index.html', 'floating.html', 'app-icon.png', 'dog-assistant.png', 'mist.svg', 'puppy-welcome.png', 'dog-assistant.js', 'puppy.js', 'style.css', 'floating.css', 'app.js', 'v2.js', 'v22.js',
                 'v23.js', 'v25.js', 'report-jobs.js', 'appearance.js', 'pearl.js', 'reminder-actions.js', 'home-guide.js',
                 'workspace.js', 'notes.js', 'git-workspace.js', 'writing.js', 'note-markdown.js', 'note-preview-editor.js', 'task-reminders.js', 'agent-settings.js', 'app-updater.js', 'companion.js','portrait.js', 'floating-settings.js', 'floating.js', 'gsap.min.js'):
        shutil.copy2(ROOT / 'static' / name, static / name)
    shutil.copytree(ROOT / 'static/note-vendor', static / 'note-vendor')
    shutil.copytree(ROOT / 'static/floating-pet', static / 'floating-pet', ignore=shutil.ignore_patterns('puppy-*.png'))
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
        '/win32icon:'+str(stage/'work-notes.ico'),'/out:'+str(stage/'Puppy Assistant.exe'),
        '/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.Net.Http.dll',
        '/r:'+str(stage/'Microsoft.Web.WebView2.Core.dll'),'/r:'+str(stage/'Microsoft.Web.WebView2.WinForms.dll'),
        str(generated), str(ROOT/'packaging/windows/FloatingPetWindow.cs'),str(ROOT/'packaging/windows/Companion.cs')],check=True)
    generated.unlink()
    (stage/'Puppy Assistant.exe.config').write_text('''<?xml version="1.0" encoding="utf-8"?><configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.6.2"/></startup></configuration>''',encoding='utf-8')
    notice=f"""Puppy Assistant V{app_version.VERSION} · 安装前速览
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

【一、新版使用提示】
  • 文件管理 → Git 仓库可关联本机仓库或克隆 HTTPS、SSH 地址。需另装 Git，私有仓库使用本机凭据或 SSH。保存只写本机，推送前请核对目标分支。
  • 首页提醒按实际进展准备汇报提纲。在「工作习惯」用一句话设置时间和范围。开启「全部由 AI 自主决策」后，可自动安排跟进和核准草稿，资料外发仍需授权。
  • 在「设置 → Writing」选择文章文件夹并测试模型。随手记录可直接加入文章，新建文章时可让 AI 润色标题。
  • 删除文章需确认，确认后永久移除工作台内的作品和历史。默认保留外部 Markdown 文件。请另行备份文章目录和 assets。
  1. 到「设置 → Puppy Assistant → 我的伙伴」点击「创建伙伴」，选数字人或小狗。
  2. 电脑缺少模型时，点「一键安装」。程序会联网下载并自动检查，准备好后即可选照片。使用内置小狗无需下载。
  3. 请使用获授权的单人照。双肩和手清晰可见时可选「只在本机制作」。小狗请选露出前爪的全身照。
  4. 照片没拍全可选 Codex 或图片 API。允许选 1～10 张同一人的照片或一段 5～30 秒的视频。按批次确认后发送，每个动作分别请求，可能收费，失败不会自动重发。
  5. 请核对补画的五官和双手，再选动作，批量生成并保存 GIF。伙伴详情可导出 ZIP。点「换到桌面」即可使用。以后可在「管理动作」中调整。
  6. 在「模型与连接」选默认模型。Qoder 和 Antigravity 先用色块测试出图，点击即执行，可能消耗额度。选定助手后只调用该助手，失败保留已完成的素材。
  7. 每天主动聊天次数不限。在「我的伙伴」调整聊天频率或查看、编辑记忆。在「工作与提醒」设置聊天时段。联网时仍可能消耗服务商额度。
  8. 清理模型后仍可使用已生成的伙伴。备份请保留整个数据目录，包括 portraits 文件夹。

【二、本机隐私与数据保障】
  • 你的数据库、Markdown 笔记与项目文件均独立存放在你指定的本机目录。
  • 云端密钥通过 Windows DPAPI 本机加密；桌面陪伴外发默认关闭，单独授权后按保存范围使用。
  • 本安装包仅包含程序与离线运行环境，不包含、不改写也不清空任何个人数据。

【三、运行环境与无损升级】
  • 适用系统：Windows 10（1607 及以上）与 Windows 11 x64（需系统具备 Microsoft Edge WebView2 Runtime）。
  • 从旧版「工作笔记」覆盖升级时，会自动沿用原有数据目录并更新快捷方式为 Puppy Assistant；升级前仍建议按习惯备份重要工作文件。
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
        if file.suffix.lower() in ('.onnx','.safetensors','.pt','.pth','.whl','.ckpt','.pt2') or file.name in ('torch','onnxruntime','portraits','bodypose.zip','petpose.zip'):
            raise RuntimeError('安装包不应包含按需下载的伙伴模型或运行组件：'+str(file.relative_to(stage)))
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
            '/DWizardArt='+str(wizard_art),
            '/DBrandIconName='+brand_icon_name,
            str(ROOT/'packaging/windows/work-notes.iss')],check=True,stdout=log,stderr=subprocess.STDOUT)
    print(json.dumps({'stage':str(stage),'output':str(output),'private_data_included':False},ensure_ascii=False))

if __name__=='__main__':main()
