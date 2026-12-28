"""No cloud access. Run with python -B scripts/test_partner_batch.py."""
import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sandbox = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
root = Path(sandbox.name)
(root/'projects').mkdir()
os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(root/'data'),
                  PERSONAL_WORKBENCH_EXPLORER_ROOT=str(root/'projects'),
                  PERSONAL_WORKBENCH_PORT='29984', PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1',
                  PERSONAL_WORKBENCH_AVATAR_HOME=str(root/'cache'))
from PIL import Image
import companion
import core
import dog_cli
import portrait as p
import portrait_cloud as cloud

core.init_db()
photo = io.BytesIO()
Image.new('RGB',(200,200),'green').save(photo,'PNG')
raw = photo.getvalue()
image = base64.b64encode(raw).decode()


def grid(dynamic=True):
    from PIL import ImageDraw
    im=Image.new('RGB',(576,576),'lime')
    draw=ImageDraw.Draw(im)
    for i in range(9):
        x=i%3*192+40+(i*5 if dynamic else 0)
        y=i//3*192+40
        draw.ellipse((x,y,x+85,y+110),fill='navy')
    out=io.BytesIO()
    im.save(out,'PNG')
    return base64.b64encode(out.getvalue()).decode()
sheet=grid()

class TestBatch(unittest.TestCase):
    def setUp(self):
        p._stop.clear()
        p._job.clear()
        p._job.update(busy=False)
        p._studio.clear()
        p._studio.update(id='test', selected='base1', images={'base1':raw}, until=time.monotonic()+600)

    def test_qoder(self):
        with patch.object(dog_cli,'executable',return_value='fake'), patch.object(subprocess,'run') as run:
            for code,tail,expected in [(0,b'','in'),(1,b'','unknown'),(0,b'not logged in','out')]:
                run.return_value=subprocess.CompletedProcess([],code,b'\033[33mUsername: person\033[0m\nEmail: test@example.invalid\n'+tail)
                self.assertEqual(dog_cli.login_status('Qoder'),expected)

    def test_legacy_limit_ignored(self):
        with core.db() as con:
            s=companion.load(con)
            c=s['config']|dict(limit=1,frequency='活泼',start='00:00',end='00:00')
            s.update(config=c,count=9999,date=core.today(),next=0)
            companion.save(con,s)
            current=companion.load(con)
            self.assertNotIn('limit',current['config'])
            self.assertNotIn('limit',companion.read_config(c))
            self.assertTrue(companion.allowed(c,s,time.time()))
            self.assertNotIn('上限',companion.status(con,c,s))
            self.assertFalse(companion.allowed(c,s|dict(quiet=time.time()+60),time.time()))

    def test_codex_artifact(self):
        home=root/'home'
        folder=root/'cli'
        thread='0'*32
        events=json.dumps(dict(type='thread.started',thread_id=thread)).encode()
        target=home/'generated_images'/thread
        target.mkdir(parents=True)
        (folder/'generated_images').mkdir(parents=True)
        (folder/'reference.png').write_bytes(raw)
        (folder/'reference-1.png').write_bytes(raw)
        other=home/'generated_images'/('1'*32)
        other.mkdir()
        (other/'old.png').write_bytes(raw)
        with patch.object(cloud.time,'sleep'),self.assertRaises(cloud.Problem):
            cloud._artifact(events,home,time.time(),folder)
        (target/'fresh.png').write_bytes(raw)
        self.assertEqual(cloud._artifact(events,home,time.time(),folder),image)
        (target/'another.png').write_bytes(raw)
        with self.assertRaises(cloud.Problem):
            cloud._artifact(events,home,time.time(),folder)
        (target/'another.png').unlink()
        (target/'fresh.png').unlink()
        extra=json.dumps(dict(type='item.completed',item=dict(type='image_generation',result=image))).encode()
        self.assertEqual(cloud._artifact(events+b'\n'+extra,home,time.time(),folder),image)
        (folder/'generated_images'/thread).mkdir()
        (folder/'generated_images'/thread/'ok.png').write_bytes(raw)
        self.assertEqual(cloud._artifact(events,home,time.time(),folder),image)

    def test_ticket(self):
        def action(op,**kw):
            return p._studio_action(dict(op=op,draft='test',**kw),'cpu')
        with patch.object(cloud,'connection',return_value=dict(base='fake',model='fake',provider='openai')),patch.object(threading.Thread,'start') as launch:
            for bad in [[],['wave','wave'],['base'],['unknown']]:
                with self.assertRaises(ValueError):
                    action('cloud-quote',pose='batch',poses=bad)
            q=action('cloud-quote',pose='batch',poses=list(p._GIFS),refs=[image,image],connection='fake')
            self.assertEqual(q['count'],12)
            with self.assertRaises(ValueError):
                action('cloud-generate',ticket=q['ticket'])
            self.assertFalse(launch.called)
            action('cloud-generate',ticket=q['ticket'],consent=True)
            with self.assertRaises(ValueError):
                action('cloud-generate',ticket=q['ticket'],consent=True)
            self.assertEqual(launch.call_count,1)

    def test_partial_and_stop(self):
        with patch.object(p.install,'prepare'),patch.object(p,'_run'),patch.object(p,'_wait_for_edit') as edit:
            edit.side_effect=[sheet,'invalid',cloud.Problem('quota','quota')]
            p._cloud_work('cpu',{},raw,list(p._GIFS))
            self.assertEqual(p._job['completed'],['breath'])
            self.assertEqual(p._job['attempted'],3)
            self.assertEqual(len(p._job['issues']),2)
            self.assertEqual(set(p._studio['images']),{'base1','breath'})
            p._stop.set()
            p._cloud_work('cpu',{},raw,list(p._GIFS))
            self.assertEqual(p._job['attempted'],0)
            self.assertEqual(edit.call_count,3)

    def test_rpc_only_accepts_current_output(self):
        events=[
            dict(id=1,result={}),dict(id=2,result=dict(thread=dict(id='a'*32))),
            dict(id=3,result=dict(turn=dict(id='now'))),
            dict(method='rawResponseItem/completed',params=dict(threadId='a'*32,turnId='old',
                item=dict(type='image_generation_call',result='wrong'))),
            dict(method='item/completed',params=dict(threadId='b'*32,turnId='now',
                item=dict(type='imageGeneration',result='wrong'))),
            dict(method='rawResponseItem/completed',params=dict(threadId='a'*32,turnId='now',
                item=dict(type='image_generation_call',result=image))),
            dict(method='item/completed',params=dict(threadId='a'*32,turnId='now',
                item=dict(type='imageGeneration',result=image))),
            dict(method='turn/completed',params=dict(threadId='a'*32,turn=dict(id='now',status='completed')))]
        with patch.object(subprocess,'Popen') as popen:
            proc=popen.return_value.__enter__.return_value
            proc.stdin=io.BytesIO()
            proc.stdout=io.BytesIO(b'\n'.join(json.dumps(e).encode() for e in events))
            self.assertEqual(cloud._codex_rpc(['fake'],root,root,[],'test',None),image)
            requests=[json.loads(row) for row in proc.stdin.getvalue().splitlines()]
            self.assertEqual([r['method'] for r in requests].count('turn/start'),1)
            self.assertEqual(requests[2]['params']['sandbox'],'read-only')
            self.assertTrue(requests[2]['params']['ephemeral'])

    def test_rpc_classifies_without_exposing_message(self):
        for message,category in [('429','quota'),('401','auth'),('safety','policy'),('network','network')]:
            error=cloud._codex_error(message+' hidden details')
            self.assertEqual(error.code,category)
            self.assertNotIn('hidden details',str(error))

    def test_color_test_single_use_and_no_input(self):
        def edit(c,photo,prompt):
            im=Image.open(io.BytesIO(photo)).convert("RGB")
            self.assertEqual(im.size,(512,512))
            self.assertNotIn("refs",c)
            buf=io.BytesIO()
            r,g,b=im.split()
            Image.merge("RGB",(b,g,r)).save(buf,"PNG")
            return base64.b64encode(buf.getvalue()).decode()
        for agent in ("Codex","Qoder","Antigravity"):
            token=cloud._remember(dict(provider="cli",agent=agent,base="internal",model="test"))["connection"]
            with patch.object(cloud,"_run_cli",side_effect=edit) as run:
                self.assertTrue(cloud.test_image(token)["ok"])
                self.assertFalse(cloud.test_image(token)["ok"])
                self.assertEqual(run.call_count,1)
        fixture,left=cloud._fixture()
        self.assertFalse(cloud._check_fixture(base64.b64encode(fixture),left))
        self.assertFalse(cloud._check_fixture("text",left))

    def test_ag_handles_only_workspace_result(self):
        conn=dict(provider="cli",agent="Antigravity",exe="agy-fixture",submission=threading.Event())
        with patch.object(cloud,"_agent_path",return_value=conn["exe"]),patch.object(dog_cli,"login_status",return_value="in"),patch.object(subprocess,"Popen") as launch:
            process=launch.return_value
            proc=process.__enter__.return_value
            proc.poll.return_value=proc.returncode=0
            def fake(cmd,**kw):
                self.assertEqual(cmd[0],conn["exe"])
                self.assertIn("--sandbox",cmd)
                self.assertNotIn("--dangerously-skip-permissions",cmd)
                self.assertEqual((Path(kw["cwd"])/"input-0.png").read_bytes(),raw)
                (Path(kw["cwd"])/"result.png").write_bytes(base64.b64decode(sheet))
                return process
            launch.side_effect=fake
            self.assertEqual(cloud.edit(conn,raw,"wave"),sheet)
            self.assertTrue(conn["submission"].is_set())
            launch.side_effect=PermissionError()
            conn["submission"].clear()
            with self.assertRaisesRegex(cloud.Problem,"阻止"):
                cloud.edit(conn,raw,"wave")
            self.assertFalse(conn["submission"].is_set())

    def test_windows_cleanup_error_does_not_replace_result(self):
        with patch.object(tempfile,"TemporaryDirectory") as temp,patch.object(threading.Thread,"start") as later:
            temp.return_value.cleanup.side_effect=PermissionError("busy")
            with cloud._workspace():
                value="complete"
            self.assertEqual(value,"complete")
            later.assert_called_once()
            with self.assertRaisesRegex(cloud.Problem,"网络失败"):
                with cloud._workspace():
                    raise cloud.Problem("network","网络失败")

    def test_qoder_only(self):
        with patch.object(cloud,'_inspect',return_value=dict(status='in',attachments=True,canEdit=False)), \
                patch.object(cloud,'_agent_path',return_value='qoder-fixture'),patch.object(dog_cli,'login_status',return_value='in'), \
                patch.object(cloud,'_codex_rpc') as codex,patch.object(cloud,'_request') as api,patch.object(subprocess,'Popen') as launch:
            conn=cloud.connection(cloud.connect(dict(provider='cli',agent='Qoder'))['connection'])
            def fake(cmd,**kw):
                self.assertEqual(cmd[0],'qoder-fixture')
                self.assertEqual([Path(cmd[n+1]).read_bytes() for n,k in enumerate(cmd) if k=='--attachment'],[raw]*11)
                self.assertIn('--strict-mcp-config',cmd)
                kw['stdout'].write(json.dumps({'result':{'b64_json':sheet}}).encode())
                return process
            process=launch.return_value
            proc=process.__enter__.return_value
            proc.poll.return_value=0
            proc.returncode=0
            launch.side_effect=fake
            self.assertEqual(cloud.edit(conn|dict(refs=[raw]*10),raw,'wave'),sheet)
            proc.returncode=1
            with self.assertRaisesRegex(cloud.Problem,'Qoder'):
                cloud.edit(conn|dict(refs=[raw]*10),raw,'wave')
            self.assertEqual(launch.call_count,2)
            codex.assert_not_called()
            api.assert_not_called()
        for err,rc,category in [(b'{"result":"text only"}',0,'format'),(b'quota',1,'quota'),(b'login',1,'auth')]:
            with self.assertRaises(cloud.Problem) as e:
                cloud._qoder_result(err,b'',rc)
            self.assertEqual(e.exception.code,category)

    def test_no_silent_render(self):
        p._verified['human']='cpu'
        with patch.object(p.install,'ready',return_value='cpu'), patch.object(p.install,'SUPPORTED',True), patch.object(threading.Thread,'start') as start:
            for op in ['cloud-motion-quote','create']:
                with self.assertRaises(ValueError):
                    p.dispatch(dict(op=op,draft='test',agent='Qoder',motion='agent'))
            with self.assertRaises(ValueError):
                p.dispatch(dict(op='create',draft='test',poses=[]))
            start.assert_not_called()

    def test_qoder_batch_stops_at_first_bad_output(self):
        with patch.object(p.install,'prepare'),patch.object(p,'_run') as render,patch.object(p,'_wait_for_edit') as edit:
            edit.side_effect=[sheet,image,sheet]
            p._cloud_work('cpu',dict(agent='Qoder'),raw,['wave','talk','blink'])
            self.assertEqual(p._job['completed'],['wave'])
            self.assertEqual(p._job['attempted'],2)
            self.assertEqual(p._job['code'],'quality')
            self.assertIn('Qoder',p._job['issues'][0])
            render.assert_not_called()

    def test_clip_pack(self):
        for bad in [image,base64.b64encode(b'invalid').decode(),grid(False)]:
            with self.assertRaises(ValueError):
                p.clips.clip(bad)
        gif=p.clips.clip(sheet)
        self.assertGreater(len(p.clips.clip(base64.b64encode(gif).decode())),100)
        with tempfile.TemporaryDirectory() as folder:
            d=Path(folder)
            p.clips.render(d,raw,{k:gif for k in p._GIFS},lambda:None)
            self.assertEqual(len(list(d.glob('*.gif'))),12)
            with Image.open(d/'atlas.png') as atlas:
                self.assertEqual(atlas.size,(4608,3456))
                self.assertTrue(atlas.convert('RGBA').getbbox())
            self.assertEqual((d/'clips.txt').read_text(),'1'*12)

    def test_formats(self):
        with patch.object(cloud,'_request') as request:
            c=dict(refs=[raw,raw],model='fake')
            request.return_value={'data':[{'b64_json':image}]}
            self.assertEqual(cloud.edit(c|dict(provider='openai'),raw,'think'),image)
            self.assertEqual(request.call_args.args[2].count(b'name="image[]"'),3)
            request.return_value={'candidates':[{'content':{'parts':[{'inlineData':{'data':image}}]}}]}
            self.assertEqual(cloud.edit(c|dict(provider='gemini'),raw,'think'),image)
            self.assertEqual(len(json.loads(request.call_args.args[2])['contents'][0]['parts']),4)


if __name__=='__main__':
    unittest.main()
