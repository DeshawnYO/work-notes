/* The companion and the business assistant have separate conversation stores. */
window.PetCompanion=(()=>{
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const post=value=>window.chrome?.webview?.postMessage(value);
  let currentId, imageId, imageSrc='';
  function paint(root){
    if(!root.querySelectorAll)return;
    const selector='img[data-partner-image]';
    const all=root.matches?.(selector)?[root]:root.querySelectorAll(selector);
    for(const img of all){
      img.src=imageSrc||img.dataset.partnerImage;
      img.style.objectFit='contain';
    }
  }
  new MutationObserver(list=>{
    if(imageSrc)for(const row of list)for(const node of row.addedNodes)paint(node);
  }).observe(document.body,{childList:true,subtree:true});
  async function appearance(id,kind){
    document.body.dataset.partner=kind;
    if(imageId===id)return;
    imageId=id;
    imageSrc='';
    paint(document);
    if(!id)return;
    try{
      const response=await fetch('/api/portrait',{method:'POST',headers:{'X-Workbench-Token':document.querySelector('meta[name="workbench-token"]').content,'Content-Type':'application/json'},body:JSON.stringify({op:'avatar',id})});
      const result=await response.json();
      if(id===imageId&&result.src){imageSrc=result.src;paint(document)}
    }catch{}
  }
  const call=async(op,body={})=>{
    const response=await fetch('/api/companion',{method:'POST',headers:{'X-Workbench-Token':document.querySelector('meta[name="workbench-token"]').content,'Content-Type':'application/json'},body:JSON.stringify({op,partner:op==="read"?undefined:currentId,...body})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'暂时没有连上伙伴，请稍后重试');
    if(op==='read'){
      if(currentId!==result.partner){draft=null;draftRev='';reply='';currentId=result.partner}
      appearance(result.partner,result.kind);
    }
    return result;
  };
  let tab='性格',draft=null,draftRev='',reply='',sending=false,chatSeq=0;
  const clock=t=>new Date(t*1000).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  async function chat(host,mini=true,focus=false){
    const seq=++chatSeq;
    const fit=()=>{if(mini&&host.isConnected)post('float-capture-height:'+Math.ceil(host.firstElementChild.getBoundingClientRect().height))};
    try{
      const s=await call('read');
      if(!host.isConnected||seq!==chatSeq)return;
      host.innerHTML=`<section class="capture-card friend-chat">
        <header><img data-partner-image="/dog-assistant.png" src="/dog-assistant.png" width="36" height="36" alt=""><div><strong>${esc(s.config.name)}</strong><small>${esc(s.model)} · 私人聊天</small></div>
          ${mini?'<button data-cmd="work">工作</button><button data-cmd="open" title="在主窗口继续聊天">↗</button><button data-cmd="close" title="收起">×</button>':'<button data-cmd="memory">记忆</button><button data-cmd="refresh">刷新</button>'}</header>
        <div class="friend-stream" role="log"></div>
        <div class="friend-options"></div>
        <form><textarea maxlength="1000" aria-label="回复伙伴" rows="2" placeholder="跟${esc(s.config.name)}说点什么…"></textarea><button>发送</button></form>
        <small class="friend-label">对话保留 7 天，最多 80 条。说“记住……”可保存偏好。</small>
      </section>`;
      const area=host.querySelector('textarea'), form=host.querySelector('form'), btn=form.querySelector('button'), stream=host.querySelector('.friend-stream'), label=host.querySelector('.friend-label');
      const render=m=>{
        stream.innerHTML=m.map(x=>`<div class="friend-${x.who==='me'?'me':'pet'}"><span>${esc(x.text)}</span><small>${clock(x.time)}</small></div>`).join('')||`<div class="friend-hello"><img data-partner-image="/dog-assistant.png" src="/dog-assistant.png" alt=""><b>${esc(s.config.address)}，今天想聊什么？</b><small>工作上的事，或是随便聊两句都行。</small></div>`;
        const last=m.at(-1)?.text||'';
        const picks=/客服/.test(last)?['你猜猜看','聊点别的']: /工作|头疼/.test(last)?['我想吐槽一下','先听我说']:[s.kind==='human'?'打个招呼':'摸摸头','我想吐槽一下','你还记得什么？'];
        host.querySelector('.friend-options').innerHTML=picks.map(x=>`<button data-say="${x}">${x}</button>`).join('');
        stream.scrollTop=stream.scrollHeight;fit();
      };
      render(s.messages);
      area.value=reply;area.oninput=()=>reply=area.value;
      if(focus)area.focus();
      if(sending){btn.disabled=true;label.textContent='正在想怎么回复你…'}
      area.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();form.requestSubmit()}};
      host.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.dataset.say&&!sending){if(area.value.trim()){area.focus();return}area.value=b.dataset.say;form.requestSubmit();return}
        const cmd=b.dataset.cmd;
        if(cmd==='close')post('float-close-capture');
        if(cmd==='open')post('float-private-main');
        if(cmd==='work')post('float-inbox');
        if(cmd==='memory')return PartnerHub.go('memory');
        if(cmd==='refresh')chat(host,mini);
      };
      form.onsubmit=async e=>{
        e.preventDefault();const text=area.value.trim();if(sending||!text)return;
        post(mini?'float-pet-happy':'companion-happy');
        sending=btn.disabled=true;area.value=reply='';label.textContent='正在想怎么回复你…';
        render([...s.messages,{text,who:'me',time:Date.now()/1000}]);
        try{
          const r=await call('chat',{text,partner:s.partner});
          if(!r.messages)throw Error('刚才设置变了，请再说一次。');
          Object.assign(s,r);render(s.messages);label.textContent=r.source+' · 私人聊天不会写进工作报告';
          if(!mini&&(r.memoryRef||r.needsConsent)){
            const link=document.createElement('button');
            link.textContent=r.memoryRef?'查看记忆':'开启 AI 对话';
            link.onclick=()=>PartnerHub.go(r.memoryRef?'memory':'models');
            label.append(' ',link);
            if(r.memoryRef){
              const undo=document.createElement('button');undo.textContent='撤销';
              undo.onclick=async()=>{try{await call('memory-remove',{targets:[r.memoryRef]});label.textContent='已撤销这条记忆'}catch(e){toast(e.message,true)}};
              label.append(undo);
            }
          }
        }catch(err){
          if(currentId!==s.partner)return;
          reply=text+(area.value?'\n'+area.value:'');area.value=reply;label.textContent=err.message;render(s.messages);
        }finally{
          sending=btn.disabled=false;
          if(seq!==chatSeq){const h=document.querySelector('[data-pet-conversation]');if(h)chat(h,mini);}
          fit();
        }
      };
    }catch(e){host.innerHTML=`<div class="capture-card">${esc(e.message)}</div>`;fit()}
  }
  function choices(values,current){
    return values.map(a=>{const [key,value]=Array.isArray(a)?a:[a,a];return `<option value="${esc(key)}" ${key===current?'selected':''}>${esc(value)}</option>`}).join('');
  }
  const connectionLabel=s=>s==='已连接'?'上次对话已连接':s;
  function formContent(c,s){
    const select=(k,title,values)=>`<label>${title}<select name="${k}">${choices(values,c[k])}</select></label>`;
    const field=(k,title,type='text',extra='')=>`<label>${title}<input type="${type}" name="${k}" value="${esc(c[k])}" ${extra} required></label>`;
    const check=(k,title)=>`<label class="pet-check"><input type="checkbox" name="${k}" ${c[k]?'checked':''}>${title}</label>`;
    const slider=(k,title)=>`<label>${title}<span><input type="range" name="${k}" min="0" max="100" value="${c[k]}"><output>${c[k]}%</output></span></label>`;
    if(tab==='桌面交互')return select('style','动作表现',s.partner?[['仿真','自然互动'],['轻动','安静陪伴'],['照片','保持静止']]:[['仿真','仿真查理王'],['轻动','轻动 · 少走动'],['照片','经典照片']])+
      field('seconds','气泡基础停留秒数','number','min="5" max="60"');
    if(tab==='智能模型')return `<div class="pet-wide model-access"><div><b>${esc(c.name)} 的对话</b>
       <p>${esc(s.route==='basic'?s.target+' · 未使用 AI':s.target+' · '+(s.connection==='外发未授权'?'尚未授权，目前只能使用本机话术':s.connection))}</p>
       ${c.model!=='inherit'?'<button type="button" class="outline-btn" data-inherit>改为跟随默认模型</button>':''}</div>
       ${['online','cli'].includes(s.route)?`<button type="button" class="${c.external?'outline-btn':'primary-btn'}" data-consent-chat>${c.external?'关闭 AI 对话':'开启 AI 对话'}</button>`:''}</div>
       ${s.route==='basic'?'':'<small class="pet-wide">测试只发固定短句，可能消耗额度。长期记忆不外发。</small>'}`;
    if(tab==='工作与提醒')return check('allow_work','工作搭子 · 待办有进展时聊两句')+check('fullscreen','全屏时保持安静')+
      field('start','主动聊天开始时间','time')+field('end','结束时间','time')+
      `<details class="pet-wide"><summary>工作话题与资料范围</summary>${slider('work','工作话题比例')}${check('extended','允许结合项目名、子项进度和周月目标')}
       <p class="hint">工作搭子开启后可参考近期的待办标题和状态。仅限本机的项目不会外发。起止时间相同表示全天。</p></details>`;
    return field('name','伙伴名字','text','maxlength="24"')+field('address','怎么称呼我','text','maxlength="24"')+
      select('trait','性格',['活泼好奇','温柔体贴','调皮幽默','冷静有主见','高冷傲娇','自定义'])+
      select('frequency','主动聊天',['安静','偶尔聊聊','活泼','话痨','超级话痨','自定义'])+
      field('minutes','自定义间隔（分钟）','number','min="1" max="720"')+
      `<div class="pet-wide pet-custom">${slider('curious','好奇程度')}${slider('humor','幽默程度')}${slider('independent','有主见的程度')}</div>
      <label class="pet-wide">希望怎样陪你<textarea rows="3" name="story" maxlength="400" placeholder="我吐槽时先听我说完，偶尔开个小玩笑。">${esc(c.story)}</textarea></label>
      <details class="pet-wide"><summary>更多聊天偏好</summary>${field('lines','一次最多说几句','number','min="1" max="5"')}${check('musing','允许接着聊')}${check('fun','偶尔开个玩笑')}</details>`;
  }
  async function memoryCenter(host){
    let catalog=await call('memory-list'),owner='*',kind='',query='',selected=new Set(),editing=false;
    if(!host.isConnected)return;
    const kinds=['关于我','相处偏好','兴趣爱好','共同经历','工作背景'];
    const key=m=>m.owner+':'+m.id;
    const ref=({owner,id,revision})=>({owner,id,revision});
    const who=id=>catalog.owners.find(x=>x.id===id);
    const filtered=()=>catalog.items.filter(m=>(owner==='*'||m.owner===owner)&&(!kind||kind===m.kind)&&
      [m.text,m.kind,m.source,who(m.owner).name].join(' ').toLowerCase().includes(query.toLowerCase())).reverse();
    const btn=(op,label,main=false)=>`<button type="button" class="${main?'primary-btn':'outline-btn'}" data-mem="${op}">${esc(label)}</button>`;
    function list(){
      const rows=filtered();
      host.querySelector('.mem-count').textContent=`${rows.length} 条记忆 · 已选 ${selected.size} 条`;
      host.querySelector('[data-mem=remove]').hidden=!selected.size;
      host.querySelector('[data-mem=all]').textContent=rows.length&&rows.every(m=>selected.has(key(m)))?'取消全选':'选择本页';
      host.querySelector('.mem-items').innerHTML=rows.map(m=>`<article data-id="${esc(key(m))}">
        <input type="checkbox" aria-label="选择该条记忆" data-pick ${selected.has(key(m))?'checked':''}>
        <div><strong>${esc(m.text)}</strong><small>${esc([m.kind,who(m.owner).name,m.source,m.day,m.expires?'有效至 '+new Date(m.expires*1000).toLocaleDateString():'长期'].join(' · '))}</small>
        ${m.shared.length?`<small>分享给 ${esc(m.shared.map(id=>who(id).name).join('、'))}</small>`:''}</div>
        ${btn('edit','编辑')}${btn('delete','删除')}</article>`).join('')||
        '<p class="hint">没有匹配的记忆。可以添加一条，或在桌面对话中说“记住，我喜欢……”</p>';
    }
    function draw(){
      const active=who(catalog.active);
      editing=false;delete host.dataset.editing;
      host.innerHTML=`<div class="memory-center"><div class="mem-head">${btn('back','‹ 我的伙伴')}<h2>关于我的记忆</h2>${btn('new','＋ 添加记忆',true)}</div>
        <p class="hint">记忆保存在本机，不发送给云端或 CLI。默认只有记录它的伙伴可以使用，暂停后保留已有记录。</p>
        <div class="mem-bar"><b>${esc(active.name)} · ${active.enabled?'记忆已开启':'记忆已暂停'}</b>称呼我为「${esc(active.address)}」${btn('address','修改称呼')}${btn('toggle',active.enabled?'暂停记忆':'恢复记忆')}</div>
        <div class="mem-bar"><input type="search" aria-label="搜索记忆" placeholder="搜索内容、来源或伙伴" value="${esc(query)}"><select data-owner aria-label="所属伙伴">${choices([['*','全部伙伴'],...catalog.owners.map(x=>[x.id,x.name+(x.id===catalog.active?'（当前）':'')])],owner)}</select>
        <select data-kind aria-label="记忆分类">${choices([['','全部分类'],...kinds],kind)}</select></div>
        <div class="mem-bar"><b class="mem-count"></b>${btn('all','选择本页')}${btn('remove','删除所选')}</div>
        <div class="mem-items"></div><details><summary>清理本机记录</summary>${btn('clear','清空当前伙伴的私人对话与记忆')}</details></div>`;
      list();
    }
    function edit(m){
      editing=true;host.dataset.editing='1';
      const id=m?.owner??(owner==='*'?catalog.active:owner);
      host.innerHTML=`<form class="memory-center mem-edit"><h2>${m?'编辑':'添加'}记忆</h2>
        <label>记录伙伴<select name="owner" ${m?'disabled':''}>${choices(catalog.owners.map(x=>[x.id,x.name]),id)}</select></label>
        <label>记忆内容<textarea required rows="4" maxlength="240" name="text" placeholder="我希望你先说结论，再解释原因。">${esc(m?.text)}</textarea></label>
        <div class="mem-bar"><label>分类<select name="kind">${choices(kinds,m?.kind)}</select></label>
        <label>保存期限<select name="days">${choices([[0,'长期'],[7,'7 天'],[30,'30 天'],[90,'90 天']],m?.days||0)}</select></label></div>
        <fieldset><legend>也分享给其他伙伴（可选）</legend>${catalog.owners.map(x=>`<label><input type="checkbox" name="shared" value="${esc(x.id)}" ${m?.shared.includes(x.id)?'checked':''}>${esc(x.name)}</label>`).join('')}</fieldset>
        <div class="mem-bar"><button class="primary-btn">保存记忆</button>${btn('cancel','取消')}</div></form>`;
      const form=host.querySelector('form');
      const sync=()=>{
        for(const box of form.querySelectorAll('[name=shared]')){
          box.disabled=box.parentElement.hidden=box.value===form.elements.owner.value;
        }
        form.querySelector('fieldset').hidden=catalog.owners.length<2;
      };
      form.elements.owner.onchange=sync;sync();form.elements.text.focus();
      form.onsubmit=async e=>{
        e.preventDefault();const data=new FormData(form);
        if(!data.get('text').trim())return toast('请先填写记忆内容。',true);
        await mutate('memory-save',{targets:[m?ref(m):{owner:data.get('owner')}],text:data.get('text'),kind:data.get('kind'),days:Number(data.get('days')),shared:data.getAll('shared')});
      };
    }
    let busy=false;
    async function mutate(op,body){
      if(busy)return;
      busy=true;
      try{
        catalog=await call(op,body);
        if(op==='memory-save'){query='';owner='*';kind=''}
        selected.clear();draw();toast(op==='memory-save'?'已保存记忆':'已删除所选记忆');
      }catch(e){toast(e.message,true)}finally{busy=false}
    }
    draw();
    host.oninput=e=>{if(e.target.type==='search'){query=e.target.value.trim();selected.clear();list()}};
    host.onchange=e=>{
      const t=e.target;
      if(editing)return;
      if(t.matches('[data-pick]')){
        const id=t.closest('article').dataset.id;
        t.checked?selected.add(id):selected.delete(id);
      }else{
        if(t.matches('[data-kind]'))kind=t.value;
        if(t.matches('[data-owner]'))owner=t.value;
        selected.clear();
      }
      list();
    };
    host.onclick=async e=>{
      const b=e.target.closest('[data-mem]');if(!b||busy)return;
      const op=b.dataset.mem,id=b.closest('article')?.dataset.id;
      const m=catalog.items.find(x=>key(x)===id);
      try{
        if(op==='back'||op==='address')return PartnerHub.go(op==='back'?'partners':'personality');
        if(op==='cancel')return draw();
        if(op==='new'||op==='edit')return edit(m);
        if(op==='clear'){
          if(!await v2Confirm('清空当前伙伴的所有记忆与私人聊天记录？其他伙伴的记录将保留。'))return;
          await call('clear',{partner:catalog.active,confirm:true});
          selected.clear();catalog=await call('memory-list');draw();return;
        }
        if(op==='toggle'){
          const s=await call('read');
          if(s.partner!==catalog.active)throw Error('伙伴已切换，请重新打开。');
          await call('memory-toggle',{rev:s.rev,enabled:!s.config.remember});
          catalog=await call('memory-list');draw();return;
        }
        if(op==='all'){
          const rows=filtered();
          selected=rows.every(m=>selected.has(key(m)))?new Set():new Set(rows.map(key));list();return;
        }
        const targets=(m?[m]:catalog.items.filter(x=>selected.has(key(x)))).map(ref);
        if(targets.length&&await v2Confirm('删除这 '+targets.length+' 条记忆？所有分享会同时取消，聊天记录保留。'))await mutate('memory-remove',{targets});
      }catch(e){toast(e.message,true)}
    };
  }
  async function mount(host,forced){
    if(!host)return;
    if(forced)tab=forced;
    const group=window.PartnerHub?.active;
    if(group==='memory'){try{await memoryCenter(host)}catch(e){host.textContent=e.message}return}
    let s;
    try{s=await call('read')}catch(e){host.textContent=e.message;return}
    if(!host.isConnected)return;
    const save=async config=>{
      let agree=false;
      if(config.external&&(!s.config.external||['model','allow_work','extended'].some(k=>config[k]!==s.config[k]))){
        agree=await v2Confirm('允许使用所选云端模型或 CLI 处理称呼、性格设定、聊天内容'+(config.allow_work?'、工作时段、今日与近期待办标题和状态'+(config.extended?'、项目名、子项进度及周月目标':''):'')+'？后续闲聊也将按此设置发送。');
        if(!agree)return;
      }
      s=await call('save',{config,rev:draftRev||s.rev,agree,routeId:config.model===s.config.model?s.routeId:undefined});
      draft=null;draftRev='';post('floating-sync');toast('桌面陪伴已保存');draw();showMotion(s.config.style);window.Portrait?.refresh();
    };
    function draw(){
      const c=draft||s.config;
      if(group==='models'){
        host.innerHTML=`<h3>桌面伙伴连接</h3><div class="pa-rows"><div class="pa-row model-access-body">${formContent(c,s)}
          ${s.route==='basic'?'<small>在「默认模型」中选择云端、智能助手或本地 Ollama 后即可使用 AI。</small>':'<button type="button" class="outline-btn" data-sample>测试对话</button>'}
          <p class="pet-example" role="status" hidden></p></div></div>`;
        return;
      }
      host.innerHTML=`<h3>${esc(({desktop:'动作与气泡',alerts:'工作搭子与免打扰',personality:tab==='聊天'?'历史对话':'性格与陪伴'})[group])}</h3>
        ${tab==='聊天'?'<div data-pet-conversation></div>':`<form id="pet-preferences"><div class="pet-fields">${formContent(c,s)}</div>
        <div class="pet-foot">${draft?'<button type="button" data-discard>放弃修改</button>':''}<small>${esc(s.status)}</small>
        ${s.quiet*1000>Date.now()?'<button type="button" data-resume>恢复闲聊</button>':''}
        <button class="primary-btn">保存陪伴设置</button></div><p class="pet-example" role="status" hidden></p></form>`}`;
      if(tab==='聊天')chat(host.querySelector('[data-pet-conversation]'),false);
      const f=host.querySelector('#pet-preferences');
      if(f){
        const custom=()=>{
          if(f.elements.minutes)f.elements.minutes.parentElement.hidden=f.elements.minutes.disabled=f.elements.frequency.value!=='自定义';
          if(f.elements.trait)f.querySelector('.pet-custom').hidden=f.elements.trait.value!=='自定义';
        };
        custom();
        const status=f.querySelector('.pet-foot small');
        const timer=setInterval(async()=>{
          if(!status.isConnected){clearInterval(timer);return}
          if(document.hidden)return;
          try{
            const current=await call('status');
            if(!status.isConnected)return;
            status.textContent=[...new Set([current.model,connectionLabel(current.connection)+(current.error?'（'+current.error+'）':''),current.status])].join(' · ');
            const resume=f.querySelector('[data-resume]');
            if(resume)resume.hidden=current.quiet*1000<=Date.now();
            else if(current.quiet*1000>Date.now())status.insertAdjacentHTML('afterend','<button type="button" data-resume>恢复闲聊</button>');
          }catch{}
        },10000);
        f.oninput=f.onchange=e=>{
          const el=e.target;
          if(!draft){draft={...s.config};draftRev=s.rev;f.querySelector('.pet-foot').insertAdjacentHTML('afterbegin','<button type="button" data-discard>放弃修改</button>')}
          draft[el.name]=el.type==='checkbox'?el.checked:el.value;
          if(el.type==='range')el.nextElementSibling.value=el.value+'%';
          if(el.name==='trait'&&el.value!=='自定义'){
            const preset={'活泼好奇':[85,75,45],'温柔体贴':[55,40,30],'调皮幽默':[75,90,60],'冷静有主见':[45,30,90],'高冷傲娇':[35,50,85]}[el.value];
            ['curious','humor','independent'].forEach((k,i)=>{draft[k]=preset[i];f.elements[k].value=preset[i];f.elements[k].nextElementSibling.value=preset[i]+'%'});
          }
          if(el.name==='style')showMotion(el.value);
          custom();
        };
        f.onsubmit=e=>{e.preventDefault();const config={...(draft||s.config)};
          for(const el of f.elements)if(el.name&&!el.disabled)config[el.name]=el.type==='checkbox'?el.checked:el.value;
          if(group==='alerts'&&config.allow_work&&Number(config.work)===0)config.work=70;
          if(group==='alerts'&&config.allow_work&&config.frequency==='安静'){
            if(!confirm('工作搭子需要主动聊天。一起切换为「偶尔聊聊」吗？'))return;
            config.frequency='偶尔聊聊';
          }
          save(config).catch(e=>toast(e.message,true))};
      }
    }
    host.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      try{
        if(b.hasAttribute('data-discard')){draft=null;draftRev='';mount(host);return}
        if(b.hasAttribute('data-inherit')){await save({...s.config,model:'inherit',external:false});return}
        if((b.hasAttribute('data-consent-chat')||b.hasAttribute('data-sample'))&&document.querySelector('#dog-settings-form[data-dirty]'))return toast('请先验证并使用刚选择的默认模型。',true);
        if(b.hasAttribute('data-consent-chat')){await save({...s.config,external:!s.config.external});return}
        if(b.hasAttribute('data-sample')){
          b.disabled=true;
          const tip=host.querySelector('.pet-example');tip.hidden=false;tip.textContent='正在测试当前伙伴的连接…';
          try{
            const r=await call('verify-chat');
            tip.textContent=r.message;tip.classList.toggle('hd-error',!r.ok);
            const line=host.querySelector('.model-access p');
            line.textContent=s.target+' · '+(r.ok?'已通过对话测试':'对话测试失败');
            post('floating-sync');
          }catch(err){tip.textContent=err.message;tip.classList.add('hd-error')}
          finally{b.disabled=false}
        }
        else if(b.hasAttribute('data-resume')){await call('pause',{value:false});s=await call('read');draw()}
      }catch(e){toast(e.message,true)}
    };
    function cFrom(){return draft||s.config}
    draw();showMotion(cFrom().style);
    if(tab==='聊天')requestAnimationFrame(()=>host.scrollIntoView({block:'start'}));
  }
  let stopOld,playOld;
  function setup(start,stop){playOld=start;stopOld=stop}
  let animation=0;
  function showMotion(style){
    stopOld?.();cancelAnimationFrame(animation);
    if(currentId){window.Portrait?.motion(style);return}
    if(style==='照片'){playOld?.();return}
    const canvas=document.getElementById('float-pet-preview-canvas');if(!canvas)return;
    const ctx=canvas.getContext('2d'),images={},begin=performance.now();
    let current='sit',i=0,phase=0,last=begin;
    const seq=style==='轻动'?['lie','sleep']:['sit','curious','happy','turn','walk','run','turn','sit','down','lie','down','yawn','lick','down','stretch','down'];
    for(const key of new Set(seq)){const img=new Image();img.src='/floating-pet/real-'+key+'.png';images[key]=img}
    const paint=now=>{
      if(!canvas.isConnected)return;
      animation=requestAnimationFrame(paint);
      if(now-last<24||document.hidden)return;
      current=seq[i];const img=images[current];if(!img.naturalWidth){last=now;return}
      phase+=Math.min(.075,(now-last)/1000);last=now;
      const duration=({walk:1.6,run:1.05,turn:.58,down:.76,curious:1.35,sit:2.4,lie:3,sleep:3})[current]||1.05;
      let x=phase/duration;
      if(x>=1){phase=0;i=(i+1)%seq.length;return}
      if(current==='curious')x=1-Math.abs(x*2-1);
      if(i===6||i===10||i===15)x=1-x;
      if(current==='run'||current==='walk')x=x*2%1;
      const idx=Math.floor(x*(img.naturalWidth/256-.001));
      ctx.clearRect(0,0,420,236);
      ctx.fillStyle='#294b371a';ctx.beginPath();ctx.ellipse(210,211,57,5,0,0,Math.PI*2);ctx.fill();
      ctx.drawImage(img,idx*256,0,256,200,82,25,256,200);
    };
    animation=requestAnimationFrame(paint);
  }
  window.addEventListener('beforeunload',e=>{if(draft||reply||document.querySelector('#pet-settings[data-editing]')){e.preventDefault();e.returnValue=''}});
  async function preview(host){
    try{
      const s=await call('read');
      if(!host.isConnected)return;
      const memory=host.closest('.partner-hub')?.querySelector('[data-hub=memory]');
      if(memory)memory.textContent='关于我的记忆'+(s.memories.length?' · '+s.memories.length:'');
      showMotion(s.config.style);
    }catch(e){if(host.isConnected)toast(e.message,true)}
  }
  return {mount,setup,chat,appearance,preview,dirty:()=>!!(draft||reply||sending||document.querySelector('#pet-settings[data-editing]')),open(){tab='聊天'}};
})();