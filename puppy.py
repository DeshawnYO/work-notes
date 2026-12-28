"""Local work signals and user-confirmed conversations for Puppy Assistant."""
from datetime import date, datetime, timedelta
import json
import re
import core
import dog_assistant as dog

DEFAULTS = {"auto_all": False, "ai_reminders": True, "follow": True, "reports": True, "risks": True, "level": "标准",
            "quiet": "", "audience": "部门领导", "desktop": True, "auto_follow": False, "auto_brief": False, "auto_review": False}
STEPS = (
    ("drill", "演练", "复盘完成|已复盘|完成.*复盘|问题已闭环", "演练结果核对了吗？要不要再确认遗留问题和正式切换时间？"),
    ("release", "上线|投产", "已验收|验证通过|运行正常|效果已确认", "上线后运行情况怎么样？需要安排一次效果验证吗？"),
    ("quote", "询价|等待报价|索取报价", "已收到报价|报价已确认", "报价单收到了吗？我可以帮你安排下一次跟进。"),
    ("approval", "提交.*审批|提交.*立项|报批", "审批通过|已批复|已驳回", "审批有结果了吗？要不要再跟进一下？"),
    ("review", "需求评审|完成评审", "排期已定|已排期|已确认排期|收到排期|已提测", "评审后有开发排期了吗？"),
)
RISK = r"需.{0,4}协调|阻塞|延期|严重故障|卡点|无法推进"
DONE = r"演练|上线|投产|验收|通过评审|降本|节约|迁移|试点|交付|签约|结项|突破"
NEG = r"取消|暂缓|尚未|未完成|计划进行|准备开展|拟开展"


def prefs(con):
    return DEFAULTS | json.loads(core.setting("puppy_policy", "{}", connection=con))


def add(con, kind, tid, stage, why):
    con.execute("""INSERT OR IGNORE INTO puppy_cards(id,kind,source,stage,description,created)
                   VALUES(?,?,?,?,?,?)""", (core.uid(), kind, tid, stage, why, core.now()))


def scan(con, force=False):
    policy = prefs(con)
    if not force and core.setting("puppy_scan", "", connection=con) > (datetime.now().astimezone()-timedelta(minutes=2)).isoformat():
        return
    core.put_setting("puppy_scan",core.now(),connection=con)
    today = core.today()
    recent = str(date.today()-timedelta(days=13))
    rows = core.rows("""SELECT t.*,p.classification FROM tasks t LEFT JOIN projects p ON p.id=t.project_id
        WHERE t.status!='已取消' AND p.deleted_at IS NULL AND (t.updated_at>=? OR
        (t.status!='已完成' AND (t.followup_date<=? OR t.due_date<=?)))
        AND NOT EXISTS (SELECT 1 FROM puppy_cards c WHERE c.linked=t.id)
        AND NOT EXISTS (SELECT 1 FROM dog_jobs j WHERE j.kind='task' AND json_extract(j.payload,'$.managed_task')=t.id)
        ORDER BY t.updated_at DESC LIMIT 400""", (recent,today,today),connection=con)
    for t in rows:
        done = t["status"] == "已完成"
        text = t["title"]+" "+(t["details"] or "")
        tid = t["id"]
        due = not done and any(v and v <= today for v in (t["followup_date"],t["due_date"]))
        risk = dog._risk(t)
        if policy["reports"] and (risk or (done and not re.search(NEG,text) and
            (re.search(DONE,text) or (policy["level"]=="积极" and t["important"])))):
            if policy["level"]!="轻量" or risk or t["classification"]=="立项项目":
                add(con,"brief",tid,"risk" if risk else "progress",
                    "存在阻塞或协调信号，建议尽早说明影响和需要的支持。" if risk else
                    "记录中出现交付或阶段成果，建议同步已完成的节点、实际结果和下一步。")
        if not policy["follow"]:
            continue
        if due or (risk and policy["risks"]):
            add(con,"follow",tid,"due","这件事到了跟进节点或遇到阻塞。现在有进展了吗？")
        elif policy["level"]!="轻量" and not re.search(NEG,text):
            for stage, trigger, stop, why in STEPS:
                if re.search(trigger,text) and not re.search(stop,text) and (done or stage in ("quote","approval")):
                    add(con,"follow",tid,stage,why)
                    break


def cards(con):
    policy = prefs(con)
    rows = core.rows("""SELECT c.*,t.title,t.project_id,t.status,t.details,t.due_date,t.followup_date,
        t.updated_at,p.name AS project,p.classification,j.status AS job_status,
        json_extract(j.payload,'$.reported') AS reported,child.status AS child_status
        FROM puppy_cards c JOIN tasks t ON c.source=t.id LEFT JOIN projects p ON p.id=t.project_id
        LEFT JOIN dog_jobs j ON j.id=c.linked LEFT JOIN tasks child ON child.id=c.linked
        WHERE p.deleted_at IS NULL AND t.status!='已取消'
        ORDER BY c.created DESC,t.updated_at DESC,c.id""",connection=con)
    stops = {s:end for s,_,end,_ in STEPS}
    result = {}
    config=dog.settings(con)
    for r in rows:
        brief = r["kind"]=="brief"
        if not policy["reports" if brief else "follow"]:
            continue
        stage = r["stage"]
        if not r["decision"]:
            if stage in ("review","progress"):
                habit=config["habits"]["department" if brief else "followup"]
                if not habit["enabled"] or not dog._matches(r,habit.get("scope","all"),habit.get("keyword","")):
                    continue
                if brief and habit.get("day",-4)!=-4:
                    continue
                if habit.get("time") and (brief or not (policy["auto_all"] or habit.get("delivery")=="auto")):
                    due=dog._workday(date.fromisoformat(r["created"][:10]),habit.get("days",0))
                    if not brief and r["followup_date"]:
                        due=date.fromisoformat(r["followup_date"])
                    if dog._clock(due,habit["time"])>core.now():
                        continue
            if stage=="risk" and (not policy["risks"] or not dog._risk(r)):
                continue
            if policy["level"]=="轻量" and not brief and stage!="due":
                continue
            if policy["level"]=="轻量" and stage=="progress" and r["classification"]!="立项项目":
                continue
            if stage in stops and stage not in ("approval","quote") and r["status"]!="已完成":
                continue
            if stage in stops and not any(s==stage and re.search(term,r["title"]+" "+(r["details"] or "")) for s,term,_,_ in STEPS):
                continue
            if stage=="progress" and (re.search(NEG,r["title"]) or (r["status"]!="已完成" and "识别到" not in r["description"])):
                continue
            if stage in ("risk","due") and r["status"]=="已完成":
                continue
            if stage=="due":
                risk=policy["risks"] and dog._risk(r)
                due,follow=r["due_date"],r["followup_date"]
                due_open=due and due<=core.today() and due!=core.setting("deadline_closed:"+r["source"],connection=con)
                follow_open=follow and follow<=core.today() and follow!=core.setting("followup_closed:"+r["source"],connection=con)
                if not (risk or due_open or follow_open):
                    continue
                # The home page already groups scheduled alerts by date.
                r["date_alert"]=bool(not risk and (follow_open or (due_open and due==core.today())))
            if stage in stops and re.search(stops[stage],r["title"]+" "+(r["details"] or "")):
                continue
            if stage=="review" and (core.one("SELECT 1 FROM dog_jobs WHERE source_id=? AND kind='task' AND (status='等你回复' OR json_extract(payload,'$.handled_followup')=1)",(r["source"],),connection=con)
                    or any(x["planned_date"] for x in dog._requirements(con,r))):
                continue
        if r["decision"]=="已汇报":
            pass
        elif r["reported"]:
            r["decision"]="已汇报"
        elif r["job_status"]=="已完成":
            r["decision"]="材料已完成"
        elif r["child_status"]=="已完成" and r["decision"]=="已安排":
            r["decision"]="待核对结果"
            r["description"]="后续待办已完成，最终结果也确认了吗？如仍有问题，可以再安排下一步。"
        elif r["decision"]=="已安排" and (r["child_status"]=="已取消" or r["job_status"]=="已取消"):
            r["decision"]="已取消"
        elif r["decision"]=="已安排" and not r["child_status"] and not r["job_status"]:
            r["decision"]="关联记录已移除"
        if stage=="model" and not r["decision"] and r["status"]=="已完成":
            continue
        day = r["until_day"]
        r["pending"] = (not r["decision"] or r["decision"]=="待核对结果") and day<=core.today()
        if stage=="progress" and "演练" in r["title"]:
            r["description"]="这次演练是一个阶段节点。建议把实际结果、遗留问题和下一步切换计划一起说明，未确认的结论先留空。"
        r["audience"] = "CEO 双周汇报" if r["classification"]=="立项项目" and stage not in ("risk","coordinate") else policy["audience"]
        r["format"] = "及时沟通" if stage in ("risk","coordinate") else "专项汇报" if r["classification"] in ("立项项目","重要项目") else "例行汇报"
        key = (r["project_id"],stage) if brief and r["project_id"] and r["pending"] else r["id"]
        if not brief and r["pending"] and not r["decision"]:
            key=("follow",r["source"])
        ref = {"id":r["source"],"card":r["id"],"title":r["title"],"date":r["updated_at"][:10],"updated":r["updated_at"]}
        r.pop("details")
        if key not in result:
            r["refs"]=[]
            result[key]=r
        result[key]["refs"].append(ref)
    dates={}
    habit=config["habits"]["followup"]
    for card in result.values():
        if card["kind"]=="brief" and card["pending"]:
            sources=[dog._task(con,ref["id"]) for ref in card["refs"]]
            card["outline"]=dog._outline("department",[t for t in sources if t])
        if card["kind"]=="follow" and card["pending"] and (policy["auto_all"] or habit.get("delivery") in ("auto","draft")):
            delay=habit["days"] if card["stage"]=="review" else 1
            if delay not in dates:
                dates[delay]=str(dog._workday(date.today(),delay))
            day=card["followup_date"] or ""
            card["suggested_day"]=day if day>=core.today() else dates[delay]
            prefix={"review":"确认研发排期","drill":"核实演练结果","release":"确认上线效果","approval":"确认审批结果","quote":"确认报价"}.get(card["stage"],"跟进")
            card["proposal"]=(prefix+" · "+card["title"])[:140]
        card["stamp"]=dog._digest(card["refs"])
    return sorted(result.values(),key=lambda c:(not c["pending"],c["stage"]!="risk",c["kind"]!="brief"))


def inbox(rows, jobs, autonomous=False):
    """Ordered references shared by main window, work feed and desktop."""
    entries=[]
    def add_item(source, row, category, rank):
        entries.append({"source":source,"id":row["id"],"category":category,"rank":rank})
    asking={job["source_id"] for job in jobs if job["status"]=="等你回复" and job["notify"]}
    for card in rows:
        if autonomous:
            continue
        if card["pending"] and not (card["kind"]=="follow" and card["source"] in asking):
            urgent=card["stage"] in ("risk","due","coordinate")
            add_item("card",card,card["kind"],0 if urgent else 2 if card["kind"]=="follow" else 3)
    for job in jobs:
        if job.get("silent"):
            continue
        status=job["status"]
        if status=="已完成" and job["seen"] and job.get("dismissed"):
            continue
        if status=="等你回复" and job["notify"]:
            add_item("job",job,"follow",1)
        elif status=="待授权" or job["needs_review"] or job["on_hold"]:
            add_item("job",job,"confirm",1)
        elif status=="已完成" and not job["seen"] and job["result"] and job["kind"]!="task":
            add_item("job",job,"result",4)
        elif status=="异常" and job["kind"]!="task":
            add_item("job",job,"confirm",1)
    return sorted(entries,key=lambda e:e["rank"])


def register_followup(con, task, data):
    day=core.validate_day(data.get("day"))
    title=dog.short(data.get("title"),140)
    q=data.get("quadrant","01")
    if not title or not day or day<core.today() or q not in ("11","10","01","00",""):
        raise ValueError("请确认待办名称、日期与分类")
    existing=core.one("""SELECT id FROM tasks WHERE title=? AND project_id IS ?
        AND status NOT IN ('已取消','已完成')""",(title,task["project_id"]),connection=con)
    if existing:
        if existing["id"]==task.get("source",task.get("id")):
            raise ValueError("这就是原待办，请填写下一步要做的事")
        return existing["id"],True
    values={"title":title,"planned_date":day,"followup_date":day if day>core.today() else None,"project_id":task["project_id"],
            "details":"跟进来源 · "+task["title"]}
    if q:
        values.update(important=int(q[0]),urgent=int(q[1]))
    return core.create_task(values,connection=con)["id"],False


def decide(con,data,*,current_card=None):
    # Automation already holds a write transaction and a fresh snapshot of all cards.
    row = current_card or next((r for r in cards(con) if r["id"]==data.get("id")),None)
    if not row:
        raise ValueError("来源已更新，请重新查看")
    op = data.get("choice")
    if data.get("stamp") and data["stamp"]!=dog._digest(row["refs"]):
        raise ValueError("来源内容已变化，请重新查看")
    ids = [i["card"] for i in row["refs"]]
    if data.get("ids")!=ids:
        raise ValueError("关联事项发生变化，请重新确认范围")
    if row["decision"] and row["decision"]!="待核对结果" and not (op=="已汇报" and row["decision"]=="材料已完成"):
        raise ValueError("这项工作已经处理")
    link = row["linked"]
    day = ""
    reused=False
    if op=="登记":
        link,reused=register_followup(con,row,data)
        op="已安排"
    elif op=="稍后":
        day=core.validate_day(data.get("day")) or str(dog._workday(date.today(),1))
        if day<=core.today():
            raise ValueError("请选择之后的日期")
        op="已安排" if row["decision"]=="待核对结果" else ""
    elif row["kind"]=="follow":
        if op=="需要协调":
            if not prefs(con)["reports"]:
                raise ValueError("请先在工作习惯中开启汇报机会")
            add(con,"brief",row["source"],"coordinate","你标记了需要协调的工作，建议向领导说明阻塞原因、影响和需要的支持。")
            day=str(dog._workday(date.today(),1))
            op="已安排" if row["decision"]=="待核对结果" else ""
        elif op not in ("已闭环","无需跟进"):
            raise ValueError("跟进操作无效")
    elif op in ("口头汇报","PPT 大纲","周报素材"):
        note=dog.short(data.get("note"),500)
        kind="weekly" if op=="周报素材" else "department"
        payload={"card_refs":[i["id"] for i in row["refs"]],
                 "note":row["audience"]+" · "+op+"。"+note+"。不要将演练完成推断为通过。"}
        if "outline" in data:
            outline = dog.short(data["outline"],30000)
            if not outline or dog._empty_result(outline):
                raise ValueError("请保留至少一项可汇报内容")
            if outline != row.get("outline"):
                payload["edited_outline"] = outline
        if op=="PPT 大纲":
            payload["note"]+="仅生成分页提纲，每页一个结论，等待确认。"
        link=dog._enqueue(con,"brief:"+row["id"],kind,op+" · "+(row["project"] or row["title"]),payload)
        op="已安排"
    elif op not in ("已汇报","暂不汇报"):
        raise ValueError("请选择汇报方式")
    con.executemany("UPDATE puppy_cards SET decision=?,until_day=?,linked=? WHERE id=?",
                    [(op,day,link,i) for i in ids])
    return {"linked":link,"decision":op,"reused":reused}


def thread(con,tid):
    if not tid:
        return []
    row=core.one("SELECT messages FROM puppy_threads WHERE id=?",(tid,),connection=con)
    if not row:
        raise ValueError("会话已移除，请新建对话")
    return json.loads(row["messages"])


def context(con,scope):
    mode=scope.get("type","none")
    if mode=="none":
        return [],False,[]
    if mode=="result":
        job=dog._job(con,scope.get("id"))
        if job["status"]!="已完成" or not job["result"]:
            raise ValueError("成果已更新，请重新选择")
        turn=resolved_turn(con,{"job":job["id"]})
        protected=turn["private"] or any(not (t:=dog._task(con,ref)) or t["local_only"] for ref in turn["refs"])
        if len(turn["answer"])>16000:
            raise ValueError("成果较长，请选中要讨论的部分")
        return [turn["answer"]],bool(protected or job["payload"].get("project_docs")),turn["refs"]
    if mode=="project_md":
        pid=scope.get("id")
        project=core.one("SELECT local_only FROM projects WHERE id=? AND deleted_at IS NULL",(pid,),connection=con)
        path=scope.get("path","")
        if not project or not path.lower().endswith(".md"):
            raise ValueError("请从项目中重新选择 Markdown 文档")
        source=core.read_file(pid,path)
        if not source["editable"] or source["modified_ns"]!=scope.get("version"):
            raise ValueError("文档已更新或不可读取，请重新引用")
        text=scope.get("excerpt") or source["body"]
        if len(text)>12000 or not text.strip():
            raise ValueError("请选中一段不超过 12000 字的正文")
        return [text],bool(project["local_only"]),[]
    if mode=="text":
        return [dog.short(scope.get("text"),12000)],True,[]
    if mode=="task":
        ids=[scope.get("id")]
    else:
        start=core.validate_day(scope.get("start"))
        end=core.validate_day(scope.get("end"))
        if not start or not end or start>end or mode not in ("period","project"):
            raise ValueError("请先确认工作范围")
        pid=scope.get("id") if mode=="project" else None
        if mode=="project" and not pid:
            raise ValueError("请选择项目")
        ids=[r["id"] for r in core.rows("""SELECT id FROM tasks WHERE status!='已取消'
            AND (? IS NULL OR project_id=?) AND (planned_date BETWEEN ? AND ?
            OR (planned_date IS NULL AND substr(created_at,1,10) BETWEEN ? AND ?) OR substr(completed_at,1,10) BETWEEN ? AND ?
            OR EXISTS (SELECT 1 FROM subtasks s WHERE s.task_id=tasks.id AND substr(s.updated_at,1,10) BETWEEN ? AND ?))
            ORDER BY updated_at DESC LIMIT 51""",(pid,pid)+(start,end)*4,connection=con)]
        if len(ids)>50:
            raise ValueError("匹配超过 50 条，请缩短日期范围或选择项目")
    tasks=[t for i in ids if (t:=dog._task(con,i))]
    if mode=="task" and not tasks:
        raise ValueError("事项已移除")
    return [dog._fact(t) for t in tasks],any(t["local_only"] for t in tasks),[t["id"] for t in tasks]



def automate(con, config):
    """Only local, reversible actions. Never confirm outcomes, send material or close a source task."""
    policy = prefs(con)
    if not config["enabled"]:
        return
    if not (policy["auto_all"] or policy["auto_follow"] or policy["auto_brief"] or
            any(config["habits"][k].get("delivery") in ("auto","draft") for k in ("department","followup"))):
        return
    for card in cards(con):
        if not card["pending"]:
            continue
        if card["decision"]:
            if policy["auto_all"] and card["decision"]=="待核对结果":
                # A completed follow-up is evidence of work, not proof of business closure.
                con.execute("UPDATE puppy_cards SET decision='跟进已完成' WHERE id=?", (card["id"],))
            continue
        brief = card["kind"] == "brief"
        mode=config["habits"]["department" if brief else "followup"].get("delivery","inherit")
        if policy["auto_all"]:
            mode="auto"
        if mode=="inherit":
            mode="auto" if policy["auto_brief" if brief else "auto_follow"] else "remind"
        if mode=="remind" or (mode=="draft" and not brief):
            continue
        if not brief and card["stage"] == "due":
            if policy["auto_all"]:
                con.execute("UPDATE puppy_cards SET decision='已保留原待办' WHERE id=?",(card["id"],))
            continue  # A deadline alone does not justify duplicating an active task.
        request = {"id":card["id"], "stamp":card["stamp"], "ids":[r["card"] for r in card["refs"]]}
        if brief:
            request.update(choice="口头汇报", note=config["habits"]["department"].get("note") or "整理已确认进展和下一步。")
        else:
            request.update(choice="登记", day=card.get("suggested_day") or str(dog._workday(date.today(),1)),
                           title=card.get("proposal") or ("跟进 · "+card["title"])[:140])
        con.execute("SAVEPOINT puppy_auto")
        try:
            linked = decide(con,request,current_card=card)["linked"]
            if brief:
                job = dog._job(con,linked)
                dog._change(con,job,"准备做",payload=job["payload"] | {"delivery":mode,"auto_brief":True})
            else:
                if policy["auto_all"]:
                    continue
                jid = dog._enqueue(con,"auto:"+card["id"],"review","已安排后续跟进",
                                   {"source_refs":[card["source"]],"private":True,"chat":True})
                dog._change(con,{"id":jid},"已完成",result=f"我把「{request['title']}」放在了 {request['day']} 的待办里。\n{card['description']}")
        except ValueError:
            con.execute("ROLLBACK TO puppy_auto")
        finally:
            con.execute("RELEASE puppy_auto")


def period_scope(scope):
    if not isinstance(scope,dict) or scope.get("type")!="period":
        return None
    start,end=core.validate_day(scope.get("start")),core.validate_day(scope.get("end"))
    if not start or not end or start>end:
        raise ValueError("请确认时间范围，开始日期不能晚于结束日期")
    return {"type":"period","start":start,"end":end}


def append_turn(con,tid,turn):
    messages=thread(con,tid)
    messages.append({"refs":[],"private":False,"label":"","time":core.now(),**turn})
    tid=tid or core.uid()
    con.execute("""INSERT INTO puppy_threads VALUES (?,?,?,?) ON CONFLICT(id)
        DO UPDATE SET messages=excluded.messages,updated=excluded.updated""",
        (tid,messages[0]["question"][:40],dog.encode(messages),core.now()))
    return {"id":tid,"messages":messages}


def link_job(con,data,jid):
    if "thread_id" not in data:
        return {"id":jid}
    tid=data.get("thread_id") or ""
    job=dog._job(con,jid)
    period=period_scope(data.get("period"))
    label=(period["start"]+" 至 "+period["end"]) if period else ""
    result=append_turn(con,tid,{"job":jid,"question":data.get("request_title","")[:120] or "请准备"+job["title"],
                                "answer":"","label":label,"period":period})
    return {"id":jid,"thread":result}


def resolved_turn(con,turn):
    if not turn.get("job"):
        return turn
    job=dog._job(con,turn["job"])
    while job["kind"].startswith("ppt"):
        job=dog._job(con,job["payload"]["report_id"])
    payload=job["payload"]
    refs=payload.get("source_refs",[]) or payload.get("card_refs",[])
    if job["source_id"]:
        refs=[job["source_id"],*refs]
    current=dog._job(con,turn["job"])
    protected=any(not core.one("SELECT id FROM projects WHERE id=? AND local_only=0 AND deleted_at IS NULL",(pid,),connection=con) for pid in payload.get("project_docs",[]))
    return turn | {"answer":current["result"] if current["status"]=="已完成" else current["status"],
                   "private":bool(protected or payload.get("private") or payload.get("local_result")),"refs":refs}


def capture_request(question):
    """Parse an explicit creation command locally. Never turn quoted questions or model output into writes."""
    if re.search(r"[?？]$|^(不要|别|如何|怎么|能否|如果)",question):
        return None
    match=re.fullmatch(r"(?:请)?(?:帮我|给我|替我|麻烦你)?(?:添加|新建|创建|新增|登记|加|建|记|写|做|安排)?(?:一?[条个项笔份篇])?(待办(?:事项|任务)?|随手记录|随手记|笔记|速记|备忘录)(?:一下)?[：:，,\s]*(.+)", question,re.S)
    if re.match(r"^(?:请)?(?:帮我|给我)?(?:随手记一下|随手记录一下)",question):
        match=None
    if match and (re.search("添加|新建|创建|新增|登记|加|建|记|写|做|安排",question[:match.start(1)]) or re.match(r"^(?:待办(?:事项|任务)?|随手记录|随手记|笔记|速记|备忘录)[：:\s]",question)):
        kind="task" if match[1].startswith("待办") else "note"
        body=match[2].strip()
    else:
        note=re.fullmatch(r"(?:请)?(?:帮我|给我)?(?:随手记一下|随手记录一下|记一下|记下来|记录一下|记一笔)[：:，,\s]*(.+)",question,re.S)
        task=re.fullmatch(r"(?:请)?(?:帮我|给我)?((?:今天|明天|后天|下周[一二三四五六日天])?)提醒我[：:，,\s]*(.+)",question,re.S)
        suffix=re.fullmatch(r"(?:请)?(?:帮我)?把(.+?)(?:加到|添加到|加入|记到|存到|保存到)(待办(?:事项)?|随手记录|随手记|笔记)",question,re.S)
        if note:
            return ("note",note[1],None) if note[1].strip(" ：:，,。") else None
        if suffix:
            kind,body=("task" if suffix[2].startswith("待办") else "note"),suffix[1].strip("「」“” ")
        elif task:
            kind,body="task",task[1]+task[2]
        else:
            return None
    if body in ("事项","任务","一下","录","录一下") or not body.strip(" ：:，,。") or body.startswith(("有哪些","列表","是什么","怎么","如何","一览","都有哪些","里","中")):
        return None
    if kind=="note":
        return kind,body,None
    today=date.today()
    when=today
    prefix=re.match(r"^(今天|明天|后天|下周[一二三四五六日天]|\d{4}-\d{2}-\d{2})[，,\s]*(.+)",body,re.S)
    if prefix:
        word,body=prefix.groups()
        if word.startswith("下周"):
            when=today+timedelta(days=7-today.weekday()+"一二三四五六日".index(word[-1].replace("天","日")))
        elif word[0].isdigit():
            when=date.fromisoformat(core.validate_day(word))
        else:
            when=today+timedelta(days=["今天","明天","后天"].index(word))
    if not body.strip(" ：:，,。"):
        return None
    return kind,body.strip(),str(when)


def capture_turn(tid,question,command,period):
    import notes
    kind,body,day=command
    with core.db() as con:
        con.execute("BEGIN IMMEDIATE")
        if not dog.settings(con)["enabled"]:
            raise ValueError("助手已关闭")
        turn={"question":question,"period":period}
        if kind=="task":
            item=core.create_task({"title":body,"planned_date":day},connection=con)
            turn.update(answer=f"已加入 {day} 的待办清单。\n{body}",refs=[item["id"]],task_id=item["id"])
        else:
            note=notes.prepare_capture(con,body)
            turn.update(answer="已保存到随手记录。\n"+body,private=True,note_id=note["id"])
        response=append_turn(con,tid,turn)
    if kind=="note":
        try:
            notes.finish_capture(note["id"])
        except (OSError,ValueError):
            response["pending"]=True
    return response | {"created":kind}


class ChatUnavailable(ValueError):
    """A display-safe error for the chat retry controls."""


def chat_connection(con,cfg):
    mode=cfg["mode"]
    if mode=="basic":
        return {"mode":mode,"label":"本机整理","id":"","direct":False,"available":True}
    available=True
    if mode=="cli":
        label=cfg["daily_agent"]
        path=cfg["paths"].get(label,"")
        try:
            resolved=dog.dog_cli.executable(label,path)
        except (ValueError,OSError):
            resolved=""
            available=False
        identity=[mode,label,path,resolved]
    else:
        profile=core.one("SELECT id,provider,model,name,base_url FROM model_profiles WHERE id=? AND provider=?",
                         (cfg["profile"],mode),connection=con)
        available=bool(profile)
        label=profile["name"]+" · "+profile["model"] if profile else "云端模型" if mode=="online" else "本地 Ollama"
        identity=[mode,profile]
    key=dog._digest(identity)
    direct=available and mode in ("online","cli") and core.setting("chat_direct:"+key,connection=con)=="1"
    return {"mode":mode,"label":label,"id":key,"direct":direct,"available":available}


def chat_control(data):
    op=data["op"]
    with core.db() as con:
        if op=="chat-direct":con.execute("BEGIN IMMEDIATE")
        cfg=dog.settings(con)
        target=chat_connection(con,cfg)
        if target["id"]!=data.get("connection") or cfg["mode"]=="basic":
            raise ValueError("当前对话连接已变化，请重新核对")
        if op=="chat-direct":
            value=data.get("enabled")
            if type(value) is not bool or cfg["mode"] not in ("cli","online") or (value and not target["available"]):
                raise ValueError("请先配置可用的对话连接")
            core.put_setting("chat_direct:"+target["id"],"1" if value else "0",connection=con)
            return target | {"direct":value}
    if not cfg["enabled"]:raise ValueError("请先启用助理")
    agent=cfg["daily_agent"]
    try:
        if op=="chat-login":
            if cfg["mode"]!="cli":raise ValueError()
            dog.dog_cli.login_agent(agent,cfg["paths"].get(agent,""))
        elif cfg["mode"]=="cli":
            dog.probe_agent({"agent":agent})
        else:
            if not core.call_model(dog.ready(cfg),"请仅回复：连接成功",timeout=25).strip():
                raise ValueError()
    except Exception:
        raise ChatUnavailable("登录未完成，请重新登录。" if op=="chat-login" else
                              "验证没通过，请检查登录状态或网络后重试。" if cfg["mode"]=="cli" else
                              "验证没通过，请检查模型服务和连接配置。") from None
    with core.db() as con:
        current=dog.settings(con)
        if not current["enabled"] or chat_connection(con,current)["id"]!=target["id"]:
            raise ValueError("连接已切换，请重新验证")
    return {"ok":True}


def converse(data):
    tid=data.get("id","")
    question=dog.short(data.get("question"),3000)
    if not question:
        raise ValueError("请告诉我你想处理什么")
    period=period_scope(data.get("scope"))
    command=capture_request(question)
    if command:
        return capture_turn(tid,question,command,period)
    with core.db() as con:
        cfg=dog.settings(con)
        if not cfg["enabled"]:
            raise ValueError("请先启用助理")
        scope=data.get("scope") or {}
        original=thread(con,tid)
        # Receipts belong in the transcript only. Query created tasks through the active range.
        dialogue=[m for m in original if not (m.get("note_id") or m.get("task_id"))]
        history=[resolved_turn(con,m) for m in dialogue if m.get("period")==period]
        # Switching ranges narrows both data and conversation. Local-only restrictions stay with the thread.
        facts,local,ids=context(con,data.get("scope",{}))
        local=local or any(m.get("private") for m in dialogue)
        for turn in history:
            if turn.get("project_md") and not core.one("SELECT id FROM projects WHERE id=? AND deleted_at IS NULL AND local_only=0",(turn["project_md"],),connection=con):
                local=True
            if turn["private"]:
                local=True
        refs={ref for turn in history for ref in turn["refs"]}
        for ref in refs:
            task=core.one("""SELECT p.local_only,p.deleted_at FROM tasks t LEFT JOIN projects p ON t.project_id=p.id
                            WHERE t.id=? AND t.status!='已取消'""",(ref,),connection=con)
            if not task or task["local_only"] or task["deleted_at"]:
                local=True
                break
        external=cfg["mode"] in ("online","cli")
        if external and local:
            raise ValueError("本次引用或历史中含本地资料。请使用本机整理或 Ollama，或新建无引用对话。")
        packet={"本次要求":question,"工作资料":facts,"引用说明":dog.short(data.get("label"),100),
                "近期对话":[[m["question"],m["answer"]] for m in history[-6:]]}
        if period:
            packet["工作时间范围"]=period["start"]+" 至 "+period["end"]
        if len(dog.encode(packet))>48000:
            raise ValueError("资料较长，请缩小引用范围或新建对话")
        connection=chat_connection(con,cfg)
        if cfg["mode"]=="cli" and not connection["available"] and data.get("connection")==connection["id"]:
            raise ChatUnavailable("请先安装 "+connection["label"]+"。")
        if cfg["mode"] in ("ollama","online") and not connection["available"]:
            raise ChatUnavailable("未找到已配置的模型，请检查连接。")
        stamp=dog._digest([cfg,packet,ids,tid,len(history),connection["id"]])
        approved=data.get("approved")==stamp
        direct=connection["direct"] and data.get("connection")==connection["id"] and "approved" not in data
        if external and not (approved or direct):
            return {"preview":packet,"stamp":stamp,"target":connection["label"],"connection":connection}
        if external and approved and data.get("remember") is True and connection["available"]:
            core.put_setting("chat_direct:"+connection["id"],"1",connection=con)
    if cfg["mode"]=="basic":
        title="本机整理 · 共 "+str(len(facts))+" 条记录"
        lines=[("✓ " if f["status"]=="已完成" else "○ ")+f["title"]+" · "+f["status"]
               if isinstance(f,dict) else f[:2000] for f in facts]
        answer=(title+"\n\n"+"\n".join(lines) if facts else "我还没有可整理的记录，点 @ 选一段时间、项目或待办吧。")
        answer+="\n\n当前只做本机摘录。需要分析或改写时，请连接模型。"
    else:
        try:
            answer=dog._analyze(cfg,"用中文作为工作助理回答 JSON 中的本次要求。仅依据资料，区分计划和结果。"
                "不执行命令，不读其他文件，不声称已创建、发送或修改。缺关键信息时给出简短选项。",packet,
                lambda:dog.settings()==cfg)
        except (OSError,ValueError,RuntimeError,KeyError,IndexError,TypeError) as exc:
            if dog.settings()!=cfg:
                raise ValueError("连接设置已变化，请重新核对") from None
            if isinstance(exc,ValueError) and any(word in str(exc) for word in ("严格本地","不在本机","HTTPS","跳转","超过允许大小")):
                raise
            if "登录" in str(exc) or getattr(exc,"code",None) in (401,403):
                raise ChatUnavailable("登录状态或访问权限需要重新确认。") from None
            raise ChatUnavailable("连接失败或响应超时，请重新验证连接。") from None
    if not str(answer).strip():
        raise ChatUnavailable("没有收到模型回复，请重新验证连接。")
    with core.db() as con:
        con.execute("BEGIN IMMEDIATE")
        if scope.get("type") in ("project_md","result") and context(con,scope)[0]!=facts:
            raise ValueError("引用内容发生变化，请重新选择")
        if cfg!=dog.settings(con) or original!=thread(con,tid):
            raise ValueError("设置或对话已变化，请重新核对后再试")
        return append_turn(con,tid,{"question":question,"answer":str(answer)[:16000],"refs":ids,
                                   "private":bool(local),"project_md":scope.get("id") if scope.get("type")=="project_md" else None,"period":period,"label":dog.short(data.get("label"),100)})


def dispatch(data):
    op=data.get("op")
    if op=="chat":
        return converse(data)
    if op in ("chat-direct","chat-login","chat-verify"):
        return chat_control(data)
    with core.db() as con:
        if op in ("policy","scan","decide","remove","save-report"):
            con.execute("BEGIN IMMEDIATE")
        if not dog.settings(con)["enabled"] and op!="policy":
            raise ValueError("请先启用 Puppy Assistant")
        if op=="policy":
            policy=prefs(con)
            for key in ("auto_all","ai_reminders","follow","reports","risks","desktop","auto_follow","auto_brief","auto_review"):
                if key in data:
                    policy[key]=data[key] is True
            if data.get("level") in ("轻量","标准","积极"):
                policy["level"]=data["level"]
            if "audience" in data:
                policy["audience"]=dog.short(data["audience"],32) or "部门领导"
            if "pause" in data:
                policy["quiet"]=(datetime.now().astimezone()+timedelta(hours=1)).isoformat() if data["pause"] else ""
            core.put_setting("puppy_policy",dog.encode(policy),connection=con)
            config = dog.settings(con)
            if "ai_reminders" not in data and config["enabled"]:
                scan(con,True)
                if policy["auto_all"]:
                    dog.apply_autonomy(con)
                    automate(con,config)
            return policy
        if op=="scan":
            scan(con,True)
            return cards(con)
        if op=="decide":
            return decide(con,data)
        if op=="save-report":
            messages=thread(con,data["id"])
            index=int(data["index"])
            if not 0<=index<len(messages):
                raise ValueError("请重新选择对话内容")
            turns=[resolved_turn(con,m) for m in messages[:index+1] if not (m.get("note_id") or m.get("task_id"))]
            if not turns or messages[index].get("note_id") or messages[index].get("task_id"):
                raise ValueError("请先选择一段助理回复")
            refs=list(dict.fromkeys(t for m in turns for t in m["refs"]))
            key=f"conversation:{data['id']}:{index}"
            title="对话汇报 · "+turns[-1]["question"][:42]
            payload={"chat":True,"source_refs":refs,"private":any(m["private"] for m in turns),"project_docs":list({m["project_md"] for m in turns if m.get("project_md")})}
            jid=dog._enqueue(con,key,"department",title,payload)
            job=dog._job(con,jid)
            if job["status"]!="已完成":
                answer=turns[-1]["answer"]
                sources=[dog._task(con,ref) for ref in refs]
                outline=dog._outline("department",[t for t in sources if t])
                if not outline:
                    lines=[s.strip(" #*-\t") for s in answer.splitlines() if s.strip(" #*-\t")]
                    outline="## 汇报提纲（草稿）\n\n"+"\n".join("- "+line[:130] for line in lines[:6])
                dog._change(con,job,"已完成",result=outline+"\n\n## 汇报正文\n\n"+answer,
                            payload=payload | {"outline":outline})
            return link_job(con,data,jid)
        if op=="list":
            term="%"+dog.short(data.get("query"),80)+"%"
            return core.rows("""SELECT id,title,updated FROM puppy_threads WHERE title LIKE ? OR messages LIKE ?
                ORDER BY updated DESC LIMIT 100""",(term,term),connection=con)
        if op=="read":
            return [resolved_turn(con,m) for m in thread(con,data["id"])]
        if op=="remove":
            con.execute("DELETE FROM puppy_threads WHERE id=?",(data["id"],))
            return {"ok":True}
        raise ValueError("未知操作")
