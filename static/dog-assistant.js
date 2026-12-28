/* global api, esc, attr, head, state, render, page, modal, modalContent, toast */
const dog = {
  category:'all',expanded:false,inbox:[],activity:'all',search:'',resultFilters:{},
  config: null, ready: false, jobs: [], tab: 'tasks', open: '', active: '',
  reply: {answer: '', day: '', requirement: '', type: 'schedule'},
  saving: false, refreshing: false, query: '', edit: null,
};
const DOG_REPORT_LABELS = {weekly:'周报', ceo:'CEO 双周汇报', department:'部门汇报', trip:'出差报告', review:'待办回顾'};
const DOG_AGENTS = ['Qoder','Codex','Antigravity'];
const DOG_SETTINGS = [
  ['智能助手',[['dog','Puppy Assistant','AI 提醒 AI提醒 主动提醒 桌面陪伴 快捷录入 宠物 小狗 数字人 碎碎念 记忆 性格 桌面交互 隐私 自动化 免审 直接发送 云端 API Ollama 本地 CLI PPT 助手 开关 模型连接 密钥']]],
  ['日常工作',[['writing','Writing','写作 画布 模型 文件夹 文章 预设'],['reminders','工作时间与提醒','跟进 到期 下班 工作日'],['appearance','外观与主题','配色 主题'],['templates','模板管理','周报 月报 项目档案']]],
  ['数据与接入',[['data','项目自动整理','归档 时间'],['backup','存储与备份','数据 目录 备份'],['mcp','外部接入 · MCP','权限 查询 新增']]],
  ['系统',[['agent','启动与更新','开机 版本 软件 镜像 功能引导 新手']]],
];

function dogProjectType(value) {
  return '<div class="field"><label for="project-classification">项目类型</label><select name="classification" id="project-classification">' +
    dogOptions(['普通项目','重要项目','立项项目'], value || '普通项目') + '</select></div>';
}
function dogOptions(labels, selected) {
  return labels.map(item => {
    const [value, label] = Array.isArray(item) ? item : [item, item];
    return '<option value="' + attr(value) + '"' + (selected === value ? ' selected' : '') + '>' + esc(label) + '</option>';
  }).join('');
}
function dogButton(action, label, id = '', primary = false) {
  return '<button type="button" class="' + (primary ? 'primary-btn' : 'outline-btn') +
    '" data-action="dog-' + action + '" data-id="' + attr(id) + '">' + esc(label) + '</button>';
}
function dogPost(endpoint, body) {
  return api('/api/dog-assistant/' + endpoint, {method: 'POST', body});
}
function dogJob(id) {
  return dog.jobs.find(job => job.id === id);
}
function dogEntries(){
  const cards=new Map((dog.cards||[]).map(c=>[c.id,c])),jobs=new Map(dog.jobs.map(j=>[j.id,j]));
  return dog.inbox.map(x=>({...x,row:(x.source==='card'?cards:jobs).get(x.id)})).filter(x=>x.row);
}

function dogReplyBox(job) {
  const matching = job.requirements || [];
  const options=ReminderActions.question(job);
  const needDate=dog.reply.type!=='close' && (dog.reply.type!=='schedule'||options.schedule);
  if(dog.reply.type==='snooze'){
    const today=localDate(new Date());
    const dates=[1,2,3,4,5,6,7,8,9,10,11,12,13,14].map(n=>addDays(today,n)).filter(d=>(state.data.task_reminder_schedule?.weekdays||[0,1,2,3,4]).includes((parseDay(d).getDay()+6)%7)).slice(0,2);
    return '<p>那我什么时候再帮你跟进？</p><div class="dog-options">'+dates.map(d=>dogButton('later',d.slice(5)+' 再问',d)).join('')+dogButton('custom','自选日期',job.id)+dogButton('fold','收起')+'</div>';
  }
  return `<form id="dog-reply-form" class="dog-reply" data-id="${attr(job.id)}">
    ${options.schedule&&dog.reply.type==='schedule'?'<div class="dog-options">'+[0,1,2].map(n=>addDays(localDate(new Date()),n)).map(d=>dogButton('pickday',d.slice(5)+' 开工',d)).join('')+'</div>':''}
    <label for="dog-answer">回复 Puppy Assistant</label>
    <input name="answer" id="dog-answer" value="${attr(dog.reply.answer)}" placeholder="${attr(options.example)}" maxlength="600">
    <label class="field">下一步<select name="type">${dogOptions([
      ['schedule',options.reply],['snooze','稍后再问'],...(job.managed_task?[]:[['create',options.plan]]),['close',options.stop]
    ], dog.reply.type==='custom'?'snooze':dog.reply.type)}</select></label>
    <div class="dog-reply-fields">
      ${needDate?`<label class="field">${dog.reply.type === 'schedule' ? '确认的排期日期' : '下次跟进日期'}<input type="date" name="day" value="${attr(dog.reply.day)}"></label>`:''}
      ${matching.length && dog.reply.type === 'schedule' ? `<label class="field">同步到需求<select name="requirement">
        ${dogOptions([['','只记录回复'], ...matching.map(item => [item.id,item.title])], dog.reply.requirement)}</select></label>` : ''}
    </div>
    <div class="row row-wrap"><button class="primary-btn">${dog.reply.type==='schedule'?options.reply:dog.reply.type==='close'?'结束跟进':dog.reply.type==='create'?'加入待办':'确定日期'}</button>${dogButton('fold','收起','')}</div>
  </form>`;
}
function dismissLabel(job){
  if(job.status==='等你回复')return ReminderActions.question(job).stop;
  if(job.status==='待授权')return '这次不授权';
  if(job.on_hold)return '这次不做了';
  if(job.status==='异常')return '不再重试';
  return job.needs_review?'保留初稿，不再提醒':'收起提醒';
}
function outlineSummary(text){
  const lines=(text||'').split('\n').filter(row=>row.trim()&&!row.startsWith('#')&&!row.startsWith('  '));
  return lines.slice(0,2).map(line=>line.replace(/^- /,'')).join('、').slice(0,120)+(lines.length>2?' 等 '+lines.length+' 项':'');
}
function jobReminder(job){
  const id=job.id, title=esc(job.title.replace(/^分析 · /,''));
  const dismiss=dogButton('dismiss',dismissLabel(job),id);
  if(job.status==='等你回复'){
    const options=ReminderActions.question(job);
    return `<div class="dog-question rem-card is-ask" data-question="${attr(id)}">
      <div class="rem-head"><span class="rem-topic is-ask">进度追问</span></div>
      <strong class="rem-title">${title}</strong><small class="rem-desc">${esc(job.question||'这件事有新进展了吗？')}</small>
      ${dog.open===id?dogReplyBox(job):`<div class="dog-options">${dogButton('ask',options.reply,id)}${job.managed_task?dogButton('edit-item','查看待办',job.managed_task):dogButton('add-todo',options.plan,id)}${dogButton('waiting','换天再问',id)}${dismiss}</div>`}
    </div>`;
  }
  const work={weekly:'周报',ceo:'双周汇报',trip:'出差报告',department:'汇报',ppt_outline:'逐页稿',ppt:'演示文稿',risk:'风险清单',review:'待办回顾'}[job.kind];
  const [topic,body,op,label,cls]=job.status==='待授权'?['待授权',title+'，请核对本次处理的资料范围。','scope','核对资料','auth']:
    job.on_hold?['例行提醒','到准备「'+title+'」的时间了，需要我现在开始吗？','begin',work?'准备'+work:'开始准备','ask']:
    job.status==='异常'?['需要处理',title+' 暂未完成。'+esc(job.error||''),'retry',work?'重新生成'+work:'再试一次','auth']:
    job.needs_review?['待核对',title+' 初稿已准备好，请您核对。','peek',work?'核对'+work:'核对初稿','ask']:
    ['成果就绪',title,'peek',job.title==='已安排后续跟进'?'查看安排':work?'查看'+work:'查看成果','ready'];
  const preview=outlineSummary(job.outline||(job.status==='已完成'?job.result:''));
  return `<div class="dog-notice rem-card is-${cls} ${job.outline&&job.kind!=='review'?'is-brief':''}" data-notice-job="${attr(id)}"><div class="rem-body"><div class="rem-head"><span class="rem-topic is-${cls}">${topic}</span></div><strong class="rem-title">${preview?title:body}</strong>${preview?`<small class="rem-desc">${esc(preview)}</small>`:''}</div>${dogButton(op,label,id)}${dismiss}</div>`;
}
function dogReminderMarkup(){
  if(!dog.config?.enabled)return '';
  return dogEntries().filter(x=>!x.row.date_alert && (dog.policy?.ai_reminders!==false||
    (x.source==='job'&&x.id===dog.open))).map(x=>x.source==='card'?Puppy.notice(x.row):jobReminder(x.row)).join('');
}
function syncReminderPanel(){
  const panel=document.querySelector('.home-side .dog-reminders');
  if(!panel)return;
  const cards=[...panel.querySelectorAll('.rem-card')];
  panel.hidden=!cards.length;
  panel.querySelector('#notice-count').textContent=cards.length;
  const categories={all:'全部',follow:'跟进',brief:'汇报',other:'其他'};
  function group(el){
    if(el.matches('.is-follow,.is-ask[data-question]'))return 'follow';
    return el.matches('.is-brief')?'brief':'other';
  }
  const count=key=>cards.filter(c=>key==='all'||group(c)===key).length;
  if(!count(dog.category))dog.category='all';
  const filters=panel.querySelector('.notice-tabs');
  const tabs=cards.length>3?Object.entries(categories).filter(([key])=>count(key)).map(([key,text])=>
    `<button type="button" data-action="dog-category" data-id="${key}" aria-pressed="${dog.category===key}">${text} ${count(key)}</button>`).join(''):'';
  if(!tabs)dog.category='all';
  if(filters.dataset.tabs!==tabs){filters.innerHTML=tabs;filters.dataset.tabs=tabs}
  const visible=cards.filter(c=>dog.category==='all'||group(c)===dog.category);
  const sorted=[],seen=new Set();
  for(const el of visible)if(!seen.has(group(el))){sorted.push(el);seen.add(group(el))}
  sorted.push(...visible.filter(el=>!sorted.includes(el)));
  const block=panel.querySelector('.notice-stack');
  block.classList.toggle('expanded',dog.expanded);
  cards.forEach(el=>{
    const n=sorted.indexOf(el);
    el.style.order=String(n);
    el.hidden=n<0||(!dog.expanded&&n>=3);
  });
  const bar=panel.querySelector('.notice-more');
  const markup=cards.length>3?(visible.length>3?dogButton('expand',dog.expanded?'收起':'展开其余 '+(visible.length-3)+' 条'):'')+(dog.config?.enabled?dogButton('all-notices','查看全部'):''):'';
  if(bar.dataset.markup!==markup){bar.innerHTML=markup;bar.dataset.markup=markup}
  for(const card of cards){
    card.tabIndex=0;
    card.setAttribute('aria-haspopup','dialog');
    card.setAttribute('aria-label', '查看详情 · '+(card.querySelector('.rem-title')?.textContent||'工作提醒'));
  }
}

// Scope is structured data from the local service. Only render escaped, labelled values.
function dogReadable(data){
  const labels={task:'待办事项',tasks:'相关事项',start:'开始日期',end:'结束日期',projects:'涉及项目',project:'所属项目',
    classification:'项目类型',planned_date:'计划日期',due_date:'截止日期',followup_date:'跟进日期',completed_at:'完成时间',
    children:'子事项',status:'进度',details:'工作说明',completed:'完成情况',title:'事项名称',note:'补充说明',name:'名称',
    date:'日期',description:'说明',answer:'助理回复',question:'想请您确认',result:'工作成果',content:'内容',text:'正文'};
  function renderValue(value,key){
    if(typeof value==='boolean')return value?'已完成':'未完成';
    if(Array.isArray(value)){
      if(!value.length)return '无';
      return value.map(item=>'<section>'+renderValue(key==='近期对话'&&Array.isArray(item)?{'您的提问':item[0],answer:item[1]}:item,'')+'</section>').join('');
    }
    if(value&&typeof value==='object'){
      return Object.entries(value).filter(([,v])=>v!=null&&v!=='').map(([k,v])=>{
        const label=Object.hasOwn(labels,k)?labels[k]:/[\u3400-\u9fff]/.test(k)?k:'其他内容';
        return '<div><b>'+esc(label)+'</b><span>'+renderValue(v,k)+'</span></div>';
      }).join('')||'未填写';
    }
    const text=String(value??'').trim().replace(/^```(?:json|markdown|text)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
    if(/^[\[{]/.test(text)){
      try{return renderValue(JSON.parse(text),key)}catch{}
    }
    return esc(text.replace(/^```(?:json|markdown|text)?\s*$/gmi,'').replace(/^#{1,6}\s+/gm,'').replace(/\*\*(.+?)\*\*/g,'$1'));
  }
  return '<div class="review-list">'+renderValue(data,'')+'</div>';
}

function reminderDetail(title,body,adjust,extra=''){
  modalContent.innerHTML=`<div class="modal-inner reminder-detail"><h2 id="modal-title">${esc(title)}</h2>${body}
    <div class="form-actions"><button class="outline-btn" data-action="close-modal">关闭</button>${extra}
    <button type="button" class="primary-btn" id="notice-adjust">调整</button></div></div>`;
  state.modalKind='dog';
  modal.setAttribute('aria-labelledby','modal-title');
  modalContent.querySelector('#notice-adjust').onclick=async()=>{
    closeModal();
    try{await adjust()}catch(error){toast(error.message,true)}
  };
  modal.showModal();
}
async function adjustReminderJob(id){
  dog.filter='';
  await Puppy.go('tasks');
  dog.activity='jobs';refreshDogRows();
  const row=document.querySelector('#dog-job-rows [data-job-id="'+CSS.escape(id)+'"]');
  row?.scrollIntoView({block:'center'});
  row?.focus({preventScroll:true});
}
function previewReminder(card){
  const id=card.dataset.suggestion;
  if(id){
    const item=dog.cards.find(x=>x.id===id);
    if(!item)return;
    const evidence=item.refs.map(x=>({date:x.date,title:x.title}));
    return reminderDetail(item.title,(item.outline?dogReadable(item.outline):'')+dogReadable({project:item.project,'我的建议':item.description,
      '建议汇报给':item.audience,'相关记录':evidence}),async()=>{
        await Puppy.go(item.kind);
        document.getElementById('refs-'+item.id)?.closest('.pa-card')?.scrollIntoView({block:'center'});
      },`<button type="button" class="outline-btn" data-pa="${item.kind==='brief'?'brief':'follow'}" data-key="${attr(item.id)}">${item.kind==='brief'?'编辑提纲':'加入待办'}</button>`+item.refs.map((r,i)=>dogButton('edit-item',item.refs.length>1?'修改事项 '+(i+1):'修改事项',r.id)).join(''));
  }
  const question=card.dataset.question && dogJob(card.dataset.question);
  if(question)return reminderDetail(question.title,dogReadable({question:question.question,'相关事项':state.data.tasks.find(t=>t.id===question.source_id)?.title}),()=>adjustReminderJob(question.id),
    dogButton('edit-item','修改事项',question.source_id)+(question.managed_task?dogButton('edit-item','查看跟进待办',question.managed_task):dogButton('add-todo',ReminderActions.question(question).plan,question.id))+dogButton('reply-here',ReminderActions.question(question).reply,question.id));
  const entry=dogJob(card.dataset.noticeJob);
  if(entry&&(entry.on_hold||entry.status==='异常')){
    return reminderDetail(entry.title,dogReadable([entry.outline,entry.error].filter(Boolean).join('\n')),()=>adjustReminderJob(entry.id));
  }
  const trigger=card.querySelector('[data-action="dog-peek"],[data-action="dog-scope"]');
  if(trigger)return trigger.click();
  const carry=card.classList.contains('is-carry');
  const tasks=carry?state.data.carryover.tasks:card.classList.contains('is-close')?
    state.data.tasks.filter(t=>!['已取消','已完成'].includes(t.status)&&taskVisibleOnDay(t,state.data.carryover.date)):
    [...card.querySelectorAll('[data-action^=open-][data-id]')].map(el=>state.data.tasks.find(t=>t.id===el.dataset.id)||{title:el.textContent});
  const primary=card.querySelector('button[data-action^="open-"],.carryover-toggle');
  reminderDetail(card.querySelector('.rem-title')?.textContent||'工作提醒',
    dogReadable(tasks.map(t=>({title:t.title,status:t.status,planned_date:t.planned_date,due_date:t.due_date,followup_date:t.followup_date}))),
    ()=>{if(carry && state.carryoverOpen)card.scrollIntoView({block:'nearest'});else primary?.click()});
  modalContent.querySelectorAll('.review-list > section').forEach((el,i)=>{
    if(tasks[i]?.id)el.insertAdjacentHTML('beforeend',dogButton('edit-item','修改事项',tasks[i].id));
  });
}
function activateReminder(event){
  const card=event.target.closest('.dog-reminders .rem-card');
  if(!card || event.target.closest('button,a,input,label,select,textarea,form'))return;
  if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
  event.preventDefault();
  previewReminder(card);
}
document.addEventListener('click',activateReminder);
document.addEventListener('keydown',activateReminder);

function dogReminderView() {
  return `<section class="panel dog-reminders" hidden aria-label="有几件事想跟您说">
    <h2>${uiIcon("message")}有几件事想跟您说<small id="notice-count"></small><button type="button" data-action="dog-autonomy" class="text-btn" title="设置提醒处理方式" hidden>AI 决策</button></h2>
    <div class="notice-tabs"></div><div class="notice-stack"><div id="carryover-slot">${carryoverView()}</div><div id="dog-original-reminders"></div><div id="dog-reminder-content">${dogReminderMarkup()}</div></div><div class="notice-more"></div>
    </section><button type="button" class="model-hint text-btn" data-action="dog-settings" hidden>模型尚未连接，点此设置</button>`;
}
function dogUpdateReminders(force = false) {
  const container = document.getElementById('dog-reminder-content');
  if (!container) return;
  if (force || !container.querySelector('#dog-reply-form')) {
    const markup = dogReminderMarkup();
    if (container.dataset.rendered !== markup) {
      const stack=container.closest('.notice-stack'),y=stack.scrollTop;
      container.innerHTML = markup;
      container.dataset.rendered = markup;syncReminderPanel();stack.scrollTop=y;
    }
  }
  const autonomy=document.querySelector('[data-action=dog-autonomy]');
  if(autonomy){
    autonomy.hidden=!dog.config?.enabled||!container.querySelector('.rem-card');
    autonomy.textContent=dog.policy?.auto_all?'AI 自主中':'AI 决策';
  }
  const hint=document.querySelector('.home-side .model-hint');
  const cfg=dog.config;
  if(hint)hint.hidden=!container.querySelector('.rem-card') || dog.policy?.auto_all || dog.policy?.ai_reminders===false || !cfg?.enabled || cfg.mode==='basic' || (dog.ready && (cfg.mode!=='cli'||dog.verified?.has(cfg.daily_agent)));
  syncReminderPanel();

}

function dogResult(job) {
  const data = dog.edit?.id === job.id ? dog.edit : null;
  const report = ['weekly','ceo','department','trip'].includes(job.kind);
  const canReport = ['ceo','department'].includes(job.kind);
  const fmt = job.kind === 'ppt' ? ['pptx','pdf'] : ['docx','md'];
  return `<section class="panel dog-detail"><div class="spread"><h2>${esc(job.title)}</h2>${dogButton('results','返回成果')}</div>
    ${!data&&job.refs.length?`<details><summary>来源事项 · ${job.refs.length}</summary>${job.refs.map(id=>state.data.tasks.find(t=>t.id===id)).filter(Boolean).map(t=>dogButton('edit-item',t.title,t.id)).join('')}</details>`:''}
    ${data ? `<form id="dog-result-form"><textarea name="body" id="dog-result-editor" rows="15" aria-label="编辑成果">${esc(data.body)}</textarea>
      <div class="row"><button class="primary-btn">保存修订</button>${dogButton('edit-cancel','放弃修改')}</div></form>` :
    `<pre class="dog-result">${esc(job.result)}</pre>${(job.versions||[]).slice().reverse().map(v=>'<details><summary>历史版本 · '+esc(v.at)+'</summary><pre class="dog-result">'+esc(v.body)+'</pre></details>').join('')}<div class="row row-wrap">
      ${job.needs_review?dogButton('confirm','确认文稿',job.id):''}
      ${dog.config?.enabled?dogButton('discuss','继续讨论',job.id):''}
      ${job.kind !== 'ppt' && dog.config?.enabled ? dogButton('edit','编辑',job.id) : ''}
      ${fmt.map(x => dogButton('download', '下载 ' + x.toUpperCase(), job.id + ':' + x)).join('')}
      ${dog.ready && report ? dogButton('outline','确认 PPT 大纲',job.id) : ''}
      ${dog.ready && job.kind === 'ppt_outline' ? dogButton('ppt','确认逐页稿并制作',job.id,true) : ''}
      ${dog.ready && canReport && !job.reported ? dogButton('reported','登记已汇报',job.id) : ''}
      ${job.reported ? '<small>已登记汇报</small>' : ''}`}</div></section>`;
}
function dogJobRow(job, result = false) {
  const actions = [];
  if (job.result && job.status === '已完成') actions.push(dogButton('result','查看成果',job.id));
  if(job.on_hold)actions.push(dogButton('begin','开始准备',job.id,true));
  if(job.needs_review)actions.push(dogButton('peek','核对初稿',job.id));
  if(job.status==='等你回复'&&job.notify&&!job.managed_task)actions.push(dogButton('add-todo',ReminderActions.question(job).plan,job.id));
  if(job.managed_task)actions.push(dogButton('edit-item','查看待办',job.managed_task));
  if (dog.config?.enabled) {
    const pending=dog.inbox.some(x=>x.source==='job'&&x.id===job.id);
    if(pending)actions.push(dogButton('dismiss',dismissLabel(job),job.id));
    if (job.status === '等你回复' && job.notify) actions.push(dogButton('ask',ReminderActions.question(job).reply,job.id));
    if (job.status === '待授权') actions.push(dogButton('scope','核对资料范围',job.id));
    if (['准备做','进行中','等你回复','待授权'].includes(job.status) && !result && !pending) actions.push(dogButton('cancel','取消',job.id));
    if (['异常','已取消'].includes(job.status)) actions.push(dogButton('retry','重试',job.id));
  }
  return `<article class="dog-job" tabindex="-1" data-job-id="${attr(job.id)}"><span class="dog-state" data-status="${attr(job.status)}">${job.on_hold?'等待开始':job.needs_review?'待核对':esc(job.status)}</span>
    <div><strong>${esc(job.title)}</strong><small>${esc(job.question || job.error || job.period.filter(Boolean).join(' — ') ||
    (job.status === '等你回复' ? '跟进 ' + job.due_at.slice(0,16).replace('T',' ') : job.updated_at.slice(0,16).replace('T',' ')))}</small></div>
    <div class="row row-wrap">${actions.join('')}</div></article>`;
}
const habitDays=[['-5','每天'],['-1','每个工作日'],['-9','每周多日'],...[...'一二三四五六日'].map((d,i)=>[String(i),'每周'+d]),['-6','每月指定日期'],['-7','每两周'],['-8','指定日期一次'],['-2','评审完成后'],['-3','确认返程后'],['-4','重要进展时']];
const habitOutputs={...DOG_REPORT_LABELS,risk:'风险清单',custom:'自定义整理',followup:'评审后跟进排期'};
const habitScopes=()=>[['all','全部待办'],['approved','立项项目'],['important','重要项目'],...state.data.projects.map(p=>['project:'+p.id,p.name])];
const habitPeriods=[['day','当天'],['week','本周'],['fortnight','近 14 天'],['month','本月'],['yesterday','昨天'],['lastweek','上周'],['lastmonth','上月']];
const builtinDays={weekly:4,ceo:-7,review:-1,trip:-3,department:-4,followup:-2};
const deliveries=[['inherit','沿用默认'],['remind','仅提醒'],['draft','生成初稿后确认'],['auto','由 AI 自主决策']];
const habitLabel=(items,value)=>items.find(([k])=>k===String(value))?.[1]||'待选择';
function habitValues(id){
  const h=dog.config.habits[id];
  if(!h)return dog.config.rules[id];
  return {day:builtinDays[id],kind:id,scope:id==='ceo'?'approved':'all',period:({review:'day',ceo:'fortnight'})[id]||'week',time:'09:00',...h};
}
function habitSummary(r){
  const day=Number(r.day), event=[-2,-3,-4].includes(day);
  const when=day===-9?'每周'+(r.weekdays||[]).map(d=>'一二三四五六日'[d]).join('、'):day===-6?'每月 '+r.month_day+' 日':day===-7||day===-8?(r.anchor||'待选日期')+(day===-7?' 起每两周':''):habitLabel(habitDays,day);
  const times=[r.time,...(r.extra_times||[])].sort().join('、');
  return [when,day===-7&&+r.lead?'提前 '+r.lead+' 个工作日':'',event&&+r.days?'延后 '+r.days+' 个工作日':'',times,habitLabel(habitScopes(),r.scope),r.keyword?'包含“'+r.keyword+'”':'',event?'仅触发事项':habitLabel(habitPeriods,r.period||'week'),habitOutputs[r.kind],habitLabel(deliveries,r.delivery||'inherit')].filter(Boolean).join(' · ');
}
function dogHabits(){
  if(!dog.config)return '<p>正在加载习惯设置…</p>';
  const row=id=>{
    const r=habitValues(id),builtin=id in builtinDays;
    return `<div class="dog-setting-row habit-row"><div><strong>${esc(r.title)}</strong><p class="hint">${r.enabled?'':'已暂停 · '}${esc(habitSummary(r))}</p></div>
      ${dogButton('rule','编辑',id)}${id==='followup'?'':dogButton('copy-rule','复制',id)}${dogButton('toggle-rule',r.enabled?'暂停':'启用',id)}${builtin?'':dogButton('remove-rule','删除',id)}</div>`;
  };
  return `<section class="panel dog-settings-card">
    <div class="spread"><h2>工作习惯</h2>${dogButton('rule','＋ 新建习惯')}</div>
    <div class="dog-setting-row"><input class="field" id="habit-text" maxlength="500" placeholder="每周三下午四点，自动整理本周立项项目风险" aria-label="用一句话定义工作习惯">${dogButton('rule-text','生成规则','',true)}</div>
    <label class="v25-switch"><input type="checkbox" role="switch" data-policy="auto_all" ${dog.policy?.auto_all?'checked':''}><span><strong>全部由 AI 自主决策</strong></span></label>
    <p class="hint">开启后统一接管已有和新提醒，自动安排跟进、整理和核准草稿。使用本机整理或本地 Ollama，不自动发送资料、不代登记已汇报。关闭后恢复各项设置。</p>
    ${Object.keys(dog.config.rules).map(row).join('')}
    <h3>内置习惯</h3>${Object.keys(dog.config.habits).map(row).join('')}</section>`;
}
function habitNumber(value){
  if(/^\d+$/.test(value))return +value;
  const digit=n=>'零一二三四五六七八九'.indexOf(n.replace('两','二'));
  const [a,b]=value.split('十');
  return b===undefined?digit(a):(a?digit(a):1)*10+(b?digit(b):0);
}
function parseHabit(text,base={}){
  const t=text.trim().replaceAll('星期','周').replaceAll('礼拜','周').replaceAll('周天','周日');
  const r={title:t.slice(0,48),kind:'',day:'',time:'',scope:'',period:'week',delivery:'inherit',enabled:true,...base,note:t};
  const keyword=t.match(/(?:包含|含有|关键词[是为]?)[“「"'：:\s]*([^”」"',，。\s]{1,60})/);
  if(keyword)r.keyword=keyword[1];
  const w=t.match(/周([一二三四五六日])/);
  const monthly=t.match(/每月(\d+|[一二三四五六七八九十]+)[号日]/);
  const date=t.match(/(?:(\d{4})[-年/])?(\d{1,2})[-月/](\d{1,2})[号日]?/);
  const interval=t.match(/(提前|延后|后|过|隔)\s*([零一二两三四五六七八九十\d]+)\s*个?工作日/);
  if(date)r.anchor=[date[1]||new Date().getFullYear(),date[2].padStart(2,'0'),date[3].padStart(2,'0')].join('-');
  if(/双周|每隔一周|每[两2二]周/.test(t)){r.day=-7;r.period='fortnight'}
  else if(monthly){r.day=-6;r.month_day=habitNumber(monthly[1]);r.period='month'}
  else if(/每月/.test(t)){r.day=-6;r.month_day='';r.period='month'}
  else if(/评审.*后|完成评审/.test(t))r.day=-2;
  else if(/返程后|出差回来|出差结束/.test(t))r.day=-3;
  else if(!w&&!/每天|每日|工作日/.test(t)&&/重要进展|里程碑/.test(t))r.day=-4;
  else if(w&&/(下|本|这)周[一二三四五六日]/.test(t)){
    r.day=-8;
    r.anchor=addDays(weekOf(localDate(new Date())),(t.includes('下周')?7:0)+'一二三四五六日'.indexOf(w[1]));
  }
  else if(w)r.day='一二三四五六日'.indexOf(w[1]);
  else if(/工作日/.test(t))r.day=-1;
  else if(/每天|每日/.test(t))r.day=-5;
  else if(date||/今天|明天|后天/.test(t)){
    r.day=-8;
    if(!date)r.anchor=addDays(localDate(new Date()),t.includes('后天')?2:t.includes('明天')?1:0);
  }
  if(interval)r[interval[1]==='提前'?'lead':'days']=habitNumber(interval[2]);
  const times=[...t.matchAll(/(凌晨|早上|上午|中午|下午|晚上|傍晚)?\s*([零一二两三四五六七八九十\d]{1,3})(?:[点时](半|一刻|三刻|[零一二三四五六七八九十\d]{1,3})?|[:：](\d{2}))/g)];
  const parseTime=([,part,h,m,mins])=>{
    let hour=habitNumber(h),minute=mins||({半:30,一刻:15,三刻:45})[m]||(m?habitNumber(m):0);
    if(/下午|晚上|傍晚/.test(part)&&hour<12||part==='中午'&&hour<11)hour+=12;
    if(/凌晨|上午/.test(part)&&hour===12)hour=0;
    return (!part&&!mins&&hour<12)||hour>23||hour<0||+minute>59||+minute<0?'':String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0');
  };
  if(times.length){
    const parsed=times.map(parseTime);
    r.time=parsed.shift();r.extra_times=parsed;
  }else if(/早上|上午|下午|晚上|下班/.test(t)){r.time='';r.extra_times=[]}
  const matches=state.data.projects.filter(p=>t.includes(p.name));
  if(matches.length)r.scope=matches.length===1?'project:'+matches[0].id:'';
  else if(t.includes('立项'))r.scope='approved';
  else if(t.includes('重要项目'))r.scope='important';
  else if(/全部|所有/.test(t))r.scope='all';
  if(!base.period&&[-1,-5,-8].includes(r.day))r.period='day';
  if(/昨天|昨日/.test(t))r.period='yesterday';
  else if(/上周/.test(t))r.period='lastweek';
  else if(/上月|上个月/.test(t))r.period='lastmonth';
  else if(/今天|当天|今日/.test(t))r.period='day';
  else if(t.includes('本周'))r.period='week';
  else if(t.includes('本月'))r.period='month';
  else if(/近(两周|14天)/.test(t))r.period='fortnight';
  if(/CEO|首席执行官/i.test(t)){r.kind='ceo';if(!r.scope)r.scope='approved'}
  else if(/风险|阻塞/.test(t))r.kind='risk';
  else if(/回顾|复盘|待办清单/.test(t))r.kind='review';
  else if(/出差报告|差旅|返程/.test(t))r.kind='trip';
  else if(/周报/.test(t))r.kind='weekly';
  else if(/汇报|报告|领导|进展/.test(t))r.kind='department';
  else if(!r.kind&&/梳理|归纳|整理|汇总|总结/.test(t))r.kind='custom';
  if(/只提醒|仅提醒|不要自动|不自动/.test(t))r.delivery='remind';
  else if(/免审|不[用需]确认|自主决策|无需审核/.test(t))r.delivery='auto';
  else if(/审核|核准|我确认|后确认|待确认/.test(t))r.delivery='draft';
  else if(/自动/.test(t))r.delivery='auto';
  else if(/草稿|初稿/.test(t))r.delivery='draft';
  const series=t.match(/周[一二三四五六日](?:\s*(?:、|，|,|和|及|至|到|~|-)\s*(?:每?周)?[一二三四五六日](?![点时月号]))+/);
  if(series&&!/(下|这|本)周[一二三四五六日]/.test(t)&&r.day>=0){
    const selected=new Set();
    let prev=0;
    for(const [,sep,ch] of series[0].matchAll(/([至到~-])?\s*(?:每?周)?([一二三四五六日])/g)){
      const d='一二三四五六日'.indexOf(ch);
      if(sep)for(let i=prev;i!==d;i=(i+1)%7)selected.add(i);
      selected.add(d);prev=d;
    }
    r.day=-9;r.weekdays=[...selected].sort();
  }else if(/周[一二三四五六日].*周[一二三四五六日]|每隔?[零一二两三四五六七八九十\d]+小时/.test(t))r.day='';
  if([-2,-3,-4].includes(Number(r.day))&&r.extra_times?.length){r.extra_times=[];r.time=''}
  return r;
}
function habitFields(form){
  const data=new FormData(form);
  return {...Object.fromEntries(data),enabled:form.elements.enabled.checked,
    weekdays:data.getAll('weekdays').map(Number),extra_times:data.getAll('extra_times')};
}
function editHabit(id,r){
  const builtin=id in builtinDays;
  if(builtin)r.kind=id;
  const choose=(name,label,items,value,required=true)=>`<label class="field">${label}<select name="${name}" ${required?'required':''}>${dogOptions([['','请选择'],...items],String(value??''))}</select></label>`;
  const num=(name,label,value,min,max)=>`<label class="field" data-for="${name}">${label}<input name="${name}" type="number" required min="${min}" max="${max}" value="${attr(value??'')}"></label>`;
  const days=id==='followup'?habitDays.filter(([d])=>+d===builtinDays[id]):habitDays;
  dogDialog(id?'编辑工作习惯':'新建工作习惯','dog-rule-form',id,`
    <label class="field">用一句话说明要求<textarea name="note" maxlength="500" rows="2" placeholder="例如每周五下午三点整理全部项目周报">${esc(r.note||'')}</textarea></label>
    <div class="row habit-parse">${dogButton('reparse','按提示词更新')}<small class="hint">每周可选多日。若各天执行时间不同，请分开设置。</small></div>
    <div class="dog-setting-row"><label class="field">习惯名称<input type="text" name="title" required maxlength="48" value="${attr(r.title||'')}"></label>
    <label class="field">事项关键词（可选）<input type="text" name="keyword" maxlength="60" placeholder="筛选标题或说明" value="${attr(r.keyword||'')}"></label></div>
    <div class="dog-setting-row">${choose('day','触发条件',days,r.day)}
    <label class="field">执行时间<input type="time" required name="time" value="${attr(r.time||'')}"></label></div>
    <div class="habit-weekdays" role="group" aria-label="每周执行日">${[...'一二三四五六日'].map((ch,i)=>`<label><input type="checkbox" name="weekdays" value="${i}" ${r.weekdays?.includes(i)?'checked':''}>周${ch}</label>`).join('')}</div>
    <div class="habit-times"><div class="habit-extra"></div><button type="button" class="outline-btn" data-more-time>＋ 添加时间</button> <small class="hint">当天没有新内容时，不重复提醒。</small></div>
    <div class="dog-setting-row">
    <label class="field" data-for="anchor">首次执行日或例会日<input type="date" required name="anchor" value="${attr(r.anchor||'')}"></label>
    ${num('lead','提前几个工作日',r.lead??0,0,10)}${num('days',id==='followup'?'未约定时隔几个工作日':'延后几个工作日',r.days??0,0,10)}
    ${num('month_day','每月几号（无该日则跳过）',r.month_day,1,31)}</div>
    <div class="dog-setting-row">${choose('scope','工作范围',habitScopes(),r.scope)}
    ${choose('period','整理时段',habitPeriods,r.period||'week')}</div>
    <div class="dog-setting-row">${choose('kind','准备内容',Object.entries(habitOutputs).filter(([k])=>builtin?k===id:k!=='followup'),r.kind)}
    ${choose('delivery','处理方式',deliveries,r.delivery||'inherit')}</div>
    <label><input type="checkbox" name="enabled" ${r.enabled!==false?'checked':''}> 启用习惯</label>
    <p class="hint" id="habit-preview" aria-live="polite"></p>`,'保存习惯');
  const form=document.getElementById('dog-rule-form');
  const more=form.querySelector('.habit-times'),weekdays=form.querySelector('.habit-weekdays');
  const addTime=value=>{
    more.querySelector('.habit-extra').insertAdjacentHTML('beforeend',`<div class="dog-setting-row"><label class="field">追加时间<input type="time" name="extra_times" required value="${attr(value)}"></label><button type="button" class="quiet-btn" data-remove-time>移除时间</button></div>`);
  };
  (r.extra_times||[]).forEach(addTime);
  form.dataset.originalNote=r.note||'';
  if(r.note&&!id)form.dataset.dirty='1';
  const update=()=>{
    const f=form.elements, day=Number(f.day.value), event=[-2,-3,-4].includes(day);
    more.hidden=event;weekdays.hidden=day!==-9;
    more.querySelectorAll('input').forEach(el=>el.disabled=event);
    weekdays.querySelectorAll('input').forEach(el=>el.disabled=day!==-9);
    for(const [key,on] of Object.entries({anchor:[-7,-8].includes(day),lead:day===-7,days:event,month_day:day===-6,period:!event})){
      f[key].disabled=!on;f[key].closest('label').hidden=!on;
    }
    const rule=habitFields(form),times=[rule.time,...rule.extra_times];
    const missing=[...form.querySelectorAll(':invalid')].map(x=>x.closest('label').firstChild.textContent);
    if(day===-9&&!rule.weekdays.length)missing.push('每周执行日');
    const duplicate=times.every(Boolean)&&new Set(times).size!==times.length;
    const stale=f.note.value.trim()!==(r.note||'').trim();
    form.querySelector('.form-actions .primary-btn').disabled=stale||duplicate||(day===-9&&!rule.weekdays.length);
    const detail=f.kind.value==='custom'?'。本机整理生成匹配事项清单，模型可按提示词调整内容。':'';
    document.getElementById('habit-preview').textContent=stale?'提示词已修改，请点击「按提示词更新」核对规则。':duplicate?'同一习惯的执行时间不能重复。':missing.length?'请补充或确认'+missing.join('、'):'执行预览 · '+habitSummary(rule)+detail;
  };
  more.onclick=e=>{
    if(e.target.closest('[data-more-time]'))addTime('');
    else if(e.target.closest('[data-remove-time]'))e.target.closest('.dog-setting-row').remove();
    else return;
    form.dataset.dirty='1';update();
  };
  form.oninput=update;update();
}
function jobProjects(job){
  const ids=new Set(job.refs);
  return [...new Set(state.data.tasks.filter(t=>ids.has(t.id)&&t.project_id).map(t=>t.project_id))];
}
function resultState(j){
  return j.reported?'已汇报':j.needs_review?'待核对':['ceo','department'].includes(j.kind)?'待汇报':'已完成';
}
function resultRows(){
  const f=dog.resultFilters;
  const rows=dog.jobs.filter(j=>!j.silent&&j.status==='已完成'&&j.result
    && (!f.kind?j.kind!=='task':j.kind===f.kind)
    && (!f.project||jobProjects(j).includes(f.project))
    && (!f.period||j.updated_at.slice(0,10)>=addDays(localDate(new Date()),1-Number(f.period)))
    && (!f.state||resultState(j)===f.state)
    && (j.title+' '+j.result).toLowerCase().includes(dog.query.trim().toLowerCase()));
  return rows.map(j=>`<article class="feed-result"><div class="spread"><strong>${esc(j.title)}</strong>
    <span class="dog-state">${resultState(j)}</span></div><small>${esc([habitOutputs[j.kind]||({ppt:'PPT',ppt_outline:'逐页稿',task:'工作分析'})[j.kind],...jobProjects(j).map(projectName),j.period.filter(Boolean).join(' 至 '),j.updated_at.slice(0,16).replace('T',' ')].filter(Boolean).join(' · '))}</small>
    <div class="row row-wrap">${dogButton('result','查看',j.id)}
    ${dog.config?.enabled?dogButton('discuss','继续讨论',j.id):''}
    ${j.kind!=='ppt'&&dog.config?.enabled?dogButton('revise','修改',j.id):''}
    ${dogButton('download',j.kind==='ppt'?'下载 PPT':'导出',j.id+(j.kind==='ppt'?':pptx':':docx'))}
    ${resultState(j)==='待汇报'&&dog.config?.enabled?dogButton('reported','登记已汇报',j.id):''}</div></article>`).join('')||'<p class="hint">没有匹配的工作成果。</p>';
}
function feedRows(){
  const tab=dog.activity,today=localDate(new Date()),needle=dog.search.trim().toLowerCase();
  const match=r=>!needle||[r.title,r.project,r.question,r.description,r.kind].join(' ').toLowerCase().includes(needle);
  const entries=dogEntries(), all=entries.filter(x=>x.category!=='result');
  const todayDone=dog.jobs.filter(j=>!j.silent&&j.status==='已完成'&&j.updated_at.startsWith(today));
  const running=dog.jobs.filter(j=>['准备做','进行中'].includes(j.status)&&!j.deferred);
  const stat=(key,title,n)=>`<button type="button" data-action="dog-feed" data-id="${key}" aria-pressed="${key===tab}">${title} <b>${n}</b></button>`;
  const totals=`<div class="feed-stats">${stat('pending','待我处理',all.length)}${stat('running','进行中',running.length)}${stat('done','今日完成',todayDone.length)}</div>`;
  const tabs=`<div class="feed-tabs">${[['all','全部'],['follow','工作跟进'],['brief','汇报机会'],['confirm','待确认'],['jobs','执行任务']].map(([key,title])=>stat(key,title,key==='all'?entries.length:key==='jobs'?dog.jobs.length:entries.filter(x=>x.category===key).length)).join('')}</div>`;
  const header=totals+tabs;
  const empty='<p class="hint feed-empty">当前没有匹配的事项。</p>';
  const section=(title,items,fold='')=>!items.length?'':fold?
    `<details class="feed-group" id="${fold}"><summary>${title} · ${items.length}</summary>${items.join('')}</details>`:
    `<section class="feed-group"><h3>${title} <small>${items.length}</small></h3>${items.join('')}</section>`;
  if(tab==='jobs'||tab==='done'||tab==='running'){
    const rows=(tab==='done'?todayDone:tab==='running'?running:dog.jobs).filter(j=>match(j)&&(!dog.filter||j.status===dog.filter));
    return header+(tab==='jobs'?`<select id="dog-status-filter" aria-label="任务状态">${dogOptions([['','全部状态'],'准备做','进行中','待授权','等你回复','已完成','异常','已取消'],dog.filter||'')}</select>`:'')+
      (rows.map(j=>dogJobRow(j)).join('')||empty);
  }
  const selected=x=>match(x.row)&&(['all','pending'].includes(tab)||x.category===tab);
  const pending=all.filter(selected).map(x=>x.source==='card'?Puppy.item(x.row):dogJobRow(x.row));
  const older=(dog.cards||[]).filter(c=>!c.pending&&match(c)&&(tab==='all'||c.kind===tab));
  const jobs=running.filter(j=>match(j)&&j.kind!=='task').map(j=>dogJobRow(j));
  const background=dog.jobs.filter(j=>j.kind==='task'&&match(j)&&['准备做','进行中','已完成','异常'].includes(j.status)&&j.updated_at.startsWith(today));
  const done=entries.filter(x=>x.category==='result'&&match(x.row)).map(x=>dogJobRow(x.row,true));
  return header+section('需要您处理',pending)+(tab==='all'?section('Puppy 正在处理',jobs)+section('新成果',done)+
    section('今日待办分析',background.map(j=>dogJobRow(j)),'feed-analysis'):'')+
    (!pending.length&&!(tab==='all'&&(jobs.length||done.length))?empty:'')+
    section('已处理及已延后',older.map(Puppy.item),'pa-older');
}
function refreshDogRows(){
  const host=document.getElementById('dog-job-rows');
  if(!host)return;
  const next=dog.tab==='results'?resultRows():feedRows();
  if(next===dog.lastRows)return;
  const open=[...host.querySelectorAll('details[open]')].map(d=>d.id);
  const scroll=document.getElementById('page-scroll'),y=scroll.scrollTop;
  host.innerHTML=dog.lastRows=next;
  for(const id of open){const el=document.getElementById(id);if(el)el.open=true}
  scroll.scrollTop=y;
}
function dogPanel(){
  if(dog.tab==='habits')return dogHabits()+Puppy.preferences();
  if(dog.tab==='detail'&&dogJob(dog.active))return dogResult(dogJob(dog.active));
  const results=dog.tab==='results';
  const select=(key,label,values)=>`<select data-result-filter="${key}" aria-label="${label}">${dogOptions([['',label],...values],dog.resultFilters[key]||'')}</select>`;
  dog.lastRows=results?resultRows():feedRows();
  return `<section class="panel dog-queue"><div class="feed-tools">
    ${results?select('kind','工作成果',[...Object.entries(habitOutputs),['ppt','PPT'],['ppt_outline','逐页稿'],['task','工作分析']])+
      select('project','全部项目',state.data.projects.map(p=>[p.id,p.name]))+select('period','全部时间',[['7','近 7 天'],['30','近 30 天'],['90','近 90 天']])+
      select('state','全部状态',['待核对','待汇报','已汇报','已完成']):
      `<button class="outline-btn" data-pa="scan">重新检查</button>${dog.ready?dogButton('report','准备报告'):dogButton('settings','连接模型')}`}
    <input id="dog-search" type="search" aria-label="搜索" placeholder="${results?'搜索成果':'搜索事项或项目'}" value="${attr(results?dog.query:dog.search)}">
    ${results?dogButton('reset-search','重置'):''}</div><div id="dog-job-rows">${dog.lastRows}</div></section>`;
}
function dogView() {
  return head('Puppy Assistant','',dogButton('settings','助手设置')) +
    `<div class="dog-workspace"><div class="settings-tabs dog-tabs" aria-label="Puppy Assistant 工作区">
      ${[['tasks','工作动态'],['results','工作成果'],['habits','工作习惯']].map(([id,label]) =>
      dogButton('tab',label,id,dog.tab === id || (id === 'results' && dog.tab === 'detail'))).join('')}
    </div><div id="dog-workspace-body">${dogPanel()}</div></div>`;
}


function dogSettingGroups() {
  return DOG_SETTINGS.map(([group, entries]) => '<div class="dog-setting-group"><small>' + group + '</small>' +
    entries.map(([id,label,words]) => '<button type="button" data-action="dog-setting-tab" data-id="' + id +
      '" data-setting-words="' + attr(group + ' ' + label + ' ' + words) + '"' +
      ' aria-current="' + (V22.settingsTab === id ? 'true' : 'false') + '">' + esc(label) + '</button>').join('') + '</div>').join('');
}
function dogModelBadge(model) {
  const full = (model.name || '') + ' ' + (model.model || '');
  if (/deepseek/i.test(full)) return 'DS';
  if (model.provider === 'ollama') return 'OL';
  const letters = (model.name || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (letters.length >= 2) return letters.slice(0, 2);
  return (model.name || 'AI').trim().slice(0, 1).toUpperCase() || 'AI';
}
function dogRowButton(action, label, id = '', primary = false) {
  return '<button type="button" class="pa-row-btn' + (primary ? ' is-primary' : '') +
    '" data-action="dog-' + action + '" data-id="' + attr(id) + '">' + esc(label) + '</button>';
}
function dogModelsSection() {
  const models = state.data?.models || [];
  const active = state.data?.active_model;
  const current = ['online','ollama'].includes(dog.config.mode)&&models.find(m=>m.id===dog.config.profile);
  const rows = models.length ? models.map(m => `<div class="pa-row">
    <span class="pa-model-badge" aria-hidden="true">${esc(dogModelBadge(m))}</span>
    <div class="pa-row-info">
      <strong>${esc(m.name)}${active === m.id ? '<span class="pa-inline-tag">报告与档案默认</span>' : ''}</strong>
      <small>${m.provider === 'ollama' ? 'Ollama 本地' : '云端 API'} · ${esc(m.model)}</small>
    </div>
    <div class="pa-row-actions">
      <button type="button" class="pa-row-btn is-quiet" data-action="test-model" data-id="${attr(m.id)}">测试</button>
      <button type="button" class="pa-row-btn is-danger" data-action="delete-model" data-id="${attr(m.id)}">删除</button>
    </div>
  </div>`).join('') : `<div class="pa-row"><div class="pa-row-info"><strong>尚未配置云端或 Ollama 模型</strong><small>云端 API Key 由 Windows 加密保存在本机；严格本地项目不会自动切换到云端。</small></div></div>`;
  return `<section class="pa-sec" data-hub-area="models">
    <h3>云端 API 与 Ollama 连接</h3>
    <div class="pa-rows">
      ${rows}
      <div class="pa-rows-foot">
        <button type="button" class="pa-row-btn" data-action="new-model">＋ 添加连接</button>
        <button type="button" class="pa-row-btn" data-action="detect-ollama">检测 Ollama</button>
        ${current&&active!==current.id?`<button type="button" class="pa-row-btn" data-action="activate-model" data-id="${attr(current.id)}">报告与档案也用 ${esc(current.name)}</button>`:''}
        ${active?'<button type="button" class="pa-row-btn" data-action="disable-model">报告与档案仅用本机整理</button>':''}
      </div>
    </div>
  </section>`;
}
// Settings, the chat panel and the PPT selector share one setup operation per agent.
const AgentSetup=(()=>{
  const sessions=new Map();
  const docs={Qoder:'https://docs.qoder.com/cli/installation',Codex:'https://developers.openai.com/codex/cli/',Antigravity:'https://antigravity.google/docs/install/'};
  const post=(agent,step)=>dogPost('setup',{agent,step});
  const running=s=>['checking','installing','login','verifying'].includes(s?.phase);
  const current=a=>dog.chat_connection?.mode==='cli'&&dog.chat_connection.label===a;
  const button=(op,label,main=true)=>'<button type="button" class="pa-row-btn'+(main?' is-primary':'')+'" data-setup-step="'+op+'">'+esc(label)+'</button>';
  function paint(a){
    const s=sessions.get(a); if(!s)return;
    const phase=s.phase;
    const verification='只用一句测试语，不发送工作资料，可能消耗额度。';
    const [n,title,hint,op,label]=({
      checking:[0,'正在检查 '+a+'…','正在查看这台电脑上的安装和登录状态。'],
      missing:[0,'还没安装 '+a,'我来下载安装需要的组件，不用你手动配置。','install','一键安装'],
      installing:[0,'正在安装 '+a,s.progress||'正在获取官方版本，请稍候…'],
      installError:[0,'安装没完成',s.error,'install','重试安装'],
      installed:[1,'安装完成，接下来登录','在浏览器里完成授权，我会自动验证。'+verification,'login','登录 '+a],
      out:[1,'还没登录 '+a,'在浏览器里完成授权，我会自动验证。'+verification,'login','登录 '+a],
      unknown:[1,'已安装，登录状态待确认','登录后我会自动验证。'+verification,'login','登录 '+a],
      login:[1,'正在登录 '+a,'请在浏览器里完成授权。完成后回到这里就好。'],
      loginError:[1,'登录还没完成','请检查浏览器或网络，再试一次。','login','重新登录'],
      in:[2,'已登录，最后验证一下','验证成功后就能使用。'+verification,'verify','验证连接'],
      verifying:[s.signed?2:1,s.signed?'已登录，正在验证连接…':'正在验证连接…','不用再操作了，马上就好。'],
      verifyError:[s.signed?2:1,'连接没通过','请检查网络后重试。如果登录已过期，可以重新登录。','verify','重新验证'],
      ready:[3,'已连接 '+a,'已登录，连接验证成功。']
    })[phase];
    const steps=['安装','登录','验证'].map((word,i)=>'<span class="'+(i<n?'passed':i===n?'active':'')+'"><i>'+(i<n?'✓':i+1)+'</i>'+word+'</span>').join('<b></b>');
    for(const el of document.querySelectorAll('[data-setup-agent]')){
      if(el.dataset.setupAgent!==a)continue;
      const ppt=el.dataset.setupRole==='ppt';
      const header=document.getElementById('dog-status-hint');
      if(el.dataset.setupRole==='daily'&&header){
        header.textContent=!dog.config.enabled?'选一个助手，跟着下方提示操作即可':
          !current(a)?'正在使用 '+(dog.chat_connection?.label||'原连接')+'，验证成功后切换到 '+a:
          phase==='ready'?'正在使用 '+a+' · 已连接':title;
      }
      const enable=!dog.config.enabled&&['login','verify'].includes(op);
      const extra=phase==='installError'?'<a target="_blank" rel="noopener noreferrer" href="'+docs[a]+'">官方安装说明</a>':
          ['unknown','loginError'].includes(phase)?button('verify','已登录，直接验证',false):
          phase==='verifyError'?button('login','重新登录',false):
          phase==='ready'?button('verify','重新验证',false)+button('login','重新登录',false):'';
      const note=phase==='ready'&&ppt?'已登录，连接验证成功。制稿功能需另行检查。':hint;
      el.innerHTML='<div class="setup-path" aria-hidden="true">'+steps+'</div><div class="setup-body"><div><strong>'+esc(title)+'</strong><small>'+esc(note)+'</small></div>'+
        '<div class="setup-actions">'+(op?button(op,enable?'开启助理并'+label:label):'')+extra+
        (['missing','installError'].includes(phase)?button('status','重新检测',false):'')+'</div></div>';
    }
  }
  function set(a,phase,more={}){
    const s={phase,...more};sessions.set(a,s);paint(a);
    return s;
  }
  function reset(a,phase){
    dog.verified?.delete(a);set(a,phase);
  }
  function connected(a){
    dog.verified??=new Set();dog.verified.add(a);set(a,'ready');
  }
  function mount(el,a,role,available){
    el.dataset.setupAgent=a;el.dataset.setupRole=role;el.setAttribute('role','status');
    const s=sessions.get(a);
    if(running(s))return paint(a);
    if(!available){
      dog.verified?.delete(a);
      return s?.phase==='installError'?paint(a):set(a,'missing');
    }
    if(dog.verified?.has(a))return connected(a);
    if(!s||s.phase==='missing'||s.phase==='installError')void run(a,'status',role);
    else paint(a);
  }
  async function run(a,op,role){
    if(running(sessions.get(a)))return;
    let timer;
    const form=document.getElementById('dog-settings-form');
    const selected=()=>form?.isConnected&&form.elements.mode.value==='cli'&&form.elements.daily_agent.value===a;
    try{
      if(op==='status'){
        const s=set(a,'checking');
        const r=await post(a,'status');
        if(sessions.get(a)===s)set(a,r.status);
        if(r.status!=='missing'&&current(a)&&!dog.chat_connection.available)await dogRefresh();
        return;
      }
      if(op==='install'){
        const s=set(a,'installing');
        let pending=false;
        timer=setInterval(async()=>{
          if(pending)return;
          pending=true;
          try{
            const p=await post(a,'progress');
            if(sessions.get(a)!==s||!p.stage)return;
            s.progress=p.stage==='check'?'下载完成，正在校验文件…':p.stage==='download'?
              '已下载 '+p.mb+' MB'+(p.total?' / '+p.total+' MB':''):'正在获取官方版本…';
            paint(a);
          }catch{}finally{pending=false}
        },900);
        await post(a,'install');
        set(a,'installed');
        await dogRefresh();
        return;
      }
      if(!['login','verify'].includes(op))return;
      const signed=sessions.get(a)?.phase==='in';
      reset(a,op==='login'?'login':'verifying');
      if(!dog.config.enabled){
        dog.config=await dogPost('settings',{enabled:true});
        if(form?.isConnected){
          form.elements.enabled.checked=true;
          form.querySelector('.pa-switch-label').textContent='已启用';
        }
        Puppy.sync();
      }
      if(op==='login')await post(a,'login');
      set(a,'verifying',{signed:signed||op==='login'});
      await post(a,'verify');
      if(role==='daily'&&selected()){
        dog.config=await dogPost('settings',{mode:'cli',daily_agent:a});
        delete form.dataset.dirty;
      }
      connected(a);
      await dogRefresh(role!=='chat');
      if(current(a))Puppy.setupResult(a,true);
    }catch(e){
      const phase=sessions.get(a)?.phase;
      if(op==='status')set(a,'unknown');
      else if(op==='install')set(a,'installError',{error:e.message});
      else{
        const signed=sessions.get(a)?.signed;
        dog.verified?.delete(a);
        set(a,/未检测到|未安装/.test(e.message)?'missing':phase==='login'?'loginError':/请先登录|请在助手设置/.test(e.message)?'out':'verifyError',{signed});
        if(current(a))Puppy.setupResult(a,false);
      }
    }finally{clearInterval(timer)}
  }
  document.addEventListener('click',e=>{
    const btn=e.target.closest('[data-setup-step]'),host=btn?.closest('[data-setup-agent]');
    if(host)void run(host.dataset.setupAgent,btn.dataset.setupStep,host.dataset.setupRole);
  });
  return {mount,connected,reset,observed(a,status){
    if(running(sessions.get(a)))return;
    if(status==='out'||status==='missing')reset(a,status);
    else if(status==='in'&&!dog.verified?.has(a))set(a,'in');
  },busy:a=>running(sessions.get(a))};
})();

function dogSettingsForm() {
  const config = dog.config;
  if (!config) return '<div class="pa-settings-loading"><p class="hint">正在读取 Puppy Assistant 设置…</p></div>';
  const profiles = (state.data.models || []).map(model =>
    '<option value="' + attr(model.id) + '" data-provider="' + attr(model.provider) + '"' +
    (model.id === config.profile ? ' selected' : '') + '>' + esc(model.name + ' · ' + model.model) + '</option>');
  const statusHint = !config.enabled
    ? '开启后，我会帮你跟进待办和准备汇报'
    : config.mode === 'basic'
    ? '本机整理已就绪，无需配置外部模型'
    : dog.ready
    ? (config.mode==='cli' && dog.verified?.has(config.daily_agent) ? '当前对话连接已验证' : '可在对话顶部点连接名称，验证连接或调整免审设置')
    : '选好助手，跟着下方提示完成连接';
  return `<div class="pa-settings-view"><form id="dog-settings-form">
    <div class="pa-settings-head">
      <img data-partner-image="/dog-assistant.png" src="/dog-assistant.png" class="dog-setting-avatar" alt="" width="34" height="34">
      <div class="pa-head-titles">
        <h2>Puppy Assistant</h2>
        <p class="hint" id="dog-status-hint">${statusHint}</p>
      </div>
      <div class="pa-head-actions">
        <button type="button" class="pa-head-link" data-action="dog-history">
          <span>历史成果</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>
        </button>
        <span class="pa-head-sep" aria-hidden="true"></span>
        <label class="pa-switch">
          <span class="pa-switch-label">${config.enabled ? '已启用' : '未启用'}</span>
          <input type="checkbox" role="switch" name="enabled" aria-label="启用 Puppy Assistant" ${config.enabled ? 'checked' : ''}>
          <span class="pa-switch-track" aria-hidden="true"></span>
        </label>
      </div>
    </div>
    <div class="pa-settings-body">
      <section class="pa-sec" data-hub-area="models">
        <h3>默认模型</h3>
        <div class="pa-rows"><div class="pa-row">
          <div class="pa-row-info"><strong>对话与工作分析</strong><small>桌面伙伴默认跟随。仅限本机的项目不会发往云端。</small></div>
          <select id="hub-default" class="pa-select" aria-label="默认模型">
            <option value="basic">仅本机整理</option>
            <optgroup label="智能助手">${DOG_AGENTS.map(a=>`<option value="cli:${attr(a)}">${esc(a)} · CLI</option>`).join('')}</optgroup>
            ${profiles.length?`<optgroup label="已添加的连接">${profiles.map(x=>x.replace('value="','value="profile:')).join('')}</optgroup>`:''}
          </select>
        </div></div>
        <div id="dog-tools-check" class="dog-result hint pa-tools-note" role="status"></div>
        <div class="pa-rows">
          <div class="pa-row">
            <div class="pa-row-info">
              <strong>调用方式</strong>
              <small>工作分析跟随日常对话。仅限本机的项目不会发送到云端。</small>
            </div>
            <div class="pa-row-ctrl">
              <select name="mode" aria-label="调用方式">${dogOptions([['basic','本机整理'],['online','云端 API'],['ollama','本地 Ollama'],['cli','智能助手']],config.mode)}</select>
            </div>
          </div>
          <div class="pa-row" data-dog-route="cli">
            <div class="pa-row-info">
              <strong>选择助手</strong>
              <small>只需连接一个，按下方提示操作即可</small>
            </div>
            <div class="pa-row-ctrl">
              <select name="daily_agent" class="pa-select" aria-label="选择助手">${dogOptions(DOG_AGENTS,config.daily_agent)}</select>
            </div>
          </div>
          <div class="pa-row" data-dog-route="model">
            <div class="pa-row-info">
              <strong>模型连接</strong>
              <small>从下方已配置的连接中选择日常对话模型</small>
            </div>
            <div class="pa-row-ctrl">
              <select name="profile" class="pa-select" aria-label="模型连接"><option value="">选择模型</option>${profiles.join('')}</select>
            </div>
          </div>
          <div class="pa-row" id="daily-check-row">
            <div class="pa-row-info">
              <strong>连接状态</strong><small>验证只发固定短句，可能消耗额度。</small>
              <small id="daily-status-text">正在检查工作组件…</small>
            </div>
            <div class="pa-row-ctrl pa-row-actions" id="daily-check"></div>
          </div>
        </div>
      </section>
      <section class="pa-sec" data-hub-area="alerts">
        <h3>工作提醒</h3>
        <div class="pa-rows">
          <div class="pa-row">
            <span class="pa-row-info"><strong>AI 提醒</strong><small id="pa-notices-help">关闭首页建议、红点、托盘通知和伙伴主动搭话。保留手动聊天、工作动态、日期提醒和自动处理。</small></span>
            <label class="pa-switch"><input type="checkbox" role="switch" aria-label="AI 提醒" aria-describedby="pa-notices-help" data-policy="ai_reminders" ${dog.policy?.ai_reminders!==false?'checked':''}>
              <span class="pa-switch-track" aria-hidden="true"></span>
            </label>
          </div>
        </div>
      </section>



      <section class="pa-sec" data-hub-area="alerts">
        <h3>自动处理提醒</h3>
        <div class="pa-rows">
          ${[['auto_all','全部由 AI 自主决策','统一接管所有新旧提醒，自动判断、登记跟进、准备和核准草稿。关闭后恢复分项设置。'],
             ['auto_review','自动分析待办','自动核对新事项和待授权的待办，识别需要跟进的进展。'],
             ['auto_follow','自动登记后续待办','遇到演练、评审等已完成节点，安排下一工作日跟进，保留原事项。'],
             ['auto_brief','自动准备汇报','发现汇报机会后直接起草，完成后通知您查看。']].map(([key,name,detail])=>`
            <label class="pa-row"><span class="pa-row-info"><strong>${name}</strong><small>${detail}</small></span>
            <input type="checkbox" aria-label="${name}" data-policy="${key}" ${dog.policy?.[key]?'checked':''}></label>`).join('')}
        </div>
        <p class="hint">自动处理使用本机整理或已选的 Ollama。涉及外发、确认排期或最终汇报时，仍由您决定。</p>
      </section>
      <section class="pa-sec" data-hub-area="models">
        <h3>对话发送权限</h3><div class="pa-rows">
          <div class="pa-row" id="chat-direct-row" hidden>
            <span class="pa-row-info"><strong>对话免审发送</strong><small id="chat-direct-help"></small></span>
            <label class="pa-switch"><input type="checkbox" role="switch" data-chat-direct="" aria-label="对话免审发送" aria-describedby="chat-direct-help">
              <span class="pa-switch-track" aria-hidden="true"></span></label>
          </div>
        <p class="hint hub-direct-empty">当前没有可设置免审的连接。请先到「模型与连接」连接助手或云端 API。</p>
        </div><p class="hint">发送个人照片、引用工作资料仍受各自权限控制。</p>
      </section>

      ${dogModelsSection()}
      <details class="hub-special" data-hub-area="models"><summary>PPT 和数字人 · 专项设置</summary>
        <p class="hint">需要专用工具时，可在这里指定助手。制作前会显示实际使用的服务。</p>
      <section class="pa-sec">
        <h3>PPT 制作 <em class="pa-sec-tag">CLI</em></h3>
        <div class="pa-rows">
          <div class="pa-row">
            <div class="pa-row-info">
              <strong>制作助手</strong>
              <small>默认模型不是 CLI 时，使用 ${esc(config.ppt_agent)}。制作前先确认逐页稿。</small>
            </div>
            <div class="pa-row-ctrl">
              <select name="ppt_agent" class="pa-select" aria-label="制作助手">${dogOptions([['follow','跟随默认助手'],...DOG_AGENTS.map(a=>[a,a])],config.ppt_follow?'follow':config.ppt_agent)}</select>
            </div>
          </div>
          <div class="pa-row" id="ppt-check-row">
            <div class="pa-row-info">
              <strong>登录与组件</strong>
              <small id="ppt-status-text">正在检查制稿组件…</small>
            </div>
            <div class="pa-row-ctrl pa-row-actions" id="ppt-check"></div>
          </div>
        </div>
      </section>      <section class="pa-sec">
        <h3>数字人图片生成</h3>
        <div class="pa-rows"><div class="pa-row">
          <div class="pa-row-info"><strong>优先使用</strong><small>仅预选生成方式。不会自动发图或在失败后切换服务。</small></div>
          <select data-image-default class="pa-select" aria-label="数字人图片生成优先方式">${dogOptions([['auto','跟随默认助手或推荐'],...DOG_AGENTS.map(a=>[a,a+' · CLI']),['api','云端 API'],['local','只在本机制作']],config.image_mode||'auto')}</select>
        </div></div>
      </section>
      </details>
    </div>
  </form></div>`;
}
function dogRoute(form) {
  Puppy.syncDirect();
  const mode = form.elements.mode.value;
  const f=form.elements;
  form.querySelector('#hub-default').value=mode==='basic'?'basic':mode==='cli'?'cli:'+f.daily_agent.value:'profile:'+f.profile.value;
  form.querySelector('[data-dog-route="model"]').hidden = ['cli','basic'].includes(mode);
  form.querySelector('[data-dog-route="cli"]').hidden = mode !== 'cli';
  const profiles = form.elements.profile;
  for (const option of profiles.options) option.hidden = Boolean(option.value && option.dataset.provider !== mode);
  if (profiles.selectedOptions[0]?.hidden && mode !== 'cli') profiles.value = '';
}
const dogLegacySettings = settingsView;
settingsView = function () {
  if(['floating','models'].includes(V22.settingsTab)) V22.settingsTab='dog';
  const tab = V22.settingsTab;
  let content = '';
  const source = document.createElement('div');
  if (tab === 'dog') {
    content = PartnerHub.view(dogSettingsForm());
  } else if (tab === 'writing') {
    content = '<section class="panel dog-settings-card" id="writing-settings"></section>';
  } else if (tab === 'backup') {
    content = '<section class="panel dog-settings-card"><h2>存储与备份</h2><p>数据目录</p><p class="hint">' +
      esc(state.data.data_dir) + '</p><button class="outline-btn" data-action="backup">备份工作台数据</button>' +
      '<p class="hint">数据库备份包含秘书任务及文稿，外部笔记、项目文件和 PPT 成果文件请单独备份。</p></section>';
  } else {
    if (tab === 'mcp' || tab === 'agent') {
      source.innerHTML = agentSettingsContent();
      const cards = [...source.querySelectorAll('.settings-card')];
      if(tab==='agent')cards[0]?.insertAdjacentHTML('beforeend','<button type="button" class="outline-btn" data-replay-guide>重看首页功能引导</button>');
      content = '<div class="agent-settings">' + (tab === 'mcp' ? cards.slice(-1) : cards.slice(0,-1)).map(card => card.outerHTML).join('') + '</div>';
    } else {
      source.innerHTML = dogLegacySettings();
      source.querySelector('.page-head')?.remove();
      source.querySelector('.settings-tabs')?.remove();
      if (tab === 'data') {
        const card = source.querySelector('.settings-card');
        if (card) card.innerHTML = '<h2>项目自动整理</h2>' + organizationFields();
        source.querySelector('[data-action="backup"]')?.remove();
      }
      content = source.innerHTML;
    }
  }
  return head('设置','') + `<div class="dog-settings"><nav class="panel dog-settings-nav" aria-label="设置分类">
    <h2 class="dog-settings-title">设置</h2>
    <div class="dog-setting-search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="dog-setting-search" type="search" aria-label="搜索设置" placeholder="搜索设置"></div>${dogSettingGroups()}
    </nav><div class="dog-setting-content">${content}</div></div>`;
};

const dogLegacyRender = render;
render = function () {
  const nav = document.querySelector('.dog-nav');
  if (nav) {
    nav.hidden = !dog.config?.enabled;
    nav.querySelector('.dog-dot').hidden = dog.policy?.ai_reminders===false || !dog.inbox.length;
  }
  dogLegacyRender();
  if(dog.config) Puppy.sync();
  PartnerHub.mount();
  const form = document.getElementById('dog-settings-form');
  if(form){
    dogRoute(form);
    if(PartnerHub.active==='models')void dogAction('check').catch(e=>toast(e.message,true));
    const picker=form.querySelector('#hub-default');
    picker.oninput=e=>e.stopPropagation();
    picker.onchange=e=>{
      e.stopPropagation();
      const f=form.elements, value=picker.value;
      if(value==='basic')f.mode.value='basic';
      else if(value.startsWith('cli:')){f.mode.value='cli';f.daily_agent.value=value.slice(4)}
      else{f.profile.value=value.slice(8);f.mode.value=f.profile.selectedOptions[0].dataset.provider}
      f.mode.dispatchEvent(new Event('input',{bubbles:true}));
      f.mode.dispatchEvent(new Event('change',{bubbles:true}));
    };
  }
  renderTaskAlerts();
  dogUpdateReminders();
};

async function dogRefresh(redraw = false) {
  if (!state.data) return;
  if (dog.refreshing) { if(redraw) dog.refreshAgain=true; return; }
  dog.refreshing = true;
  try {
    const previous = dog.ready;
    const data = await api('/api/dog-assistant', {headers: {'X-Workbench-Token': TOKEN}});
    Object.assign(dog, data);
    Puppy.sync();
    if (dog.open && !dog.jobs.some(job => job.id === dog.open && job.status === '等你回复' && job.notify)) dog.open = '';
    const nav = document.querySelector('.dog-nav');
    if (nav) {
      nav.hidden = !dog.config?.enabled;
      nav.querySelector('.dog-dot').hidden = dog.policy?.ai_reminders===false || !dog.inbox.length;
    }
    if (!dog.saving && document.querySelector('#dog-settings-form[data-dirty],#modal[open] #dog-rule-form[data-dirty],#pet-settings[data-editing],#pet-preferences [data-discard]')) return;
    if (redraw || previous !== dog.ready) {
      if (state.page === 'dog' && !dog.config?.enabled) dog.tab = 'results';
      render();
    } else {
      dogUpdateReminders(!dog.open);
      if(state.page==='dog'&&['tasks','results'].includes(dog.tab))refreshDogRows();
    }
  } finally { dog.refreshing = false; if(dog.refreshAgain){dog.refreshAgain=false;void dogRefresh(true)} }
}

function dogDialog(title, form, id, markup, submitLabel) {
  modalContent.innerHTML = `<div class="modal-inner"><h2 id="modal-title">${esc(title)}</h2>
    <form id="${form}" data-id="${attr(id)}">${markup}<div class="form-actions">
    <button type="button" class="outline-btn" data-action="close-modal">取消</button>
    <button class="primary-btn">${esc(submitLabel)}</button></div></form></div>`;
  state.modalKind = 'dog';
  modal.setAttribute('aria-labelledby','modal-title');
  modal.showModal();
}
function dogReportDialog(range=null) {
  const start = range?.start || weekOf(state.date);
  const tasks = state.data.tasks.filter(task => task.status === '已完成');
  dogDialog('准备报告','dog-report-form','',`<label class="field">类型<select name="kind">${dogOptions(Object.entries(DOG_REPORT_LABELS))}</select></label>
    <label class="field">开始日期<input name="start" type="date" value="${attr(start)}" required></label>
    <label class="field">结束日期<input name="end" type="date" value="${attr(range?.end||state.date)}" required></label>
    <label class="field" data-dog-trip hidden>已确认返程的待办<select name="task">${dogOptions([['','请选择'],...tasks.map(t=>[t.id,t.title])])}</select></label>`, '加入秘书任务');
}
async function dogSettingTab(tab,section) {
  if(!PartnerHub.canLeave())return;
  if (!(await v22DiscardTemplate())) return;
  const form = document.getElementById('dog-settings-form');
  if (form?.dataset.dirty && !(await v2Confirm('Puppy Assistant 设置尚未保存。放弃修改后继续？'))) return;
  if(tab==='dog'){
    const q=document.getElementById('dog-setting-search')?.value.trim()||'';
    PartnerHub.select(section||PartnerHub.match(q));
  }
  V22.settingsTab = tab;
  if (state.page === 'settings') render();
  else page('settings');
  if (tab === 'dog' && !dog.config) await dogRefresh(true);
}
async function dogAction(action, id) {
  if(action==='category'||action==='expand'){
    if(action==='category'){dog.category=id;dog.expanded=false}else dog.expanded=!dog.expanded;
    syncReminderPanel();document.querySelector('.notice-stack').scrollTop=0;return;
  }
  if(action==='dismiss'){
    const job=dogJob(id);
    if(!job || !dog.inbox.some(x=>x.source==='job'&&x.id===id))throw Error('提醒已更新');
    await dogPost('action',{action,id,status:job.status,updated_at:job.updated_at,
      expected:job.status==='已完成'?job.result:undefined});
    if(dog.replyId===id){dog.open='';dog.replyId=''}
    await dogRefresh(true);
    toast(job.status==='已完成'?'已收起提醒，成果仍然保留':job.status==='待授权'?'已取消本次处理，未授权外发':'已关闭这次提醒，原待办不变');
    return;
  }
  if(action==='all-notices')return Puppy.go('tasks');
  if(action==='add-todo'){
    if(modal.open)closeModal();
    return Puppy.addTodo(null,dogJob(id));
  }
  if(action==='quick-date'){document.getElementById('dog-add-form').elements.day.value=id;return}
  if(action==='discuss')return Puppy.discussResult(dogJob(id));
  if(action==='confirm'){
    await dogPost('action',{action,id,expected:dogJob(id).result});
    if(modal.open)closeModal();await dogRefresh(true);return;
  }
  if(action==='feed'){dog.activity=id;dog.filter='';return refreshDogRows()}
  if(action==='reset-search'){dog.resultFilters={};dog.query='';render();return}

  if(action==='autonomy'){
    dogDialog('提醒处理方式','dog-autonomy-form','',`<label class="v25-switch"><input name="auto_all" type="checkbox" role="switch" ${dog.policy?.auto_all?'checked':''}><span><strong>全部由 AI 自主决策</strong></span></label>
    <p class="hint">接管已有和新提醒，自动判断跟进、准备汇报和核准草稿。使用本机整理或本地 Ollama，不自动外发，也不代为登记已汇报。关闭后按各项习惯处理。</p>`,'保存');
    return;
  }
  if(action==='reparse'){
    const form=document.getElementById('dog-rule-form'),base=habitFields(form);
    if(!base.note.trim())throw Error('请先填写提示词');
    base.enabled=form.elements.enabled.checked;
    if(!base.title||base.title===form.dataset.originalNote.slice(0,48))delete base.title;
    const key=form.dataset.id;
    const r=parseHabit(base.note,base);
    if(key==='followup')r.day=builtinDays[key];
    editHabit(key,r);
    document.getElementById('dog-rule-form').dataset.dirty='1';
    return;
  }
  if(['rule','copy-rule','rule-text'].includes(action)){
    const text=action==='rule-text'?document.getElementById('habit-text').value.trim():'';
    if(action==='rule-text'&&!text)throw Error('请先用一句话描述习惯');
    if(!id&&/评审.*(跟进|排期)/.test(text)){
      const follow=parseHabit(text,habitValues('followup'));
      return editHabit('followup',{...follow,day:-2});
    }
    return editHabit(action==='rule'?id:'',id?habitValues(id):parseHabit(text));
  }
  if(action==='remove-rule'){
    if(await v2Confirm('删除这条工作习惯？已有文稿会保留。')){
      await dogPost('settings',{rule:{id,delete:true}});return dogRefresh(true);
    }
    return;
  }
  if(action==='toggle-rule'){
    const r=habitValues(id);
    if(!r.enabled&&Number(r.day)===-7&&!r.anchor)return editHabit(id,{...r,enabled:true});
    await dogPost('settings',id in builtinDays?{habits:{[id]:{enabled:!r.enabled}}}:{rule:{...r,id,enabled:!r.enabled}});return dogRefresh(true);
  }
  if(action==='check'){
    const form=document.getElementById('dog-settings-form');
    if(!form)return;
    const tools=await dogPost('check',{});
    if(!form.isConnected)return;
    const f=form.elements, daily=f.mode.value==='cli'?f.daily_agent.value:'', ppt=f.ppt_agent.value==='follow'?(daily||dog.config.ppt_agent):f.ppt_agent.value;
    const dailyText=form.querySelector('#daily-status-text'), dailyCtrl=form.querySelector('#daily-check');
    const pptText=form.querySelector('#ppt-status-text'), pptCtrl=form.querySelector('#ppt-check');
    for(const box of [dailyCtrl,pptCtrl]){
      delete box.dataset.setupAgent;
      delete box.dataset.setupRole;
    }
    dailyText.parentElement.hidden=!!daily;
    pptText.parentElement.hidden=daily!==ppt;
    if(daily){
      AgentSetup.mount(dailyCtrl,daily,'daily',tools.available.includes(daily));
    }else if(f.mode.value==='basic'){
      if(dailyText)dailyText.innerHTML='<span class="pa-st ok"><i class="pa-dot"></i>本机整理已就绪，无需外部连接</span>';
      if(dailyCtrl)dailyCtrl.innerHTML='';
    }else if(f.profile.value){
      const chosen=(state.data.models||[]).find(m=>m.id===f.profile.value);
      const activeMatch=dog.config?.mode===f.mode.value&&dog.config?.profile===f.profile.value;
      if(dailyText)dailyText.innerHTML=`<span class="pa-st ${activeMatch?'ok':'warn'}"><i class="pa-dot"></i>${esc(chosen?.name||'所选模型')} ${activeMatch?'已启用':'待验证并使用'}</span>`;
      if(dailyCtrl)dailyCtrl.innerHTML=dogRowButton('test-profile',activeMatch?'重新验证':'验证并使用',f.profile.value,true);
    }else{
      if(dailyText)dailyText.innerHTML='<span class="pa-st warn"><i class="pa-dot"></i>尚未选择模型连接</span>';
      if(dailyCtrl)dailyCtrl.innerHTML='<button type="button" class="pa-row-btn" data-action="new-model">＋ 添加连接</button>';
    }
    const pptNote=tools.ppt?'制稿组件已找到，实际制作待验证':'暂缺制稿组件，仍可起草文字报告';
    if(daily===ppt){
      if(pptText)pptText.textContent=`与日常对话共用 ${ppt} 的连接设置 · ${pptNote}`;
      if(pptCtrl)pptCtrl.innerHTML='<span class="pa-st ok"><i class="pa-dot"></i>共用设置</span>';
    }else{
      AgentSetup.mount(pptCtrl,ppt,'ppt',tools.available.includes(ppt));
    }
    return;
  }
  if(action==='test-profile'){
    if(dog.probing)return;
    const form=document.getElementById('dog-settings-form'), f=form.elements;
    if(!f.enabled.checked)return toast('请先开启 Puppy Assistant',true);
    dog.probing=true;
    const box=form.querySelector('#dog-tools-check');
    box.textContent='正在验证连接…';
    try{
      const res=await api('/api/models/test',{method:'POST',body:{id}});
      if(!String(res.answer||'').trim())throw Error('模型没有返回内容');
      if(!form.isConnected||f.profile.value!==id||!['online','ollama'].includes(f.mode.value))return;
      await dogPost('settings',{mode:f.mode.value,profile:id});
      delete form.dataset.dirty;
      await dogRefresh(true);toast('连接验证通过');
    }catch(e){box.textContent=e.message;toast(e.message,true)}
    finally{dog.probing=false}
    return;
  }
  if (action === 'settings') return dogSettingTab('dog','models');
  if (action === 'setting-tab') return dogSettingTab(id);
  if (action === 'history') { dog.tab = 'results'; page('dog'); return; }
  if (action === 'tab' || action === 'results') {
    if (document.querySelector('#modal[open] #dog-rule-form[data-dirty]') && !(await v2Confirm('工作习惯尚未保存，放弃修改？'))) return;
    if (dog.edit && !(await v2Confirm('成果修改尚未保存。放弃后继续？'))) return;
    dog.edit = null;
    if(['tasks','brief','follow'].includes(id)){
      dog.activity=id==='tasks'?'all':id;dog.search='';dog.filter='';dog.tab='tasks';
    }else dog.tab = action === 'results' ? 'results' : id;
    render();
    return;
  }
  if (action === 'result') {
    dog.active = id;
    dog.tab = 'detail';
    dog.edit = null;
    if (state.page !== 'dog') page('dog'); else render();
    await dogPost('action',{action:'seen',id});
    return dogRefresh();
  }
  if(action==='custom'){ dog.reply.type='custom';dogUpdateReminders(true);return; }
  if(action==='pickday'){
    const form=document.getElementById('dog-reply-form');
    if(form){form.elements.day.value=dog.reply.day=id;form.elements.answer.value=dog.reply.answer='已反馈，预计 '+id+' 开工';}
    return;
  }
  if(action==='later'){
    const job=dogJob(dog.open);
    if(!job || dog.saving)return;
    dog.saving=true;
    try{
      await dogPost('action',{action:'reply',id:job.id,reply_action:'snooze',day:id});
      dog.open='';dog.replyId='';await dogRefresh(true);toast('好，我会在 '+id+' 再提醒你。');
    }finally{dog.saving=false}
    return;
  }
  if (action === 'ask' || action==='waiting') {
    if (state.page !== 'home') page('home');
    if (state.page !== 'home') return;
    dog.category='all';dog.expanded=true;dog.open = id;
    if(dog.replyId!==id)dog.reply = {answer:'',day:'',requirement:'',type:'schedule'};
    dog.replyId=id;
    dog.reply.type=action==='waiting'?'snooze':'schedule';
    dogUpdateReminders(true);
    document.querySelector('[data-question="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});
    document.getElementById('dog-answer')?.focus();
    return;
  }
  if (action === 'fold') { dog.open = ''; dogUpdateReminders(true); return; }
  if (action === 'edit') {
    const job = dogJob(id);
    if (job) dog.edit = {id,base:job.result,body:job.result};
    render();
    return;
  }
  if (action === 'edit-cancel') { dog.edit = null; render(); return; }
  if (action === 'download') {
    const [jobId,format] = id.split(':');
    const response = await fetch('/api/dog-assistant/export?' + qs({id:jobId,format}), {
      headers:{'X-Workbench-Token':TOKEN}
    });
    if (!response.ok) throw new Error((await response.json()).error);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = (dogJob(jobId)?.title || '秘书成果').replace(/[<>:"/\\|?*]/g, ' ') + '.' + format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    return;
  }
  if (action === 'outline') return Puppy.plan(id);
  if (action === 'report') return dogReportDialog();
  if(action==='reply-here'){closeModal();return dogAction('ask',id)}
  if(action==='edit-item'){
    const item=state.data.tasks.find(t=>t.id===id);
    if(!item)throw Error('事项已经变化，请刷新后再试');
    if(modal.open)closeModal();return showModal('task',item);
  }
  if(action==='revise'){
    const job=dogJob(id);
    if(!job||job.status!=='已完成'||job.kind==='ppt')return;
    if(modal.open)closeModal();
    dogDialog('修改文稿','dog-revise-form',id,`<label class="field">${esc(job.title)}<textarea name="text" rows="14" required>${esc(job.result)}</textarea></label>`,'保存修改');
    document.getElementById('dog-revise-form').original=job.result;
    return;
  }
  if(action==='peek'){
    const job=dogJob(id);
    if(!job)return;
    reminderDetail(job.title,dogReadable(job.result),()=>dogAction('result',id),(job.kind==='ppt'?'':dogButton('revise','修改文稿',id))+(job.needs_review?dogButton('confirm','确认文稿',id):''));
    await dogPost('action',{action:'seen',id});
    job.seen=true;
    const current=dogJob(id);
    if(current)current.seen=true;
    if(!job.needs_review)dog.inbox=dog.inbox.filter(entry=>entry.source!=='job'||entry.id!==id);
    dogUpdateReminders();
    const dot=document.querySelector(".dog-nav .dog-dot");
    if(dot)dot.hidden=dog.policy?.ai_reminders===false||!dog.inbox.length;
    return;
  }
  if (action === 'scope') {
    const sourcePage=state.page;
    const scope = await dogPost('action',{action:'scope',id});
    if(state.page!==sourcePage || modal.open)return;
    dogDialog('核对本次资料范围','dog-authorize-form',id,
      '<p>将交给 '+esc(scope.target)+' 处理。请核对以下内容，只在您同意后发送本次资料。</p>'+dogReadable(scope.data)+(dogJob(id)?.outline?dogReadable(dogJob(id).outline):''), '允许本次处理');
    if(scope.editable?.length){
      const listing=modalContent.querySelector('.review-list');
      const blocks=scope.data.tasks?listing.querySelectorAll(':scope > div > span > section'):[listing];
      scope.editable.forEach((item,i)=>{
        const edit=document.createElement('button');
        edit.type='button';edit.className='text-btn edit-source';edit.textContent='修改事项';
        edit.onclick=async()=>{
          try{
            const fresh=(await readBootstrap()).tasks.find(t=>t.id===item.id);
            if(!fresh)throw Error('原事项已移除，请刷新');
            if(!edit.isConnected)return;
            closeModal();
            dogDialog('修改原待办','dog-source-form',id,`<p>保存后将重新核对资料，不会直接发送。</p>
              <label class="field">事项名称<input name="title" value="${attr(fresh.title)}" required></label>
              <div class="field">工作说明${rte('review-details',fresh.details_html||richFromText(fresh.details),'补充进展',true)}</div>
              <label class="field">截止日期<input type="date" name="due_date" value="${attr(fresh.due_date||'')}"></label>
              <label class="field">跟进日期<input type="date" name="followup_date" value="${attr(fresh.followup_date||'')}"></label>`,'保存并重新核对');
            document.getElementById('dog-source-form').source=item;
          }catch(e){toast(e.message,true)}
        };
        (blocks[i]||listing).append(edit);
      });
    }
    if(state.page==='home'){
      const adjust=document.createElement('button');
      adjust.type='button';adjust.className='outline-btn';adjust.textContent='调整';
      adjust.onclick=()=>{closeModal();adjustReminderJob(id).catch(e=>toast(e.message,true))};
      modalContent.querySelector('.form-actions').prepend(adjust);
    }
    return;
  }
  if (action === 'reported') {
    return dogDialog('登记汇报结果','dog-reported-form',id,
      '<label class="field">汇报结论<textarea name="outcome" rows="4"></textarea></label>' +
      '<label class="field">需登记的跟进事项<input name="followup_title"></label>' +
      '<label class="field">跟进日<input type="date" name="day"></label>','保存');
  }
  await dogPost('action',{action,id});
  if (action === 'outline' || action === 'ppt') dog.tab = 'tasks';
  await dogRefresh(true);
}

document.addEventListener('click', event => {
  const control = event.target.closest('[data-action^="dog-"]');
  if (!control) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  dogAction(control.dataset.action.slice(4), control.dataset.id).catch(error => toast(error.message,true));
}, true);

document.addEventListener('input', event => {
  const el = event.target;
  if (el.id === 'dog-setting-search') {
    const term = el.value.trim().toLowerCase();
    document.querySelectorAll('.dog-setting-group').forEach(group => {
      group.querySelectorAll('button').forEach(button => { button.hidden = !button.dataset.settingWords.toLowerCase().includes(term); });
      group.hidden = ![...group.querySelectorAll('button')].some(button => !button.hidden);
    });
  }
  if(el.form?.id==='dog-rule-form') el.form.dataset.dirty='1';
  if(el.id==='dog-search'){dog[dog.tab==='results'?'query':'search']=el.value;refreshDogRows()}
  if (el.id === 'dog-result-editor' && dog.edit) dog.edit.body = el.value;
  if (el.form?.id === 'dog-settings-form' && !el.hasAttribute('data-image-default') && !el.hasAttribute('data-chat-direct') && !el.dataset.policy && el.name !== 'enabled') el.form.dataset.dirty = '1';
  if (el.form?.id === 'dog-reply-form') dog.reply[el.name] = el.value;
});
document.addEventListener('change', event => {
  const el = event.target;
  if(el.dataset.resultFilter){dog.resultFilters[el.dataset.resultFilter]=el.value;refreshDogRows();return}
  if(el.id==='dog-status-filter'){dog.filter=el.value;render();return;}
  if(el.hasAttribute('data-image-default')){
    const old=dog.config.image_mode||'auto';el.disabled=true;
    dogPost('settings',{image_mode:el.value}).then(r=>{dog.config=r;toast('已保存图片生成偏好')})
      .catch(e=>{el.value=old;toast(e.message,true)}).finally(()=>el.disabled=false);
    return;
  }
  if(el.form?.id==='dog-settings-form' && el.name==='enabled'){
    const form=el.form;
    el.disabled=true;
    dogPost('settings',{enabled:el.checked}).then(async config=>{
      dog.config=config;
      document.querySelector('.dog-nav').hidden=!config.enabled;
      const swLabel=form.querySelector('.pa-switch-label')||el.nextElementSibling;
      if(swLabel)swLabel.textContent=config.enabled?'已启用':'未启用';
      if(!form.dataset.dirty) await dogRefresh(true);
      else (form.querySelector('#dog-status-hint')||form.querySelector('.hint')).textContent='开关已保存，工具更改尚未应用。';
    }).catch(e=>{el.checked=dog.config.enabled;toast(e.message,true)}).finally(()=>el.disabled=false);
  }
  if(el.form?.id==='dog-settings-form'&&!el.hasAttribute('data-chat-direct')&&!el.dataset.policy&&el.name!=='enabled'){
    const form=el.form,f=form.elements;
    dogRoute(form);
    void dogAction('check').catch(e=>toast(e.message,true));
    const update=el.name==='ppt_agent'?{ppt_agent:el.value}:f.mode.value==='basic'?{mode:'basic'}:
      f.mode.value==='cli'&&dog.verified?.has(f.daily_agent.value)?{mode:'cli',daily_agent:f.daily_agent.value}:null;
    if(update)dogPost('settings',update).then(config=>{
      dog.config=config;
      if(config.mode===f.mode.value&&(config.mode!=='cli'||config.daily_agent===f.daily_agent.value)&&(!['online','ollama'].includes(config.mode)||config.profile===f.profile.value))delete form.dataset.dirty;
      if(el.name==='mode'&&form.isConnected)void dogRefresh(true);
      toast('已应用');
    }).catch(e=>toast(e.message,true));
  }
  if (el.form?.id === 'dog-report-form' && el.name === 'kind') el.form.querySelector('[data-dog-trip]').hidden = el.value !== 'trip';
  if (el.form?.id === 'dog-reply-form') {
    dog.reply[el.name] = el.value;
    if (el.name === 'type') dogUpdateReminders(true);
    if (el.name === 'answer' && el.form.elements.day && !dog.reply.day) {
      const exact = el.value.match(/\b\d{4}-\d{2}-\d{2}\b/);
      const weekdayMatch = el.value.match(/(本|下)周([一二三四五六日天])/);
      const suggested = exact?.[0] || (weekdayMatch ? addDays(weekOf(localDate(new Date())),
        (weekdayMatch[1] === '下' ? 7 : 0) + '一二三四五六日'.indexOf(weekdayMatch[2].replace('天','日'))) : '');
      if (suggested) {
        el.form.elements.day.value = suggested;
        dog.reply.day = el.form.elements.day.value;
      }
    }
  }
});
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.id.startsWith('dog-')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (dog.saving) return;
  dog.saving = true;
  const f = form.elements;
  const id = form.dataset.id;
  try {
    if(['dog-plan-form','dog-decide-form','dog-add-form'].includes(form.id)){
      await Puppy.submit(form);
    }else if(form.id==='dog-autonomy-form'){
      await dogPost('puppy',{op:'policy',auto_all:f.auto_all.checked});
      closeModal();await load();
    }else if(form.id==='dog-rule-form'){
      const rule=habitFields(form);
      await dogPost('settings',id in builtinDays?{habits:{[id]:rule}}:{rule:{...rule,id}});
      closeModal();
    }else if (form.id === 'dog-settings-form') {
      if(['ollama','online'].includes(f.mode.value)&&!f.profile.value)throw new Error('请先选择模型，或切换到免配置的本机整理。');
      await dogPost('settings',{mode:f.mode.value,profile:f.profile.value,
        daily_agent:f.daily_agent.value,ppt_agent:f.ppt_agent.value});
    } else {
      const data = Object.fromEntries(new FormData(form).entries());
      if(form.id==='dog-report-form' && form.hasAttribute('data-thread')){
        if(data.kind!=='trip')delete data.task;
        await Puppy.receiveReport(form,data);
      }else if(form.id==='dog-revise-form'){
        await dogPost('action',{action:'save',id,text:f.text.value,expected:form.original});closeModal();
      }else if(form.id==='dog-source-form'){
        await dogPost('action',{action:'edit_source',id,task_id:form.source.id,revision:form.source.revision,
          title:f.title.value,details_html:safeRich(document.getElementById('review-details').innerHTML),
          due_date:f.due_date.value,followup_date:f.followup_date.value});
        closeModal();await load();
      }else if (form.id === 'dog-reply-form') {
        if(data.type==='schedule' && /还没|没收到|再问|才给|再回复/.test(data.answer)){throw new Error('看起来还在等反馈，请选择「稍后再问」。')}
        if(data.type==='schedule' && /^(本|下)?周[一二三四五六日天]$/.test(data.answer.trim()))throw new Error('这一天是回复、开工还是提测？请补充一下。');
        if(data.requirement && data.type==='schedule' && !await v2Confirm('将 '+data.day+' 作为排期写入「'+f.requirement.selectedOptions[0].textContent+'」，确认继续？'))return;
        await dogPost('action',{action:'reply',id,reply_action:data.type,answer:data.answer,day:data.day,requirement:data.requirement});
        dog.open = '';dog.replyId='';
        await load();
      } else if (form.id === 'dog-result-form') {
        await dogPost('action',{action:'save',id:dog.edit.id,text:dog.edit.body,expected:dog.edit.base});
        dog.edit = null;
      } else {
        const action = {'dog-report-form':'report','dog-authorize-form':'authorize','dog-reported-form':'reported'}[form.id];
        await dogPost('action',{...data,action,id});
        closeModal();
        if (action === 'report' || (action === 'authorize' && state.page!=='home')) { dog.tab = 'tasks'; page('dog'); }
      }
    }
    await dogRefresh(true);
    if(!['dog-add-form','dog-decide-form'].includes(form.id))toast('已保存');
  } catch (error) { toast(error.message,true); } finally { dog.saving = false; }
}, true);

window.addEventListener('beforeunload', event => {
  if (document.querySelector("#modal[open] #dog-rule-form[data-dirty]") || dog.edit || document.getElementById('dog-settings-form')?.dataset.dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});
document.addEventListener('work-notes-ready', () => {
  if (V22.settingsTab === 'models' && !new URLSearchParams(location.search).has('tab')) V22.settingsTab = 'dog';
  void dogRefresh(true).catch(() => {});
  setInterval(() => { if (!document.hidden) void dogRefresh().catch(() => {}); }, 3500);
});
