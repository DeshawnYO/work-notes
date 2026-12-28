"""Isolated checks for the 4.1 task, conversation and permission paths."""
import os
from datetime import date, timedelta
from pathlib import Path
import sys
from unittest.mock import patch
from uuid import uuid4
import unittest
import io
import hashlib
import tempfile
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
run=root/'.local/dev-runs'/('puppy-'+uuid4().hex[:10])
(run/'files').mkdir(parents=True)
os.environ.update(PERSONAL_WORKBENCH_DATA_DIR=str(run/'data'), PERSONAL_WORKBENCH_PORT='29872',
                  PERSONAL_WORKBENCH_EXPLORER_ROOT=str(run/'files'), PERSONAL_WORKBENCH_DISABLE_SCHEDULER='1')
import core
import dog_assistant as dog
import puppy
import agent_install


class PuppyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        core.init_db()
        core.init_db()
        dog.save_settings({'enabled':True,'mode':'basic'})

    def test_card(self):
        t=core.create_task({'title':'完成双中心迁移演练','status':'已完成'})
        for _ in range(2):
            rows=[c for c in puppy.dispatch({'op':'scan'}) if c['source']==t['id']]
            self.assertEqual(len(rows),2)
        follow=next(c for c in rows if c['kind']=='follow')
        brief=next(c for c in rows if c['kind']=='brief')
        action={'op':'decide','id':follow['id'],'ids':[follow['id']],'choice':'登记','title':'明天核实演练结果','day':core.today()}
        linked=puppy.dispatch(action)['linked']
        self.assertTrue(linked)
        with self.assertRaises(ValueError):
            puppy.dispatch(action)
        action.update(id=brief['id'],ids=[brief['id']],choice='PPT 大纲')
        jid=puppy.dispatch(action)['linked']
        with core.db() as con:
            job=dog._job(con,jid)
            self.assertEqual(dog._source(con,job)[1][0]['id'],t['id'])
            self.assertFalse(job['payload'].get('reported'))
        with self.assertRaises(ValueError):
            dog.action({'action':'ppt','id':jid})
        core.update_task(linked,{'status':'已完成'})
        self.assertTrue(any(c['decision']=='待核对结果' and c['pending'] for c in dog.list_state()['cards']))
        puppy.dispatch({'op':'decide','id':follow['id'],'ids':[follow['id']],'choice':'已闭环'})
        self.assertTrue(any(c['decision']=='已闭环' and not c['pending'] for c in dog.list_state()['cards']))

    def test_defer(self):
        task=core.create_task({'title':'已向供应商询价','status':'已完成'})
        c=next(c for c in puppy.dispatch({'op':'scan'}) if c['source']==task['id'])
        puppy.dispatch({'op':'decide','id':c['id'],'ids':[c['id']],'choice':'稍后'})
        self.assertFalse(next(x for x in puppy.dispatch({'op':'scan'}) if x['id']==c['id'])['pending'])
        core.update_task(task['id'],{'details':'已收到报价'})
        self.assertFalse(any(x['id']==c['id'] for x in dog.list_state()['cards']))

    def test_chat_direct_per_connection(self):
        base=dog.settings()
        with patch.object(dog.dog_cli,"executable",side_effect=lambda agent,path="":agent+path),patch.object(dog,"_analyze",return_value="离线回应") as model:
            previous=""
            for agent in ("Qoder","Codex","Antigravity"):
                cfg=base|dict(mode="cli",daily_agent=agent)
                with patch.object(dog,"settings",return_value=cfg):
                    c=dog.list_state()["chat_connection"]
                    req=dict(op="chat",question="合成测试",scope={"type":"none"},connection=c["id"])
                    self.assertFalse(c["direct"])
                    preview=puppy.dispatch(req)
                    self.assertIn("preview",preview)
                    self.assertIn("preview",puppy.dispatch(req|dict(approved=preview["stamp"],remember=True,question="不同问题")))
                    self.assertFalse(dog.list_state()["chat_connection"]["direct"])
                    if agent=="Qoder":
                        puppy.dispatch(req|dict(approved=preview["stamp"],remember=True))
                    else:
                        puppy.dispatch(dict(op="chat-direct",connection=c["id"],enabled=True))
                    self.assertIn("preview",puppy.dispatch(req|dict(connection=previous)))
                    self.assertIn("messages",puppy.dispatch(req))
                    with self.assertRaises(ValueError):
                        puppy.dispatch(req|{"scope":dict(type="text",text="只限本机")})
                    previous=c["id"]
            self.assertEqual(model.call_count,4)
            for agent in ("Qoder","Codex","Antigravity"):
                cfg=base|dict(mode="cli",daily_agent=agent)
                with patch.object(dog,"settings",return_value=cfg):
                    c=dog.list_state()["chat_connection"]
                    self.assertTrue(c["direct"])
                    puppy.dispatch(dict(op="chat-direct",connection=c["id"],enabled=False))
                    self.assertFalse(dog.list_state()["chat_connection"]["direct"])

    def test_agent_setup(self):
        for agent in dog.dog_cli.TOOLS:
            def setup(step):
                return dog.agent_setup(dict(agent=agent,step=step))
            with patch.object(dog.dog_cli,"executable",side_effect=[ValueError(),ValueError(),"test.exe"]), \
                    patch.object(agent_install,"install") as install:
                self.assertEqual(setup("status")["status"],"missing")
                self.assertEqual(setup("install")["status"],"installed")
                install.assert_called_once_with(agent)
            with patch.object(dog.dog_cli,"login_agent") as login,patch.object(dog.dog_cli,"run",return_value="WORKNOTES_OK") as verify:
                setup("login")
                login.assert_called_once_with(agent,"")
                verify.assert_not_called()
                setup("verify")
                self.assertEqual(verify.call_args.args[0],agent)
                self.assertIn("WORKNOTES_OK",verify.call_args.args[2])
        with self.assertRaises(ValueError):
            dog.agent_setup(dict(agent="other",step="install"))

    def test_agent_status(self):
        def fake(args,**kw):
            return type("Result",(),{"returncode":0,"stdout":text})
        with patch.object(dog.dog_cli,"executable",return_value="test.exe"),patch.object(dog.dog_cli.subprocess,"run",side_effect=fake) as proc:
            for agent,args in {"Qoder":["status"],"Antigravity":["login","--status"],"Codex":["login","status"]}.items():
                for text,state in [(b"Not logged in","out"),(b"Logged in as test","in")]:
                    self.assertEqual(dog.dog_cli.login_status(agent),state)
                    self.assertEqual(proc.call_args.args[0],["test.exe",*args])
            text=b"Unknown command"
            self.assertEqual(dog.dog_cli.login_status("Qoder"),"unknown")

    def test_agent_download_and_validation(self):
        for agent,name in {"Qoder":"qodercli.exe","Codex":"codex-x86_64-pc-windows-msvc.exe","Antigravity":""}.items():
            with tempfile.TemporaryDirectory(dir=run) as d:
                folder=Path(d)
                if name:
                    with ZipFile(folder/"mock.zip","w") as z:
                        z.writestr(name,b"MZfixture")
                        z.writestr("../ignored.txt",b"unexpected")
                    data=(folder/"mock.zip").read_bytes()
                else:
                    data=b"MZfixture"
                def opened(url):
                    handle=io.BytesIO(data)
                    handle.headers={}
                    return handle
                with patch.object(agent_install,"_open",side_effect=opened):
                    with self.assertRaises(ValueError):
                        agent_install._download(agent,folder/"bad",("mock","sha256","0"*64))
                    agent_install._download(agent,folder/"file",("mock","sha256",hashlib.sha256(data).hexdigest()))
                    agent_install._extract(agent,folder/"file",folder/"result")
                    self.assertEqual((folder/"result").read_bytes(),b"MZfixture")
                    self.assertFalse((folder.parent/"ignored.txt").exists())
        with patch.object(agent_install,"_manifest",return_value={"url":"https://example.invalid/other.exe","sha512":"1"*128}):
            with self.assertRaises(ValueError):agent_install.release("Antigravity",19045)

    def test_chat_profile_grant(self):
        with core.db() as con:
            for pid in ("alpha","beta"):
                con.execute("INSERT INTO model_profiles(id,name,provider,base_url,model,created_at) VALUES(?,?,?,?,?,?)",
                            (pid,"测试连接","online","https://example.invalid","model",core.now()))
        cfg=dog.settings()|dict(mode="online",profile="alpha")
        with patch.object(dog,"settings",return_value=cfg),patch.object(core,"call_model",return_value="连接成功") as model:
            cid=dog.list_state()["chat_connection"]["id"]
            req=dict(op="chat",question="离线测试问题",scope=dict(type="none"),connection=cid)
            self.assertIn("preview",puppy.dispatch(req))
            puppy.dispatch(dict(op="chat-direct",connection=cid,enabled=True))
            self.assertIn("messages",puppy.dispatch(req))
            with self.assertRaises(ValueError):
                puppy.dispatch(req|dict(scope=dict(type="text",text="仅限本机")))
            puppy.dispatch(dict(op="chat-verify",connection=cid))
            self.assertEqual(model.call_args.args[1],"请仅回复：连接成功")
            cfg["profile"]="beta"
            self.assertFalse(dog.list_state()["chat_connection"]["direct"])
            self.assertIn("preview",puppy.dispatch(req))
            with self.assertRaises(ValueError):
                puppy.dispatch(dict(op="chat-direct",connection=cid,enabled=True))
            self.assertEqual(model.call_count,2)

    def test_chat_reconnect_no_replay(self):
        cfg=dog.settings()|dict(mode="cli",daily_agent="Codex",paths={"Codex":"mock"})
        with patch.object(dog,"settings",return_value=cfg),patch.object(dog.dog_cli,"executable",return_value="mock"),patch.object(dog.dog_cli,"login_agent") as login,patch.object(dog.dog_cli,"run",return_value="WORKNOTES_OK") as probe,patch.object(dog,"_analyze",side_effect=TimeoutError("hidden")) as model:
            c=dog.list_state()["chat_connection"]
            req=dict(op="chat",question="合成断线问题",scope=dict(type="none"))
            stamp=puppy.dispatch(req)["stamp"]
            with self.assertRaises(puppy.ChatUnavailable) as err:
                puppy.dispatch(req|dict(approved=stamp))
            self.assertNotIn("hidden",str(err.exception))
            with self.assertRaises(ValueError):puppy.dispatch(dict(op="chat-login",connection="stale"))
            for op in ("chat-login","chat-verify"):
                self.assertTrue(puppy.dispatch(dict(op=op,connection=c["id"]))["ok"])
            login.assert_called_once_with("Codex","mock")
            self.assertNotIn("合成断线问题",str(probe.call_args))
            model.assert_called_once()
            probe.return_value="unexpected"
            with self.assertRaises(puppy.ChatUnavailable):
                puppy.dispatch(dict(op="chat-verify",connection=c["id"]))

    def test_permissions(self):
        req={'op':'chat','question':'帮我整理','scope':{'type':'text','text':'本机资料'}}
        tid=puppy.dispatch(req)['id']
        ext=dog.settings()|{'mode':'cli'}
        with patch.object(dog,'settings',return_value=ext),patch.object(dog,'_analyze',return_value='模拟') as model:
            with self.assertRaises(ValueError):
                puppy.dispatch({'op':'chat','question':'再改','id':tid})
            req['scope']={'type':'none'}
            preview=puppy.dispatch(req)
            req['approved']=preview['stamp']
            self.assertIn('preview',puppy.dispatch(req|{'question':'改变范围'}))
            model.assert_not_called()
            self.assertEqual(puppy.dispatch(req)['messages'][0]['answer'],'模拟')
            model.assert_called_once()
        self.assertTrue(puppy.dispatch({'op':'list','query':'帮我整理'}))
        puppy.dispatch({'op':'remove','id':tid})
        with self.assertRaises(ValueError):
            puppy.dispatch({'op':'read','id':tid})

    def test_saved_chat_respects_local_only(self):
        response=puppy.dispatch({"op":"chat","question":"起草演练复盘","scope":{"type":"text","text":"内部材料"}})
        request={"op":"save-report","id":response["id"],"index":0}
        jid=puppy.dispatch(request)["id"]
        self.assertEqual(puppy.dispatch(request)["id"],jid)
        with core.db() as con:
            result=dog._job(con,jid)
            self.assertTrue(dog._source(con,result)[2])
            with self.assertRaises(ValueError):
                dog._check_ppt_source(con,{"payload":{"report_id":jid,"text_hash":dog._digest(result["result"])}})

    def test_group_and_local_history(self):
        pid=core.uid()
        with core.db() as con:
            con.execute("INSERT INTO projects(id,name,root,classification,created_at) VALUES(?,?,?,?,?)",
                        (pid,"测试项目",str(run/"files"),"立项项目",core.now()))
        tasks=[core.create_task({"title":s,"status":"已完成","project_id":pid})
               for s in ("已完成系统上线","完成演练")]
        rows=[r for r in puppy.dispatch({"op":"scan"}) if r["project_id"]==pid and r["kind"]=="brief"]
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["audience"],"CEO 双周汇报")
        self.assertEqual(len(rows[0]["refs"]),2)
        answer=puppy.dispatch({"op":"chat","question":"复盘","scope":{"type":"task","id":tasks[0]["id"]}})
        with core.db() as con:
            con.execute("UPDATE projects SET local_only=1 WHERE id=?",(pid,))
        ext=dog.settings()|{"mode":"cli"}
        with patch.object(dog,"settings",return_value=ext),patch.object(dog,"_analyze") as model:
            with self.assertRaises(ValueError):
                puppy.dispatch({"op":"chat","question":"修改","id":answer["id"]})
            model.assert_not_called()

    def test_outline_authorization(self):
        chat=puppy.dispatch({"op":"chat","question":"大纲"})
        jid=puppy.dispatch({"op":"save-report","id":chat["id"],"index":0})["id"]
        with patch.object(dog.dog_cli,"executable",return_value="dummy"),patch.object(dog.dog_cli,"skill_directory",return_value=run):
            with self.assertRaises(ValueError):
                dog.action({"action":"outline","id":jid})
            plan=dog.action({"action":"outline","id":jid,"plan":"第一部分：项目里程碑"})
            with core.db() as con:
                job=dog._job(con,plan["id"])
                self.assertIsNone(dog._prepare(con,job,dog.settings(con)))
            scope=dog.action({"action":"scope","id":plan["id"]})
            self.assertEqual(scope["data"]["确认大纲"],"第一部分：项目里程碑")
            with self.assertRaises(ValueError):
                dog.action({"action":"ppt","id":plan["id"]})

    def test_period_and_local_capture(self):
        future=str(date.today()+timedelta(days=1))
        scope={"type":"period","start":core.today(),"end":core.today()}
        command={"op":"chat","scope":scope,"question":"帮我创建一个待办：明天确认交付"}
        turn=puppy.dispatch(command)
        task=turn["messages"][-1]["task_id"]
        with core.db() as con:
            self.assertEqual(dog._task(con,task)["planned_date"],future)
            self.assertNotIn(task,puppy.context(con,scope)[2])
            self.assertIn(task,puppy.context(con,scope|{"start":future,"end":future})[2])
        memo=puppy.dispatch(command|{"question":"帮我记一条随手记录：本周试用","id":turn["id"]})
        self.assertEqual(memo["created"],"note")
        self.assertEqual(memo["messages"][-1]["period"],scope)
        self.assertIsNone(puppy.capture_request("怎么新增一个待办？"))
        self.assertIsNone(puppy.capture_request("待办里有哪些事"))
        self.assertIsNone(puppy.capture_request("不要创建待办"))

    def test_chat_job_and_edit(self):
        today=core.today()
        t=core.create_task({"title":"核对原事项","planned_date":today})
        scope={"type":"period","start":today,"end":today}
        result=dog.action({"action":"report","kind":"weekly","thread_id":"","period":scope,
                           "start":today,"end":today,"request_title":"请准备周报"})
        tid=result["thread"]["id"]
        jid=result["id"]
        with core.db() as con:
            dog._change(con,dog._job(con,jid),"待授权")
            revision=dog._task(con,t["id"])["revision"]
        req={"action":"edit_source","id":jid,"task_id":t["id"],"revision":revision,"title":"核对后内容"}
        with self.assertRaises(ValueError):
            dog.action(req|{"revision":"失效"})
        dog.action(req)
        with core.db() as con:
            self.assertEqual(dog._task(con,t["id"])["title"],"核对后内容")
            job=dog._job(con,jid)
            self.assertEqual(job["status"],"准备做")
            dog._change(con,job,"已完成",result="本次汇报正文")
        saved=puppy.dispatch({"op":"read","id":tid})[-1]
        self.assertEqual((saved["answer"],saved["job"],saved["period"]),("本次汇报正文",jid,scope))

    def test_inbox_offline_and_merged(self):
        tasks=[core.create_task({"title":f"核实节点{i}"}) for i in range(10)]
        with core.db() as con:
            for task in tasks:
                puppy.add(con,"follow",task["id"],"model","核实后续")
            puppy.add(con,"brief",tasks[0]["id"],"coordinate","需要协调")
            j=dog._enqueue(con,"qa:result","weekly","测试周报")
            dog._change(con,dog._job(con,j),"已完成",result="本周进展")
            auth=dog._enqueue(con,"qa:scope","weekly","核对范围")
            dog._change(con,dog._job(con,auth),"待授权")
        with patch.object(dog,"ready",side_effect=ValueError("未连接")):
            state=dog.list_state()
            self.assertFalse(state["ready"])
            ids={r["id"] for r in state["inbox"]}
            self.assertTrue({auth,j}.issubset(ids))
            self.assertEqual(len([c for c in state["cards"] if c["source"] in {t["id"] for t in tasks} and c["id"] in ids]),11)
        dog.action({"action":"seen","id":j})
        self.assertNotIn(j,{r["id"] for r in dog.list_state()["inbox"]})

    def test_dismiss_date_row(self):
        today=core.today()
        original=core.create_task(dict(title="到期跟进",due_date=today,followup_date=today))
        other=core.create_task(dict(title="同日另一项",due_date=today))
        payload=dict(id=original["id"],date=today,title=original["title"],due=True,followup_date=today)
        with self.assertRaises(ValueError):core.close_date_reminder(payload|{"title":"旧标题"})
        core.close_date_reminder(payload)
        state=core.task_reminder_state()
        self.assertIn(other["id"],[t["id"] for t in state["deadlines"]["tasks"]])
        self.assertNotIn(original["id"],[t["id"] for t in state["deadlines"]["tasks"]+state["followups"]["tasks"]])
        self.assertFalse(any(c["source"]==original["id"] for c in puppy.dispatch({"op":"scan"})))
        self.assertEqual(core.one("SELECT * FROM tasks WHERE id=?",(original["id"],)),original)
        tomorrow=str(date.today()+timedelta(days=1))
        with core.db() as con:
            self.assertNotIn(original["id"],[t["id"] for t in core.followup_tasks(tomorrow,connection=con)])
            core.update_task(original["id"],dict(followup_date=tomorrow),connection=con)
            self.assertIn(original["id"],[t["id"] for t in core.followup_tasks(tomorrow,connection=con)])

    def test_dismiss_job_does_not_confirm_draft(self):
        with core.db() as con:
            jid=dog._enqueue(con,"qa:hide","weekly","关闭草稿提醒",{"delivery":"draft"})
            dog._change(con,{"id":jid},"已完成",result="未定稿")
        def pending():
            return any(x["id"]==jid for x in dog.list_state()["inbox"])
        job=next(j for j in dog.list_state()["jobs"] if j["id"]==jid)
        req=dict(action="dismiss",id=jid,status=job["status"],updated_at=job["updated_at"],expected=job["result"])
        with self.assertRaises(ValueError):dog.action(req|{"expected":"旧版"})
        self.assertTrue(pending())
        dog.action(req)
        self.assertFalse(pending())
        with core.db() as con:
            stored=dog._job(con,jid)
            self.assertEqual(stored["result"],"未定稿")
            self.assertFalse(stored["payload"].get("confirmed"))
            self.assertFalse(stored["payload"].get("reported"))
        dog.action(dict(action="save",id=jid,expected="未定稿",text="新稿"))
        self.assertTrue(pending())

    def test_dismiss_question(self):
        t=core.create_task({"title":"等待报价反馈"})
        with core.db() as con:
            puppy.add(con,"follow",t["id"],"quote","收到报价了吗？")
            jid=dog._enqueue(con,"qa:question","task","问报价",{"question":"有回音了吗？"},dog._task(con,t["id"]))
            dog._change(con,{"id":jid},"等你回复")
            job=dog._job(con,jid)
        dog.action(dict(action="dismiss",id=jid,status=job["status"],updated_at=job["updated_at"]))
        self.assertFalse(any(c["source"]==t["id"] and c["pending"] for c in puppy.dispatch({"op":"scan"})))
        self.assertEqual(core.one("SELECT * FROM tasks WHERE id=?",(t["id"],)),t)

    def test_registration_and_recheck(self):
        t=core.create_task({"title":"转待办来源"})
        with core.db() as con:
            puppy.add(con,"brief",t["id"],"coordinate","协调")
            puppy.add(con,"follow",t["id"],"model","跟进")
        todo=None
        for card in [c for c in dog.list_state()["cards"] if c["source"]==t["id"]]:
            req={"op":"decide","id":card["id"],"stamp":card["stamp"],"ids":[card["id"]],"choice":"登记",
                 "title":"核对交付清单","day":core.today(),"quadrant":"10"}
            result=puppy.dispatch(req)
            if todo:
                self.assertTrue(result["reused"])
                self.assertEqual(todo,result["linked"])
            todo=result["linked"]
            with self.assertRaises(ValueError):
                puppy.dispatch(req)
        with core.db() as con:
            row=dog._task(con,todo)
            self.assertEqual((row["important"],row["urgent"],row["planned_date"]),(1,0,core.today()))
            self.assertFalse(row["followup_date"])
        core.update_task(todo,{"status":"已完成"})
        self.assertTrue(any(c["source"]==t["id"] and c["pending"] and c["decision"]=="待核对结果" for c in dog.list_state()["cards"]))

    def test_follow_draft_and_approval(self):
        old=dog.settings()["habits"]["followup"].get("delivery","inherit")
        task=core.create_task({"title":"完成订单需求评审","status":"已完成"})
        with core.db() as con:
            jid=dog._enqueue(con,"test:auth431","weekly","测试资料核对")
            dog._change(con,dog._job(con,jid),"待授权")
        try:
            dog.save_settings({"habits":{"followup":{"delivery":"draft"}}})
            with core.db() as con:
                self.assertEqual(dog._job(con,jid)["status"],"待授权")
                puppy.scan(con,True)
                puppy.automate(con,dog.settings(con))
                row=next(c for c in puppy.cards(con) if c["source"]==task["id"] and c["kind"]=="follow")
                self.assertFalse(row["linked"])
                self.assertIn("确认研发排期",row["proposal"])
                self.assertEqual(row["suggested_day"],str(dog._workday(date.today(),2)))
        finally:
            dog.save_settings({"habits":{"followup":{"delivery":old}}})

    def test_habit_delivery(self):
        old=dog.settings()["habits"]["weekly"].get("delivery","inherit")
        try:
            dog.save_settings({"habits":{"weekly":{"delivery":"remind"}}})
            with core.db() as con:
                j=dog._enqueue(con,"weekly:qa-policy","weekly","提醒测试")
            self.assertTrue(any(x["id"]==j and x["category"]=="confirm" for x in dog.list_state()["inbox"]))
            dog.action({"action":"begin","id":j})
            with core.db() as con:
                job=dog._job(con,j)
                self.assertFalse(job["payload"]["on_hold"])
                dog._change(con,job,"已完成",payload={"delivery":"draft"},result="待核对内容")
            dog.action({"action":"seen","id":j})
            self.assertTrue(any(x["id"]==j for x in dog.list_state()["inbox"]))
            with self.assertRaises(ValueError):
                dog.action({"action":"confirm","id":j,"expected":"旧文稿"})
            dog.action({"action":"confirm","id":j,"expected":"待核对内容"})
            self.assertFalse(any(x["id"]==j for x in dog.list_state()["inbox"]))
        finally:
            dog.save_settings({"habits":{"weekly":{"delivery":old}}})

    def test_question_to_todo(self):
        task=core.create_task({"title":"评审后回复"})
        with core.db() as con:
            q=dog._enqueue(con,"qa:ask","task","追问",{"proposal":"确认排期"},task=dog._task(con,task["id"]))
            dog._change(con,dog._job(con,q),"等你回复")
        dog.action({"action":"reply","reply_action":"create","id":q,"day":core.today(),"title":"确认修改后的排期","quadrant":"11"})
        with core.db() as con:
            job=dog._job(con,q)
            self.assertEqual(job["status"],"已完成")
            row=dog._task(con,job["payload"]["managed_task"])
            self.assertEqual(row["title"],"确认修改后的排期")
        core.update_task(row["id"],{"status":"已完成"})
        self.assertTrue(any(c["source"]==task["id"] and c["decision"]=="待核对结果" for c in dog.list_state()["cards"]))

    def test_z_automatic(self):
        t=core.create_task({"title":"完成双中心迁移演练验收测试","status":"已完成"})
        req={"op":"policy","auto_follow":True,"auto_brief":True,"auto_review":True}
        puppy.dispatch(req)
        try:
            with core.db() as con:
                cfg=dog.settings(con)|{"mode":"cli"}
                puppy.automate(con,cfg)
                puppy.automate(con,cfg)
                rows=[r for r in puppy.cards(con) if r["source"]==t["id"]]
                self.assertEqual(len(rows),2)
                self.assertTrue(all(r["linked"] and not r["pending"] for r in rows))
                follow=next(r for r in rows if r["kind"]=="follow")
                self.assertEqual(dog._task(con,follow["linked"])["planned_date"],str(dog._workday(date.today(),1)))
                brief=next(r for r in rows if r["kind"]=="brief")
                job=dog._job(con,brief["linked"])
                self.assertTrue(dog._prepare(con,job,cfg))
                self.assertTrue(job["local_engine"])
                self.assertNotIn("authorization",job["payload"])
                self.assertEqual(len(core.rows("SELECT id FROM tasks WHERE title=?",("跟进 · "+t["title"],),connection=con)),1)
        finally:
            puppy.dispatch({"op":"policy","auto_follow":False,"auto_brief":False,"auto_review":False})

    def test_settings(self):
        dog.save_settings({'enabled':False})
        try:
            with self.assertRaises(ValueError):
                puppy.dispatch({'op':'chat','question':'test'})
            self.assertEqual(dog.list_state()['cards'],[])
        finally:
            dog.save_settings({'enabled':True})


if __name__=='__main__':
    unittest.main()
