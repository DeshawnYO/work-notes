/* Writing — an article owns its canvas, editorial intent and independent manuscript. */
window.Writing = (() => {
  'use strict';
  const $ = (s, el=document) => el.querySelector(s);
  const all = (s,el=document) => [...el.querySelectorAll(s)];
  const call = (op, body={}, signal) => api('/api/writing',{method:'POST',body:{...body,op},signal});
  const uid = () => crypto.randomUUID().replaceAll('-','');
  const clone = x => structuredClone(x);
  const pick = (k, list, value, flag='') => '<select '+flag+' aria-label="'+esc(k)+'">'+list.map(x=>{
    const [v,name]=Array.isArray(x)?x:[x,x];
    return '<option value="'+esc(v)+'" '+(value===v?'selected':'')+'>'+esc(name)+'</option>';
  }).join('')+'</select>';
  const button=(action,label,id='',cls='',tip='')=>`<button type="button" class="${cls}" data-w="${action}" data-key="${esc(id)}" title="${esc(tip||label)}">${esc(label)}</button>`;
  const tag=(k,v='')=>`<span class="w-tag">${esc(k)} ${esc(v)}</span>`;
  const fail=e=>{
    const open=all('dialog.w-dialog[open]').at(-1);
    if(open){
      const error=$('.w-error',open)||document.createElement('p');error.className='w-info w-error';error.setAttribute('role','alert');
      error.textContent=e.message||'操作未完成，请重试';$('.w-sheet',open).prepend(error);return;
    }
    toast(e.message||'操作未完成，请重试',true);
  };
  const run=fn=>Promise.resolve().then(fn).catch(fail);
  const active=()=>$('#writing-app');
  const md=body=>body.map(p=>p.text).join('\n\n');
  const chars=text=>text.replace(/\s+/g,'').length;
  const policies=['AI 判断','必须采用','原文保留','仅供参考','不参与生成'];
  const freedoms=['原文整理','忠实改写','适度创作','主动拓展','大胆发挥'];
  const defaults={类型:'自动判断',篇幅:'自然成文',风格:'我的个人风格',创作自由度:'适度创作',大纲:'参考优化',素材范围:'智能筛选',视角:'自动',深度:'日常思考',知识:'通用知识',段落:'自然段落',列表:'按需',生成标题:true,章节标题:true};
  const settingsFields={类型:['自动判断','个人随笔','观点文章','深度长文','经验分享','方法论文章','故事叙事','读书笔记','专业分析','演讲稿','自定义'],篇幅:['自然成文','接近目标（±10%）','严格范围'],素材范围:['智能筛选','尽量全部','仅大纲关联','仅选中','仅重点'],大纲:['严格遵循','参考优化','自主组织','忽略大纲'],视角:['自动','第一人称','我们','第二人称','第三人称','客观分析'],深度:['日常思考','轻松阅读','深入分析','系统论述'],知识:['仅画布','通用知识','仅指定参考资料','联网补充（指定网页）'],段落:['自然段落','短段落','长段落'],列表:['按需','尽量不用','优先使用']};
  let cfg={}, works=[], record=null, doc=null, assets={}, sent=new Set(), grid=localStorage.getItem('writing.view')!=='list';
  let dirty=false, serial=0, saving=null, timer, autoTimer, busy, error='', checkpoint=false, copyFolder=false;
  let selected=new Set(), linking='', cursor=null, bodyMode='编辑', tab='画布', left=true,right=true;
  let history=[], future=[], typing='', stamp=0, poll, camera={x:30,y:64,z:1}, dragging, settingsDraft;
  let generation=0, editSession=0, maxSave, cfgDirty=false;
  const cardWidth=()=>({'紧凑':258,'宽松':346})[cfg.width]||290;
  const block=id=>doc.blocks.find(b=>b.id===id);
  const current=()=>active()&&doc;
  const snapshot=()=>JSON.stringify(doc);
  function begin(key=''){
    if(!key||typing!==key||Date.now()-stamp>1200){
      history.push(snapshot()); if(history.length>45)history.shift(); future=[];
    }
    typing=key;stamp=Date.now();
  }
  function changed(force=false){
    serial++;dirty=true;checkpoint ||= force;
    clearTimeout(timer);timer=setTimeout(()=>run(flush),450);
    maxSave??=setTimeout(()=>run(flush),5000);status();
  }
  function status(){
    const el=$('#w-save');
    if(el)el.textContent=error?'保存异常 · 查看':saving?'保存中…':dirty?'待保存':record.path?'✓ 已保存':'✓ 本机草稿';
    if(el)el.title=error||record.path||'请在 Writing 设置选择 Markdown 文件夹';
    if($('#w-count'))$('#w-count').textContent=chars(md(doc.body))+' 字';
    if($('#w-stop'))$('#w-stop').hidden=!busy;
  }
  async function flush(){
    clearTimeout(maxSave);maxSave=null;
    while(saving)await saving;
    if(!dirty||!doc)return;
    const version=serial, ids=doc.imageIds.filter(k=>!sent.has(k));
    const body={id:record.id,rev:record.rev,doc,checkpoint,copy_to_folder:copyFolder,assets:Object.fromEntries(ids.map(i=>[i,assets[i]]))};
    const previous=checkpoint;
    checkpoint=false;
    saving=call('save',body);status();
    try{
      const saved=await saving;
      Object.assign(record,saved);ids.forEach(i=>sent.add(i));
      copyFolder=false;dirty=version!==serial;error='';
    }catch(e){error=e.message;checkpoint ||= previous;throw e}
    finally{saving=null;status()}
    if(dirty)await flush();
  }
  function cancel(){
    busy?.abort();busy=null;clearTimeout(autoTimer);status();
  }
  function leave(name){
    if(dirty||saving){run(async()=>{await flush();page(name)});return false}
    clearInterval(poll);cancel();generation++;doc=record=null;assets={};history=[];future=[];
    return true;
  }
  window.addEventListener('beforeunload',e=>{if(dirty||saving||cfgDirty){e.preventDefault();e.returnValue=''}});
  function view(){return '<div id="writing-app" class="wr">正在打开写作空间…</div>'}
  async function refresh(){
    const data=await call('list');cfg=data.config;works=data.works;
  }
  function mount(){
    run(async()=>{
      const el=active();
      await refresh(); if(!el?.isConnected)return;
      if(doc){draw();watch();if(!record.path&&cfg.folder){changed();await flush()}}
      else library();
    });
  }
  function thumbnail(w){
    const pts=w.preview||[], xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
    const x=Math.min(...xs),y=Math.min(...ys);
    const dots=pts.map(([a,b,img])=>[18+170*(a-x)/Math.max(800,Math.max(...xs)-x),12+55*(b-y)/Math.max(500,Math.max(...ys)-y),img]);
    return `<svg viewBox="0 0 240 100" class="w-thumb" aria-hidden="true">${dots.length?dots.map(([a,b,img],i)=>`<g transform="translate(${a},${b})"><rect width="36" height="24" rx="4" fill="${img?'#ffeccc':'white'}" stroke="#abcec0"/><path stroke="#8fb3a7" d="M6 7h21m-21 5h25m-25 5h13"/></g>`).join(''):'<use x="94" y="25" width="50" height="50" href="#i-writing" stroke="currentColor" fill="none"/>'}</svg>`;
  }
  const connectionLabels={missing:'未配置可用模型',unknown:'连接待验证',out:'尚未登录',ok:'最近验证通过',failed:'连接失败，请检查登录状态或服务'};
  const modelOptions=c=>({model:c.model||'',local:!!c.local});
  async function checkLibrary(){
    const el=$('#w-setup');if(!el)return;
    const token=el.dataset.request=uid();
    const info=await call('connection',{check_login:true});
    if(!el.isConnected||el.dataset.request!==token)return;
    const needs=[!cfg.folder&&'尚未选择文章文件夹',info.status!=='ok'&&(info.status==='missing'?info.label:info.label+' · '+connectionLabels[info.status])].filter(Boolean);
    el.hidden=!needs.length;
    el.innerHTML=needs.length?'<span>'+esc(needs.join('　'))+'</span>'+button('settings','前往设置','','soft'):'';
  }
  window.addEventListener('focus',()=>{if($('#w-setup')&&!document.hidden)run(checkLibrary)});
  function library(){
    if(!active())return;
    const data=works.filter(w=>!w.trash);
    active().innerHTML=`<section class="w-lib">
      <div class="w-row w-library-tools"><small>${data.length} 篇文章</small><i></i><div role="group" aria-label="文章视图">
      ${button('grid','网格','grid',grid?'on':'')}${button('grid','列表','list',!grid?'on':'')}</div></div>
      <div class="w-info w-row" ${cfg.folder?'hidden':''} id="w-setup">尚未选择文章文件夹${button('settings','前往设置','','soft')}</div>
      <div id="w-works" class="${grid?'w-grid':'w-list'}">
      <button class="w-new" type="button" data-w="new"><span aria-hidden="true">＋</span>新建文章</button>
      ${data.map(w=>`<article class="w-work"><button class="w-name" type="button" data-w="open" data-key="${w.id}">${grid?thumbnail(w):''}<span>${esc(w.title||'未命名')}</span></button>
        <small>${w.words} 字 · ${esc(w.updated.slice(0,16).replace('T',' '))}</small>${button('delete','删除',w.id,'w-delete','删除文章')}</article>`).join('')}</div></section>`;
    run(checkLibrary);
  }
  function blank(title){
    return {title,topic:'',idea:'',goal:'',reader:'',style:'',blocks:[],outline:[],edges:[],imageIds:[],body:[],params:{...defaults},variants:[]};
  }
  function titleDialog(existing=false,initial=''){
    return new Promise(resolve=>{
      const dialog=sheet(existing?'优化文章标题':'新建文章',`<form>
        <label>文章标题<input id="w-proposed" required maxlength="150" placeholder="输入文章标题" value="${esc(initial)}"></label>
        <div class="w-row">${button('suggest-title','✦ AI 优化标题','','soft')}<small>仅使用标题，可反复生成</small></div>
        <div id="w-alternative" aria-live="polite"></div>
        <div class="w-row"><i></i>${button('close','取消')}<button class="primary" type="submit">${existing?'应用标题':'创建文章'}</button></div>
      </form>`,()=>resolve(null));
      const input=$('#w-proposed',dialog),out=$('#w-alternative',dialog),ask=$('[data-w=suggest-title]',dialog);
      const controller=new AbortController();
      dialog.addEventListener('close',()=>controller.abort());
      input.focus();input.select();
      input.oninput=()=>out.replaceChildren();
      ask.onclick=async()=>{
        const title=input.value.trim();
        if(!title){input.focus();out.textContent='请先输入一个标题';return}
        ask.disabled=true;out.textContent='正在优化…';
        const payload={task:'title',title,...(existing?{id:record.id,rev:record.rev}:{})};
        try{
          const prep=await call('prepare',payload,controller.signal);
          if(prep.ticket){
            if(!await v2Confirm('仅将标题「'+title+'」发送给 '+prep.label+' 进行润色，可能产生费用。确认发送？')){out.textContent='';return}
            payload.ticket=prep.ticket;
          }
          const result=await call('ai',payload,controller.signal);
          if(!dialog.open||input.value.trim()!==title)return;
          out.innerHTML=`<div class="w-info"><p>${esc(result.title)}</p>${button('use-title','采用建议')}</div>`;
          $('button',out).onclick=()=>{input.value=result.title;out.textContent='';input.focus()};
        }catch(e){
          if(!controller.signal.aborted)out.innerHTML='<p class="w-info">'+esc(e.message)+'</p>'+button('settings','检查写作设置');
        }finally{ask.disabled=false}
      };
      $('form',dialog).onsubmit=e=>{e.preventDefault();const title=input.value.trim();if(title){resolve(title);dialog.close()}};
    });
  }
  async function fromNote(text){
    if(!text?.trim())throw Error('记录内容为空');
    await refresh();
    const items=works.filter(w=>!w.trash);
    const d=sheet('加入写作文章',`<p class="w-note">${esc(text.slice(0,240))}${text.length>240?'…':''}</p>
      <label>目标文章${pick('目标文章',[['','＋ 新建文章'],...items.map(w=>[w.id,w.title||'未命名'])],'','id="w-target"')}</label>
      <small>完整记录会追加到正文末尾，原记录保留。</small>
      <div class="w-row"><i></i>${button('close','取消')}${button('append-note','加入正文','','primary')}</div>`);
    const add=$('[data-w=append-note]',d);
    add.onclick=()=>run(async()=>{
      add.disabled=true;
      try{
        const id=$('#w-target',d).value;
        let target;
        if(id){
          target=await call('load',{id});
          if(target.rev!==items.find(w=>w.id===id).rev||target.external!==undefined||target.missing)throw Error('文章已变化，请先在写作中核对最新内容');
        }else{
          const title=await titleDialog(false,text.trim().split('\n')[0].replace(/^#+\s*/,'').slice(0,50));
          if(!title)return;
          target={id:uid(),rev:0,doc:blank(title)};
        }
        if(!d.open)return;
        target.doc.body.push(...paragraphs(text,[],true));
        await call('save',{id:target.id,rev:target.rev,doc:target.doc,checkpoint:true});
        d.close();toast('已加入《'+target.doc.title+'》正文');
      }finally{add.disabled=false}
    });
  }
  function removeWork(w){
    const d=sheet('确认删除文章',`<p>将永久删除《${esc(w.title)}》及其画布和历史版本，无法撤销。</p>
      ${w.path?`<label><input type="checkbox" id="w-delete-file"> 同时删除本地 Markdown 文件</label><p class="w-note">${esc(w.path)}</p>`:''}
      <div class="w-row"><i></i>${button('close','取消')}${button('delete-confirm','确认删除','','w-danger')}</div>`);
    const submit=$('[data-w=delete-confirm]',d);
    submit.onclick=()=>run(async()=>{
      submit.disabled=true;
      try{
        await call('delete',{id:w.id,rev:w.rev,confirmed:true,delete_file:!!$('#w-delete-file',d)?.checked});
        d.close();await refresh();if(!doc)library();toast('文章已删除');
      }finally{submit.disabled=false}
    });
  }
  function paragraphs(text,old=[],manual=false){
    const pool=old.slice();
    return text.split('\n\n').map((t,i)=>{
      const j=pool.findIndex(p=>p.text===t);
      if(j>=0)return pool.splice(j,1)[0];
      return {text:t,ids:old[i]?.ids||[],manual:manual&&!!t};
    });
  }
  function adopt(data){
    record={id:data.id,rev:data.rev,path:data.path||''};doc=data.doc;assets=data.assets||{};
    selected.clear();linking='';cursor=null;sent=new Set(Object.keys(assets));camera=clone(doc.camera||{x:26,y:64,z:1});
    error=data.missing?'Markdown 已移动或删除，请另存为副本':'';history=[];future=[];typing='';serial++;dirty=false;
    bodyMode=cfg.editor||'编辑';left=cfg.layout!=='仅画布'&&cfg.layout!=='画布与正文';right=cfg.layout!=='仅画布';tab='画布';
    if(data.external!==undefined){begin();doc.body=paragraphs(data.external,doc.body,true);changed(true);toast('已读取外部修改，原稿留在历史版本中')}
    draw();watch();
  }
  async function open(id){
    await flush();cancel();clearInterval(poll);
    const seq=++generation;
    if(id){
      const data=await call('load',{id});
      if(seq===generation&&active()){adopt(data);if(!record.path&&cfg.folder)changed()}
    }else{
      const title=await titleDialog();
      if(!title||seq!==generation||!active())return;
      adopt({id:uid(),rev:0,doc:blank(title)});
      changed();await flush();
    }
  }
  function watch(){
    clearInterval(poll);
    let checking=false;
    poll=setInterval(async()=>{
      if(checking||!current()||document.hidden||!record.rev||dirty||saving||busy||error||$('dialog[open]'))return;
      const previous=record,token=serial;checking=true;
      try{
        if((await call('check',record)).changed){
          const data=await call('load',{id:previous.id});
          if(current()&&previous===record&&token===serial&&!dirty&&!busy)adopt(data);
        }
      }catch(e){if(previous===record){error=e.message;status()}}
      finally{checking=false}
    },4500);
  }
  async function back(){
    await flush();clearInterval(poll);cancel();doc=record=null;generation++;await refresh();library();
  }
  function sheet(title,html,after){
    const d=document.createElement('dialog');d.className='wr w-dialog';
    d.innerHTML=`<div class="w-row"><h2>${esc(title)}</h2><i></i>${button('close','×')}</div><div class="w-sheet">${html}</div>`;
    document.body.append(d);d.addEventListener('close',()=>{d.remove();after?.()},{once:true});d.showModal();
    return d;
  }
  function field(name,value,key,placeholder='',rows=1){
    return `<label>${name}<textarea data-field="${key}" rows="${rows}" maxlength="2000" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
  }
  function draw(){
    if(!current())return;
    active().style.setProperty('--w-card',cardWidth()+'px');
    active().style.setProperty('--w-font',({'小':'14px','大':'18px'})[cfg.font]||'16px');
    active().style.setProperty('--w-leading',({'紧凑':'1.6','宽松':'2.2'})[cfg.leading]||'1.9');
    active().innerHTML=`<header class="w-row w-header">${button('back','‹ 作品')}<input id="w-title" aria-label="文章标题" maxlength="150" value="${esc(doc.title)}">
    ${button('rename','✦ AI 优化标题','','soft')}<i></i><button data-w="save" id="w-save"></button><button class="on" id="w-stop" data-w="stop" hidden>停止等待</button>
    ${button('undo','↶','','','撤销')}${button('redo','↷','','','重做')}${button('more','···','','','版本与文件')}</header>
    <div class="w-mobile">${['构思','画布','正文'].map(k=>button('tab',k,k)).join('')}</div>
    <div class="w-space">
    <section class="w-left"><div class="w-row w-head"><b>文章构思</b><i></i>${button('left','‹','','','收起构思')}</div>
      <div class="w-scroll"><details open><summary>创作意图</summary>
      ${field('主题',doc.topic,'topic','这篇文章想讨论什么？')}${field('目的',doc.goal,'goal','希望读者有什么收获？')}
      ${field('中心思想',doc.idea,'idea','最想表达的观点',3)}${field('目标读者',doc.reader,'reader')}${field('表达偏好',doc.style,'style')}
      </details><div class="w-row"><b>文章大纲</b><i></i>${button('chapter','＋','','','新增章节')}</div><div id="w-outline"></div></div>
      <footer>${button('outline','✦ 生成大纲','','soft')}</footer></section>
    <section class="w-mid">
      <div class="w-row w-tools">${button('left','构思','','reopen-left')}${button('add','＋ 灵感','','primary')}${button('import','导入')}${button('clips','灵感库')}${button('find','查找')}${button('layout','排列')}${button('multi','多选')}<i></i>${button('right','正文','','reopen-right')}</div>
      <div id="w-board" class="${cfg.bg==='网格'?'grid':cfg.bg==='纯色'?'plain':''}"><div id="w-world"></div></div>
      <div class="w-row w-bottom">${button('minus','−')}<button id="w-zoom" data-w="fit" title="适应画布"></button>${button('plus','＋')}<i></i>${button('review','✦ 梳理画布','','soft')}</div>
    </section>
    <section class="w-right">
      <div class="w-row w-head">${button('right','›','','','收起正文')}<b>文章成稿</b><i></i>${pick('正文模式',['编辑','Markdown','预览'],bodyMode,'id="w-mode"')}${button('expand','⛶','','','专注写作')}</div>
      <section id="w-params"></section><div class="w-row w-format">${['H1','H2','B','I','引用','列表','链接'].map(k=>button('format',k,k)).join('')}${button('lock','锁定')}</div>
      <div id="w-edit"></div><div id="w-source"></div>
      <footer class="w-row"><small id="w-count"></small><i></i>${button('versions','版本')}${button('compose',md(doc.body)?'✦ 更新文章':'✦ 生成文章','','primary')}</footer>
    </section></div><input type="file" hidden multiple id="w-file" accept="image/*,.pdf,.txt,.md,.docx">`;
    panes();outline();board();params();run(editor);status();
    viewport?.disconnect();
    let oldWidth=$('#w-board').clientWidth;
    viewport=new ResizeObserver(([entry])=>{
      const width=entry.contentRect.width;
      if(width>0&&current()&&doc.blocks.length&&width!==oldWidth){
        oldWidth=width;
        focusBlocks(selected.size?[...selected]:doc.blocks.map(b=>b.id),true);
      }
    });
    viewport.observe($('#w-board'));
  }
  function panes(){
    const el=$('.w-space');el.className='w-space'+(left?'':' no-left')+(right?'':' no-right');
    el.dataset.tab=tab;all('.w-mobile button').forEach(b=>b.classList.toggle('on',b.dataset.key===tab));
  }
  function outline(){
    $('#w-outline').innerHTML=doc.outline.map((p,i)=>`<div class="w-section" data-chapter="${i}"><div class="w-row">${button('locate',String(i+1).padStart(2,'0'),i,'on','查看相关块')}<textarea data-ch="${i}" rows="2" aria-label="章节标题">${esc(p.title)}</textarea></div>
    ${p.gap?'<small>'+esc(p.gap)+'</small>':''}<div class="w-row">${button('locate',p.ids.length+' 块',i)}${button('bind','关联',i,'','关联选中块')}<i></i>${button('up','↑',i)}${button('down','↓',i)}${button('del-ch','×',i)}</div></div>`).join('')||'<p class="w-muted">手动添加章节，或收集想法后生成大纲。</p>';
  }
  function card(b,i){
    const id=b.id, latest=b.turns?.at(-1);
    return `<article class="w-block" id="b${id}" data-block="${id}" style="left:${b.x}px;top:${b.y}px">
    <div class="w-row w-handle"><input aria-label="选中内容块" type="checkbox" data-select="${id}"><small>⠿ ${i+1} · ${esc(b.kind)}</small><i></i>${button('link',linking===id?'取消':'连线',id)}${button('block-more','···',id)}</div>
    ${b.image?'<img alt="画布图片" src="'+esc(assets[b.image])+'">':''}
    ${b.source?'<small class="w-url" title="'+esc(b.source)+'">'+esc(b.source)+'</small>':''}
    <textarea data-text="${id}" aria-label="块内容" placeholder="${b.image?'添加图注或你的想法':'在这里写下想法，或粘贴素材…'}" rows="3">${esc(b.text)}</textarea>
    ${b.note?'<p class="w-note">'+esc(b.note)+'</p>':''}
    ${latest?`<details ${b.expanded?'open':''}><summary>✦ ${latest.suggestions.length} 个写作方向</summary>${latest.suggestions.map((s,j)=>`<div class="w-suggest"><b>${esc(s.label)}</b><p>${esc(s.text)}</p>${['替换','追加','新块','插入','展开'].map(a=>button('take',a,id+':'+j+':'+a)).join('')}</div>`).join('')}</details>`:''}
    <div class="w-row w-prompt"><textarea data-ask="${id}" rows="1" placeholder="告诉 AI 你想怎么写…">${esc(b.ask||'')}</textarea>${button('develop','↑',id,'soft','发送写作指令')}</div>
    <div class="w-row w-actions">${button('develop','✦ 写作建议',id)}${button('quick','续写',id)}<i></i>${button('insert','插入文章',id,'on')}</div></article>`;
  }
  let observer,viewport;
  function board(){
    const world=$('#w-world');
    observer?.disconnect();
    world.innerHTML='<svg id="w-lines" width="1" height="1"></svg>'+doc.blocks.map(card).join('');
    $('#w-board').querySelector('.w-empty')?.remove();
    if(!doc.blocks.length)$('#w-board').insertAdjacentHTML('beforeend','<div class="w-empty"><svg viewBox="0 0 24 24"><use href="#i-writing"/></svg><h2>写下第一个想法</h2><p>双击空白处开始写，或拖入图片、链接和文档</p></div>');
    observer=new ResizeObserver(lines);
    all('.w-block').forEach(el=>{observer.observe(el);sizeText($('[data-text]',el))});
    transform();highlight();lines();
  }
  function sizeText(el){
    el.style.height='auto';el.style.height=Math.max(64,Math.min(el.scrollHeight+6,220))+'px';
  }
  function transform(){
    const {x,y,z}=camera;
    $('#w-world').style.transform=`translate(${x}px,${y}px) scale(${z})`;
    $('#w-board').style.backgroundPosition=x+'px '+y+'px';$('#w-zoom').textContent=Math.round(z*100)+'%';
  }
  function lines(){
    if(!$('#w-lines'))return;
    $('#w-lines').innerHTML=doc.edges.map((e,i)=>{
      if(cfg.lines==='隐藏'||(cfg.lines==='选中关联'&&!selected.has(e.a)&&!selected.has(e.b)))return '';
      const a=block(e.a),b=block(e.b);if(!a||!b)return '';
      const half=cardWidth()/2,ax=a.x+half,ay=a.y+$('#b'+a.id).offsetHeight/2,bx=b.x+half,by=b.y+$('#b'+b.id).offsetHeight/2;
      const vertical=Math.abs(bx-ax)<240, sign=Math.sign(vertical?by-ay:bx-ax);
      const x1=vertical?ax:ax+half*sign, y1=vertical?ay+sign*(ay-a.y):ay;
      const x2=vertical?bx:bx-half*sign, y2=vertical?by-sign*(by-b.y):by;
      const x=(x1+x2)/2,y=(y1+y2)/2;
      return `<g data-w="edge" data-key="${i}" transform="translate(${x} ${y})"><title>${esc(e.reason||e.label)}</title><path d="M${x1-x} ${y1-y} C${vertical?x1-x:0} ${vertical?0:y1-y} ${vertical?x2-x:0} ${vertical?0:y2-y} ${x2-x} ${y2-y}" stroke="#649e88" stroke-width="2" fill="none" ${e.suggested?'stroke-dasharray="5 5"':''}/><rect width="64" height="23" x="-32" y="-11" fill="white" stroke="#c2dad1" rx="8"/><text text-anchor="middle" y="4" fill="#286247" font-size="11">${esc(e.label.slice(0,5))}${vertical?sign>0?' ↓':' ↑':sign>0?' →':' ←'}</text></g>`;
    }).join('');
  }
  function highlight(){
    all('[data-block]').forEach(el=>{
      const on=selected.has(el.dataset.block);el.classList.toggle('selected',on);$('[data-select]',el).checked=on;
    });
    all('[data-chapter]').forEach(el=>el.classList.toggle('related',doc.outline[+el.dataset.chapter].ids.some(i=>selected.has(i))));
    all('[data-para]').forEach(el=>el.classList.toggle('related',doc.body[+el.dataset.para]?.ids.some(i=>selected.has(i))));
    if(cfg.lines==='选中关联')lines();
    const btn=$('[data-w=multi]');btn.textContent=linking?'选目标块':selected.size?'选中 '+selected.size:'多选';
  }
  function focusBlocks(ids,fit=false){
    const blocks=doc.blocks.filter(b=>ids.includes(b.id));if(!blocks.length)return;
    const el=$('#w-board');
    const x=Math.min(...blocks.map(b=>b.x)),y=Math.min(...blocks.map(b=>b.y));
    const w=Math.max(...blocks.map(b=>b.x+cardWidth()))-x,h=Math.max(...blocks.map(b=>b.y+$('#b'+b.id).offsetHeight))-y;
    if(fit||blocks.length>1)camera.z=Math.max(.08,Math.min(1,(el.clientWidth-42)/w,(el.clientHeight-130)/h));
    camera.x=(el.clientWidth-w*camera.z)/2-x*camera.z;camera.y=Math.max(58,(el.clientHeight-h*camera.z)/2)-y*camera.z;transform();
  }
  function zoom(z,x,y){
    const el=$('#w-board');x??=el.clientWidth/2;y??=el.clientHeight/2;
    const old=camera.z;camera.z=Math.max(.08,Math.min(2,z));
    camera.x=x-(x-camera.x)*camera.z/old;camera.y=y-(y-camera.y)*camera.z/old;transform();
  }
  function point(x,y){
    const rect=$('#w-board').getBoundingClientRect();
    return {x:((x??rect.left+rect.width/2)-rect.left-camera.x)/camera.z,y:((y??rect.top+rect.height/2)-rect.top-camera.y)/camera.z};
  }
  function add(text='',props={},pos,parents=[]){
    begin();
    const first=parents.length&&block(parents[0]),p=point();
    const b={id:uid(),text,kind:'想法',x:p.x-cardWidth()/2,y:p.y-100,...(first?{x:first.x,y:first.y+$('#b'+first.id).offsetHeight+70}:pos),...props};
    while(doc.blocks.some(a=>Math.abs(a.x-b.x)<cardWidth()+10&&a.y<b.y+220&&a.y+$('#b'+a.id).offsetHeight>b.y-12))b.x+=cardWidth()+84;
    doc.blocks.push(b);parents.forEach(a=>doc.edges.push({a,b:b.id,label:'延伸'}));
    if(b.image)doc.imageIds.push(b.image);
    selected=new Set([b.id]);board();if(!pos||b.x!==pos.x)focusBlocks([b.id],true);keepCamera();
    if(!text)$('#b'+b.id+' textarea').focus({preventScroll:true});else auto(b);
    return b;
  }
  function arrange(ids){
    let x=0,y=0;
    for(const id of new Set([...ids,...doc.blocks.map(b=>b.id)])){
      const b=block(id);if(!b)continue;
      b.x=x;b.y=y;
      if(x>=2*(cardWidth()+81)){x=0;y+=Math.max(...doc.blocks.filter(k=>k.y===y).map(k=>$('#b'+k.id).offsetHeight))+74}else x+=cardWidth()+81;
    }
    board();focusBlocks(doc.blocks.map(b=>b.id),true);keepCamera();
  }
  async function inputFiles(files,pos){
    const work=doc;
    for(const f of files){
      if(f.size>16*1024*1024)throw Error('每个文件最大 16 MB');
      if(f.type.startsWith('image/')){
        const img=await createImageBitmap(f);
        const scale=Math.min(1,1500/Math.max(img.width,img.height)),canvas=document.createElement('canvas');
        canvas.width=img.width*scale;canvas.height=img.height*scale;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
        const image=uid(),url=canvas.toDataURL('image/jpeg',.82);
        if(url.length>2000000)throw Error('图片过大，请先压缩');
        if(!current()||doc!==work)return;
        assets[image]=url;add('',{kind:'图片',image,source:f.name},pos);
      }else{
        if(!/\.(txt|md|pdf|docx)$/i.test(f.name))throw Error('支持 TXT、Markdown、DOCX、文字 PDF 和图片');
        const data=await api('/api/dossier/upload?name='+encodeURIComponent(f.name),{method:'POST',body:f});
        if(!current()||doc!==work)return;
        add(data.text,{kind:'文档',source:f.name,use:'仅供参考'},pos);
      }
    }
  }
  function receive(transfer,pos){
    if(transfer.files.length)return run(()=>inputFiles([...transfer.files],pos));
    const text=transfer.getData('text/plain')||transfer.getData('text/uri-list');
    if(!text)return;
    const link=/^https?:\/\/\S+$/.test(text.trim());
    add(text,{kind:link?'链接':'摘录',source:link?text.trim():'',use:'仅供参考'},pos);
  }
  function keepCamera(){doc.camera={...camera};changed()}
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('#w-board')||e.button!==0||e.target.closest('button,input,textarea,summary,[data-w]'))return;
    const node=e.target.closest('[data-block]'),b=node&&block(node.dataset.block);
    if(b&&!e.target.closest('.w-handle'))return;
    const start={x:e.clientX,y:e.clientY},from={...(b||camera)};
    const boardEl=$('#w-board');
    let moved=false;
    function move(ev){
      const dx=ev.clientX-start.x,dy=ev.clientY-start.y;
      if(!moved&&Math.hypot(dx,dy)<5)return;
      if(!moved&&b)begin();
      moved=true;
      if(b){
        node.classList.add('moving');
        node.style.left=(b.x=from.x+dx/camera.z)+'px';node.style.top=(b.y=from.y+dy/camera.z)+'px';lines();
        const hit=document.elementFromPoint(ev.clientX,ev.clientY);
        $('#w-edit').classList.toggle('target',!!hit.closest('#w-edit'));
        all('.w-section').forEach(el=>el.classList.toggle('target',el.contains(hit)));
        if(hit.closest('#w-edit'))dropPoint(ev);
      }else{camera.x=from.x+dx;camera.y=from.y+dy;transform()}
    }
    function end(ev){
      document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);
      if(!moved||!boardEl.isConnected)return;
      if(!b){keepCamera();return}
      const hit=document.elementFromPoint(ev.clientX,ev.clientY),ch=hit?.closest('[data-chapter]');
      node.classList.remove('moving');all('.wr .target').forEach(el=>el.classList.remove('target'));
      if(ch||hit?.closest('.w-right')||ev.type==='pointercancel'){
        Object.assign(b,from);node.style.left=b.x+'px';node.style.top=b.y+'px';lines();
        if(ev.type!=='pointercancel'){
          if(ch){const p=doc.outline[+ch.dataset.chapter];p.ids=[...new Set([...p.ids,b.id])];outline()}
          else{dropPoint(ev);insert(b)}
        }
      }
      changed();
    }
    document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);
  });
  document.addEventListener('wheel',e=>{
    const b=e.target.closest('#w-board');if(!b||(!e.ctrlKey&&e.target.closest('textarea,details')))return;
    e.preventDefault();const r=b.getBoundingClientRect();
    zoom(camera.z*(e.deltaY<0?1.1:1/1.1),e.clientX-r.left,e.clientY-r.top);keepCamera();
  },{passive:false});
  document.addEventListener('dblclick',e=>{if(e.target.id==='w-board')add('',{},point(e.clientX,e.clientY))});
  document.addEventListener('dragover',e=>{if(e.target.closest('#w-board'))e.preventDefault()});
  document.addEventListener('drop',e=>{if(e.target.closest('#w-board')){e.preventDefault();receive(e.dataTransfer,point(e.clientX,e.clientY))}});
  document.addEventListener('paste',e=>{
    if(e.target.closest('#w-edit [contenteditable]')){e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));return}
    if(current()&&!$('dialog[open]')&&!e.target.closest('input,textarea,[contenteditable],#puppy-rail')){
      e.preventDefault();receive(e.clipboardData);
    }
  });
  // Preserve untouched Markdown byte for byte when editing formatted paragraphs.
  let parser, sessions=[], range;
  async function editor(){
    const el=$('#w-edit'),seq=++editSession;
    range=null;cursor=null;el.className='';$('#w-source').innerHTML='';
    $('.w-format').hidden=bodyMode==='预览';
    if(bodyMode==='Markdown'){
      el.innerHTML='<textarea id="w-raw" aria-label="Markdown 正文"></textarea>';$('#w-raw').value=md(doc.body);return;
    }
    if(!parser){
      await getNoteMarkdownParser();
      if(seq!==editSession||!el.isConnected)return;
      parser=window.markdownit({html:false,breaks:true,linkify:false});
      parser.renderer.rules.image=(tokens,i)=>{
        const image=tokens[i];
        return '<img alt="'+esc(image.content)+'" data-img="'+esc(image.attrGet('src'))+'">';
      };
    }
    sessions=[];
    el.innerHTML=(doc.body.length?doc.body:[{text:''}]).map((p,i)=>`<div data-para="${i}" class="w-para ${p.locked?'locked':''}" ${bodyMode==='编辑'?'contenteditable="true"':''}>${parser.render(p.text).trimEnd()||'<p><br></p>'}</div>`).join('');
    all('[data-para]',el).forEach(node=>{
      const session={originalLinks:[],blocks:new WeakMap()};sessions.push(session);
      all('img,a',node).forEach(a=>{
        const url=a.dataset.img||a.getAttribute('href')||'';
        a.dataset.noteLinkIndex=session.originalLinks.push({destination:url,title:a.title})-1;
        if(a.tagName==='IMG'){
          const id=url.match(/^assets\/([a-f0-9]{32})\.jpg$/)?.[1];if(assets[id])a.src=assets[id];else a.removeAttribute('src');
        }else a.removeAttribute('href');
        a.draggable=false;
      });
    });highlight();
  }
  function remember(){
    if(!current())return;
    const raw=$('#w-raw');
    if(raw&&document.activeElement===raw){
      cursor=md(doc.body).slice(0,raw.selectionStart).split('\n\n').length-1;
    }else{
      const s=window.getSelection();if(!s.rangeCount)return;
      const node=s.anchorNode?.nodeType===1?s.anchorNode:s.anchorNode?.parentElement;
      const p=node?.closest('#w-edit [data-para]');if(!p)return;
      cursor=+p.dataset.para;range=s.getRangeAt(0).cloneRange();range.collapse(true);
    }
    const p=doc.body[cursor];
    if(p?.ids.length&&document.activeElement.closest('#w-edit')){selected=new Set(p.ids);highlight()}
    $('#w-source').innerHTML=(p?.ids||[]).map(i=>button('source','素材 '+(doc.blocks.findIndex(b=>b.id===i)+1),i)).join('');
    $('[data-w=lock]').textContent=p?.locked?'解锁':'锁定';
  }
  document.addEventListener('selectionchange',remember);
  function dropPoint(e){
    const el=document.elementFromPoint(e.clientX,e.clientY);
    all('.w-drop').forEach(p=>p.classList.remove('w-drop'));
    if(!el?.closest('#w-edit'))return;
    const raw=$('#w-raw');
    if(raw){
      const mirror=document.createElement('div'),r=raw.getBoundingClientRect(),s=getComputedStyle(raw);
      Object.assign(mirror.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:raw.clientWidth+'px',height:raw.clientHeight+'px',overflow:'hidden',whiteSpace:'pre-wrap',wordBreak:'break-word',font:s.font,lineHeight:s.lineHeight,padding:s.padding,zIndex:99999});
      mirror.textContent=raw.value||' ';document.body.append(mirror);mirror.scrollTop=raw.scrollTop;
      const at=document.caretRangeFromPoint(e.clientX,e.clientY)?.startOffset??raw.value.length;mirror.remove();
      raw.focus();raw.setSelectionRange(at,at);return;
    }
    const p=el.closest('[data-para]');
    if(!p){range=null;cursor=null;return}
    p.classList.add('w-drop');cursor=+p.dataset.para;
    range=document.caretRangeFromPoint(e.clientX,e.clientY);
    if(!range||!p.contains(range.startContainer)){range=document.createRange();range.selectNodeContents(p);range.collapse(false)}
    if(p.isContentEditable){const s=getSelection();s.removeAllRanges();s.addRange(range.cloneRange())}
  }
  function editPara(node,ids=[]){
    const i=+node.dataset.para;
    const p=doc.body[i]??={text:'',ids:[]};
    p.text=noteMarkdownParts(node.childNodes,sessions[i]).map(x=>x.value).join('\n\n');
    p.ids=[...new Set([...p.ids,...ids])];p.manual=true;
    changed();
  }
  function insert(b,override){
    const text=override??(b.image?'!['+b.text.replace(/[\]\n]/g,' ')+'](assets/'+b.image+'.jpg)':b.text);
    if(!text)return;
    begin();right=true;tab='正文';panes();all('.w-drop').forEach(p=>p.classList.remove('w-drop'));
    const el=$('#w-edit'),raw=$('#w-raw'),refs=b.id?[b.id]:[];
    if(raw){
      const at=cursor===null?raw.value.length:raw.selectionStart;
      raw.setRangeText(text,at,at,'end');doc.body=paragraphs(raw.value,doc.body,true);
      const i=raw.value.slice(0,at).split('\n\n').length-1;
      for(const p of doc.body.slice(i,i+text.split('\n\n').length))p.ids=[...new Set([...p.ids,...refs])];
      raw.focus();
    }else if(range&&el.contains(range.startContainer)&&bodyMode==='编辑'&&!b.image){
      const p=$('[data-para="'+cursor+'"]'),node=document.createTextNode(text);
      range.insertNode(node);range.setStartAfter(node);range.collapse(true);
      const s=window.getSelection();s.removeAllRanges();s.addRange(range.cloneRange());editPara(p,refs);
    }else{
      const idx=cursor===null?doc.body.length:Math.min(cursor+1,doc.body.length);
      doc.body.splice(idx,0,...paragraphs(text).map(p=>({...p,ids:refs,manual:true,...(b.image?{image:b.image}:{})})));
      editor().then(()=>{$('[data-para="'+idx+'"]')?.scrollIntoView({block:'nearest'});cursor=idx});
    }
    changed(true);toast('已插入正文');
  }
  function format(k){
    const raw=$('#w-raw');
    if(raw){
      const markers={H1:'# ',H2:'## ',B:'**',I:'*',引用:'> ',列表:'- ',链接:'['};
      const t=markers[k],tail=k==='链接'?'](https://)':['B','I'].includes(k)?t:'';
      raw.setRangeText(t+raw.value.slice(raw.selectionStart,raw.selectionEnd)+tail,raw.selectionStart,raw.selectionEnd,'end');
      raw.focus();raw.dispatchEvent(new Event('input',{bubbles:true}));return;
    }
    if(!range)return toast('请先选中正文');
    if(k==='链接')return run(async()=>{
      const url=await v2Prompt('插入链接','网页地址','https://');if(!url||!/^https?:\/\//i.test(url))return;
      const s=getSelection();s.removeAllRanges();s.addRange(range);document.execCommand('insertText',false,url);
      const a=$('[data-para="'+cursor+'"]');if(a){editPara(a);doc.body[cursor].text=doc.body[cursor].text.replace(url,'[链接]('+url+')');editor()}
    });
    document.execCommand(({B:'bold',I:'italic',列表:'insertUnorderedList'})[k]||'formatBlock',false,k==='引用'?'blockquote':k);
  }
  function params(){
    const p=doc.params;
    $('#w-params').innerHTML=button('requirements',`创作要求  ·  ${p.类型}  ·  ${p.字数||p.篇幅}  ·  ${p.创作自由度}  ›`);
  }
  function requirements(){
    const p=doc.params;
    const field=(k,placeholder='')=>`<label>${k}${settingsFields[k]?pick(k,settingsFields[k],p[k],'data-param="'+k+'"'):`<textarea data-param="${k}" rows="${['补充要求','避免表达'].includes(k)?3:1}" placeholder="${placeholder}">${esc(p[k]||'')}</textarea>`}</label>`;
    const d=sheet('创作要求',`<div class="w-row">${pick('创作预设',[['','选择创作预设'],...Object.keys(cfg.presets||{})],'','id="w-preset"')}${button('preset','存为预设')}${button('reset','重置')}</div>
    <div class="w-form">${field('类型')}${field('自定义类型')}${field('篇幅')}${field('字数','例如 2500–3000')}</div>
    <div class="w-row">${['500','1000','2000','3000','5000','8000'].map(n=>button('length',n,n)).join('')}</div>
    ${field('风格','可自定义或组合三种风格')}<div class="w-row">${'我的个人风格 自然口语 理性深度 真诚细腻 简洁克制 幽默风趣 犀利鲜明 温暖治愈 专业严谨 故事感 文学表达'.split(' ').map(k=>button('style',k,k)).join('')}</div>
    <h3>画布内容遵循程度</h3><div class="w-row">${freedoms.map(k=>button('freedom',k,k,p.创作自由度===k?'on':'' )).join('')}</div><p class="w-info" id="w-explain"></p>
    <details><summary>更多创作设置</summary><div class="w-form">${Object.keys(settingsFields).slice(2).map(k=>field(k)).join('')}${field('目标读者',doc.reader||'沿用创作意图')}${field('指定参考资料','来源、块编号或参考原文')}</div>
    <div class="w-row">${['生成标题','章节标题','开篇摘要','文章目录','结尾总结','参考资料列表'].map(k=>`<label><input type="checkbox" data-param="${k}" ${p[k]?'checked':''}>${k}</label>`).join('')}</div>
    ${button('web','读取参考网页')} ${button('clear-web','清空网页资料')}<small>${esc((doc.web||[]).map(x=>x.url).join('、'))}</small>${field('避免表达',cfg.avoid||'避免空话、重复总结或虚构经历')}</details>
    ${field('补充要求','例如，从我的经历切入，结尾不刻意升华。')}
    <div class="w-row">${button('close','保存要求')}<i></i>${button('start',doc.body.length?'下一步 · 更新范围':'✦ 生成文章','','primary')}</div>`);
    explain(d);
  }
  function explain(d){
    const i=freedoms.indexOf(doc.params.创作自由度);
    $('#w-explain',d).textContent=['保留原句，只排序、去重、纠错与过渡。','沿用主要表达，补全句子和必要的上下文。','沿着原有思路完善论证、细节和衔接。','增加分析角度、类比和合理的假设案例。','允许重构叙事，探索新的表达与观点，保留明确的立场。'][i];
    all('[data-w=freedom]',d).forEach((b,j)=>b.classList.toggle('on',i===j));
  }
  async function showConnection(op='connection'){
    const el=$('#w-connection');
    if(!el)return;
    const options=modelOptions(settingsDraft);
    const token=el.dataset.request=uid();
    const binding=el.dataset.connection;
    el.textContent=op==='verify'?'正在测试连接…':op==='login'?'请在登录窗口中完成验证…':'正在检查配置…';
    let info;
    try{info=await call(op,{...options,connection:binding,check_login:true})}
    catch(e){if(el.dataset.request===token){el.innerHTML=esc(e.message)+button('connection','重新检测')}return}
    if(!el.isConnected||el.dataset.request!==token)return;
    el.dataset.connection=info.connection||'';
    el.dataset.status=info.status;
    const label=info.status==='missing'?info.label:info.label+' · '+connectionLabels[info.status];
    el.innerHTML=`<span>${esc(label)}</span><i></i>
      ${info.cli&&info.status!=='ok'?button('login','登录'):''}
      ${info.connection?button('verify','测试连接','','soft','仅发送固定测试短句，可能消耗额度'):''}
      ${info.status!=='ok'?button('models','管理连接'):''}`;
  }
  async function settings(){
    const root=$('#writing-settings');await refresh();if(!root.isConnected)return;
    const c=settingsDraft??={count:'3',...clone(cfg)};
    const models=[['','跟随默认连接'],...['Codex','Qoder','Antigravity'].map(k=>['cli:'+k,'CLI · '+k]),...state.data.models.map(m=>[m.id,(m.provider==='ollama'?'本机':'云端')+' · '+m.name+' / '+m.model])];
    const select=(k,title,items)=>'<label>'+title+pick(title,items,c[k],'data-cfg="'+k+'"')+'</label>';
    root.classList.add('wr');
    root.innerHTML=`<div class="w-row"><strong>写作设置</strong><i></i>${button('discard-config','还原')}${button('save-config','保存设置','','primary')}</div>
      <h3>文章存储</h3><div class="w-row"><input data-cfg="folder" placeholder="粘贴本机文件夹路径" value="${esc(c.folder||'')}">${button('browse','浏览')}</div>
      <h3>AI 模型</h3>${select('model','写作默认模型',models)}
      <div id="w-connection" class="w-row w-info" role="status"></div>
      <p>测试只发送固定短句，可能消耗额度。使用外部模型创作时会逐次确认。</p>
      <label><input type="checkbox" data-cfg="local" ${c.local?'checked':''}> 仅使用本机模型</label>
      <details class="w-advanced"><summary>更多写作偏好</summary>
      ${select('count','写作建议数量',['1','2','3','4','5'].map(n=>[n,n+' 个']))}
      <details><summary>分任务选择模型</summary><div class="w-form">${Object.entries({develop:'块内创作',review:'梳理画布',outline:'生成大纲',compose:'创作正文',vision:'单块读图'}).map(([k,t])=>select(k,t,[['','跟随写作模型'],...models.slice(1)])).join('')}</div></details>
      ${[['auto','停笔后自动生成块下建议（限本机 Ollama）']].map(([k,t])=>`<label><input type="checkbox" data-cfg="${k}" ${c[k]?'checked':''}>${t}</label>`).join('')}
      <h3>表达偏好</h3><textarea data-cfg="voice" rows="4" placeholder="我的写作风格与语言习惯">${esc(c.voice)}</textarea>
      <textarea data-cfg="avoid" rows="2" placeholder="希望避免的词句与表达">${esc(c.avoid)}</textarea>
      <h3>画布和正文</h3><div class="w-form">${select('width','默认块宽',['标准','紧凑','宽松'])}${select('lines','连线显示',['全部','选中关联','隐藏'])}${select('font','正文字号',['标准','小','大'])}${select('leading','正文行距',['标准','紧凑','宽松'])}${select('bg','画布背景',['点阵','网格','纯色'])}${select('layout','默认布局',['三栏','画布与正文','仅画布'])}${select('editor','正文打开方式',['编辑','Markdown','预览'])}</div>
      <h3>创作预设</h3>${Object.keys(c.presets||{}).map(k=>'<div class="w-row">'+esc(k)+button('del-preset','移除',k)+'</div>').join('')||'在文章的「创作要求」中保存个人预设。'}</details>`;
    await showConnection();
  }
  async function browse(path){
    const r=await api('/api/folders/list',{method:'POST',body:{path}});
    const d=sheet('选择文章目录',`<p>${esc(r.path)}</p><div class="w-row">${r.drives.map(x=>button('folder',x,x)).join('')}${r.parent?button('folder','上一级',r.parent):''}${button('choose','选择当前目录',r.path,'primary')}</div><div class="w-folders">${r.folders.map(f=>button('folder',f.name+' ›',f.path)).join('')}</div>`);
  }
  function auto(b){
    clearTimeout(autoTimer);
    if(cfg.auto&&b.text.trim()&&b.use!=='不参与生成')autoTimer=setTimeout(()=>{
      if(current()&&block(b.id)===b&&!busy&&!$('dialog[open]'))run(()=>request('develop',{ids:[b.id],automatic:true}));
    },2400);
  }
  async function request(task,options={}){
    if(busy)return toast('创作进行中，可先停止等待');
    clearTimeout(autoTimer);
    const controller=busy=new AbortController(),s=serial;
    const focus=options.ids||[...selected];
    const send=op=>call(op,payload,controller.signal);
    status();
    let payload;
    try{
      await flush();
      payload={id:record.id,rev:record.rev,task,ids:focus,...options};
      if(!options.automatic){
        const ready=await send('prepare');
        if(ready.ticket){
          if(!await v2Confirm(`将本篇写作意图、相关素材、大纲、创作偏好及本次需要的正文或修改记录发送给 ${ready.label}。共 ${ready.chars} 字符、${ready.images} 张图，可能产生费用。确认本次发送？`))return;
          payload.ticket=ready.ticket;
        }
      }
      if(s!==serial||controller.signal.aborted)return;
      const data=await send('ai');
      if(s!==serial||!current())return toast('创作内容已变化，未应用旧结果');
      if(task==='style'){
        if(await v2Confirm('保存为个人写作偏好？\n'+data.style)){cfg=await call('config',{config:{...cfg,voice:data.style}});settingsDraft=null}
        return;
      }
      if(task==='compose'){
        begin();
        if(!md(doc.body)&&data.body&&!lengthWarning(data.body)){
          doc.body=data.body;doc.last=baseline();changed(true);draw();await flush();toast('已生成并保存初稿');
        }else{
          doc.pending={...data,original:md(doc.body)};changed();preview();
        }
        return;
      }
      if(task==='review'){
        if(!await v2Confirm(`发现 ${data.edges.length} 条关联，按建议顺序排列画布？可撤销，点击虚线标签可核对关联。`))return;
        begin();doc.blocks.forEach(b=>{if(data.notes[b.id])b.note=data.notes[b.id]});
        doc.edges=doc.edges.filter(e=>!e.suggested);
        for(const e of data.edges)if(!doc.edges.some(k=>k.a===e.a&&k.b===e.b))doc.edges.push(e);
        arrange(data.order);return;
      }
      if(task==='outline'){
        if(!await v2Confirm('采用这份大纲？\n'+data.idea+'\n'+data.outline.map((p,i)=>i+1+'. '+p.title).join('\n')))return;
        begin();doc.outline=data.outline;if(!doc.idea)doc.idea=data.idea;left=true;tab='构思';draw();changed(true);return;
      }
      const b=block(focus[0]);if(!b)return;
      begin();b.turns??=[];b.turns.push({...data,ask:options.instruction||'写作建议',ids:focus});
      b.expanded=!options.automatic;b.ask='';changed();
      if(!options.automatic){board();focusBlocks([b.id],true)}
      else {
        const el=$('#b'+b.id);
        const later=()=>{if(current()&&block(b.id)===b&&!el.contains(document.activeElement)&&el.isConnected){
          const temp=document.createElement('div');temp.innerHTML=card(b,doc.blocks.indexOf(b));
          const next=temp.firstElementChild;observer.unobserve(el);el.replaceWith(next);sizeText($('[data-text]',next));observer.observe(next);highlight();
        }};
        if(el.contains(document.activeElement))el.addEventListener('focusout',()=>setTimeout(later,100),{once:true});else later();
      }
    }catch(e){
      if(!controller.signal.aborted&&!options.automatic){
        if(/连接|登录|选择模型|写作模型不可用/.test(e.message))sheet('写作模型不可用','<p>'+esc(e.message)+'</p>'+button('settings','前往设置','','soft'));
        else throw e;
      }
    }
    finally{if(busy===controller){busy=null;status()}}
  }
  function baseline(){return {blocks:doc.blocks.map(b=>[b.id,b.text]),edges:doc.edges.length,outline:JSON.stringify(doc.outline)}}
  function lengthWarning(body){
    const p=doc.params,n=chars(md(body)),a=String(p.字数||'').match(/\d+/g)?.map(Number);
    if(!a||p.篇幅==='自然成文')return '';
    const flex=p.篇幅==='严格范围'?0:.1;
    return n<a[0]*(1-flex)||n>a.at(-1)*(1+flex)?'篇幅超出目标，当前 '+n+' 字，请核对后采用。':'';
  }
  function update(){
    if(!md(doc.body))return request('compose');
    const last=doc.last||{blocks:[],edges:0},known=new Map(last.blocks);
    const titles=doc.body.map((p,i)=>[String(i),p.text.slice(0,28)]).filter(([i,v])=>/^#{1,6}\s/.test(v));
    sheet('更新文章',`<p class="w-info">新增 ${doc.blocks.filter(b=>!known.has(b.id)).length} 块，修改 ${doc.blocks.filter(b=>known.has(b.id)&&known.get(b.id)!==b.text).length} 块，关联变化 ${doc.edges.length-last.edges} 条。大纲${last.outline===JSON.stringify(doc.outline)?'未变':'有调整'}，手动编辑过 ${doc.body.filter(p=>p.manual).length} 段。</p>
    <label>更新方式${pick('更新方式',['智能增量更新','指定章节','当前段落','全文重新创作'],'','id="w-method"')}</label>
    <label>指定章节时使用${pick('章节',titles,'','id="w-section"')}</label>
    <label><input type="checkbox" checked id="w-protect"> 保护手动修改的段落（锁定段始终保留）</label>
    <textarea id="w-extra" rows="3" placeholder="本次更新的要求"></textarea>
    <div class="w-row">${doc.pending?button('pending','上次候选稿'):''}<i></i>${button('generate','✦ 开始更新','','primary')}</div>`);
  }
  function generate(d){
    const method=$('#w-method').value,protect=$('#w-protect').checked;
    const segment=[],instruction=method+' '+$('#w-extra').value;
    if(method==='指定章节'&&!$('#w-section').value)throw Error('请先在正文添加 Markdown 标题');
    if(method==='当前段落'&&cursor===null)throw Error('请先把光标移到正文段落');
    const start=method==='指定章节'?+$('#w-section').value:0;
    if(method!=='全文重新创作')for(let i=start;i<doc.body.length;i++){
      if(method==='指定章节'&&i>start&&/^#{1,6}\s/.test(doc.body[i].text))break;
      if(method!=='当前段落'||cursor===i)segment.push(i+1);
    }
    d.close();return request('compose',{segment,protect,instruction});
  }
  function candidate(flags){
    const p=doc.pending;
    if(p.body)return p.body;
    return doc.body.flatMap((part,i)=>{
      let x=[part],after=[];
      p.changes.forEach((c,j)=>{
        if(c.at!==i+1||flags&&!flags[j])return;
        const next={text:c.text,ids:c.ids};
        if(c.action==='after')after.push(next);else x=c.action==='delete'?[]:[next];
      });
      return x.concat(after);
    });
  }
  function preview(){
    const p=doc.pending;
    if(!p)return;
    sheet('候选稿 · '+chars(md(candidate()))+' 字',`<p>${esc(lengthWarning(candidate()))}</p>`+(p.body?
      '<div class="w-comparison"><pre>'+esc(p.original)+'</pre><pre>'+esc(md(p.body))+'</pre></div>':
      p.changes.map(c=>`<label class="w-change"><input type="checkbox" checked>第 ${c.at} 段 · ${{delete:'删除',replace:'替换',after:'在后面插入'}[c.action]}<del>${esc(doc.body[c.at-1]?.text)}</del><ins>${esc(c.text)}</ins></label>`).join('')||'没有需要更新的段落')+
      '<div class="w-row">'+button('reject','放弃')+button('keep','另存为创作版本')+'<i></i>'+button('apply','采用修改','','primary')+'</div>');
  }
  function versions(){
    sheet('创作版本',`<p>当前主稿实时同步到 Markdown，其他版本保留在作品中。</p><div class="w-row">${button('snapshot','＋ 保存当前版本')}${button('history','历史恢复')}${doc.pending?button('pending','候选稿'):''}</div>`+
      doc.variants.map((v,i)=>`<details><summary>${esc(v.name)} · ${chars(md(v.body))} 字</summary><div class="w-row">${button('switch','设为主稿',i)}${button('export','导出 Markdown',i)}${button('edit-version','编辑版本',i)}</div>${v.body.map((p,j)=>'<p>'+esc(p.text)+button('use-part','插入主稿',i+':'+j)+'</p>').join('')}</details>`).join(''));
  }
  function exportText(text,name){
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));a.download=name+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function more(){
    sheet('作品与文件',`<p>${esc(record.path||'本机草稿，尚未选择文件夹')}</p><div class="w-row">${button('locate-file','文件夹中定位')}${button('native','默认程序打开')}${button('copy','复制 Markdown')}${button('export','下载 Markdown')}${button('copy-work','另存作品副本')}${button('move','另存到当前设置目录')}</div>
    <h3>版本和偏好</h3><div class="w-row">${button('history','历史恢复')}${button('versions','创作版本')}${button('analyze-style','提炼个人风格')}</div>
    <label><input type="checkbox" data-local ${doc.local?'checked':''}> 此作品仅用本机模型</label>${field('发布地址',doc.url,'url','可选')}`);
  }
  function blockMenu(b){
    const i=b.id;
    sheet('素材与创作',`<label>使用方式${pick('使用方式',policies,b.use,'data-use="'+i+'"')}</label>
    <label>来源或作者<input data-origin="${i}" value="${esc(b.source)}"></label>
    <label>完整内容<textarea rows="9" data-full="${i}">${esc(b.text)}</textarea></label>
    <div class="w-row">${/^https:\/\//.test(b.source||b.text)?button('fetch','读取网页',i):''}${button('insert','插入原文',i)}${button('quote','作为引用',i)}${button('integrate','AI 融入正文',i)}${button('clip','收藏到灵感库',i)}${button('duplicate','复制块',i)}${button('remove','删除块',i)}</div>
    <h3>定向创作</h3><div class="w-row">${['扩写','精简','润色','举例','换个角度','进一步论证'].map(k=>button('quick',k,i)).join('')}</div>
    ${(b.turns||[]).map((t,n)=>`<details><summary>${esc(t.ask)}</summary>${t.suggestions.map((s,j)=>'<p>'+esc(s.text)+button('old','生成新块',i+':'+n+':'+j)+'</p>').join('')}</details>`).join('')}`,()=>{if(current())board()});
  }
  function go(id){
    selected=new Set([id]);tab='画布';panes();highlight();focusBlocks([id],true);
    const idx=doc.body.findIndex(p=>p.ids.includes(id));
    if(idx>=0)$('[data-para="'+idx+'"]')?.scrollIntoView({block:'nearest'});
  }
  async function savePreset(){
    const k=await v2Prompt('创作预设','名称','我的写作预设');if(!k?.trim())return;
    cfg=await call('config',{config:{...cfg,presets:{...cfg.presets,[k]:doc.params}}});settingsDraft=null;
    toast('预设已保存');
  }
  async function action(btn){
    const a=btn.dataset.w,k=btn.dataset.key,n=+k,d=btn.closest('dialog'),b=doc&&block(k),p=doc?.params;
    const close=()=>d?.close();
    if(a==='close')return close();
    if(a==='settings'){all('dialog.w-dialog[open]').forEach(node=>node.close());return dogSettingTab('writing')}
    if(a==='models')return dogSettingTab('dog','models');
    if(['login','verify','connection'].includes(a))return showConnection(a);
    if(a==='rename'){
      await flush();
      const title=await titleDialog(true,doc.title);
      if(title&&current()&&title!==doc.title){begin();doc.title=title;$('#w-title').value=title;changed();await flush()}
      return;
    }
    if(a==='save-config'){
      cfg=await call('config',{config:settingsDraft});settingsDraft=null;cfgDirty=false;await settings();toast('Writing 设置已保存');return;
    }
    if(a==='discard-config'){settingsDraft=null;cfgDirty=false;return settings()}
    if(a==='del-preset'){cfgDirty=true;delete settingsDraft.presets[k];return settings()}
    if(a==='browse'||a==='folder'){close();return browse(k||settingsDraft.folder||'')}
    if(a==='choose'){cfgDirty=true;settingsDraft.folder=k;close();return settings()}
    if(a==='new'||a==='open')return open(k);
    if(a==='grid'){grid=k==='grid';localStorage.setItem('writing.view',k);return library()}
    if(a==='delete')return removeWork(works.find(w=>w.id===k));
    if(!current())return;
    if(a==='back')return back();
    if(a==='save'){
      if(error)return sheet('暂未同步','<p>'+esc(error)+'</p>'+button('copy-work','另存为副本')+button('retry','重新保存')+button('relink','定位移动后的文件')+button('export','下载当前正文'));
      if(!record.path&&!cfg.folder)return more();
      await flush();toast('已保存');return;
    }
    if(a==='relink'){
      const path=await v2Prompt('重新定位','移动或改名后的完整路径，文件内容需与保存时一致',record.path);
      if(!path)return;
      Object.assign(record,await call('relink',{...record,path}));error='';close();status();return flush();
    }
    if(a==='web'){
      if(doc.local||cfg.local)throw Error('仅本机模式不访问外部地址');
      const url=await v2Prompt('联网补充','将访问此 HTTPS 地址并把网页正文加入本篇参考资料，最多 10 篇。','https://');
      if(!url)return;
      if(doc.web?.length>=10)throw Error('最多读取 10 篇');
      const r=await call('article',{url});begin();(doc.web??=[]).push({url,text:r.text});
      p.知识='联网补充（指定网页）';changed();close();requirements();return;
    }
    if(a==='clear-web'){begin();doc.web=[];p.知识='通用知识';changed();close();return requirements()}
    if(a==='clips'){
      const {items}=await call('library');
      sheet('灵感库','<p>在块菜单中收藏素材，可在不同文章中重复使用。引用时保留独立副本。</p>'+
        items.map(t=>'<div class="w-info">'+esc(t.work)+' · '+esc(t.kind)+'<p>'+esc((t.text||t.source||'图片').slice(0,200))+'</p>'+
          button('use-clip','加入画布',t.id)+button('unclip','取消收藏',t.id)+'</div>').join(''));return;
    }
    if(a==='clip'){await flush();await call('clip',{id:record.id,rev:record.rev,block:k});close();toast('已收藏到灵感库');return}
    if(a==='unclip'){await call('unclip',{clip:k});return close()}
    if(a==='use-clip'){
      const item=await call('read-clip',{clip:k});
      if(item.local&&!doc.local&&!await v2Confirm('该素材仅限本机处理，加入后本篇将切换到本机模型。继续？'))return;
      close();if(item.image)assets[item.image]=item.url;
      if(item.local)doc.local=true;
      return add(item.text,{kind:item.kind,image:item.image,source:item.source||item.work,use:'仅供参考',private:item.local});
    }
    if(a==='retry'){close();changed();return flush()}
    if(a==='stop'){cancel();toast('已停止等待，已发出的请求可能仍在执行');return}
    if(a==='more')return more();
    if(a==='move'){close();copyFolder=true;changed(true);return flush()}
    if(a==='copy-work'){
      const title=await v2Prompt('另存为独立作品','副本标题',doc.title+' 副本');
      if(!title)return;close();if(saving)await saving;
      record={id:uid(),rev:0};doc.title=title;error='';sent.clear();changed();draw();return flush();
    }
    if(a==='native'||a==='locate-file'){await flush();return call(a==='native'?'open':'locate',{id:record.id})}
    if(a==='copy'){await navigator.clipboard.writeText(md(doc.body));toast('已复制');return}
    if(a==='export'){const v=k&&doc.variants[n];return exportText(md(v?v.body:doc.body),v?v.name:doc.title)}
    if(a==='analyze-style'){
      close();sheet('提炼个人风格','<p>请粘贴自己写过的文章片段，最多 6000 字。</p><textarea id="w-sample" rows="12" maxlength="6000"></textarea>'+button('sample','分析写作风格'));return;
    }
    if(a==='sample'){const instruction=$('#w-sample').value;close();if(instruction.trim())return request('style',{instruction});return}
    if(a==='tab'){tab=k;if(k==='构思')left=true;if(k==='正文')right=true;return panes()}
    if(a==='left'||a==='right'){if(a==='left')left=!left;else right=!right;tab='画布';return panes()}
    if(a==='expand')return $('.w-space').classList.toggle('focus');
    if(a==='undo'||a==='redo'){
      const [from,to]=a==='undo'?[history,future]:[future,history];if(!from.length)return;
      to.push(snapshot());doc=JSON.parse(from.pop());typing='';selected.clear();draw();changed(true);return;
    }
    if(a==='add')return add();
    if(a==='import')return $('#w-file').click();
    if(a==='find'||a==='multi'){
      sheet('画布内容 · '+doc.blocks.length,`<input id="w-search" placeholder="搜索画布"><div class="w-row">${button('combine','✦ 综合选中块')}${button('clear','清空选择')}</div>`+doc.blocks.map((item,i)=>`<div class="w-row w-result"><input type="checkbox" data-select="${item.id}" ${selected.has(item.id)?'checked':''}>${button('go',i+1+' · '+(item.text||item.source||'空白').slice(0,60),item.id)}</div>`).join(''));return;
    }
    if(a==='clear'){selected.clear();linking='';highlight();return close()}
    if(a==='combine'){if(!selected.size)return toast('请先选择内容块');close();return request('develop',{instruction:'将重点块综合为可直接使用的文章片段'})}
    if(a==='go'||a==='source'){close();return go(k)}
    if(a==='layout'){begin();return arrange(doc.outline.flatMap(p=>p.ids))}
    if(a==='plus'||a==='minus'||a==='fit'){
      if(a==='fit')focusBlocks(doc.blocks.map(b=>b.id),true);else zoom(camera.z*(a==='plus'?1.15:1/1.15));return keepCamera();
    }
    if(a==='chapter'){begin();doc.outline.push({title:'',ids:[...selected]});outline();changed();return all('[data-ch]').at(-1).focus()}
    if(a==='locate'){const ids=doc.outline[n].ids;selected=new Set(ids);tab='画布';panes();highlight();return focusBlocks(ids,true)}
    if(['bind','up','down','del-ch'].includes(a)){
      begin();const rows=doc.outline;
      if(a==='bind')rows[n].ids=[...selected];
      if(a==='del-ch')rows.splice(n,1);
      const j=n+(a==='up'?-1:1);if(['up','down'].includes(a)&&rows[j])[rows[n],rows[j]]=[rows[j],rows[n]];
      outline();highlight();changed();return;
    }
    if(a==='link'){linking=linking===k?'':k;selected=new Set([k]);board();if(linking)toast('点击另一个块建立连线');return}
    if(a==='edge'){
      const e=doc.edges[n];sheet(e.label,'<p>'+esc(e.reason||'手动关联')+'</p>'+button('unlink','移除连线',n)+(e.suggested?button('confirm-edge','确认关联',n):''));return;
    }
    if(a==='unlink'||a==='confirm-edge'){begin();close();if(a==='unlink')doc.edges.splice(n,1);else doc.edges[n].suggested=false;lines();changed();return}
    if(a==='block-more')return blockMenu(b);
    if(a==='duplicate'){close();return add(b.text,{kind:b.kind,image:b.image,source:b.source,use:b.use})}
    if(a==='remove'){
      if(!await v2Confirm('删除这个块和关联线？已写入正文的文字不会删除。'))return;
      close();begin();doc.blocks=doc.blocks.filter(x=>x!==b);doc.edges=doc.edges.filter(e=>e.a!==k&&e.b!==k);
      for(const row of [...doc.outline,...doc.body,...doc.variants.flatMap(v=>v.body)])row.ids=row.ids.filter(i=>i!==k);
      delete doc.pending;selected.delete(k);linking='';draw();changed(true);return;
    }
    if(a==='fetch'){
      if(doc.local||cfg.local)throw Error('仅本机模式不访问外部地址');
      const url=b.source||b.text;
      if(!await v2Confirm('仅访问该 HTTPS 地址提取正文到新块？\n'+url))return;
      const r=await call('article',{url});if(block(k)===b){close();add(r.text,{kind:'外部文章',use:'仅供参考',source:url},null,[k])}return;
    }
    if(a==='insert'||a==='quote'){close();return insert(b,a==='quote'?b.text.split('\n').map(s=>'> '+s).join('\n')+'\n> 来源 '+(b.source||'摘录'):undefined)}
    if(a==='integrate'){
      close();return request('develop',{ids:[k],instruction:'结合正文第 '+((cursor??doc.body.length-1)+1)+' 段的上下文，将该块写成自然衔接的插入文字'});
    }
    if(a==='develop'||a==='quick'){close();return request('develop',{ids:[k],instruction:a==='quick'?btn.textContent:b.ask||''})}
    if(a==='old'){const [i,j,m]=k.split(':');close();return add(block(i).turns[j].suggestions[m].text,{kind:'AI 片段'},null,[i])}
    if(a==='take'){
      const [i,j,t]=k.split(':'),src=block(i),turn=src.turns.at(-1),text=turn.suggestions[j].text;
      if(t==='新块')return add(text,{kind:'AI 片段'},null,turn.ids.filter(block));
      if(t==='插入')return insert(src,text);
      if(t==='展开')return request('develop',{ids:[i],instruction:'继续展开以下方向：'+text.slice(0,5600)});
      begin();src.original??=src.text;src.text=t==='替换'?text:src.text+'\n\n'+text;src.expanded=false;board();changed(true);return;
    }
    if(a==='review'||a==='outline')return request(a);
    if(a==='requirements'||a==='compose')return requirements();
    if(a==='preset'){if(cfgDirty)return v2Question('请先保存 Writing 设置','写作设置中有未保存的修改。请先保存或还原。');return savePreset()}
    if(a==='reset'){begin();doc.params={...defaults};changed();close();params();return requirements()}
    if(a==='length'||a==='style'||a==='freedom'){
      begin();
      if(a==='freedom'){p.创作自由度=k;explain(d)}
      if(a==='length'){p.字数=k;p.篇幅='接近目标（±10%）';$('[data-param=字数]').value=k;$('[data-param=篇幅]').value=p.篇幅}
      if(a==='style'){
        let styles=p.风格.split('、').filter(Boolean);
        if(styles.includes(k))styles=styles.filter(t=>t!==k);else styles.push(k);
        p.风格=$('[data-param=风格]').value=styles.slice(-3).join('、');
      }
      changed();params();return;
    }
    if(a==='start'){if(p.篇幅!=='自然成文'&&!/^\s*\d+(?:\s*[-–~至到]\s*\d+)?\s*字?\s*$/.test(p.字数||''))return v2Question('检查字数','请填写目标字数或范围，例如 2500–3000');close();return update()}
    if(a==='generate')return generate(d);
    if(a==='pending'){close();return preview()}
    if(a==='reject'){close();begin();delete doc.pending;changed();return}
    if(a==='apply'||a==='keep'){
      if(doc.pending.original!==md(doc.body))throw Error('正文已有变化，请重新生成');
      const body=candidate(all('.w-change input',d).map(el=>el.checked));
      if(a==='apply'&&lengthWarning(body)&&!await v2Confirm(lengthWarning(body)+' 确定采用？'))return;
      begin();if(a==='keep')doc.variants.push({name:'候选稿 '+new Date().toLocaleString(),body:clone(body)});
      else{doc.body=body;doc.last=baseline()}
      delete doc.pending;close();draw();changed(true);return flush();
    }
    if(a==='versions'){close();return versions()}
    if(a==='snapshot'){
      const name=await v2Prompt('保存版本','版本名称','创作版本 '+(doc.variants.length+1));if(!name)return;
      begin();doc.variants.push({name,body:clone(doc.body)});changed(true);close();return versions();
    }
    if(a==='edit-version'){
      const v=doc.variants[n];close();return sheet(v.name,'<textarea rows="16" data-version="'+n+'">'+esc(md(v.body))+'</textarea>'+button('close','完成'));
    }
    if(a==='use-part'){const [i,j]=k.split(':');close();return insert({text:doc.variants[i].body[j].text})}
    if(a==='switch'){
      if(!await v2Confirm('切换主稿？原主稿将保留为创作版本。'))return;
      begin();doc.variants.push({name:'原主稿 '+new Date().toLocaleString(),body:doc.body});doc.body=clone(doc.variants[n].body);close();draw();changed(true);return;
    }
    if(a==='history'){
      close();await flush();const data=await call('history',{id:record.id});
      sheet('历史恢复',data.versions.map(v=>'<p>'+button('restore','版本 '+v.rev+' · '+v.updated.slice(0,19)+' · '+v.words+' 字',v.rev)+'</p>').join('')||'尚无较早版本');return;
    }
    if(a==='restore'){
      const v=await call('load',{id:record.id,version:n});
      if(!await v2Confirm('恢复画布、大纲和正文？当前版本也将保留。\n'+md(v.doc.body).slice(0,250)))return;
      begin();Object.assign(assets,v.assets);doc=v.doc;selected.clear();close();draw();changed(true);return flush();
    }
    if(a==='format')return format(k);
    if(a==='lock'){
      const part=doc.body[cursor];if(!part)return toast('请先在正文中选择一个段落');
      begin();part.locked=!part.locked;changed();editor();toast(part.locked?'AI 更新时保留此段':'已解锁');return;
    }
  }
  document.addEventListener('mousedown',e=>{if(e.target.closest('.w-format button'))e.preventDefault()});
  document.addEventListener('click',e=>{
    const btn=e.target.closest('[data-w]');
    if(btn){run(()=>action(btn));return}
    if(!current())return;
    if(e.target.id==='w-edit'&&bodyMode==='编辑'){
      const last=all('[data-para]').at(-1);
      if(last){const r=document.createRange();r.selectNodeContents(last);r.collapse(false);last.focus();getSelection().removeAllRanges();getSelection().addRange(r)}
    }
    const id=e.target.closest('[data-block]')?.dataset.block;
    if(id&&!e.target.closest('[data-select]')){
      if(linking&&linking!==id){
        const a=linking;linking='';
        run(async()=>{const label=await v2Prompt('关联两个块','关系，例如论证、转折或补充','补充');
          if(label){begin();doc.edges.push({a,b:id,label:label.slice(0,120)});changed()}board()});return;
      }
      if(!selected.has(id)){if(!e.shiftKey)selected.clear();selected.add(id);highlight();const idx=doc.body.findIndex(p=>p.ids.includes(id));if(idx>=0)$('[data-para="'+idx+'"]')?.scrollIntoView({block:'nearest'})}
    }
    if(e.target.id==='w-board'){selected.clear();linking='';highlight()}
  });
  document.addEventListener('input',e=>{
    const el=e.target;if(!el.closest('.wr'))return;
    const x=el.dataset,v=el.type==='checkbox'?el.checked:el.value;
    if(x.cfg){cfgDirty=true;settingsDraft[x.cfg]=v;if(['model','local'].includes(x.cfg))run(()=>showConnection());return}
    if(el.id==='w-search'){all('.w-result').forEach(row=>row.hidden=!block($('input',row).dataset.select).text.includes(v));return}
    if(!doc)return;
    if(x.select){if(v)selected.add(x.select);else selected.delete(x.select);highlight();return}
    if(el.id==='w-mode'){bodyMode=v;return run(editor)}
    if(el.id==='w-preset'&&v){begin();doc.params=clone(cfg.presets[v]);el.closest('dialog').close();params();requirements();changed();return}
    if(el.closest('[data-para]')){const node=el.closest('[data-para]');begin('para'+node.dataset.para);editPara(node);return}
    if(el.id==='w-raw'){begin('raw');doc.body=paragraphs(v,doc.body,true);}
    else if(el.id==='w-title'){begin('title');doc.title=v}
    else if(x.field){begin(x.field);doc[x.field]=v}
    else if(x.ch!==undefined){begin('ch'+x.ch);doc.outline[x.ch].title=v}
    else if(x.param){begin(x.param);doc.params[x.param]=v;if(x.param==='字数'&&v&&doc.params.篇幅==='自然成文')doc.params.篇幅=$('[data-param=篇幅]').value='接近目标（±10%）';params()}
    else if(x.text||x.full){const b=block(x.text||x.full);begin(b.id);b.text=v;
      if(x.text)sizeText(el);if(!e.isComposing)auto(b)}
    else if(x.use){begin();block(x.use).use=v}
    else if(x.origin){begin('origin');block(x.origin).source=v}
    else if(x.ask){begin('ask'+x.ask);block(x.ask).ask=v;clearTimeout(autoTimer)}
    else if(x.local!==undefined){begin();doc.local=v}
    else if(x.version!==undefined){begin('ver');const version=doc.variants[x.version];version.body=paragraphs(v,version.body,true)}
    else return;
    changed();
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='w-file'){const files=[...e.target.files];e.target.value='';run(()=>inputFiles(files))}
  });
  document.addEventListener('keydown',e=>{
    if(!current()||e.isComposing||$('dialog[open]'))return;
    if(e.target.dataset.ask&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.target.nextElementSibling.click()}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();run(flush)}
  });
  return {view,mount,leave,settings,fromNote,dirty:()=>!!(dirty||saving||cfgDirty)};
})();
