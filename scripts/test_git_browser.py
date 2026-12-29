"""Exercise the Windows Git view with an isolated Chromium profile and fixtures."""
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
work = ROOT / '.local' / 'dev-runs' / ('git-ui-' + uuid.uuid4().hex[:12])
repo = work / 'projects' / 'sample'
(repo / 'docs').mkdir(parents=True)
os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(work/'data'),
                  PERSONAL_WORKBENCH_PORT='0', PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1',
                  PERSONAL_WORKBENCH_MCP_ENDPOINT=str(work/'mcp.json'),
                  PERSONAL_WORKBENCH_EXPLORER_ROOT=str(repo.parent))
source = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT
sys.path.insert(0,str(source))
import server

def git(*args):
    subprocess.run(['git', *args], cwd=repo, check=True, capture_output=True)

git('init','-b','main')
git('config','user.name','Demo')
git('config','user.email','dev@example.invalid')
(repo/'docs/demo.py').write_text('def summary(items):\n    return [item for item in items if item.ready]\n',encoding='utf8')
(repo/'README.md').write_text('# 产品需求文档\n\n## 评审准备\n\n- 确认业务范围\n- 核对验收用例\n\n## 更新记录\n\n| 版本 | 状态 |\n|---|---|\n| 1.0 | 待评审 |',encoding='utf8')
git('add','.')
git('commit','-m','整理产品文档')
svc=server.create_server()
server.core.put_setting('update_auto_check','0')
threading.Thread(target=svc.serve_forever,daemon=True).start()
profile=work/'browser'
exe=Path(os.environ.get('WB_TEST_CHROME',r'C:\Program Files\Google\Chrome\Application\chrome.exe'))
print(work,flush=True)
chrome=subprocess.Popen([str(exe),'--headless=new','--disable-background-networking','--no-first-run',
                         '--disable-sync','--disable-default-apps','--disable-extensions','--disable-gpu',
                         '--remote-debugging-port=0','--user-data-dir='+str(profile),'about:blank'],
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stderr=subprocess.DEVNULL)
try:
    endpoint=profile/'DevToolsActivePort'
    for _ in range(120):
        if endpoint.is_file():
            break
        time.sleep(.1)
    subprocess.run(['node',str(ROOT/'scripts/test_git_browser.cjs'),str(svc.server_port),
                    endpoint.read_text().splitlines()[0],str(source)],check=True,timeout=160)
finally:
    svc.shutdown()
    svc.server_close()
    if chrome.poll() is None:
        chrome.terminate()
    chrome.wait(timeout=8)
