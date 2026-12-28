/* The library works offline, even after the optional creation environment is removed. */
window.Portrait = (() => {
  const request=(op,args={})=>api('/api/portrait',{method:'POST',body:{op,...args}});
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const size=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':Math.ceil(n/1e6)+' MB';
  const btn=(op,label,primary=false,id='')=>`<button type="button" class="${primary?'primary':'outline'}-btn" data-portrait="${op}" data-id="${id}">${label}</button>`;
  const bridge=window.chrome?.webview;
  let host,last,timer,serial=0,sending=false,kind='',page='library',photo='',name='',trait='',focus='',style='仿真';
  let resolveGuard;
  const cache=new Map();
  function picture(el,id,op){
    const key=op+id;
    if(op==='preview'&&!cache.has(key)){
      for(const k of cache.keys())if(k.startsWith('preview')&&k!=='preview'+last?.active)cache.delete(k);
    }
    if(!cache.has(key))cache.set(key,request(op,{id}).then(r=>r.src).catch(()=>{cache.delete(key);return ''}));
    if(el.dataset.request===key&&el.getAttribute("src"))return;
    el.dataset.request=key;
    cache.get(key).then(src=>{if(src&&el.isConnected&&el.dataset.request===key)el.src=src});
  }
  function motion(value){
    style=value;
    const stage=document.querySelector('.float-preview-pet');
    if(!stage||!last)return;
    const id=last.active;
    stage.classList.toggle('has-portrait',!!id);
    let img=stage.querySelector('.portrait-on-stage');
    if(!id){img?.remove();return}
    if(!img){
      img=document.createElement('img');
      img.className='portrait-on-stage';img.alt='当前伙伴';stage.prepend(img);
    }
    picture(img,id,style==='照片'?'cover':'preview');
  }
  function library(s){
    return `<div class="portrait-head"><h2>我的伙伴</h2>${btn('new','＋ 创建伙伴',true)}</div>
      <div class="partner-grid">${s.items.map(item=>`<article class="partner-card ${item.id===s.active?'is-active':''}">
        <button type="button" class="partner-photo" data-portrait="inspect" data-id="${item.id}" aria-label="查看${esc(item.name)}">
          ${item.id?`<img data-cover="${item.id}" alt="">`:'<img src="/puppy-welcome.png" alt="">'}
          <strong>${esc(item.name)}</strong>
          <small>${item.id?(item.kind==='human'?'数字人':'小狗'):'内置小狗'} · ${esc(item.trait)}</small>
        </button>
        ${item.id===s.active?'<span class="partner-current">✓ 正在陪伴</span>':btn('select','换到桌面',false,item.id)}
      </article>`).join('')}</div>
      <small>点击形象查看动作。聊天、记忆和性格按伙伴分别保存。</small>
      ${s.cached&&s.supported?`<details><summary>本地模型管理</summary><p class="hint">清理后仍可切换已做好的伙伴，下次创建时需重新安装。</p>${btn('clear','清理模型和运行环境')}</details>`:''}`;
  }
  function inspect(s,item){
    const text={clips:'已保存的动作 · '+(item.gifs||[]).map(k=>poses[k]).join('、'),builtin:'好奇地歪头、追球、伸懒腰',pet:'歪头听你说话，高兴时轻轻抬头',wave:'眨眼、微笑，抬手和你打招呼',nod:'眨眼、点头，微笑回应你',legacy:'旧版头像，可重新创建半身伙伴'}[item.motion];
    return `<div class="portrait-main"><img class="partner-result" ${item.id?`data-preview="${item.id}"`:'src="/puppy-welcome.png"'} alt="">
      <div><h2>${esc(item.name)}</h2><p class="hint">${esc(item.trait)} · ${esc(text)}</p>
      <div class="portrait-actions">${s.active===item.id?btn('edit','修改名字和性格',true):btn('select','换到桌面',true,item.id)}
      ${item.gifs?.length?btn('export-gifs','导出 '+item.gifs.length+' 个 GIF',false,item.id):''}${item.extend?btn('hd-extend','管理动作',false,item.id):''}${btn('back','返回')}${item.id&&s.active!==item.id?btn('delete','删除',false,item.id):''}</div></div></div>`;
  }
  // Never infer consent from the chat approval setting. A quote authorizes one specific click.
  const poses={breath:'呼吸',blink:'眨眼',wave:'挥手',listen:'倾听',think:'思考',talk:'说话',notice:'提醒',like:'点赞',clap:'鼓掌',stretch:'伸展',yawn:'打哈欠',rest:'小憩'};
  const fresh=()=>({route:'choose',step:'connect',profiles:[],row:'',connection:null,draft:'',images:{},selected:'',candidate:'',pose:'base',refs:[],batch:[],included:new Set(),error:'',code:'',quote:null,requests:0});
  let studio=fresh();
  const actions=(...buttons)=>`<div class="portrait-actions">${buttons.join('')}</div>`;
  const steps=(n)=>`<ol class="hd-steps">${['准备环境','连接服务','确认半身','制作动作','预览保存'].map((v,i)=>`<li class="${i<n?'done':i===n?'now':''}" ${i===n?'aria-current="step"':''}>${i<n?'✓':i+1} ${v}</li>`).join('')}</ol>`;
  const issue=()=>studio.error?`<div class="hd-error" role="alert"><b>${esc(studio.error)}</b></div>`:'';
  const fields=()=>`<div class="hd-fields"><label>伙伴名字<input maxlength="24" data-name value="${esc(name)}"></label>
    <label>性格<select data-trait>${['温柔体贴','活泼好奇','调皮幽默','冷静有主见','高冷傲娇'].map(t=>`<option ${t===trait?'selected':''}>${t}</option>`).join('')}</select></label></div>`;
  const hdPhoto=(src,label)=>`<figure><img src="${src}" alt="${esc(label)}"><figcaption>${esc(label)}</figcaption></figure>`;
  function cliForm(){
    const st=studio;
    if(st.progress)return `<h2>智能助手 · CLI</h2><p class="hub-check" role="status">${esc(st.progress)}</p><progress></progress><small>完成后会显示下一步，不会自动发送照片。</small>`;
    const list=st.agents||[];
    const a=list.find(x=>x.agent===st.agent);
    const login={missing:'未安装',out:'未登录',unknown:'登录待确认',in:'已登录'};
    const ready=a?.canEdit&&a.status==='in';
    const trial=a?.attachments&&a.status==='in';
    const missing=a?.status==='missing';
    const loginNeeded=a&&!missing&&(a.status!=='in'||st.code==='auth');
    const hint=!a?'没有读到助手状态，请重新检测。':
      missing?'这台电脑缺少 '+a.agent+' 命令行工具。点击安装，完成后会自动检测并引导登录。':
      a.status==='out'?'请先登录，浏览器授权后会自动回到这里检测。':
      a.checkFailed?'检测助手功能失败。请重新检测，或检查助手是否被安全软件阻止。':
      trial?'仅使用 '+a.agent+'。先用色块检查当前账号能否按参考图出图，通过后再选照片。':
      ready?'可直接选照片，也可以先测试出图。发送照片前会请你确认。':
      loginNeeded?'暂未确认登录。可先完成浏览器授权，再重新检测。':
      '已登录，但没有检测到可用的图片输入和输出接口。请检查助手版本或主动选择其他服务。';
    const badge=x=>x.status==='missing'?'一键安装':x.checkFailed?'重新检测':x.status==='out'?'登录后继续':x.canEdit?'已检测到图片工具':x.attachments?'待测试出图':'未检测到图片接口';
    return `<h2>选择制作助手</h2>
      <p class="hint">点击卡片查看下一步。检测安装、登录和功能时不发送照片。</p>
      <div class="hub-agents">${list.map(x=>`<button type="button" data-portrait="hd-agent" data-id="${esc(x.agent)}" aria-pressed="${st.agent===x.agent}">
        <b>${esc(x.agent)}</b><small>${esc(login[x.status])}</small><span>${badge(x)}</span></button>`).join('')}</div>
      <p class="hub-check" role="status">${esc(hint)}</p>${issue()}
      ${(ready||trial)&&!loginNeeded?'<p class="hint">测试仅提交一张程序绘制的色块图，可能消耗助手额度。通过后进入下一步。</p>':''}
      ${actions(missing?btn('hd-install','一键安装 '+esc(a.agent),true):'',
        loginNeeded?btn('hd-login',dog.config?.enabled?'登录 '+esc(a.agent):'开启助理并登录 '+esc(a.agent),true):'',
        ready&&!loginNeeded?btn('hd-verify-cli','使用 '+esc(a.agent),true):'',
        (trial||ready)&&!loginNeeded?btn('hd-test-cli','测试 '+esc(a.agent)+' 出图',trial):'',
        btn('hd-rescan','重新检测'),btn('hd-api','改用图片 API'),
        st.selected?btn('hd-return','回到动作'):'',btn('hd-exit','退出制作'))}`;
  }
  function connectForm(){
    if(studio.method==='cli')return cliForm();
    const st=studio,existing=st.profiles.find(p=>p.id===st.row);
    const provider=existing?.provider||st.row;
    const custom=provider==='compatible';
    const defaults={openai:['https://api.openai.com/v1','gpt-image-1.5'],gemini:['https://generativelanguage.googleapis.com/v1beta','gemini-3.1-flash-image']};
    const [base,model]=existing?[existing.base,existing.model]:defaults[provider]||[st.base||'',st.model||''];
    const opts=[...st.profiles.map(p=>[p.id,'已有连接 · '+p.name]),['openai','连接 OpenAI'],['gemini','连接 Google Gemini'],['compatible','其他兼容图片编辑的 API']];
    return `<h2>${st.profiles.length?'选择图片服务':'连接图片服务'}</h2>
      <p class="hint">${st.profiles.length?'可以复用已保存的云端连接。验证只查询模型，不发送照片。':'没有找到已保存的云端连接。只用聊天账号无法制作图片，有 API 密钥可在这里连接。'}</p>
      <div class="hd-fields"><label>图片服务<select data-service>${opts.map(([value,label])=>`<option value="${esc(value)}" ${value===st.row?'selected':''}>${esc(label)}</option>`).join('')}</select></label>
      ${custom&&!existing?`<label>服务地址<input type="url" data-url value="${esc(base)}" placeholder="https://…/v1"></label>`:''}
      ${custom||st.advanced?`<label>图像模型<input data-model value="${esc(st.model||model)}" placeholder="${custom?'留空自动查找':'例如 gpt-image-1.5'}"></label>`:''}
      ${!existing?'<label>API 密钥<input data-api type="password" autocomplete="off" spellcheck="false" placeholder="粘贴服务商提供的密钥"></label>':''}</div>
      ${!existing?'<label class="hd-check"><input type="checkbox" data-remember>在本机加密保存此连接，方便下次使用</label>':''}
      <small>${custom&&!existing?'请使用信任的服务商地址，需支持查询模型和图片编辑。':esc(base)+' · '+esc(st.model||model||'自动查找图片模型')}${custom||st.advanced?'':btn('hd-advanced','换模型')}</small>
      ${issue()}
      ${actions(btn('hd-verify','验证连接',true),btn('hd-cli','使用智能助手'),existing?btn('hd-reauth','改用新密钥'):'',st.selected?btn('hd-return','回到动作'):'',btn('hd-exit','退出制作'))}
      <details><summary>我没有密钥，已经登录了助手怎么办？</summary><small>可切换到「使用智能助手」检测出图能力。已有 OpenAI 或 Gemini 的 API 密钥可以直接粘贴，不能用网站密码。没有密钥可选本机制作，不会产生云端费用。</small></details>`;
  }
  function cloudPage(s){
    const st=studio,choose=st.route==='choose';
    if(choose&&st.target)return `<h2>为${esc(name)}管理动作</h2><p class="hint">直接沿用已确认的标准形象和保存的动作，无需再发原照。只有你确认新增或重做时才会调用图片服务。</p>${issue()}${actions(btn('hd-load','查看已有动作',true),btn('hd-exit','返回'))}`;
    if(choose)return `${steps(1)}<div class="portrait-head"><h2>你想怎么制作？</h2><span>✓ 本机环境已就绪</span></div>
      <div class="partner-kinds">
        <button type="button" data-portrait="hd-cli"><b>智能助手 · CLI</b><small>检测安装与登录，仅通过所选助手发送参考图</small></button>
        <button type="button" data-portrait="hd-api"><b>云端 API</b><small>使用已有图片服务或填写密钥</small></button>
        <button type="button" data-portrait="hd-local"><b>只在本机制作</b><small>适合手臂完整的照片 · 无云端费用</small></button>
      </div><p class="hint">Codex 或图片 API 可尝试补画手臂。联网服务可能收费。补画结果请自行确认。</p>${issue()}${btn('back','返回')}`;
    const title=steps(st.step==='connect'||st.step==='loading'?1:st.selected?(st.step==='poses'&&Object.keys(st.images).some(k=>k in poses)?4:3):2);
    const back=btn('hd-exit','退出制作');
    const swap=btn('hd-online','切换连接');
    const explain='每个动作由所选服务生成连续画面。本机只检查、去绿底、封装 GIF 和桌面动画。请预览脸和双手，再保存满意的动作。';
    const start=btn('hd-finish','保存 '+st.included.size+' 个 GIF',true);
    const refs=st.refs.map((src,i)=>`<div class="hd-ref">${hdPhoto(src,(st.video?'关键帧 ':'参考照 ')+(i+1))}${st.step==='consent'?'':(st.step==='photo'?btn('hd-primary','设为主图',false,String(i)):'')+btn('hd-remove-ref','移除',false,String(i))}</div>`).join('');
    const videoNote=st.video?'<small>视频已在本机抽帧。只发送这里展示的画面，不发送原视频和声音。</small>':'';
    const clear=refs?btn('hd-clear-refs','移除全部参考图'):'';
    const importer=`<input type="file" hidden data-import accept="image/jpeg,image/png,image/webp,image/gif">`;
    if(st.step==='loading')return title+'<p role="status">正在检查可用连接，照片不会发送…</p><progress></progress>';
    if(st.step==='connect')return title+connectForm();
    const conn=st.connection?`<small>本次仅使用 ${esc(st.connection.model)}。不会自动换用其他服务。</small>`:'<small>尚未选择图片服务。导入已有动图无需联网。</small>';
    if(st.step==='photo')return title+`<h2>选择同一个人的照片或一段视频</h2>${conn}
      <p class="hint">第一张用于确定相貌，其余辅助还原。请选正面清晰的单人照，手臂缺失的部分可能与本人不同。</p>
      <input type="file" multiple hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime">
      ${photo?`<div class="hd-review hd-materials">${hdPhoto(photo,'主图') }${refs}</div>${videoNote}${clear}`:''}
      <small>1～10 张照片（每张不超过 12 MB），或一段 5～30 秒视频。视频会提取 8 帧。下一步核对后才会发送。</small>
      ${issue()}${actions(photo?btn('hd-quote','补全半身，核对用量',true):'',photo?btn('hd-as-base','双手已完整，直接做动作'):'',btn('pick',photo?'重新选择':'选择照片或视频',!photo),swap,back)}`;
    if(st.step==='consent'){
      const q=st.quote;
      return title+`<h2>${q.count>1?'一次制作 '+q.count+' 个动作':'确认制作一张'+esc(q.label)+'图'}</h2>
        <div class="hd-review hd-materials">${hdPhoto(st.pose==='base'?photo:st.images[st.selected],q.reference)}${refs}</div>${videoNote}
        <div><div><b>${esc(q.label)} · 每次发 ${1+st.refs.length} 张图和姿势说明</b><p class="hint hd-break">${esc(q.base)}<br>${esc(q.model)} · 最多 ${q.count} 次${st.connection?.provider==='cli'?'助手任务':'请求'} · 只接收图片数据，文字回复无法用于制作</p>
        <small>会移除原图元数据，不附带工作资料。${st.connection?.provider==='cli'?'助手会联网，可能消耗多次模型调用，生成图可能留在助手本地缓存。':'图片由该服务处理，保留规则以其政策为准。'}</small></div></div>
        <div class="hd-cost">本次可能收费，具体金额由服务商结算。已尝试 ${st.requests} 次。${q.count>1?"按顺序处理，服务报错会停止。":""}${st.connection?.provider==='cli'&&st.agent==='Qoder'?'Qoder 首次未返回合格素材就会停止。':''}不会自动重试。</div>
        <label class="hd-check"><input type="checkbox" data-consent>我有权使用以上图片，同意本次发送和可能产生的费用</label>
        ${issue()}${actions(btn('hd-send',q.count>1?'确认并批量生成':'确认发送并生成 1 张',true).replace('<button ','<button disabled '),btn('hd-return','返回'),swap)}`;
    }
    const candidates=Object.keys(st.images).filter(k=>k.startsWith('base'));
    if(st.step==='failure'){

      const failed=st.pose==='batch'?(st.failedPose in poses?st.failedPose:''):st.pose;
      return title+`<h2>${st.failureTitle||'这一步没有完成'}</h2>${issue()}
        <small>${st.selected?'标准形象和已完成的动作都已保留。':candidates.length?'已保留之前生成的候选。':'原照片仍在本机，不用重新选择。'}</small>
        ${conn}
        ${st.agent==='Codex'&&st.connection?.provider==='cli'?'<small>可在用户文件夹的 .codex / generated_images 查看结果。导入前请核对时间和人物。</small>':''}
        ${importer}${actions(st.code==='auth'?btn('hd-online','重新连接',true):st.code==='photo'&&!st.selected?btn('hd-repick','重新选照片',true):st.selected?btn('hd-return','返回动作列表',true):btn('hd-return','返回参考素材',true),
        failed?btn('hd-import',failed==='base'?'导入标准形象':'导入「'+poses[failed]+'」动图',false,failed):'',
        !st.selected&&candidates.length?btn('hd-return','使用已有素材'):'',swap,back)}`;
    }
    if(!st.selected){
      const current=st.candidate||candidates[0];
      return title+`<h2>这张半身照像你吗？</h2><p class="hint">已检查人脸与手部位置。请再看看五官、手指和衣袖是否自然。</p>
        <div class="hd-review">${hdPhoto(photo,'原图')}${hdPhoto(st.images[current],st.ownBase?'已检查双手':'标准形象')}</div>
        ${candidates.length>1?actions(...candidates.map((k,i)=>btn('hd-candidate','方案 '+(i+1),current===k,k))):''}${issue()}
        ${actions(btn('hd-accept','用这张',true),candidates.length<3?btn('hd-quote','再做一张（可能收费）'):'',btn('hd-repick','换照片'),back)}`;
    }
    return title+`<h2>制作桌面动作</h2>
      <p class="hint">${explain}</p>${conn}
      <div class="hd-review">${hdPhoto(st.images[st.selected],'标准形象')}<div>${st.target?`<b>${esc(name)}</b><small>名字、性格和聊天记忆保持不变。</small>`:fields()}
        ${issue()}${actions(Object.keys(poses).some(k=>st.images[k])?start:'',st.connection?swap:btn('hd-cli','选择制作助手'),back)}</div></div>
      ${st.summary?`<p role="status">${esc(st.summary)}</p>`:''}
      <details class="hd-batch" ${st.summary&&!st.batch.length?'':'open'}>
        <summary>批量生成 GIF · 勾选需要的动作</summary>
        <div class="portrait-actions">${Object.entries(poses).map(([k,v])=>`<label class="hd-check"><input type="checkbox" data-batch="${k}" ${st.batch.includes(k)?'checked':''}>${v}${st.images[k]?'（重做）':''}</label>`).join('')}</div>
        <input type="file" hidden multiple data-refs accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime">
        ${refs?`<div class="hd-review hd-materials">${refs}</div>${videoNote}`:''}
        ${actions(btn('hd-batch','批量生成所选动作',true),btn('hd-refs',refs?'更换参考素材':'添加照片或视频'),clear)}
        <small>每次请求都会带上标准形象和这里的参考图。可选最多 10 张照片或一段短视频。下一步核对用量。</small>
      </details>${importer}
      ${st.newPose?`<small role="status">「${poses[st.newPose]}」已生成。请查看下方效果，取消勾选不满意的动作。</small>`:''}<div class="hd-poses">${Object.entries(poses).map(([key,label])=>st.images[key]?
        `<div>${hdPhoto(st.images[key],label)}<label class="hd-check"><input type="checkbox" data-include="${key}" ${st.included.has(key)?'checked':''}>使用</label>${btn('hd-add','重做',false,key)}${btn('hd-import','导入',false,key)}</div>`:
        `<div>${btn('hd-add','＋ '+label,false,key)}${btn('hd-import','导入',false,key)}</div>`).join('')}</div>
      <small>可单独导入透明 GIF、动态 WebP 或绿底 3×3 连续动作图。取消勾选不满意的动作。</small>
      <small>临时预览在退出时清除。制作完成后，标准形象、选中的动作和成品将保存在本机，以后可点「管理动作」。</small>`;
  }

  async function forgetStudio(){
    if(studio.draft)await request('cloud-discard',{draft:studio.draft});
    studio=fresh();
  }
  async function handleStudio(op,id){
    const st=studio;
    const oldError=st.error;
    st.error='';
    const show=()=>{draw(last);revealStep()};
    const preview=()=>st.selected?'poses':Object.keys(st.images).length?'review':'photo';
    try{
      if(op==='hd-batch'){await handleStudio('hd-add','batch');return}
      if(op==='hd-extend'){
        if(PetCompanion.dirty()){toast('请先保存伙伴设置或处理未发送的回复。',true);return}
        const item=last.items.find(i=>i.id===id);
        kind='human';name=item.name;trait=item.trait;page='wizard';st.target=id;
        draw(await request('check',{kind}));return;
      }else if(op==='hd-load'){
        const existing=await request('cloud-existing',{id:st.target});
        st.draft=existing.draft;st.legacy=existing.legacy;
        if(st.legacy)st.error='这是旧版伙伴。将沿用标准形象，保存时会替换原有动作。请先导出需要保留的旧 GIF。';
        const r=await request('cloud-review',{draft:st.draft});
        st.images=r.images;st.selected=r.selected;
        st.included=new Set(Object.keys(st.images).filter(k=>k in poses));
        st.batch=Object.keys(poses).filter(k=>!st.images[k]);
        st.route='cloud';st.step='poses';
      }else if(op==='hd-exit'||op==='hd-repick'||op==='hd-local'){
        if(Object.keys(st.images).length&&(!st.target||st.requests||st.changed)&&!await v2Confirm('离开后会清除本次未保存的云端素材。确定继续？')){st.error=oldError;return}
        await forgetStudio();
        if(op==='hd-local'){studio.route='local';if(st.selected)photo=st.images[st.selected]||photo}
        else if(op==='hd-repick'){studio.route='cloud';studio.connection=st.connection;studio.agent=st.agent;studio.method=st.method;studio.step='photo';photo=''}
        else{reset()}
      }else if(['hd-online','hd-cli','hd-api','hd-rescan','hd-login','hd-install'].includes(op)){
        st.quote=null;st.code='';
        const imageMode=dog.config?.image_mode||'auto';
        const pref=imageMode==='auto'&&dog.config?.mode==='cli'?dog.config.daily_agent:imageMode;
        const apiMode=op==='hd-api'||(op==='hd-online'&&(st.method?st.method==='api':pref==='api'));
        st.connection=null;st.route='cloud';st.step='connect';st.method=apiMode?'api':'cli';
        if(apiMode){
          st.step='loading';show();
          const result=await request('cloud-list');
          st.profiles=result.profiles;st.row=st.profiles[0]?.id||'openai';
          st.model='';st.base='';st.advanced=false;st.step='connect';
        }else{
          let timer;
          try{
            if(op==='hd-install'||op==='hd-login'){
              const install=op==='hd-install';
              st.progress=install?'正在安装 '+st.agent+'，请稍候…':'正在登录 '+st.agent+'，请在浏览器中授权后回到这里。';
              show();
              if(install)timer=setInterval(async()=>{
                try{
                  const p=await dogPost('setup',{agent:st.agent,step:'progress'});
                  const label=host?.querySelector('.hub-check');
                  if(timer&&label&&p.stage==='download')label.textContent='已下载 '+p.mb+' MB'+(p.total?' / '+p.total+' MB':'');
                }catch{}
              },1200);
              if(!install&&!dog.config.enabled)dog.config=await dogPost('settings',{enabled:true});
              await dogPost('setup',{agent:st.agent,step:install?'install':'login'});
              clearInterval(timer);timer=null;
            }
            st.progress='正在检查助手安装、登录和图片工具，不发送照片…';show();
            const r=await request('cloud-agents');
            st.agents=r.agents;
            for(const x of r.agents)AgentSetup.observed(x.agent,x.status);
            const candidate=r.agents.find(x=>x.canEdit&&x.status==='in')||r.agents.find(x=>x.canEdit);
            st.agent=st.agent||r.agents.find(x=>x.agent===pref)?.agent||candidate?.agent||'Codex';
            st.progress='';
            if(op==='hd-login'&&r.agents.find(x=>x.agent===st.agent)?.status!=='in')st.error='还未确认登录。请完成授权，再点「重新检测」。';
          }finally{clearInterval(timer);st.progress=''}
        }
      }else if(op==='hd-agent'){
        st.agent=id;st.code='';st.connection=null;st.quote=null;
      }else if(op==='hd-as-base'){
        if(!st.draft)st.draft=(await request('cloud-start',{photo:photo.split(',')[1]})).draft;
        st.importPose='base';st.ownBase=true;
        await handleStudio('hd-import-file',photo.split(',')[1]);return;
      }else if(op==='hd-verify-cli'||op==='hd-test-cli'){
        st.progress='正在复核 '+st.agent+' 登录和图片工具…';show();
        let r=await request('cloud-connect',{provider:'cli',agent:st.agent});
        if(r.ok&&op==='hd-test-cli'){
          st.progress='正在用 '+st.agent+' 编辑测试色块，等待图片并检查结果。可能需要几分钟…';show();
          r=await request('cloud-test-image',{connection:r.connection});
          if(r.ok)toast(st.agent+' 出图测试通过');
        }
        st.progress='';
        if(!r.ok){st.error=(op==='hd-test-cli'?'测试未通过。':'')+r.message;st.code=r.code}
        else{
          st.connection=r;st.step=preview();st.code='';
          if(st.resumePose){const pose=st.resumePose;st.resumePose='';await handleStudio('hd-add',pose);return}
        }
      }else if(op==='hd-reauth'){
        const p=st.profiles.find(p=>p.id===st.row);
        st.row=p.provider;st.base=p.base;st.model=p.model;st.advanced=true;
      }else if(op==='hd-advanced'){
        const key=host.querySelector('[data-api]')?.value;
        const remember=host.querySelector('[data-remember]')?.checked;
        st.advanced=true;show();
        if(key)host.querySelector('[data-api]').value=key;
        if(remember)host.querySelector('[data-remember]').checked=true;
        host.querySelector('[data-model]')?.focus();
        return;
      }else if(op==='hd-verify'){
        const input=sel=>host.querySelector(sel);
        const saved=st.profiles.find(p=>p.id===st.row);
        st.base=input('[data-url]')?.value.trim()||'';
        st.model=input('[data-model]')?.value.trim()??st.model??'';
        const key=input('[data-api]')?.value.trim()||'';
        if(!saved&&!key){st.error='还缺 API 密钥。请粘贴密钥，或点「使用智能助手」。';show();return}
        const remember=!!input('[data-remember]')?.checked;
        st.step='loading';show();
        const r=await request('cloud-connect',{profile:saved?.id,provider:saved?.provider||st.row,base:st.base,model:st.model,key,remember});
        if(!r.ok){st.step='connect';st.error='验证连接失败。'+r.message;if(r.code==='model')st.advanced=true}
        else{st.connection=r;st.step=preview();
          if(st.resumePose){const pose=st.resumePose;st.resumePose='';await handleStudio('hd-add',pose);return}
        }
      }else if(op==='hd-return'){st.step=preview();st.quote=null;st.resumePose='';st.error=''}
      else if(op==='hd-candidate'){st.candidate=id}
      else if(op==='hd-accept'){
        await request('cloud-select',{draft:st.draft,chosen:st.candidate});
        st.selected=st.candidate;st.step='poses';if(!st.ownBase&&photo&&st.connection?.provider!=='compatible')st.refs.unshift(photo);st.batch=Object.keys(poses);
      }else if(op==='hd-primary'){
        if(st.draft){await request('cloud-discard',{draft:st.draft});st.draft='';st.quote=null}
        [photo,st.refs[Number(id)]]=[st.refs[Number(id)],photo];
      }else if(op==='hd-remove-ref'){st.refs.splice(Number(id),1);
      }else if(op==='hd-clear-refs'){st.refs=[];
      }else if(op==='hd-refs'||op==='hd-import'){
        st.importPose=id;
        host.querySelector(op==='hd-refs'?'[data-refs]':'[data-import]').click();return;
      }else if(op==='hd-import-file'){
        st.pose=st.importPose;st.importing=true;st.waiting=true;st.step='pending';
        draw(await request('cloud-import',{draft:st.draft,pose:st.pose,photo:id}));return;
      }else if(op==='hd-add'||op==='hd-quote'){
        if(id==='batch'&&!st.batch.length){st.error='请先勾选要生成的动作。';show();return}
        if(!st.connection){st.resumePose=id;await handleStudio('hd-online');return}
        st.pose=op==='hd-add'?id:st.selected?st.pose:'base';if(st.pose==='base')st.ownBase=false;
        if(!st.draft)st.draft=(await request('cloud-start',{photo:photo.split(',')[1]})).draft;
        st.quote=await request('cloud-quote',{draft:st.draft,pose:st.pose,poses:st.batch,refs:st.refs.map(x=>x.split(',')[1]),connection:st.connection.connection});
        st.step='consent';
      }else if(op==='hd-send'){
        if(!host.querySelector('[data-consent]')?.checked||!st.quote)return;
        const ticket=st.quote.ticket;
        st.quote=null;st.waiting=true;st.step='pending';
        draw(await request('cloud-generate',{ticket,draft:st.draft,consent:true}));return;
      }else if(op==='hd-finish'){
        if(!st.included.size){st.error='请先勾选至少一个要使用的动作。';show();return}
        if(st.target&&!await v2Confirm('保存后，只有勾选的动作会保留，原有动作将被替换。确定更新？'))return;
        st.finishing=true;
        draw(await request('create',{draft:st.draft,replace:st.target,poses:[...st.included],name,trait}));return;
      }
    }catch(e){
      st.finishing=false;st.progress='';
      if(st.importing){st.importing=false;st.waiting=false;st.step=preview();}
      const label={'hd-install':'安装未完成。','hd-login':'登录未完成。','hd-rescan':'检测未完成。','hd-test-cli':'出图测试未完成。','hd-verify-cli':'验证未完成。'}[op]||'';
      st.error=label+(e.message||'没有收到回复，请检查本机连接。');
      if(st.step==='loading')st.step='connect';
      if(st.step==='pending'){
        st.step='failure';st.code='network';st.failureTitle='未收到提交结果';
        st.error+=' 已发送的请求可能计费，请先查看状态。';
        await refresh();return;
      }
      if(st.error.includes('连接验证已过期')){st.step='failure';st.code='auth';st.failureTitle='连接过期'}
      if(st.error.includes('预览已过期')){
        st.draft='';st.images={};st.selected='';st.candidate='';st.included.clear();st.step='photo';
        if(st.target){st.route='choose';st.error='临时预览已过期，请重新载入已有动作。保存过的动作都还在。'}
      }
    }
    show();
  }
  async function studioResult(s){
    const st=studio;
    if(s.busy||st.route!=='cloud')return;
    if(st.finishing){
      st.finishing=false;
      if(s.phase==='complete'){studio=fresh();cache.clear();return}
      st.step='poses';st.error=s.message+' 标准形象和动作仍在，可检查后重新保存。';return;
    }
    if(!st.waiting)return;
    st.importing=false;
    st.requests+=s.attempted||0;
    if(s.phase==='review'){
      const r=await request('cloud-review',{draft:st.draft});
      st.images=r.images;st.selected=r.selected;st.changed=true;
      if(st.selected){
        st.step='poses';st.summary='';st.newPose='';st.code=s.code||'';
        st.batch=st.batch.filter(k=>!s.completed.includes(k));
        if(st.pose==='batch'){
          for(const k of s.completed)st.included.add(k);
          st.summary='已生成 '+s.completed.map(k=>poses[k]).join('、')+'。请检查效果，保存时只应用勾选的 GIF。';
          if(s.issues.length)st.error=s.issues.join(' / ')+'。成功的动作已保留。可单独导入动作，或只补做未完成项。已发送的请求可能计费。';
        }else{st.included.add(s.candidate);st.newPose=s.candidate}
      }
      else{st.candidate=s.candidate;st.step='review'}
    }else{
      st.failedPose=s.pose;st.step='failure';st.code=s.code;st.error=s.message||'请核对服务商的请求记录。';
      st.failureTitle=s.phase==='stopped'?'已停止':s.code==='photo'?'检查原图未通过':(st.selected?'制作动作':'确认半身')+'未完成';
    }
    st.waiting=false;
  }

  function wizard(s){
    if(!s.supported)return `<p>创建伙伴需要 Windows 64 位桌面版。</p>${btn('back','返回')}`;
    if(!kind)return `<div class="portrait-head"><h2>想让谁陪你工作？</h2>${btn('back','返回')}</div>
      <div class="partner-kinds">
        <button type="button" data-portrait="human"><b>创建数字人</b><small>多张照片或一段视频，可批量制作动作 GIF</small></button>
        <button type="button" data-portrait="dog"><b>创建我的小狗</b><small>一只小狗的全身照，前爪清晰</small></button>
      </div><small>自动检查这台电脑。只有你点击安装，才会下载所需模型。</small>`;
    const dog=kind==='dog';
    const title=dog?'我的小狗':'数字人';
    const hint=dog?'请用单只小狗的全身照，头部、身体和前爪都要看得清。':'请用一张正面半身照，露出双肩和手。想要挥手效果，可以举起一只手拍照。';
    const msg=s.message&&s.kind===kind?`<p role="status" class="portrait-result ${s.phase==='error'?'is-error':''}">${esc(s.message)}</p>`:'';
    if(s.busy&&s.action==='cloud')return `${steps(studio.selected?3:2)}<h2>${studio.importing?'本机检查导入图片':s.phase==='quality'?'检查生成结果':s.phase==='upload'?'云端制作中':'检查原图'}</h2>${s.planned>1?`<b>第 ${s.position} / ${s.planned} 个 · ${poses[s.pose]}</b><small>已通过 ${s.completed.map(k=>poses[k]).join('、')||'0 个'}　${esc(s.issues.join(' / '))}</small>`:''}${msg}<div class="portrait-meter"><progress></progress>${btn('cancel','停止')}</div><small>可以离开设置页。已发送的请求即使停止也可能计费，不会自动重发。</small>`;
    if(s.busy)return `${!dog&&studio.route!=='local'?steps(s.action==='create'?4:0):''}<h2>${s.action==='create'?'正在制作伙伴':s.action==='check'?'检查本机环境':'准备本机模型'}</h2>
      ${msg}<div class="portrait-meter"><progress ${s.total>0&&s.phase!=='start'?`value="${s.done}" max="${s.total}"`:''}></progress>
      ${s.total>0&&s.phase!=='start'?Math.floor(100*s.done/s.total)+'%':''} ${btn('cancel','停止')}</div>
      <small>可以先去工作，回到这里查看进度。</small>`;
    if(!s.ready)return `${dog?'':steps(0)}<div class="portrait-head"><h2>准备${title}</h2>${btn('back','返回')}</div>
      <p class="hint">制作动作需要本机模型和运行环境。安装后会自动检查，不用手动配置。安装不会发送照片。</p>
      <small>${s.remaining?'还需下载约 '+size(s.remaining)+' · ':''}请预留 ${size(s.space)} 空间</small>
      ${msg}<div class="portrait-actions">${btn('download',s.phase==='error'?'重新安装':s.phase==='stopped'?'继续安装':'一键安装',true)}</div>`;
    if(!dog&&studio.route!=='local')return cloudPage(s);
    return `<div class="portrait-head"><h2>创建${title}</h2><span>✓ 本机环境已就绪</span></div>
      <p class="hint">${hint}</p><small>请使用获授权的照片，原图不会上传至云端。支持 JPG、PNG、WebP，最大 12 MB。</small>
      <input type="file" hidden accept="image/jpeg,image/png,image/webp">
      ${photo?`<div class="portrait-main"><img class="portrait-original" src="${photo}" alt="原图">
        <label>名字<input type="text" maxlength="24" data-name value="${esc(name)}"></label>
        <label>性格<select data-trait>${['温柔体贴','活泼好奇','调皮幽默','冷静有主见','高冷傲娇'].map(t=>`<option ${t===trait?'selected':''}>${t}</option>`).join('')}</select></label></div>`:''}
      ${s.phase==='error'||s.phase==='stopped'?msg:''}
      <div class="portrait-actions">${photo?btn('create','生成'+title,true):''}${btn('pick',photo?'换一张照片':'选择照片',!photo)}${dog?'':btn('hd-cli','改用智能助手')+btn('hd-api','改用云端 API')}${btn('back','返回')}</div>`;
  }
  function revealStep(){
    if(!host?.isConnected)return;
    const top=host.getBoundingClientRect().top;
    if(top<42||top>innerHeight*.28)host.scrollIntoView({block:'start',behavior:'instant'});
  }
  function guide(s){
    const st=studio, dogPhoto=kind==='dog', ref=st.images[st.selected]||photo;
    const visual=ref?`<img src="${ref}" alt="本次参考图">`:dogPhoto||!kind?
      '<img src="/puppy-welcome.png" alt="小狗示意">':
      `<svg viewBox="0 0 280 178" fill="none" aria-label="单人正面照构图示意" role="img">
        <rect x="34" y="9" width="212" height="160" rx="17" fill="currentColor" opacity=".04"/>
        <path d="M34 44V24Q34 9 49 9H72 M208 9H231Q246 9 246 24V44 M246 134V154Q246 169 231 169H208 M72 169H49Q34 169 34 154V134" stroke="currentColor" stroke-width="2.6"/>
        <path d="M61 166L67 141Q71 119 99 112L121 104L124 86H156L159 104L181 112Q209 119 213 141L219 166" fill="currentColor" opacity=".15"/>
        <path d="M110 62C110 32 122 25 140 25C158 25 170 32 170 62Q167 97 140 98Q113 97 110 62" fill="currentColor" opacity=".26"/>
        <path d="M110 59Q105 24 138 23Q176 21 170 58Q154 55 144 40Q130 55 110 59" fill="currentColor" opacity=".62"/>
        <path d="M126 65h3m22 0h3m-20 15q6 5 12 0m-30 27q24 22 48 0" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      </svg>`;
    const [title,note]=!kind?['从一张照片开始','已有伙伴会保留。新伙伴可以单独设置名字、性格和记忆。']:
      dogPhoto?['小狗全身照','选一只小狗单独入镜的照片，头部、身体和前爪都要清楚。']:
      !s.ready?['只需安装一次','模型保存在这台电脑上。以后创建其他数字人也能使用。']:
      st.selected?['已确认的标准形象','每次请求都会发送这张形象和已选参考图。未勾选的动作不会加入动画。']:
      st.route==='local'?['本机制作','请选能看清双肩和手的正面半身照，照片不会上传。']:
      ref?['本次参考图','请核对人物和背景。云端补画的衣服、手臂和手指可能与本人不同。']:
      ['准备一张正面照','选择光线充足、脸和衣领清楚的单人照。手没有拍全时，选择智能助手或图片 API 补画。'];
    return `<aside class="hub-guide"><div>${visual}</div><h3>${title}</h3><p>${note}</p></aside>`;
  }
  function draw(s){
    const transition=!!last?.busy!==!!s.busy;
    last=s;
    const active=s.items.find(i=>i.id===s.active);
    PetCompanion.appearance(s.active,active?.kind||'dog');
    clearTimeout(timer);
    if(s.busy){page='wizard';kind=s.kind;timer=setTimeout(refresh,850)}
    else if(page==='wizard'&&kind&&s.phase==='complete'&&s.created&&s.items.some(i=>i.id===s.created)){
      focus=s.created;page='inspect';photo='';bridge?.postMessage('floating-sync');
    }
    if(!host?.isConnected){if(document.querySelector('.hub-desktop'))motion(style);return}
    host.classList.toggle('is-making',page==='wizard');
    const hub=host.closest('.partner-hub');
    if(hub){
      hub.classList.toggle('is-creating',page==='wizard');
      hub.classList.toggle('is-inspecting',page==='inspect');
      const identity=hub.querySelector('#hub-identity'),status=hub.querySelector('#hub-status');
      identity.innerHTML=`<h2>${esc(active?.name)}</h2><p>${esc(active?.trait)} · ${s.active?active?.kind==='human'?'数字人':'小狗':'内置小狗'}</p>`;
      const model=dog.chat_connection;
      status.innerHTML=`<h3>当前状态</h3>${[
        ['桌面陪伴',state.data?.floating_widget?.enabled?'悬浮窗已开启':'悬浮窗已关闭','desktop'],
        ['默认模型',dog.config?.enabled?(model?.label||'选择连接'):'未启用','models'],
        ['数字人环境',s.ready&&kind!=='dog'?'已就绪':s.cached?'创建时检查':'按需安装','partners']
      ].map(([key,value,id])=>`<button type="button" data-hub="${id}"><span>${key}</span><b>${esc(value)}</b></button>`).join('')}`;
    }
    const item=s.items.find(i=>i.id===focus);
    host.innerHTML=page==='wizard'?`<div class="hub-step">${wizard(s)}</div>${guide(s)}`:page==='inspect'&&item?inspect(s,item):library(s);
    host.querySelectorAll('[data-cover]').forEach(img=>picture(img,img.dataset.cover,'cover'));
    const img=host.querySelector('[data-preview]');
    if(img)picture(img,img.dataset.preview,'preview');
    const stage=document.querySelector('.float-preview-stage');
    if(stage)stage.hidden=page!=='library';
    if(page==='wizard'&&kind==='human'){
      const imageMode=dog.config?.image_mode||'auto';
        const pref=imageMode==='auto'&&dog.config?.mode==='cli'?dog.config.daily_agent:imageMode;
      const choice=host.querySelector('[data-portrait="'+(pref==='api'?'hd-api':pref==='local'?'hd-local':'hd-cli')+'"]');
      if(choice?.closest('.partner-kinds'))choice.dataset.recommended=pref==='auto'?'优先检测':'偏好';
    }
    if(page==='library')motion(style);
    else if(transition)revealStep();
  }
  async function refresh(){
    const n=++serial;
    try{
      const s=await request('status',{kind:kind||'human'});
      if(n===serial)await studioResult(s);
      if(n===serial)draw(s);
    }catch(e){
      if(host?.isConnected)host.innerHTML=`<p class="hd-error" role="alert">读取进度失败。${esc(e.message)} 不会重复提交。</p>${btn('refresh','重新查看进度')}`;
    }
  }
  async function safeToSwitch(){
    if(PetCompanion.dirty()||photo||studio.draft||last?.busy)return false;
    if(!bridge||!window.WorkNotesDesktop)return true;
    return new Promise(resolve=>{
      const timeout=setTimeout(()=>resolve(false),4000);
      resolveGuard=ok=>{clearTimeout(timeout);resolve(ok)};
      bridge.postMessage('partner-check');
    });
  }
  function snapshot(source,w,h,edge){
    if(!w||!h||w*h>32000000)throw new Error('画面尺寸过大或无法读取，请选择较小的素材。');
    const scale=Math.min(1,edge/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.92);
  }
  async function videoFrames(file,refs){
    if(file.size>150*1024**2)throw new Error('视频超过 150 MB，请先剪短。');
    const video=document.createElement('video'),url=URL.createObjectURL(file);
    video.muted=true;video.preload='auto';
    function wait(event){
      return new Promise((resolve,reject)=>{
        const done=ok=>{
          clearTimeout(timer);video.removeEventListener(event,success);video.removeEventListener('error',fail);
          ok?resolve():reject(new Error('视频解码失败，请换用 MP4（H.264）或 WebM。'));
        };
        const fail=()=>done(false),success=()=>done(true),timer=setTimeout(fail,12000);
        video.addEventListener(event,success);video.addEventListener('error',fail);
      });
    }
    try{
      const ready=wait('loadedmetadata');video.src=url;await ready;
      if(!Number.isFinite(video.duration)||video.duration<4.95||video.duration>30.05)throw new Error('请选一段 5～30 秒的清晰单人视频。');
      const urls=[];
      for(let i=0;i<8;i++){
        const seek=wait('seeked');video.currentTime=video.duration*(i+.5)/8;await seek;
        urls.push(snapshot(video,video.videoWidth,video.videoHeight,refs||i?720:1600));
      }
      return urls;
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url)}
  }

  function reset(){studio=fresh();kind='';page='library';photo='';focus=''}
  async function action(op,id){
    if(sending||last?.busy&&!['cancel','refresh'].includes(op))return;
    sending=true;
    ++serial;
    clearTimeout(timer);
    try{
      if(op==='refresh'){await refresh();return}
      if(op.startsWith('hd-')){await handleStudio(op,id);return}
      if(op==='export-gifs'){
        const r=await request('gifs',{id});
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.content),c=>c.charCodeAt(0))],{type:'application/zip'}));
        a.download='桌面伙伴动作-'+Date.now()+'.zip';a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);return;
      }
      if(op==='pick'){host.querySelector('input[type=file]').click();return}
      if(op==='back'){if(studio.draft)await forgetStudio();reset();draw(last);PetCompanion.preview(host);return}
      if(op==='inspect'){focus=id;page='inspect';draw(last);return}
      if(op==='edit'&&PetCompanion.dirty()){toast('请先保存设置或处理未发送的回复。',true);return}
      if(op==='edit'){reset();await PartnerHub.go('personality');return}
      if(op==='new'){reset();page='wizard';draw(last);revealStep();return}
      if(op==='human'||op==='dog'){
        kind=op;trait=kind==='human'?'温柔体贴':'活泼好奇';name=kind==='human'?'小安':'小伙伴';op='check';
      }
      if(op==='delete'&&!await v2Confirm('删除这个伙伴及其私人聊天和记忆？其他伙伴和工作记录会保留。'))return;
      if(op==='clear'&&!await v2Confirm('清理本机的全部伙伴模型和运行环境？已生成的形象可以继续使用。'))return;
      if(op==='select'&&!await safeToSwitch()){
        toast('请先完成当前制作、保存设置或处理未发送的回复。',true);
        return;
      }
      const s=await request(op,{id,kind:kind||'human',...(op==='create'?{name,trait,photo:photo.split(',')[1]}:{})});
      if(op==='select'||op==='delete'||op==='clear'){
        reset();
        cache.clear();
        if(op==='clear')toast(s.message);
        else bridge?.postMessage('floating-sync');
      }
      draw(s);
      if(op==='check')revealStep();
      if(op==='select'){
        await PetCompanion.preview(host);
        toast('已切换到'+s.items.find(i=>i.id===id).name);
      }
    }catch(e){toast(e.message,true);await refresh()}
    finally{sending=false}
  }
  function mount(el){
    host=el;
    if(!el)return;
    el.onclick=e=>{
      const b=e.target.closest('[data-portrait]');
      if(b)action(b.dataset.portrait,b.dataset.id||'');
    };
    el.oninput=e=>{
      if(e.target.matches('[data-name]'))name=e.target.value;
      if(e.target.matches('[data-trait]'))trait=e.target.value;
    };
    el.onchange=async e=>{
      if(e.target.matches('[data-batch]')){
        studio.batch=[...el.querySelectorAll('[data-batch]:checked')].map(t=>t.dataset.batch);return
      }
      if(e.target.matches('[data-service]')){
        studio.row=e.target.value;studio.error='';studio.base='';studio.model='';studio.advanced=false;draw(last);return;
      }
      if(e.target.matches('[data-include]')){
        const key=e.target.dataset.include;
        if(e.target.checked)studio.included.add(key);else studio.included.delete(key);
        if(studio.newPose===key){
          studio.newPose='';
          el.querySelector('small[role="status"]')?.remove();
        }
        const saveButton=el.querySelector('[data-portrait="hd-finish"]');
        if(saveButton)saveButton.textContent='保存 '+studio.included.size+' 个 GIF';
        if(e.target.checked){
          const start=el.querySelector('[data-portrait="hd-finish"]');
          if(start?.getBoundingClientRect().top<44)revealStep();
        }
        return;
      }
      if(e.target.matches('[data-consent]')){
        el.querySelector('[data-portrait="hd-send"]').disabled=!e.target.checked;return;
      }
      const files=Array.from(e.target.files||[]);
      if(!files.length)return;
      const refs=e.target.hasAttribute('data-refs'),imp=e.target.hasAttribute('data-import');
      e.target.value='';
      const batch=!imp&&studio.route==='cloud';
      const video=files.some(f=>f.type.startsWith('video/'));
      if(video&&(!batch||files.length!==1)){toast('请选择一段视频，或一次选择多张照片。',true);return}
      if(files.length>(batch?10:1)){toast('一次最多选择 10 张照片。',true);return}
      if(!video&&files.some(f=>f.size>12*1024**2||!['image/jpeg','image/png','image/webp',...(imp?['image/gif']:[])].includes(f.type))){
        toast('请选 12 MB 以内的图片。',true);return;
      }
      const n=++serial;
      const note=document.createElement('p');note.setAttribute('role','status');
      note.textContent=video?'正在本机提取 8 张关键帧…':'正在本机读取素材…';el.querySelector('.hub-step')?.prepend(note);
      try{
        const urls=video?await videoFrames(files[0],refs):[];
        if(!video)for(const file of files){
          if(batch){
            const source=await createImageBitmap(file);
            try{urls.push(snapshot(source,source.width,source.height,refs||urls.length?720:1600))}
            finally{source.close()}
          }else urls.push(await new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);
          }));
        }
        if(host!==el||n!==serial)return;
        if(imp){await action('hd-import-file',urls[0].split(',')[1]);return}
        if(!refs){
          if(studio.draft){const old=studio.draft;studio.draft='';request('cloud-discard',{draft:old}).catch(()=>{})}
          photo=urls.shift();
        }
        studio.video=video;studio.refs=urls;studio.error='';draw({...last,phase:'idle'});revealStep()
      }catch(e){if(host===el&&n===serial)toast(e?.name==='Error'?e.message:'素材无法读取，请换一份清晰的照片或视频。',true)}finally{note.remove()}
    };
    refresh();
  }
  bridge?.addEventListener('message',e=>{
    if(e.data?.type==='partner-check')resolveGuard?.(e.data.allowed);
    if(e.data?.type==='partner-select')action('select',e.data.id);
  });
  refresh();
  return {mount,motion,refresh,creating:()=>page==='wizard'};
})();
