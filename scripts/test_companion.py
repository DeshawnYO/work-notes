"""Companion checks in disposable workspaces. Never connects to an actual provider."""
from pathlib import Path
import os,sys,unittest,tempfile,time
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
root=tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
projects=Path(root.name)/'projects'
projects.mkdir()
os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(Path(root.name)/"data"),PERSONAL_WORKBENCH_PORT='29771',
    PERSONAL_WORKBENCH_EXPLORER_ROOT=str(projects),PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1')
import companion as pet,core,dog_assistant as dog
def send(op,**kw):return pet.dispatch(dict(op=op,**kw))
def configure(**kw):
    s=send('read')
    return send('save',config=s["config"]|kw,rev=s["rev"],agree=True)
def due():
    with core.db() as con:
        s=pet.load(con);s['next']=0;pet.save(con,s)
class Companion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert core.DATA==Path(root.name)/'data'
        core.init_db()
        dog.save_settings({'enabled':True,'mode':'basic'})
    def setUp(self):
        core.put_setting(pet.KEY,'{}')
        self.cfg=configure(frequency="话痨",work=100,start="00:00",end="00:00")
    def test_memory_revision_and_undo(self):
        learned=send("chat",text="记住我喜欢蓝色")["memoryRef"]
        self.assertIsNotNone(learned)
        second=send("chat",text="记住我喜欢茶")["memoryRef"]
        self.assertIsNone(send("chat",text="记住我喜欢蓝色")["memoryRef"])
        with self.assertRaises(ValueError):
            send("memory-save",targets=[dict(owner="")],kind="关于我",text="我喜欢蓝色",days=0)
        updated=send("memory-save",targets=[learned],kind="兴趣爱好",text="我喜欢绿色",days=7)["items"][-1]
        self.assertNotEqual(updated["revision"],learned["revision"])
        with self.assertRaises(ValueError):
            send("memory-remove",targets=[second,learned])
        self.assertEqual(len(send("memory-list")["items"]),2)
        self.assertFalse(send("memory-remove",targets=[second,updated])["items"])
        self.assertTrue(send("read")["messages"])

    def test_memory_share_and_revoke(self):
        import portrait
        shelf=dict(active="",ids=["friend"],types={"friend":"human"})
        with patch.object(portrait,"_library",return_value=shelf):
            edit=dict(text="喜欢小狗",kind="关于我",days=7)
            entry=send("memory-save",targets=[{"owner":""}],**edit)["items"][0]
            def visible():
                with core.db() as db:
                    return list(pet.shared_memories(db,"friend",time.time()))
            self.assertFalse(visible())
            entry=send("memory-save",targets=[entry],shared=["friend"],**edit)["items"][0]
            self.assertTrue(visible())
            with core.db() as db:
                self.assertFalse(list(pet.shared_memories(db,"friend",time.time()+8*86400)))
            send("memory-toggle",enabled=False,rev=send("read")["rev"])
            self.assertFalse(visible())
            send("memory-toggle",enabled=True,rev=send("read")["rev"])
            self.assertTrue(visible())
            send("memory-save",targets=[entry],shared=[],**edit)
            self.assertFalse(visible())

    def test_authorization_and_real_reply_check(self):
        cfg=dog.settings()|dict(mode="online",profile="mock",endpoint="https://unused.invalid",modelName="demo")
        with patch.object(pet,"route",return_value=(cfg,"测试连接")),patch.object(dog,"ready",return_value={}),patch.object(core,"call_model") as run:
            r=send("chat",text="地球有多大")
            self.assertTrue(r["needsConsent"])
            self.assertNotIn("没太听懂",r["text"])
            with self.assertRaises(ValueError):send("verify-chat",partner="")
            run.assert_not_called()
            configure(external=True)
            cfg["paths"]={"Codex":"unrelated"}
            run.return_value='[["连接正常"]]'
            self.assertTrue(send("verify-chat",partner="")["ok"])
            self.assertNotIn("地球",str(run.call_args))
            run.return_value="未登录"
            self.assertFalse(send("verify-chat",partner="")["ok"])
            cfg["endpoint"]="https://changed.invalid"
            self.assertFalse(send("read")["config"]["external"])
            with self.assertRaises(ValueError):send("verify-chat",partner="")
            self.assertEqual(run.call_count,2)

    def test_setting_migration(self):
        with core.db() as con:
            state=pet.load(con)
            state["config"].update(style="立体",minutes=33,frequency="自定义")
            state.pop("cursor",None)
            state["next"]=time.time()+99999
            pet.save(con,state)
        self.assertEqual(pet.desktop()["style"],"仿真")
        self.assertEqual(send("read")["config"]["minutes"],33)
        with core.db() as con:self.assertLess(pet.load(con)["next"],time.time()+11)
    def test_old_daily_limit_cannot_silence_delivery(self):
        with core.db() as con:
            s=pet.load(con)
            s['config'].update(limit=1)
            s.update(date=core.today(),count=9999,next=0)
            pet.save(con,s)
        item=send("pulse",reserve=True)
        self.assertTrue(send("deliver",id=item["reserved"])["text"])
        self.assertIn("10000 次",send("status")["status"])
        self.assertNotIn("limit",send("read")["config"])
    def test_reserve_without_count(self):
        due()
        item=send("pulse",reserve=True)
        self.assertFalse(send("read")["messages"])
        send("pause")
        self.assertFalse(send("deliver",id=item["reserved"]))
        send("pause",value=False)
        item=send("pulse",reserve=True)
        self.assertTrue(send("deliver",id=item["reserved"])["text"])
        self.assertFalse(send("deliver",id=item["reserved"]))
        self.assertEqual(len(send("read")["messages"]),1)
    def test_event_order_and_finish(self):
        configure(frequency="自定义",minutes=90,allow_work=True,lines=1)
        base=time.time()
        item=core.create_task(dict(title="呼叫中心演练"))
        core.create_task(dict(title="整理年度汇报"))
        with patch.object(pet.time,"time",return_value=base+7):
            first=send("pulse")["text"]
            self.assertNotIn("呼叫中心演练",first)
            self.assertIn("模拟电话",first)
            self.assertIn("喊停",send("chat",text="继续讲")["text"])
            self.assertFalse(send("pulse"))
        with patch.object(pet.time,"time",return_value=base+43):
            self.assertIn("亮点",send("pulse")["text"])
        core.update_task(item["id"],dict(status="已完成"))
        with patch.object(pet.time,"time",return_value=base+81):
            self.assertIn("尾巴",send("pulse")["text"])
            self.assertFalse(send("pulse"))
    def test_no_readback(self):
        configure(allow_work=True)
        title="跟进东区采购报价"
        core.create_task(dict(title=title))
        with patch.object(pet.time,"time",return_value=time.time()+7),patch.object(pet,"route",return_value=({"mode":"ollama"},"local")),patch.object(dog,"ready",return_value={}),patch.object(core,"call_model",return_value='[["看到「跟进东区采购报价」啦"],["在等回音吗？"],["别忘了跟进东区采购报价"]]'):
            self.assertEqual(send("pulse")["text"],"在等回音吗？")
            with core.db() as con:self.assertFalse(pet.load(con).get("queue"))
    def test_master_reminder_switch(self):
        import puppy
        due()
        ticket=send("pulse",reserve=True)
        try:
            puppy.dispatch(dict(op="policy",ai_reminders=False))
            self.assertFalse(pet.desktop()["enabled"])
            self.assertFalse(send("deliver",id=ticket["reserved"]))
            self.assertFalse(send("pulse"))
            self.assertIn("在呢",send("chat",text="在吗")["text"])
        finally:
            puppy.dispatch(dict(op="policy",ai_reminders=True))
        self.assertTrue(pet.desktop()["enabled"])
    def test_custom_no_backoff(self):
        cfg=configure(frequency="自定义",minutes=1)["config"]
        s=dict(config=cfg,ignored=99)
        pet.schedule(s,500)
        self.assertEqual(s["next"],560)
        base=time.time()
        with patch.object(pet.time,"time",return_value=base+12):self.assertTrue(send("pulse"))
        with patch.object(pet.time,"time",return_value=base+71):self.assertFalse(send("pulse"))
        with patch.object(pet.time,"time",return_value=base+72):self.assertTrue(send("pulse"))
    def test_stop_intent(self):
        r=send("chat",text="你自己玩吧")
        self.assertTrue(r["play"])
        self.assertGreater(r["quiet"],time.time()+3500)
        due();self.assertFalse(send("pulse"))
    def test_event_respects_controls(self):
        for options in ({"work":0},{"allow_work":False},{"frequency":"安静"}):
            configure(**(dict(allow_work=True,work=100,frequency="活泼")|options))
            core.create_task(dict(title="不打扰"))
            with patch.object(pet.time,"time",return_value=time.time()+7):self.assertFalse(send("pulse"))
    def test_event_rechecks_project(self):
        configure(allow_work=True)
        root2=projects/"private";root2.mkdir()
        p=core.create_project(dict(name="受限",root=str(root2)))
        core.create_task(dict(title="不能说",project_id=p["id"]))
        with core.db() as con:con.execute('UPDATE projects SET local_only=1 WHERE id=?',(p["id"],))
        with patch.object(pet.time,"time",return_value=time.time()+7):self.assertFalse(send("pulse"))
    def test_event_uses_model(self):
        configure(allow_work=True)
        core.create_task(dict(title="调研回访"))
        with patch.object(pet.time,"time",return_value=time.time()+7),patch.object(pet,"route",return_value=({"mode":"ollama"},"local")),patch.object(dog,"ready",return_value={}),patch.object(core,"call_model",return_value='["回访聊得怎么样？"]') as run:
            self.assertIn("回访",send("pulse")["text"])
            self.assertIn("调研回访",str(run.call_args))
            send("chat",text="还行")
            self.assertIn("调研回访",str(run.call_args))
    def test_five_turns_and_cached_speech(self):
        configure(allow_work=True,extended=True)
        core.create_task(dict(title="话务路由联调",planned_date=core.today()))
        with patch.object(pet.time,"time",return_value=time.time()+8),patch.object(pet,"route",return_value=({"mode":"ollama"},"local")),patch.object(dog,"ready",return_value={}),patch.object(core,"call_model",return_value='[["路由怎么分？","让我猜猜。"],["第二个角度"],["第三个角度"]]') as run:
            item=send("pulse")
            self.assertEqual(item["text"],"路由怎么分？")
            self.assertIn("话务路由联调",str(run.call_args))
            due()
            self.assertEqual(send("pulse")["text"],"第二个角度")
            self.assertEqual(run.call_count,1)
            for i in range(5):
                run.return_value=pet.json.dumps([[f"回应{i}","继续分析"]])
                r=send("chat",inline=True,text=f"答案{i}")
                self.assertEqual(r["text"],f"回应{i}")
                self.assertTrue(r["next"])
                self.assertIn("答案0",str(run.call_args))
            self.assertIn("回应3",str(run.call_args))
            self.assertFalse(send("next",id=item["next"]))
            self.assertEqual(send("next",id=r["next"])["text"],"继续分析")
    def test_disconnect_recover(self):
        with patch.object(pet,"route",return_value=({"mode":"ollama"},"local")),patch.object(dog,"ready",return_value={}),patch.object(core,"call_model",side_effect=[TimeoutError(),TimeoutError(),'["恢复"]']):
            due();self.assertFalse(send("pulse"))
            due();self.assertEqual(send("pulse")["connection"],"已断开")
            due();self.assertEqual(send("pulse")["connection"],"已连接")
    def test_close_day_and_expire(self):
        configure(allow_work=True)
        day=pet.datetime.now().replace(hour=17,minute=41)
        core.create_task(dict(title="签收",planned_date=core.today()))
        with patch.object(core,"task_reminder_settings",return_value=dict(end="18:00",weekdays=list(range(7)))),core.db() as con:
            view=pet.day_view(con,self.cfg["config"]|dict(allow_work=True),day.timestamp())
            self.assertTrue(view["临近下班"])
            self.assertGreaterEqual(view["今天剩余"],1)
    def test_silent_cancel_stale(self):
        configure(allow_work=True)
        task=core.create_task(dict(title="待确认",planned_date=core.today()))
        with patch.object(pet.time,"time",return_value=time.time()+7):
            r=send("pulse",reserve=True)
            core.update_task(task["id"],dict(status="已完成"))
            self.assertFalse(send("deliver",id=r["reserved"]))
    def test_widget_disabled(self):
        try:
            core.put_setting("floating_widget",'{"enabled":false}')
            due()
            self.assertFalse(send("pulse"))
        finally:core.put_setting("floating_widget","{}")
    def test_schedule(self):
        cfg=self.cfg['config']|dict(start="22:00",end="06:00")
        dt=pet.datetime(2026,12,16)
        self.assertTrue(pet.allowed(cfg,{},dt.timestamp()))
        self.assertFalse(pet.allowed(cfg,{},dt.replace(hour=10).timestamp()))
        self.assertTrue(pet.allowed(cfg,dict(date=core.today(),count=10000),dt.timestamp()))
    def test_no_background_default(self):
        configure(frequency='安静');due()
        self.assertFalse(send('pulse'))
        self.assertTrue(send('chat',text='你好')['messages'])
    def test_continuation(self):
        due();r=send('pulse')
        self.assertTrue(r['next'])
        self.assertFalse(send('next',id='wrong'))
        self.assertTrue(send('next',id=r['next']))
        self.assertFalse(send('pulse'))
    def test_reply_interrupts(self):
        due();r=send('pulse')
        send('chat',text='我想吐槽一下')
        self.assertFalse(send('next',id=r['next']))
        self.assertIn("听",send('read')['messages'][-1]['text'])
    def test_pause(self):
        due();r=send('pulse')
        send('pause')
        self.assertFalse(send('next',id=r['next']))
        due();self.assertFalse(send('pulse'))
    def test_no_private_tasks(self):
        path=projects/'private2';path.mkdir()
        p=core.create_project(dict(name='私有测试',root=str(path)))
        with core.db() as con:con.execute('UPDATE projects SET local_only=1 WHERE id=?',(p['id'],))
        core.create_task(dict(title='保密样本',project_id=p['id']))
        configure(allow_work=True)
        self.assertNotIn('保密样本',str(send('preview')))
    def test_topic(self):
        core.create_task(dict(title='呼叫中心演练'))
        self.assertNotIn('客服',str(send('preview')))
        configure(allow_work=True,lines=1)
        r=send('preview')
        self.assertIn('客服',str(r));self.assertEqual(len(r['lines']),1)
        self.assertFalse(send('read')['messages'])
    def test_remember(self):
        s=send('chat',text='记住，我喜欢周末爬山')
        m=s['memories'][0]
        self.assertIn('爬山',send('chat',text='你记得什么')['messages'][-1]['text'])
        send('remember',id=m['id'],text='喜欢阅读',days=7)
        self.assertIn('阅读',send('read')['memories'][0]['text'])
        configure(remember=False)
        self.assertNotIn('阅读',send('chat',text='你记得什么')['messages'][-1]['text'])
        self.assertFalse(send('delete',id=m['id'])['memories'])
    def test_training(self):
        self.assertEqual(send('chat',text='以后叫我小骁')['config']['address'],'小骁')
        self.assertEqual(send('chat',text='你以后调皮一点')['config']['trait'],'调皮幽默')
        with self.assertRaises(ValueError):send('save',config=self.cfg['config'],rev=self.cfg['rev'])
    def test_retire(self):
        send('remember',text='过期',days=7)
        send('chat',text='你好')
        with patch.object(pet.time,'time',return_value=time.time()+8*86400):
            s=send('read');self.assertFalse(s['messages'] or s['memories'])
    def test_clear(self):
        count=len(dog.list_state()['jobs'])
        send('chat',text='记住我爱骑车')
        self.assertFalse(send('clear',confirm=True)['memories'])
        self.assertFalse(send('read')['messages'])
        self.assertEqual(count,len(dog.list_state()['jobs']))
    def test_permission(self):
        cfg=dog.settings()|dict(mode="cli")
        with patch.object(dog,'settings',return_value=cfg),patch.object(dog,'_analyze',return_value='["收到啦"]') as run:
            send('remember',text='仅供本地的口令')
            send('chat',text='普通对话');run.assert_not_called()
            with self.assertRaises(ValueError):send('save',config=self.cfg['config']|dict(external=True),rev=self.cfg['rev'])
            configure(external=True)
            self.assertEqual(send('chat',text='今天好忙')['messages'][-1]['text'],'收到啦')
            self.assertNotIn('本地的口令',str(run.call_args))
            cfg['daily_agent']='other'
            send('chat',text='切换后不调用');self.assertEqual(run.call_count,1)
    def test_model_failure(self):
        with patch.object(dog,'settings',return_value=dog.settings()|dict(mode='cli')),patch.object(dog,'_analyze',side_effect=ValueError('private error')):
            configure(external=True)
            r=send('chat',text='你好')
            self.assertEqual('模型暂不可用',r['source']);self.assertEqual(r['connection'],'暂时不可用');self.assertNotIn('private error',str(r))
    def test_offline_ollama_stub(self):
        with patch.object(pet,'route',return_value=({'mode':'ollama'},'local')),patch.object(dog,'ready',return_value={}),patch.object(core,'call_model',return_value='["怎么啦？","慢慢说。"]') as run:
            send('remember',text='先倾听')
            r=send('chat',text='说点什么')
            self.assertIn('先倾听',str(run.call_args));self.assertEqual(len(r['messages']),3)

class ImageServiceChecks(unittest.TestCase):
    def test_chat_login_alone_does_not_authorize_image_editing(self):
        import portrait_cloud as cloud
        with patch.object(cloud,'_inspect',return_value={'status':'in','canEdit':False}), \
                patch.object(cloud,'_cli_edit') as edit:
            result=cloud.connect(dict(provider='cli',agent='Qoder'))
            self.assertEqual(result['code'],'model')
            edit.assert_not_called()

    def test_only_current_thread_artifacts_are_read(self):
        import portrait_cloud as cloud
        import base64,json
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            ident='12345678-1234-1234-1234-123456789abc'
            output=root/'home'/'generated_images'/ident
            output.mkdir(parents=True)
            (output/'one.png').write_bytes(b'fixture')
            event=json.dumps({'type':'thread.started','thread_id':ident}).encode()
            self.assertEqual(base64.b64decode(cloud._artifact(event,root/'home',0,root/'cwd')),b'fixture')
            for event in [b'{"type":"thread.started","thread_id":"../other"}',b'{"type":"message","path":"one.png"}']:
                with self.assertRaises(cloud.Problem):
                    cloud._artifact(event,root/'home',0,root/'cwd')

    def test_probe_only_checks_metadata(self):
        import subprocess,portrait_cloud as cloud
        from types import SimpleNamespace
        usage=b'--image --json --ephemeral --ignore-user-config --sandbox --skip-git-repo-check'
        with patch.object(cloud,'_agent_path',return_value='fake'), \
                patch.object(dog.dog_cli,'login_status',return_value='in'), \
                patch.object(subprocess,'run') as run:
            for value in (b'true',b'false'):
                run.side_effect=[SimpleNamespace(returncode=0,stdout=usage),
                                 SimpleNamespace(returncode=0,stdout=b'image_generation stable '+value),
                                 SimpleNamespace(returncode=0,stdout=b'--stdio')]
                self.assertEqual(cloud._inspect('Codex')['canEdit'],value==b'true')
            self.assertEqual([c.args[0][1:] for c in run.call_args_list],
                             [['exec','--help'],['features','list'],['app-server','--help'],['exec','--help'],['features','list']])

    def test_image_preference_independent_of_chat(self):
        core.init_db()
        saved=dog.settings()
        try:
            self.assertEqual(dog.save_settings({'image_mode':'api'}),saved|{'image_mode':'api'})
            self.assertEqual(dog.settings()['image_mode'],'api')
            with self.assertRaises(ValueError):
                dog.save_settings({'image_mode':'unknown'})
        finally:
            dog.save_settings({'image_mode':saved['image_mode']})

if __name__=='__main__':unittest.main()
