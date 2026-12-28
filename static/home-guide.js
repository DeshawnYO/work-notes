// One tour per product version and local data directory, across desktop ports.
(() => {
  const steps=[
    ['.goals-panel','先定下这周想做成的事','我是 Puppy，陪你逛一圈吧。把本月和本周的目标写在这里，点目标旁的「···」，就能拆成今天的行动。'],
    ['.quick-compose','有事先记下来','选好日期，写下要做的事，按回车就能添加。还没想好轻重缓急？先放进「待判断」也行。'],
    ['.matrix .quad-head','把精力留给重要的事','四个分区帮你安排先后。点分区旁的 ＋ 直接加待办，点事项名称设置截止日、跟进日。'],
    ['.dog-reminders:not([hidden]) h2, .scratch-panel .label-row','提醒和随手记录','有消息时，提醒会出现在随手记录上方。不用再追的事，直接关掉提醒，原待办会留着。临时灵感点「记一条」。'],
    ['.nav-item[data-page="projects"]','项目管理','在这里接入本机项目文件夹，按项目查看档案和需求。记待办时选上项目，回头就知道每件事属于哪里。'],
    ['.nav-item[data-page="notes"]','文件管理','刚才的随手记录会收进收件箱。常用文件可以收藏，给文件或文件夹标上颜色，下次按颜色就能找到。'],
    ['.nav-item[data-page="inbox"]','工作日志','想不起周二忙了什么？选个日期看看当天的工作记录，还能按项目筛选。'],
    ['.nav-item[data-page="reports"]','工作报告','写周报或月报时，先选日期范围、核对材料，再整理成稿。需要修改的地方可以直接编辑。'],
    ['.nav-item[data-page="settings"]','让喜欢的伙伴来陪你','在「设置 → Puppy Assistant」里，打开「模型与连接」选默认模型，为桌面伙伴开启 AI 对话。「我的伙伴」可创建形象、调整性格，也可以查看和编辑「关于我的记忆」。'],
    ['.nav-item[data-page="settings"]','第一次和我聊天？','在设置里选一个助手。看到「一键安装」就点一下，再登录，我会自动验证。按 Ctrl + J 找我，想专心时关掉「AI 提醒」。']
  ];
  const dialog=document.createElement('dialog');
  dialog.id='home-guide';
  dialog.setAttribute('aria-labelledby','guide-title');
  dialog.setAttribute('aria-describedby','guide-body');
  dialog.innerHTML=`<div class="guide-light" aria-hidden="true"></div>
    <section class="guide-tip">
      <header><img width="46" height="46" alt="" data-partner-image="/dog-assistant.png" src="/dog-assistant.png">
        <div><strong>Puppy 带你逛工作台</strong><small></small></div>
        <button type="button" data-step="skip">跳过</button></header>
      <div aria-live="polite"><h2 id="guide-title"></h2><p id="guide-body"></p></div>
      <footer><span aria-hidden="true"></span><button type="button" data-step="prev">上一步</button>
        <button type="button" data-step="next" autofocus>下一步</button></footer>
    </section>`;
  document.body.append(dialog);
  const find=sel=>dialog.querySelector(sel),tip=find('.guide-tip'),light=find('.guide-light');
  let index=0,shown=false,frame,restore=[];
  function position(){
    if(!dialog.open)return;
    const el=target();
    const w=innerWidth,h=innerHeight,tw=tip.offsetWidth,th=tip.offsetHeight;
    const clamp=(v,max)=>Math.max(10,Math.min(v,max-10));
    let left=(w-tw)/2,top=(h-th)/2;
    const rect=el?.getBoundingClientRect();
    const visible=rect?.width && rect.bottom>0 && rect.top<h && rect.right>0 && rect.left<w;
    light.hidden=!visible;
    dialog.classList.toggle('no-target',!visible);
    if(visible){
      const x=Math.max(4,rect.left-5),y=Math.max(4,rect.top-5);
      const right=Math.min(w-4,rect.right+5),bottom=Math.min(h-4,rect.bottom+5);
      Object.assign(light.style,{left:x+'px',top:y+'px',width:right-x+'px',height:bottom-y+'px'});
      left=(x+right-tw)/2;
      if(right+tw+26<=w){left=right+16;top=(y+bottom-th)/2}
      else if(x>=tw+26){left=x-tw-16;top=(y+bottom-th)/2}
      else if(h-bottom>=th+26)top=bottom+16;
      else if(y>=th+26)top=y-th-16;
      else top=(y+bottom<h)?h-th-12:12;
    }
    tip.style.left=clamp(left,w-tw)+'px';
    tip.style.top=clamp(top,h-th)+'px';
  }
  function target(){
    return document.querySelector(index===0&&innerWidth<500?'.goals-panel .goals-column':steps[index][0]);
  }
  function draw(){
    const [,title,body]=steps[index];
    find('small').textContent='V'+state.data.product_version+'  ·  '+(index+1)+' / '+steps.length;
    find('h2').textContent=title;
    find('p').textContent=body;
    find('footer span').style.setProperty('--progress',100*(index+1)/steps.length+'%');
    find('[data-step=prev]').hidden=!index;
    find('[data-step=next]').textContent=index===steps.length-1?'开始工作':'下一步';
    tip.scrollTop=0;
    const el=target();
    if(el && !el.closest('.sidebar'))el.scrollIntoView({block:innerWidth<500?'start':'nearest',behavior:'instant'});
    position();
  }
  function start(replay=false){
    if(!state.data||state.page!=='home'||document.hidden||dialog.open||document.querySelector('dialog[open]'))return;
    if(!replay && (shown||state.data.guide_seen!==false))return;
    restore=[...main.querySelectorAll('#page-scroll,.home-main,.today-tasks,.home-side')].map(el=>[el,el.scrollTop]);
    index=0;
    dialog.showModal();
    draw();
    shown=true;
    if(!state.data.guide_seen)api('/api/home-guide',{method:'POST',body:{version:state.data.product_version}})
      .then(()=>state.data.guide_seen=true).catch(()=>toast('引导状态未能保存，下次打开可能再次显示。',true));
  }
  function advance(op){
    if(op==='skip'||(op==='next'&&index===steps.length-1)){dialog.close();return}
    index=Math.max(0,index+(op==='next'?1:-1));
    draw();
    if(!index)find('[data-step=next]').focus();
  }
  dialog.addEventListener('click',event=>{
    const op=event.target.closest('button')?.dataset.step;
    if(op)advance(op);
  });
  dialog.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(['ArrowLeft','ArrowRight'].includes(event.key)){
      event.preventDefault();
      advance(event.key==='ArrowLeft'?'prev':'next');
    }
  });
  dialog.addEventListener('close',()=>{
    for(const [el,y] of restore)if(el.isConnected)el.scrollTop=y;
    restore=[];
  });
  const observe=()=>{
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      if(dialog.open){
        if(state.page!=='home'||modal.open)dialog.close();
        else position();
      }else start();
    });
  };
  new MutationObserver(observe).observe(main,{childList:true});
  new MutationObserver(observe).observe(modal,{attributes:true,attributeFilter:['open']});
  window.addEventListener('resize',()=>{if(dialog.open)draw()});
  new ResizeObserver(()=>{if(dialog.open)position()}).observe(tip);
  document.addEventListener('visibilitychange',observe);
  document.addEventListener('work-notes-ready',observe);
  document.addEventListener('click',e=>{
    if(!e.target.closest('[data-replay-guide]'))return;
    page('home');
    start(true);
  });
})();
