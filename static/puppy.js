/* Shared Puppy Assistant side rail, action cards and local history. */
const Puppy=(()=>{
  const call=(op,data={})=>dogPost('puppy',{op,...data});
  const by=id=>document.getElementById(id);
  const SVGS={
    panel:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/></svg>',
    plus:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    history:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 2"/></svg>',
    wide:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h5v5M9 20H4v-5M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>',
    close:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    at:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9"/></svg>',
    slash:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4 9 20"/></svg>',
    clip:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
    send:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    cal:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16"/></svg>',
    chart:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19h16M7 15v-4m5 4V7m5 8v-6"/></svg>',
    check:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>',
    doc:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M9 12h6M9 16h4"/></svg>',
  };
  const txt=(op,label,id='',style='')=>`<button type="button" class="pa-btn ${style}" data-pa="${attr(op)}" data-key="${attr(id)}">${esc(label)}</button>`;
  const glyph=(op,s,title)=>`<button type="button" class="pa-tool" data-pa="${op}" title="${title}" aria-label="${title}">${s}</button>`;
  const rail=document.createElement('aside');
  rail.id='puppy-rail';rail.hidden=true;rail.setAttribute('aria-label','Puppy Assistant 对话');
  rail.innerHTML=`<div id="pa-grip" role="separator" aria-label="调整对话宽度" aria-orientation="vertical" tabindex="0"></div>
    <header><div><strong>Puppy Assistant</strong><button type="button" data-pa="connection" aria-controls="pa-connection" aria-expanded="false" class="pa-model-line" title="登录、验证连接与免审设置"><i class="pa-dot" id="pa-model-dot"></i><span id="pa-model"></span></button></div>
    ${glyph('new',SVGS.plus,'新建对话')}${glyph('memory','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 4h12a3 3 0 0 1 3 3v13H6a2 2 0 0 1-2-2V4zm0 14q0-2 2-2h13M8 8h7m-7 4h5"/></svg>','关于我的记忆')}${glyph('history',SVGS.history,'历史与搜索')}${glyph('wide',SVGS.wide,'放大或还原')}${glyph('toggle',SVGS.close,'收起对话')}</header>
    <div id="pa-library" hidden><input type="search" id="pa-query" placeholder="搜索历史对话" aria-label="搜索历史对话"><div id="pa-threads"></div></div>
    <div id="pa-stream" role="log" aria-live="polite"></div>
    <div id="pa-connection" role="status" hidden></div>
    <div id="pa-bottom"><div id="pa-choices" hidden></div><div id="pa-scope"></div>
    <textarea id="pa-input" rows="2" maxlength="3000" aria-label="与助理对话" placeholder="想让我帮您做什么？"></textarea>
    <footer>${glyph('context',SVGS.at,'引用工作内容')}${glyph('commands',SVGS.slash,'快捷操作')}${glyph('file',SVGS.clip,'引用本地文本文件')}
    <input id="pa-file" type="file" accept=".md,.txt" hidden><small>Shift + Enter 换行</small>${glyph('send',SVGS.send,'发送')}</footer></div>`;
  document.body.append(rail);
  const launcher=document.createElement('button');
  launcher.type='button';
  launcher.id='pa-open';launcher.hidden=true;launcher.dataset.pa='toggle';launcher.title='与 Puppy Assistant 对话 · Ctrl+J';
  launcher.setAttribute('aria-label',launcher.title);launcher.setAttribute('aria-expanded','false');
  launcher.innerHTML=SVGS.panel;
  document.querySelector('.pearl-top-actions').prepend(launcher);
  const input=by('pa-input'),choices=by('pa-choices'),stream=by('pa-stream');
  let tid='',messages=[],scope=null,working=false,draft='',selection='',lastPage='',lookup=0,initialized=false;
  /* 默认仅在 ≥1500px 自动展开助手；更窄时默认收起，避免主区被压缩 27–30%。
     用户显式开合过（puppyVisibleUser）则尊重用户选择；
     旧版 puppyVisible 只取 '0'（曾主动收起），避免历史自动展开记录把窄屏再次撑开。 */
  let width=0,wide=false,restore=innerWidth>=1500;
  try{width=Number(localStorage.puppyWidth)||0;const pref=localStorage.puppyVisibleUser;if(pref!=null)restore=pref==='1';else if(localStorage.puppyVisible==='0')restore=false}catch{}
  function layout(){
    const size=Math.min(innerWidth,wide?Math.max(400,innerWidth*.55):Math.max(320,Math.min(680,width||Math.round(innerWidth*.25))));
    document.documentElement.style.setProperty('--pa-size',size+'px');
    const slimRail=['workbench','celadon','ink-paper','prism'].includes(document.documentElement.dataset.theme)||document.body.classList.contains('sidebar-collapsed');
    const minMain=slimRail?860:990;
    document.body.classList.toggle('pa-docked',!rail.hidden&&innerWidth-size>=minMain&&!wide);
    document.body.classList.toggle('pa-overlay',!rail.hidden&&!document.body.classList.contains('pa-docked'));
  }
  document.addEventListener('work-notes-appearance',layout);
  function resize(value){width=Math.round(Math.min(680,Math.max(value,320)));wide=false;layout();try{localStorage.puppyWidth=width}catch{}}
  const grip=by('pa-grip');
  grip.onpointerdown=e=>{grip.setPointerCapture(e.pointerId);e.preventDefault()};
  grip.onpointermove=e=>{if(grip.hasPointerCapture(e.pointerId))resize(innerWidth-e.clientX)};
  grip.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key))resize((width||rail.offsetWidth)+(e.key==='ArrowLeft'?20:-20))};
  window.addEventListener('resize',layout);
  document.addEventListener('selectionchange',()=>{
    const sel=getSelection();if(sel?.toString().trim()&&by('app-main').contains(sel.anchorNode))selection=sel.toString().slice(0,12000);
  });
  function show(open,fromUser){
    if(open&&!dog.config?.enabled)return;
    rail.hidden=!open;
    launcher.setAttribute('aria-expanded',String(open));
    try{localStorage.puppyVisible=open?'1':'0';if(fromUser)localStorage.puppyVisibleUser=open?'1':'0'}catch{}
    layout();
    if(open){sync();input.focus();stream.scrollTop=messages.length||working?stream.scrollHeight:0}
  }
  function period(days=0){
    const end=state.date||localDate(new Date());
    return {type:'period',start:days?addDays(end,1-days):weekOf(end),end};
  }
  function label(item){
    if(!item)return '';
    return (item.title||'')+(item.start?' '+item.start+' 至 '+item.end:'')||'无引用';
  }
  function renderScopeChip(){
    by('pa-scope').innerHTML=scope
      ? `<span class="pa-chip is-active"><button type="button" data-pa="context">${esc(label(scope))}</button><button type="button" data-pa="clear" aria-label="清除引用">×</button></span>`
      : '';
  }
  function choose(item){
    scope=item;choices.hidden=true;choices.dataset.mode='';
    renderScopeChip();
    input.focus();
  }
  function sugRow(op,icon,text,id='',hint=''){
    return `<button type="button" class="pa-sug-row" data-pa="${attr(op)}" data-key="${attr(id)}">${icon}<span>${esc(text)}</span>${hint?`<kbd>${esc(hint)}</kbd>`:''}</button>`;
  }
  function suggest(){
    const project=state.data?.projects.find(x=>x.id===state.project);
    const pageAction=state.page==='notes'&&N.open?.body?sugRow('note',SVGS.doc,'引用当前笔记 · '+N.open.name,'','@笔记'):
      state.page==='projects'&&project?sugRow('project',SVGS.doc,'引用项目 · '+project.name,project.id,'@项目'):sugRow('week',SVGS.cal,'整理本周工作','','/周报');
    return `<div class="pa-hello"><img class="pa-welcome" data-partner-image="/puppy-welcome.png" src="/puppy-welcome.png" alt=""><h3>今天想先处理哪件事？</h3>
      <p>我可以帮您梳理进展，准备给领导的汇报。</p>
      <div class="pa-sug-list">${pageAction}${sugRow('go',SVGS.chart,'看看有哪些工作值得汇报','brief','/汇报机会')}${sugRow('go',SVGS.check,'检查还没闭环的事项','follow','/跟进')}${sugRow('report',SVGS.doc,'起草一份周报')}</div></div>`;
  }
  function jobTurn(m){
    const job=dogJob(m.job);
    const done=job?.status==='已完成';
    let actions='';
    if(job?.status==='待授权')actions=dogButton('scope','核对资料',m.job);
    if(job?.status==='异常')actions=dogButton('retry','重试',m.job);
    if(done){
      actions=txt('copy-job','复制结果',m.job);
      if(job.kind==='ppt')actions=dogButton('download','下载 PPT',m.job+':pptx');
      else if(job.kind==='ppt_outline')actions+=txt('make-deck','确认逐页稿并制作 PPT',m.job);
      else if(['weekly','ceo','department','trip'].includes(job.kind))actions+=txt('chat-plan','制作 PPT',m.job);
      if(job.kind!=='ppt')actions+=dogButton('revise','修改文稿',m.job);
    }
    const content=done?job.result:job?.status==='异常'?job.error:job?.status==='待授权'?'请核对要交给助手的资料。':job?.question;
    return `<section class="pa-job" data-job="${attr(m.job)}"><div class="spread"><strong>${esc(job?.title||'秘书任务')}</strong><small>${esc(job?.status||'正在同步')}</small></div>
      ${content?`<div class="pa-job-result">${renderMarkdown(content)}</div>`:''}
      <div class="pa-actions">${actions}</div></section>`;
  }
  let jobSnapshot='';
  function snapshot(){
    return JSON.stringify(messages.filter(m=>m.job).map(m=>{const j=dogJob(m.job);return [j?.status,j?.result,j?.error,j?.question]}));
  }
  function remember(){
    try{localStorage.setItem('puppyLastThread',tid)}catch{}
  }
  function acceptThread(thread){
    tid=thread.id;messages=thread.messages;
    if(messages.at(-1)?.period)scope=messages.at(-1).period;
    remember();renderScopeChip();draw();
  }
  function linkRequest(request_title,range=scope){
    return {thread_id:tid,request_title,period:range?.type==='period'?range:null};
  }
  function draw(){
    jobSnapshot=snapshot();

    stream.innerHTML=messages.map((m,i)=>m.job?`<div class="pa-turn"><article class="pa-user">${esc(m.question)}</article>
      ${m.label?`<small class="pa-user-meta">${esc(m.label)}</small>`:''}${jobTurn(m)}</div>`:`<div class="pa-turn"><article class="pa-user">${esc(m.question)}</article><small class="pa-user-meta">${esc(m.label&&m.label!=='无引用'?'引用 · '+m.label:'无引用')}</small>
       <div class="pa-author"><span>Puppy Assistant</span></div><div class="pa-answer">${m.note_id||m.task_id?esc(m.answer):renderMarkdown(m.answer)}</div>
       <div class="pa-actions">${m.task_id?txt('source','编辑待办',m.task_id):m.note_id?'':txt('save-report','存为汇报稿',i,'accent')+txt('task','转为待办',i)+txt('refine','继续修改',i)}${txt('copy','复制',i)}</div></div>`).join('')||
       (working?'':suggest());
    if(working)stream.innerHTML+=`<div class="pa-turn"><article class="pa-user">${esc(draft)}</article><p class="pa-working" role="status">正在整理，请稍候…</p></div>`;
    stream.scrollTop=messages.length||working?stream.scrollHeight:0;
    input.readOnly=working;rail.querySelector('[data-pa=send]').disabled=working;
  }
  let checking=false,connectionId='',verifiedId='',connectionError='';
  const panel=by('pa-connection');
  const modelButton=rail.querySelector('[data-pa=connection]');
  function connectionView(message=''){
    const c=dog.chat_connection;
    if(!c?.id){hideConnection();return}
    const cli=c.mode==='cli';
    panel.hidden=false;
    modelButton.setAttribute('aria-expanded','true');
    const note=message||connectionError;
    const check=cli?'<div class="pa-cli-setup"></div>':
      `<p>${esc(note||(verifiedId===c.id?'已验证连接。':'可以在这里检查当前连接。'))}</p>
       ${checking?'':txt('verify-chat','验证连接','','accent')+'<small>只发送固定测试短句，不附带工作资料。可能消耗额度。</small>'}`;
    panel.innerHTML=`<div class="spread"><strong>${esc(c.label)}</strong>${checking?'':txt('hide-connection','收起')}</div>
      ${cli&&note?'<p>'+esc(note)+'</p>':''}${check}
      ${checking||c.mode==='ollama'||!c.available?'':`<label class="pa-trust"><input type="checkbox" data-chat-direct="${attr(c.id)}" ${c.direct?'checked':''}>对此连接免审发送</label>
        <small>仅限主动对话，包含问题、所选引用和最近 6 轮相关对话。仅本机资料不会外发。</small>`}`;
    if(cli)AgentSetup.mount(panel.querySelector('.pa-cli-setup'),c.label,'chat',c.available);
  }
  function setupResult(agent,ok){
    const c=dog.chat_connection;
    if(c?.mode!=='cli'||c.label!==agent)return;
    verifiedId=ok?c.id:'';
    connectionError='';
    sync();
    if(!panel.hidden)connectionView(input.value.trim()?'原问题已保留，等你确认后再发。':'');
  }
  function hideConnection(){
    panel.hidden=true;modelButton.setAttribute('aria-expanded','false');
  }
  function markVerified(c){
    if(!c?.id||dog.chat_connection?.id!==c.id)return;
    connectionError='';verifiedId=c.id;
    if(c.mode==='cli')AgentSetup.connected(c.label);
    by('pa-model-dot').classList.add('ok');
  }
  async function verifyChat(){
    const c=dog.chat_connection;
    if(checking||working||!c?.id)return;
    checking=true;
    const same=()=>dog.chat_connection?.id===c.id;
    rail.querySelector('[data-pa=send]').disabled=true;
    try{
      connectionView('正在用固定短句验证连接…');
      await call('chat-verify',{connection:c.id});
      markVerified(c);
    }catch(e){
      if(same()){
        verifiedId='';connectionError=e.message;
        if(c.mode==='cli')dog.verified?.delete(c.label);
      }
    }finally{
      checking=false;
      rail.querySelector('[data-pa=send]').disabled=working;
      if(same()){
        connectionView(connectionError||(input.value.trim()?'连接已恢复，原问题已保留。请确认后发送。':'已验证连接，可以继续对话了。'));
        sync();
      }else hideConnection();
    }
  }
  function syncDirect(){
    const c=dog.chat_connection;
    const form=by('dog-settings-form');
    const row=by('chat-direct-row');
    if(!c||!form||!row)return;
    const f=form.elements;
    const match=f.mode.value===c.mode && (c.mode==='cli'?f.daily_agent.value===c.label:f.profile.value===dog.config.profile);
    const toggle=row.querySelector('input');
    row.hidden=!['cli','online'].includes(f.mode.value)||!match||!c.available;
    toggle.disabled=!match||!c.available||toggle.dataset.busy==='1';
    toggle.dataset.chatDirect=c.id;
    toggle.checked=match&&c.direct;
    row.querySelector('small').textContent=!match||!c.available?'先验证并启用所选连接，再设置免审。':
      '仅对 '+c.label+' 连接生效，切换登录账号后仍有效。主动发送时包含问题、所选引用和最近 6 轮相关对话。仅本机资料不会外发，后台任务和制稿仍需另行授权。';
  }
  document.addEventListener('change',async e=>{
    const el=e.target;
    if(!el.matches('[data-chat-direct]'))return;
    const enabled=el.checked,id=el.dataset.chatDirect;
    el.dataset.busy='1';el.disabled=true;
    try{
      const c=await call('chat-direct',{connection:id,enabled});
      if(dog.chat_connection?.id===id){
        dog.chat_connection=c;
        sync();
        if(!panel.hidden)connectionView();
        toast(c.direct?'已开启此连接的对话免审':'此连接将逐次确认发送');
      }
    }catch(err){el.checked=!enabled;fail(err)}
    finally{delete el.dataset.busy;el.disabled=false;syncDirect()}
  });
  const notified=new Set();let lastNotify=0;
  function sync(){
    const cfg=dog.config;
    launcher.hidden=!cfg?.enabled;
    if(!cfg?.enabled){if(!rail.hidden)show(false);return}
    const host=document.querySelector('.pearl-top-actions');
    if(host.offsetWidth&&launcher.parentNode!==host){host.prepend(launcher);launcher.classList.remove('pa-fallback')}
    else if(!host.offsetWidth&&launcher.parentNode!==document.body){document.body.append(launcher);launcher.classList.add('pa-fallback')}
    const c=dog.chat_connection;
    syncDirect();
    if(connectionId!==(c?.id||'')){
      const wasOpen=!panel.hidden;
      connectionId=c?.id||'';connectionError='';verifiedId='';hideConnection();
      if(c?.id&&(wasOpen||!c.available))connectionView();
    }
    modelButton.disabled=!c?.id;
    by('pa-model').textContent=(c?.label||'本机整理')+(c?.direct?' · 免审':'')+(c?.id?' ▾':'');
    const ok=!connectionError&&(cfg.mode==='basic'||(c?.id&&verifiedId===c.id)||
      (cfg.mode==='cli'&&c?.available&&dog.verified?.has(cfg.daily_agent)));
    by('pa-model-dot').classList.toggle('ok',Boolean(ok));
    if(!initialized){
      initialized=true;draw();renderScopeChip();if(restore)show(true);
      let id;try{id=localStorage.getItem('puppyLastThread')}catch{}
      if(id)call('read',{id}).then(rows=>{
        if(!working&&!tid&&!input.value&&!scope&&!lookup&&dog.config?.enabled){
          tid=id;messages=rows;scope=rows.at(-1)?.period||null;renderScopeChip();draw();
        }
      }).catch(()=>{});
    }
    if(messages.some(m=>m.job)&&snapshot()!==jobSnapshot){
      const before=stream.scrollTop,nearEnd=stream.scrollHeight-stream.clientHeight-before<65;
      draw();if(!nearEnd)stream.scrollTop=before;
    }
    const key=state.page+state.project+state.date+(state.page==='notes'?N.open?.rel:'');
    if(key!==lastPage){lastPage=key;if(!messages.length&&!working)draw()}

    const now=new Date(),time=now.toTimeString().slice(0,5),hours=dog.hours;
    if(document.hidden&&dog.policy?.ai_reminders!==false&&dog.policy?.desktop&&!(Date.parse(dog.policy.quiet)>Date.now())&&
       hours?.weekdays.includes((now.getDay()+6)%7)&&time>=hours.start&&time<hours.end){
      const pending=dog.inbox||[];
      const fresh=pending.filter(c=>!notified.has(c.id+localDate(now)));
      if(fresh.length&&Date.now()-lastNotify>3600000){
        window.chrome?.webview?.postMessage('puppy-notice:'+pending.length);
        lastNotify=Date.now();fresh.forEach(c=>notified.add(c.id+localDate(now)));
      }
    }
  }
  function menu(html){choices.dataset.mode='commands';choices.hidden=false;choices.innerHTML=html;choices.scrollTop=0}
  function contextMenu(){
    if(!choices.hidden&&choices.dataset.mode==='context'){choices.hidden=true;return}
    const range=scope?.start?scope:period();
    menu(`<div class="pa-range">
      <label>开始日期<input id="pa-start" type="date" value="${attr(range.start)}"></label>
      <label>结束日期<input id="pa-end" type="date" value="${attr(range.end)}"></label>
      ${txt('range','使用这段时间','','solid')}</div><div>${txt('week','本周')}${txt('last','上周')}${txt('seven','最近 7 天')}
      ${selection?txt('selection','选中的文字'):''}${N.open?.body?txt('note','当前笔记'):''}</div>
      <input type="search" id="pa-find" placeholder="查找项目或待办"><div id="pa-matches"></div>`);
    choices.dataset.mode='context';
    function matches(){
      const filter=x=>x.toLowerCase().includes(by('pa-find').value.toLowerCase());
      by('pa-matches').innerHTML=state.data.projects.filter(p=>filter(p.name)).slice(0,12).map(p=>txt('project',p.name+' · 最近14天',p.id)).join('')+
        state.data.tasks.filter(t=>filter(t.title)).slice(0,20).map(t=>txt('item',t.title,t.id)).join('');
    }
    by('pa-find').oninput=matches;matches();
  }
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('#pa-choices,[data-pa="context"]'))choices.hidden=true;
  },true);
  function commands(){
    menu(txt('report','/周报')+txt('ppt','/PPT')+txt('go','/跟进','follow')+txt('go','/汇报机会','brief')+txt('habit','/新建习惯')+
      ['今日计划','工作复盘','风险','会议纪要','工作亮点','待办'].map(x=>txt('prompt','/'+x,x)).join(''));
  }
  async function history(){
    const version=++lookup;
    const rows=await call('list',{query:by('pa-query').value});
    if(version!==lookup)return;
    by('pa-threads').innerHTML=rows.map(t=>`<div>${txt('read',t.title,t.id)}${txt('remove','删除',t.id)}</div>`).join('')||'<p>暂无匹配对话</p>';
  }
  by('pa-query').oninput=()=>history().catch(fail);
  function fail(e){toast(e.message||'操作未完成',true)}
  async function send(){
    const q=input.value.trim();
    if(!q||working||checking)return;
    const cli=dog.chat_connection;
    if(cli?.mode==='cli'&&AgentSetup.busy(cli.label))return connectionView('连接准备中，问题会为你保留。');
    if(/^(?:请)?(?:帮我|给我|替我)?(?:整理|起草|生成|撰写|写|准备)(?:一下|一份|个)?(?:本周|这周|上周)?(?:的)?周报[。！!]?$/.test(q)){
      const w=weekOf(state.date);
      if(scope&&scope.type!=='period'&&!/(本周|上周|这周)/.test(q))return act('report');
      return reportFromChat(q.includes('上周')?{type:'period',start:addDays(w,-7),end:addDays(w,-1)}:/(本周|这周)/.test(q)?period():scope,q);
    }
    const shortcut={'/周报':'report','/PPT':'ppt','/汇报机会':'brief','/跟进':'follow','/新建习惯':'habit'}[q];
    if(shortcut){input.value='';return ['brief','follow'].includes(shortcut)?go(shortcut):act(shortcut)}
    const current=dog.chat_connection,original=input.value;
    const request={connection:current?.id,id:tid,question:q,scope:scope||{type:'none'},label:scope?label(scope):'无引用'};
    let accepted=false;
    input.value='';hideConnection();
    working=true;draft=q;choices.hidden=true;by('pa-library').hidden=true;draw();
    try{
      let r=await call('chat',request);
      if(r.preview){
        const decision=await confirmTransfer(r);
        if(!decision)return;
        r=await call('chat',{...request,approved:r.stamp,remember:decision.remember});
        if(r.preview)throw Error('资料或连接发生变化，请重新核对。');
        if(decision.remember)void dogRefresh().catch(fail);
      }
      accepted=true;
      tid=r.id;messages=r.messages;remember();
      if(!r.created)markVerified(current);
      if(r.created)await load();
      if(r.pending)toast('已暂存，文件写入待重试',true);
      if(rail.hidden)toast('Puppy Assistant 已回复，打开右侧对话查看');
    }catch(e){
      if(e.data?.code!=='chat_unavailable'||!current?.id||dog.chat_connection?.id!==current.id)throw e;
      verifiedId='';
      if(current.mode==='cli')AgentSetup.reset(current.label,!current.available?'missing':e.message.includes('登录')?'out':'verifyError');
      connectionError=e.message+' 原问题已保留。';
      connectionView();sync();
      if(rail.hidden)toast(connectionError,true);
    }finally{
      if(!accepted&&!input.value)input.value=original;
      draft='';working=false;draw();
      if(!rail.hidden&&!modal.open)input.focus({preventScroll:true});
    }
  }
  function confirmTransfer(r){
    return new Promise(resolve=>{
      const dlg=document.createElement('dialog');dlg.className='pa-confirm';
      dlg.innerHTML=`<h2>本次发送给 ${esc(r.target)}</h2><p>请核对问题、所选引用和最近对话。默认仅授权本次。</p>
      ${dogReadable(r.preview)}
      ${r.connection?.available?`<label class="pa-trust"><input type="checkbox" name="remember">以后对此连接免审发送</label>
      <p>仅限主动对话，包含所选引用和最近 6 轮相关对话。可在对话顶部点连接名称关闭。</p>`:''}
      <form method="dialog"><button class="outline-btn" value="no">取消</button>
      <button class="primary-btn" value="yes">确认发送</button></form>`;
      document.body.append(dlg);dlg.onclose=()=>{
        const remember=!!dlg.querySelector('[name=remember]')?.checked;
        dlg.remove();resolve(dlg.returnValue==='yes'?{remember}:null)
      };dlg.showModal();
    });
  }
  async function go(tab){
    if(dog.edit||document.querySelector('#modal[open] #dog-rule-form[data-dirty]'))throw Error('请先保存正在编辑的内容');
    if(state.page!=='dog'){page('dog');if(state.page!=='dog')return}
    if(document.body.classList.contains('pa-overlay'))show(false);
    await dogAction('tab',tab);
  }
  function cardButtons(c,expanded=false) {
    const a=ReminderActions.card(c);
    const buttons=[a.primary];
    if(expanded && c.kind==='brief')buttons.push(['follow','安排汇报待办']);
    if(expanded||!c.proposal||c.decision==='待核对结果')buttons.push(a.done);
    if(expanded && c.kind==='follow' && dog.policy?.reports)buttons.push(['需要协调','需要协调']);
    if(c.pending)buttons.push(a.later);
    buttons.push(a.close);
    if(expanded)buttons.push(['discuss','一起讨论']);
    return buttons.map(([op,label],i)=>txt(op,label,c.id,i?'':expanded?'solid':'accent')).join('');
  }
  function item(c){
      const kind=c.kind;
      const brief=kind==='brief', job=dogJob(c.linked);
      const status=c.decision||(!c.pending?c.until_day+' 再提醒':brief?c.format:'待确认');
      return `<article class="pa-card" data-card-id="${attr(c.id)}"><div class="spread"><small><span class="rem-topic ${brief?'is-brief':'is-follow'}">${c.stage==='risk'?'风险预警':brief?'汇报机会':'工作跟进'}</span>　${esc(c.project||'个人工作')} · ${esc(c.classification||'未关联项目')}</small><b>${esc(status)}</b></div>
      <h3>${esc(c.title)}${c.refs.length>1?' 等 '+c.refs.length+' 项':''}</h3>
      <p>${esc(c.description)}${brief?' 建议对象 · '+esc(c.audience):''}</p>${c.outline?dogReadable(c.outline):''}
      ${c.proposal?`<p class="hint">拟办 · ${esc(c.suggested_day)}　${esc(c.proposal)}</p>`:''}
      ${c.child_status?`<p class="hint">跟进待办 · ${esc(c.child_status)} ${txt('source','查看待办',c.linked)}</p>`:''}
      <details id="refs-${c.id}"><summary>查看依据 · ${c.refs.length} 条</summary>
      <p>${esc(c.created.slice(0,10))}　发现${brief?'汇报机会':'跟进事项'}${c.linked?' → '+esc(status):''}</p>${c.refs.map(r=>txt('source',r.date+'　'+r.title,r.id)).join('')}</details>
      <div class="pa-actions">${(!c.decision||c.decision==="待核对结果")?cardButtons(c,true):
      job?(job.status==='已完成'?dogButton('result','查看成果',job.id)+(c.decision==='材料已完成'?txt('已汇报','已汇报',c.id):''):job.status==='待授权'?dogButton('scope','核对资料范围',job.id):txt('go','查看任务','tasks')):
      ''}</div></article>`;
  }
  function preferences(){
    const p=dog.policy||{};
    return `<section class="panel dog-settings-card"><h2>主动工作</h2>
      <div class="pa-prefs">${Object.entries({follow:'发现后续工作',reports:'发现汇报机会',risks:'关注阻塞风险',desktop:'桌面提醒',auto_review:'自动分析待办'}).map(([k,v])=>
        `<label><input type="checkbox" data-policy="${k}" ${p[k]?'checked':''}> ${v}</label>`).join('')}</div>
      <div class="dog-setting-row"><label>跟进程度 <select data-policy="level">${dogOptions(['轻量','标准','积极'],p.level)}</select></label>
      <label>默认汇报对象 <input data-policy="audience" maxlength="32" value="${attr(p.audience||'部门领导')}"></label></div>
      <small>轻量优先到期事项，标准增加关键步骤，积极也关注重要待办。立项成果优先纳入 CEO 双周汇报。</small></section>`;
  }
  function notice(c){
    const isBrief=c.kind==='brief';
    const topic=c.stage==='risk'?'风险预警':isBrief?'汇报机会':'工作跟进';
    const proj=c.project?`<em class="rem-meta">· ${esc(c.project)}</em>`:'';
    const count=isBrief&&c.refs.length>1?' 等 '+c.refs.length+' 项':'';
    return `<div data-suggestion="${attr(c.id)}" class="dog-notice rem-card ${isBrief?'is-brief':'is-follow'}"><div class="rem-body"><div class="rem-head"><span class="rem-topic ${isBrief?'is-brief':'is-follow'}">${topic}</span>${proj}</div><strong class="rem-title">${esc(c.title)}${count}</strong><small class="rem-desc">${esc(isBrief?c.audience+' · '+outlineSummary(c.outline):ReminderActions.card(c).message)}</small></div>${cardButtons(c)}</div>`;
  }
  async function decide(c,choice,data={}){
    const result=await call('decide',{id:c.id,stamp:c.stamp,ids:c.refs.map(x=>x.card),choice,...data});
    if(choice==='登记')await load();
    if(choice==='需要协调')await go('brief');
    await dogRefresh(false);sync();toast(result.reused?'已关联现有待办':choice==='稍后'?'已安排下个工作日再提醒':['无需跟进','暂不汇报'].includes(choice)?'提醒已关闭，原事项已保留':'已更新');
  }
  function plan(id){
    const j=dogJob(id);
    const outline=(j.outline||j.result).slice(0,3000);
    dogDialog('确认 PPT 大纲','dog-plan-form',id,`<p>${esc(j.title)}</p>
      <label class="field">可以直接调整标题、顺序和页数<textarea name="plan" rows="10" maxlength="3000" required>${esc(outline)}</textarea></label>
      <p class="hint">确认后准备逐页稿，核对逐页稿后再制作 PPT。</p>`,'确认大纲并准备逐页稿');
  }
  let pendingCard;
  function addTodo(c,job){
    const id=c?.id||job.id, t=state.data.tasks.find(x=>x.id===(c?.source||job?.source_id));
    const title=job?(job.proposal||'确认工作反馈'):ReminderActions.card(c).title;
    const today=localDate(new Date()),date=c?.suggested_day||(t?.followup_date>=today?t.followup_date:today);
    const project=c?.project||state.data.projects.find(p=>p.id===t?.project_id)?.name||'暂不关联项目';
    pendingCard=c;
    dogDialog('加入待办','dog-add-form',id,`
      <label class="field">事项内容<input name="title" maxlength="140" value="${attr((c?.proposal||title).slice(0,140))}" required></label>
      <p class="hint">关联项目　${esc(project)}</p>
      <div class="row">计划日期 ${dogButton('quick-date','今天',today)}${dogButton('quick-date','明天',addDays(today,1))}</div>
      <input type="date" aria-label="计划日期" name="day" required min="${today}" value="${date}">
      <label class="field">事项分类<select name="quadrant">${dogOptions([['11','必办推进'],['10','深度攻坚'],['01','等待跟进'],['00','顺手杂事'],['','待判断']],c?.stage==='risk'?'11':c?.kind==='brief'?'10':'01')}</select></label>
      <p class="hint">来自 Puppy · ${c?.kind==='brief'?'汇报机会':'工作跟进'}。相同项目已有同名待办时会直接关联。</p>`,'确认加入');
    by('dog-add-form').fromJob=!!job;
  }
  function discussResult(job){
    if(working||input.value.trim())throw Error('请先完成当前对话或处理未发送的内容');
    show(true);choose({type:'result',id:job.id,title:job.title});
    input.value='请帮我检查这份成果，还有哪些信息需要补充？';
    input.focus();
  }
  async function submit(form){
    const values=Object.fromEntries(new FormData(form));
    if(form.id==='dog-plan-form'){
      const linked=form.hasAttribute('data-thread');
      const r=await dogPost('action',{id:form.dataset.id,action:'outline',plan:values.plan,...(linked?linkRequest('请按大纲准备 PPT 逐页稿'):{})});
      if(linked)acceptThread(r.thread);else dog.tab='tasks';
    }else if(form.fromJob){
      await dogPost('action',{id:form.dataset.id,action:'reply',reply_action:'create',...values});
      dog.open='';await load();toast('跟进待办已安排');
    }else await decide(pendingCard,values.choice||'登记',values);
    closeModal();
  }
  function reportFromChat(range,request=''){
    dogReportDialog(range?.type==='period'?range:null);
    const form=by('dog-report-form');
    form.dataset.thread=tid;
    form.dataset.question=request;
    if(request)form.elements.kind.value='weekly';
  }
  async function act(op,id=''){
    if(op==='memory'){show(false,true);return PartnerHub.go('memory')}
    if(op==='connection')return panel.hidden?connectionView():!checking&&hideConnection();
    if(op==='hide-connection')return hideConnection();
    if(op==='verify-chat')return verifyChat();
    if(op==='toggle')return show(rail.hidden,true);
    if(op==='wide'){wide=!wide;return layout()}
    if(op==='go')return go(id);
    if(op==='scan'){await call('scan');return dogRefresh()}
    if(op==='source'){
      const t=state.data.tasks.find(x=>x.id===id);
      if(t)showModal('task',t);else toast('请刷新后查看原事项');
      return;
    }
    const c=dog.cards?.find(x=>x.id===id);
    if(op==='follow'||op==='brief'){
      if(!c)throw Error('建议已更新，请刷新后查看');
      if(modal.open)closeModal();
      if(op==='follow')return addTodo(c);
      pendingCard=c;
      return dogDialog('准备汇报','dog-decide-form',id,`<p>${esc(c.title)}</p>
        <label class="field">汇报提纲 · 可直接修改<textarea name="outline" rows="8" required maxlength="30000">${esc(c.outline)}</textarea></label>
        <label class="field">汇报形式<select name="choice">${dogOptions(['口头汇报','PPT 大纲','周报素材'],'口头汇报')}</select></label>
        <label class="field">想突出什么？<textarea name="note" maxlength="500" placeholder="例如，演练结果和正式迁移安排"></textarea></label>`,'加入秘书任务');
    }
    if(['已汇报','暂不汇报','已闭环','无需跟进','需要协调','稍后'].includes(op))return decide(c,op);
    if(working)return;
    if(op==='context')return contextMenu();
    if(op==='range'){
      const start=by('pa-start').value,end=by('pa-end').value;
      if(!start||!end||start>end)throw Error('请检查日期，开始日期不能晚于结束日期');
      return choose({type:'period',start,end});
    }
    if(op==='copy-job'){await navigator.clipboard.writeText(dogJob(id).result);return toast('已复制')}
    if(op==='chat-plan'){plan(id);by('dog-plan-form').dataset.thread=tid;return}
    if(op==='make-deck'){
      const r=await dogPost('action',{id,action:'ppt',...linkRequest('请按逐页稿制作 PPT')});
      acceptThread(r.thread);await dogRefresh();return;
    }
    choices.hidden=true;
    if(op==='send')return send();
    if(op==='history'){const lib=by('pa-library');lib.hidden=!lib.hidden;if(!lib.hidden){by('pa-query').focus();await history()}return}
    if(op==='remove'){
      if(!await v2Confirm('删除这次对话？已登记的待办和报告会保留。'))return;
      await call('remove',{id});if(tid===id){tid='';messages=[];remember();choose(null);draw()}return history();
    }
    if(op==='new'||op==='read'){
      if(input.value.trim()&&!await v2Confirm('切换会话并放弃当前未发出的内容？'))return;
      const ticket=++lookup;
      const past=id?await call('read',{id}):[];if(working||ticket!==lookup)return;messages=past;tid=id;remember();input.value='';choose(past.at(-1)?.period||null);by('pa-library').hidden=true;draw();return;
    }
    if(op==='commands')return commands();
    if(op==='clear')return choose(null);
    if(op==='week')return choose(period());
    if(op==='seven')return choose(period(7));
    if(op==='last'){const w=weekOf(state.date);return choose({type:'period',start:addDays(w,-7),end:addDays(w,-1)})}
    if(op==='project')return choose({...period(14),type:'project',id,title:state.data.projects.find(p=>p.id===id).name});
    if(op==='item')return choose({type:'task',id,title:state.data.tasks.find(t=>t.id===id).title});
    if(op==='note'||op==='selection')return choose({type:'text',text:op==='note'?N.draft:selection,title:(op==='note'?N.open.name:'选中文字')+' · 仅本机'});
    if(op==='file')return by('pa-file').click();
    if(op==='save-report'){
      if(dog.edit||document.querySelector('#modal[open] #dog-rule-form[data-dirty]'))throw Error('请先保存正在编辑的内容');
      const r=await call('save-report',{id:tid,index:Number(id),...linkRequest('存为汇报稿')});
      acceptThread(r.thread);await dogRefresh();return;
    }
    if(op==='copy'){await navigator.clipboard.writeText(messages[id].answer);return toast('已复制')}
    if(op==='task'){
      const m=messages[id],src=state.data.tasks.find(t=>m.refs.includes(t.id));
      return showModal('task',{title:m.answer.split('\n')[0].slice(0,100),details:m.answer,project_id:m.refs.length===1?src?.project_id:''});
    }
    if(op==='habit')return dogAction('rule','');
    if(op==='report'){
      if(scope&&scope.type!=='period'){
        input.value='请只根据我选择的资料起草周报，区分已完成、存在的风险和下周计划。';
        input.focus();return;
      }
      return reportFromChat(scope);
    }
    if(op==='ppt'){
      input.value='请根据引用的工作资料先拟一份给部门领导的 PPT 大纲，每页列一句核心结论，缺少依据的地方标注待确认。';
      if(!scope)choose(period());input.focus();return;
    }
    if(op==='discuss'){if(input.value.trim()&&!await v2Confirm('替换尚未发送的提问？'))return;show(true);choose({type:'task',id:c.source,title:c.title});input.value=c.kind==='brief'?'请帮我梳理这项工作的汇报重点，标注待确认的数据。':'这件事还需要哪些后续工作？'}
    if(op==='prompt'){input.value='请根据引用内容梳理'+id;if(!scope)choose(period())}
    if(op==='refine')input.value='请把上一版改得更简洁，重点突出';
    input.focus();
  }
  by('pa-file').onchange=async e=>{
    const f=e.target.files[0];e.target.value='';
    if(!f)return;
    if(f.size>48000||!/\.(md|txt)$/i.test(f.name))return toast('请选择 48 KB 以内的文字文件',true);
    choose({type:'text',text:(await f.text()).slice(0,12000),title:f.name+' · 仅本机'});
  };
  input.oninput=()=>{if(input.value==='@')contextMenu();else if(input.value==='/')commands();else choices.hidden=true};
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send().catch(fail)}};
  document.addEventListener('keydown',e=>{
    if(!dog.config?.enabled||modal.open)return;
    if(e.ctrlKey&&e.key.toLowerCase()==='j'){e.preventDefault();show(rail.hidden,true)}
    if(e.key==='Escape'&&!rail.hidden&&rail.contains(e.target)){if(!choices.hidden)choices.hidden=true;else show(false,true)}
  });
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-pa]');if(!b)return;
    if(b.closest('#pa-choices')&&['@','/'].includes(input.value))input.value='';
    act(b.dataset.pa,b.dataset.key).catch(fail);
  });
  document.addEventListener('change',e=>{
    const el=e.target,k=el.dataset.policy;if(!k)return;
    el.disabled=true;
    call('policy',{[k]:el.type==='checkbox'?el.checked:el.value}).then(policy=>{
      dog.policy=policy;
      if(k==='ai_reminders'){
        window.chrome?.webview?.postMessage('floating-sync');
        toast(policy.ai_reminders?'AI 提醒已开启':'AI 提醒已关闭，日期提醒照常');
      }else toast('设置已保存');
      return dogRefresh()
    }).catch(err=>{if(el.type==='checkbox')el.checked=!!dog.policy[k];fail(err)}).finally(()=>el.disabled=false);
  });
  window.chrome?.webview?.addEventListener('message',e=>{
    if(e.data.type==='puppy-open'){
      if(e.data.tab)dogRefresh().then(()=>go(e.data.tab)).catch(fail);
      else{show(true);if(e.data.text&&!working)input.value=[input.value,e.data.text].filter(Boolean).join('\n')}
    }
  });
  async function receiveReport(form,data){
    const range={type:'period',start:data.start,end:data.end};
    const label=form.elements.kind.selectedOptions[0].textContent;
    const result=await dogPost('action',{...data,action:'report',thread_id:form.dataset.thread,
      request_title:form.dataset.question||'请帮我准备'+label,period:range});
    if(input.value.trim()===form.dataset.question)input.value='';
    closeModal();acceptThread(result.thread);
  }

  function inspectDocument(item){
    if(!dog.config?.enabled)return toast('请先在设置中开启 Puppy Assistant');
    if(working)return toast('请等当前回答完成后再引用');
    if(item.text?.length>12000 || item.excerpt?.length>12000)return toast('文档较长，请选中一段不超过 12000 字的内容');
    show(true);choose(item);
    if(!input.value.trim())input.value='请帮我看看这段内容，梳理重点、风险和下一步需要跟进的工作。';
    input.focus();
  }
  function inspectProject(pid,file,excerpt=''){
    if(!file?.editable||!file.body?.trim()||!file.path.toLowerCase().endsWith('.md'))throw Error('请选择可读取的 Markdown 文档');
    if(!excerpt&&file.body.length>12000)throw Error('文档较长，请先选中要讨论的段落');
    inspectDocument({type:'project_md',id:pid,path:file.path,version:file.modified_ns,excerpt,
      title:file.path.split('/').pop()+(excerpt?' · 选段':'')});
  }
  document.addEventListener('contextmenu',e=>{
    const row=e.target.closest('.files-browser .file-list-row');
    const opener=row?.querySelector('[data-action="files-preview"]:not(:disabled)');
    if(!opener||!dog.config?.enabled||!opener.dataset.path.toLowerCase().endsWith('.md'))return;
    e.preventDefault();
    showActionMenu('Markdown 文件',[{label:'让Puppy看看',action:'puppy-project',icon:'spark',
      data:{pid:state.project,path:opener.dataset.path}}],opener,e.clientX,e.clientY);
  });
  document.addEventListener('click',async e=>{
    const b=e.target.closest('[data-action="puppy-project"],[data-action="puppy-note"]');
    if(!b)return;
    e.stopImmediatePropagation();closeActionMenu();
    try{
      if(b.dataset.action==='puppy-project'){
        const {pid,path}=b.dataset;
        const file=await api('/api/file?'+qs({project_id:pid,path}));
        if(state.page==='projects'&&state.project===pid)inspectProject(pid,file);
      }else{
        const ref=noteRef(b.dataset);
        const file=sameNote(N.open,ref)?{name:N.open.name,body:N.draft}:await notesCall('read',ref);
        inspectDocument({type:'text',text:file.body,title:file.name+' · 仅本机'});
      }
    }catch(err){fail(err)}
  },true);
  const peek=document.createElement('button');
  peek.type='button';peek.id='pa-excerpt';peek.hidden=true;peek.innerHTML=SVGS.doc+'让Puppy看看';
  document.body.append(peek);
  peek.onpointerdown=e=>e.preventDefault();
  function hidePeek(){peek.hidden=true}
  document.addEventListener('pointerdown',e=>{if(!peek.contains(e.target))hidePeek()},true);
  document.addEventListener('scroll',hidePeek,true);
  window.addEventListener('resize',hidePeek);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')hidePeek()});
  document.addEventListener('selectionchange',()=>{
    const sel=getSelection();
    if(!dog.config?.enabled||!sel?.rangeCount||sel.isCollapsed||modal.open)return hidePeek();
    const range=sel.getRangeAt(0), node=range.commonAncestorContainer;
    const article=(node.nodeType===1?node:node.parentElement)?.closest('.project-md-preview,#notes-preview');
    const excerpt=sel.toString().trim();
    if(!article||!excerpt)return hidePeek();
    const project=article.matches('.project-md-preview');
    if(!project&&!N.open?.name?.toLowerCase().endsWith('.md'))return hidePeek();
    const pid=state.project,file=state.fileData,name=N.open?.name;
    const rect=Array.from(range.getClientRects()).at(-1);
    if(!rect)return hidePeek();
    peek.hidden=false;
    peek.style.left=Math.max(6,Math.min(rect.right+5,innerWidth-peek.offsetWidth-8))+'px';
    peek.style.top=Math.max(6,rect.bottom+peek.offsetHeight+8<innerHeight?rect.bottom+3:rect.top-peek.offsetHeight-4)+'px';
    peek.onclick=()=>{
      hidePeek();
      if(!article.isConnected)return;
      try{
        if(project)inspectProject(pid,file,excerpt);
        else inspectDocument({type:'text',text:excerpt,title:name+' · 选段 · 仅本机'});
      }catch(e){fail(e)}
    };
  });
  return {sync,syncDirect,setupResult,notice,preferences,item,addTodo,discussResult,submit,plan,go,receiveReport};
})();
