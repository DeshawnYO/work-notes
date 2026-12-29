/* Local working copies inside Files. Remote I/O happens only on explicit actions. */
window.GitDesk = (() => {
  const s = {active:false, entries:[], repo:null, installed:true, mode:'files', pane:'home',
    expanded:new Set(), folders:new Set(), folder:'', file:null, draft:'', mobile:'tree',
    query:'', hits:null, history:[], base:'', rel:'', scroll:0, checked:new Set(), busy:false};
  const call = (op, extra={}) => api('/api/git', {method:'POST',body:{op,id:s.repo?.entry.id,...extra}});
  const dirty = () => s.busy || !!document.querySelector('.gw-dialog[data-wait]') || Boolean(s.file && s.draft !== s.file.body);
  const name = p => p.split('/').pop();
  const parent = p => p.split('/').slice(0,-1).join('/');
  const join = (p,n) => p ? p+'/'+n : n;
  const changeFor = p => Object.hasOwn(s.repo.changes,p)?s.repo.changes[p]:'';
  const conflict = v => ['DD','AU','UD','UA','DU','AA','UU'].includes(v);
  const flag = v => !v ? '' : conflict(v) ? '!' : v==='??' ? 'A' : v.trim()[0];
  const svg = (d) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const branchIcon = svg('<path d="M6 3v12m0 0c0-6 12-2 12-8"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="5" r="2.5"/>');
  const dirIcon = svg('<path d="M3 5h7l2 3h9v12H3zM3 10h18"/>');
  const fileIcon = svg('<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"/>');
  const btn = (op,label,value='',cls='',extra='') => `<button type="button" class="gw-btn ${cls}" data-git="${op}" data-val="${attr(value)}" ${extra}>${label}</button>`;
  const entry = () => `<div class="gw-entry">${btn('enter',branchIcon+'Git 仓库','','gw-grow') }${btn('add','＋','','','title="添加 Git 仓库" aria-label="添加 Git 仓库"')}</div>`;
  const active = yes => yes?'is-current':'';
  const count = () => Object.keys(s.repo?.changes||{}).length;
  const marked = rel => Object.hasOwn(s.repo.entry.marks,rel) ? s.repo.entry.marks[rel] : '';
  const message = (a,b='') => `<div class="gw-empty"><strong>${esc(a)}</strong><p>${esc(b)}</p></div>`;
  function row(rel, depth=0, folder=false, full=false){
    const v = folder?'':flag(changeFor(rel));
    const mark = marked(rel);
    return btn(folder?'folder':'open',`<span class="gw-arrow">${folder?(s.expanded.has(rel)?'⌄':'›'):''}</span>${folder?dirIcon:fileIcon}
      <span class="gw-grow">${esc(full?rel:name(rel))}</span>${mark?`<b class="gw-${mark}">★</b>`:''}${v?`<b class="gw-${v}">${v}</b>`:''}`,
      rel,'gw-node '+active(rel===(folder?s.folder:s.file?.rel)),`title="${attr(rel)}" style="--depth:${depth}"`);
  }
  function tree(){
    if(s.query) {
      const paths=s.repo.files.filter(v=>v.toLowerCase().includes(s.query.toLowerCase()));
      return `<p class="gw-hint">路径匹配 · ${paths.length}</p>${paths.slice(0,200).map(p=>row(p,0,false,true)).join('')}
        ${s.hits?`<p class="gw-hint">内容匹配 · ${s.hits.length}（最多 200 条）</p>${s.hits.map(p=>row(p,0,false,true)).join('')}`:btn('search','搜索文件内容 ↵')}`;
    }
    const dirs=new Map();
    function add(path,folder){
      const key=parent(path);
      if(!dirs.has(key)) dirs.set(key,new Map());
      dirs.get(key).set(path,folder);
    }
    for(const path of [...s.repo.files,...s.folders]){
      if(changeFor(path).includes('D') && !conflict(changeFor(path))) continue;
      let dir='',parts=path.split('/');
      for(let i=0;i<parts.length;i++){
        if(dir && !s.expanded.has(dir)) break;
        dir=join(dir,parts[i]);
        add(dir,i<parts.length-1 || s.folders.has(path));
      }
    }
    const paint=(key,depth)=>Array.from(dirs.get(key)||[]).sort(([a,x],[b,y])=>y-x||a.localeCompare(b,'zh-CN',{numeric:true}))
      .map(([p,d])=>row(p,depth,d)+(d&&s.expanded.has(p)?paint(p,depth+1):'')).join('');
    const marks=Object.keys(s.repo.entry.marks).filter(p=>s.repo.files.includes(p));
    return (marks.length?`<p class="gw-hint">收藏</p>${marks.map(p=>row(p,0,false,true)).join('')}<hr>`:'')+
      btn('folder',dirIcon+'<strong class="gw-grow">'+esc(s.repo.entry.name)+'</strong>','','gw-node '+active(!s.folder&&!s.file))+
      (paint('',1)||'<p class="gw-hint">还没有文件</p>');
  }
  function changes(){
    const all=Object.entries(s.repo.changes);
    if(!all.length && s.repo.merging)return btn('commit','完成合并提交','','gw-primary');
    if(!all.length) return message('工作区干净','没有待提交的文件');
    return `<div class="gw-bar">${btn('select',s.checked.size===all.length?'取消全选':'全选')}${btn('commit','提交选中项 · '+s.checked.size,'','gw-primary')}</div>`+
      all.map(([p,v])=>`<div class="gw-change"><input type="checkbox" aria-label="选择 ${attr(p)}" data-gcheck="${attr(p)}" ${s.checked.has(p)?'checked':''}>
      ${btn('change',`<b class="gw-${flag(v)}">${flag(v)}</b><span class="gw-grow">${esc(p)}</span>`,p,'gw-node '+active(s.rel===p),`title="${attr(p)}"`)}</div>`).join('');
  }
  function sidebar(){
    const r=s.repo;
    return `<div class="gw-bar gw-top">${btn('exit','‹ 本机文件')}${btn('repos',branchIcon+'仓库','',active(!r))}<span class="gw-grow"></span>${btn('add','＋','','','aria-label="添加 Git 仓库"')}</div>
      ${r?`<div class="gw-bar"><select id="gw-repo" aria-label="切换仓库">${s.entries.map(e=>`<option value="${attr(e.id)}" ${e.id===r.entry.id?'selected':''}>${esc(e.name)}</option>`).join('')}</select>${btn('settings','设置',r.entry.id)}</div>
      <div class="gw-bar gw-nav">${[['files','文件'],['changes','变更 '+count()],['log','历史']].map(([op,title])=>btn(op,title,'',active(s.mode===op))).join('')}</div>
      ${s.mode==='files'?`<div class="gw-bar"><input id="gw-find" type="search" aria-label="搜索仓库" placeholder="查文件，回车查内容" value="${attr(s.query)}">${btn('create','＋','','','aria-label="新建文件" title="新建文件"')}</div>`:''}`:''}
      <div id="gw-tree" class="gw-scroll">${!r?s.entries.map(e=>btn('repo',branchIcon+'<span class="gw-grow">'+esc(e.name)+'</span>',e.id,'gw-node')).join('')||message('尚未添加仓库'):
      s.mode==='files'?tree():s.mode==='changes'?changes():historyList()}</div>
      ${r?`<div class="gw-bar gw-foot">${btn('overview',r.count+' 个跟踪文件')}${btn('refresh','刷新')}${btn('detail','正文 ›','','gw-mobile')}</div>`:''}`;
  }
  function home(){
    return `<div class="gw-scroll gw-overview"><div class="gw-heading">${branchIcon}<h2>Git 仓库</h2></div>
      ${!s.installed?'<p class="gw-warning">未找到 Git。请安装 Git 2.30 或更高版本并重启工作台。</p>':''}
      <p>关联本地仓库，或通过 HTTPS、SSH 将远程仓库克隆到电脑。</p>
      <div class="gw-bar">${btn('add','＋ 克隆仓库','','gw-primary')}${btn('link','关联本地仓库')}</div>
      ${s.entries.map(e=>`<div class="gw-row">${btn('repo',branchIcon+`<span class="gw-grow"><strong>${esc(e.name)}</strong><small>${esc(e.path)}</small></span>`,e.id,'gw-grow') }${btn('settings','设置',e.id)}${btn('remove','移除',e.id)}</div>`).join('')}
      ${s.entries.length?'':'<div class="gw-guide"><strong>支持企业自建 Git 和主流托管平台</strong><p>GitLab、GitHub、Gitee、GitCode、Bitbucket、Azure DevOps 等均可粘贴克隆地址。企业内网请先连接零信任客户端。</p><p>保存只写入本地。提交生成版本，推送才会发送到远程仓库。</p></div>'}</div>`;
  }
  function overview(){
    const r=s.repo;
    const list=s.repo.files.filter(p=>p.startsWith(s.folder?s.folder+'/':''));
    const readme=list.find(p=>parent(p)===s.folder && /^readme(\.md|\.txt)?$/i.test(name(p)));
    return `<div class="gw-scroll gw-overview"><div class="gw-heading">${s.folder?dirIcon:branchIcon}<h2>${esc(s.folder||r.entry.name)}</h2></div>
      <p>${esc(r.remote||'本地仓库 · 未关联可用的 origin')}</p><small>${esc(r.entry.path)}</small>
      <div class="gw-metrics">${btn('files',`<strong>${s.folder?list.length:r.count}</strong>${s.folder?'目录文件':'跟踪文件'}`)}
      ${btn('changes',`<strong>${count()}</strong>文件变更`)}${btn('branches',`<strong>${esc(r.branch||'分离状态')}</strong>当前分支`)}</div>
      <div class="gw-bar">${btn('create','新建文件','','gw-primary')}${btn('mkdir','新建目录')}${btn('upload','上传文件')}${readme?btn('open','查看 README',readme):''}</div>
      <div class="gw-guide"><small>最近提交</small><p>${esc(r.head.slice(0,8))}　${esc(r.version||'暂无提交')}</p>
      ${r.upstream?`<p>${esc(r.upstream)}　↑ ${r.ahead} 待推送　↓ ${r.behind} 待拉取</p><small>以上为上次获取的远程状态</small>`:'<p>尚未设置跟踪分支</p>'}</div></div>`;
  }
  function historyList(){
    return btn('log','仓库历史')+(s.historyRel?`<p class="gw-hint">${esc(s.historyRel)}</p>`:'')+(s.history.map(([id,date,who,title])=>
      btn('revision',`<span class="gw-grow">${esc(title)}<small>${esc(date+' · '+who+' · '+id.slice(0,7))}</small></span>`,id,'gw-node gw-log '+active(id===s.rev))).join('')||message('暂无提交'));
  }
  function code(text,diff=false){
    if(text.length>350000) return `<pre class="gw-plain">${esc(text)}</pre>`;
    const tokens=/("[^"\n]*"|'[^'\n]*'|\/\/.*|#.*|\b(?:class|const|let|var|function|return|new|def|import|from|export|if|else|for|in|of|while|async|await|public|private|void|true|false|null|None)\b)/g;
    return `<pre class="gw-code">${text.split('\n').map(line=>{
      const color=diff?({'+':'add','-':'del','@':'hunk'}[line[0]]||''):'';
      const value=diff||line.length>3000?esc(line):line.split(tokens).map((v,i)=>i%2?`<em class="${/^['"]/.test(v)?'string':/^(#|\/\/)/.test(v)?'comment':'key'}">${esc(v)}</em>`:esc(v)).join('');
      return `<span class="${color}">${value||' '}</span>`;
    }).join('')}</pre>`;
  }
  function sideBySide(text){
    const rows=[];
    let left=[],right=[],inHunk=false;
    const flush=()=>{
      for(let n=0;n<Math.max(left.length,right.length);n++){
        rows.push('<div class="gw-pair"><code class="gw-old">'+esc(left[n]??'')+'</code><code class="gw-new">'+esc(right[n]??'')+'</code></div>');
      }
      left=[];right=[];
    };
    for(const line of text.split('\n')){
      if(line.startsWith('\\ No newline'))continue;
      if(line.startsWith('diff --git '))inHunk=false;
      if(line.startsWith('@@'))inHunk=true;
      if(!inHunk&&(line.startsWith('--- ')||line.startsWith('+++ ')))continue;
      if(line.startsWith('-'))left.push(line.slice(1));
      else if(line.startsWith('+'))right.push(line.slice(1));
      else{
        flush();
        rows.push(line.startsWith(' ')?'<div class="gw-pair"><code>'+esc(line.slice(1))+'</code><code>'+esc(line.slice(1))+'</code></div>':'<div class="gw-pair-title">'+esc(line)+'</div>');
      }
    }
    flush();
    return '<div class="gw-pair"><strong>修改前</strong><strong>修改后</strong></div>'+rows.join('');
  }
  function detail(){
    const f=s.file,r=s.repo;
    if(!r)return home();
    if(s.pane==='home')return overview();
    if(s.pane==='branches'){
      return `<div class="gw-scroll gw-overview"><div class="gw-heading"><h2>分支管理</h2>${btn('newBranch','＋ 新建分支','','gw-primary')}</div>
        ${['local','remote'].map(k=>`<h3>${k==='local'?'本地分支':'远程分支'}</h3>${s.branches[k].map(b=>`<div class="gw-row"><strong class="gw-grow">${esc(b)}</strong>
        ${k==='local'&&b===r.branch?'当前分支':k==='local'?btn('switch','切换',b)+btn('merge','合并',b)+btn('dropBranch','删除',b):
        (!s.branches.local.includes(b.slice(7))?btn('track','跟踪',b):'')+btn('mergeRemote','合并',b)}</div>`).join('')||'<small>暂无分支</small>'}`).join('')}</div>`;
    }
    if(s.pane==='diff'||s.pane==='past'){
      const v=changeFor(s.rel),deleted=v?.includes('D');
      return `<div class="gw-bar gw-wrap"><strong class="gw-grow" title="${attr(s.rel)}">${esc(s.rel||'仓库变更')}</strong>
        ${s.rev?btn('base',s.base?'取消比较基准':'设为比较基准',s.rev)+ (s.rel?btn('past','查看版本',s.rev):''):
        (s.rel?btn('open','打开文件',s.rel)+btn('fileLog','历史',s.rel):'')}
        ${s.pane==='past'?btn('recover','恢复到工作区'):s.preview&&s.preview.length<200000?btn('split',s.split?'统一视图':'左右对比'):''}
        ${!s.rev&&v&&v!=='??'&&!conflict(v)?btn('undo','撤销修改',s.rel):''}
        ${!s.rev&&conflict(v)&&deleted?btn('resolvedDelete','确认删除',s.rel):''}</div>
        ${s.rev?`<div class="gw-hint">${s.base&&s.base!==s.rev&&s.pane==='diff'?esc(s.base.slice(0,8))+' → ':''}${esc(s.rev.slice(0,8))} · ${esc(s.history.find(a=>a[0]===s.rev)?.[3]||'')}</div>`:''}
        <div class="gw-scroll">${s.preview?(s.split&&s.pane==='diff'&&s.preview.length<200000?sideBySide(s.preview):code(s.preview,s.pane==='diff')):message('没有文本差异')}</div>`;
    }
    if(!f)return overview();
    const editable=['markdown','text'].includes(f.format);
    const body=s.pane==='edit'?`<textarea id="gw-edit" spellcheck="false" aria-label="编辑文件">${'\n'+esc(s.draft)}</textarea>`:
      f.format==='markdown'?'<article class="document-body" id="gw-md"></article>':
      f.format==='text'?code(f.body):f.format==='image'?`<div class="notes-image"><img alt="${attr(f.name)}" src="data:${attr(f.mime)};base64,${f.body}"></div>`:
      f.format==='pdf'?'<iframe class="notes-pdf-frame" id="gw-pdf" title="PDF 预览"></iframe>':
      f.format==='office-word'?`<article class="office-word-view document-body">${f.html||''}</article>`:
      f.format==='office-excel'?renderExcelPreview(f).replaceAll('data-action="notes-excel-sheet"','data-git="sheet"'):
      f.format==='office-ppt'?renderPptPreview(f):message('暂无预览',f.status||'二进制、非 UTF-8 或大文件请使用本机编辑器');
    return `<div class="gw-bar gw-wrap"><strong class="gw-grow" title="${attr(f.rel)}">${esc(f.rel)}</strong>
      ${s.pane==='edit'?btn('cancel','取消')+btn('save','保存','','gw-primary'):
      (editable?btn('edit','编辑'): '')+btn('change','差异',f.rel)+btn('fileLog','历史',f.rel)+btn('more','更多',f.rel)}
      ${conflict(r.changes[f.rel])&&s.pane!=='edit'?btn('resolve','标记已解决',f.rel,'gw-primary'):''}</div>
      <div class="gw-scroll notes-editor-frame gw-body">${body}</div>`;
  }
  function view(){
    const r=s.repo;
    return `<section class="notes-workspace panel gw" data-mobile="${s.mobile}" aria-label="Git 仓库">
    <div class="notes-columns"><aside class="notes-pane notes-tree" aria-label="仓库文件树">${sidebar()}</aside>
      <div class="notes-split" tabindex="0" role="separator" aria-label="调整文件树宽度" aria-orientation="vertical"></div>
      <section class="notes-pane notes-detail">
      <div class="gw-bar gw-top gw-wrap">${btn('tree','‹ 文件树','','gw-mobile')}${r?btn('branches',branchIcon+esc(r.branch||'分离状态'),'','gw-branch')+
        '<span class="gw-grow"></span>'+(r.remote?btn('fetch','获取')+btn('pull','↓ 拉取')+btn('push','↑ 推送'):'')+btn('changes','变更 '+count(),'','gw-primary'):''}</div>
      ${r?.merging?'<div class="gw-warning">正在合并，请解决冲突并提交全部合并结果。</div>':''}
      ${detail()}</section></div></section>`;
  }

  function capture(){
    const tree=document.querySelector('#gw-tree'), editor=document.querySelector('#gw-edit');
    if(tree)s.scroll=tree.scrollTop;
    if(editor)s.pos={start:editor.selectionStart,end:editor.selectionEnd,scroll:editor.scrollTop,focus:document.activeElement===editor};
    if(s.blob){URL.revokeObjectURL(s.blob);s.blob=null}
  }
  function blob(value,type){
    return URL.createObjectURL(new Blob([Uint8Array.from(atob(value),c=>c.charCodeAt(0))],{type}));
  }
  function restore(){
    const tree=document.querySelector('#gw-tree');
    if(!tree)return;
    tree.scrollTop=s.scroll;
    const editor=document.querySelector('#gw-edit'), md=document.querySelector('#gw-md'), pdf=document.querySelector('#gw-pdf');
    if(editor && s.pos){
      editor.setSelectionRange(s.pos.start,s.pos.end);editor.scrollTop=s.pos.scroll;
      if(s.pos.focus)editor.focus({preventScroll:true});
    }
    if(pdf){s.blob=blob(s.file.body,'application/pdf');pdf.src=s.blob}
    if(md){
      const body=s.file.body;
      Promise.all([noteVendor('markdown-it'),noteVendor('dompurify')]).then(()=>{
        if(!md.isConnected)return;
        const parser=window.markdownit({html:false,breaks:true});
        md.innerHTML=window.DOMPurify.sanitize(parser.render(body),{FORBID_TAGS:['img','a','form','iframe','style'],ALLOW_DATA_ATTR:false});
      }).catch(()=>{md.textContent=body});
    }
  }
  function reset(pane='home'){
    Object.assign(s,{file:null,draft:'',pane,rel:'',rev:'',pos:null,preview:'',mobile:'detail'});
  }
  async function discard(){
    if(s.file && s.draft!==s.file.body){
      if(!await v2Confirm('放弃尚未保存的文件内容？'))return false;
      s.draft=s.file.body;
    }
    return true;
  }
  async function leave(){
    if(s.busy||document.querySelector('.gw-dialog[data-wait]')){toast('请等待 Git 操作完成');return false}
    if(!await discard())return false;
    reset();s.active=false;N.mobileView='tree';return true;
  }
  function dialog(title,html){
    const d=document.createElement('dialog');
    d.className='gw-dialog';
    d.innerHTML=`<div class="gw-bar"><h2 class="gw-grow">${esc(title)}</h2><button type="button" class="gw-btn" data-close aria-label="关闭">×</button></div>${html}<div role="alert" class="gw-error"></div>`;
    document.body.append(d);d.querySelector('[data-close]').onclick=()=>d.close();
    d.addEventListener('close',()=>d.remove(),{once:true});d.showModal();return d;
  }
  const input=(label,key,val='',hint='')=>`<label>${esc(label)}<input name="${key}" autocomplete="off" placeholder="${attr(hint)}" value="${attr(val)}"></label>`;
  function whenDialog(d,work){
    return async()=>{
      if(d.dataset.wait)return;
      const error=d.querySelector('.gw-error');
      error.textContent='正在处理…';d.dataset.wait='1';
      d.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=true);
      d.oncancel=e=>e.preventDefault();
      try{await work();error.textContent=''}
      catch(e){error.textContent=e.message}
      finally{delete d.dataset.wait;d.oncancel=null;d.querySelectorAll('button,input,textarea').forEach(e=>e.disabled=false)}
    };
  }
  function setup(kind,id){
    const e=s.entries.find(v=>v.id===id)||{};
    const edit=kind==='settings',clone=kind==='add';
    const d=dialog(edit?'仓库设置':'添加 Git 仓库',`
      ${edit?'':`<div class="gw-bar">${btn('add','克隆远程仓库','',active(clone))}${btn('link','关联本地仓库','',active(!clone))}</div>`}
      ${clone?input('HTTPS 或 SSH 克隆地址','url','','https://git.example.com/group/repo.git'):''}
      ${edit?`<small>${esc(e.path)}</small>`:input(clone?'本地新目录（含仓库文件夹名）':'本地仓库根目录','path','','输入完整路径，或选择文件夹')+'<button class="gw-btn" type="button" data-browse>选择文件夹</button><div class="gw-folders" hidden></div>'}
      ${input('显示名称','name',e.name,'默认使用文件夹名')}
      ${input('HTTPS 登录账号（选填）','account',e.account,'仅填写用户名，不填密码或令牌')}
      <small>登录由本机 Git 凭据管理器处理。SSH 使用已信任的主机和已加载的密钥。仅关联可信仓库。</small>
      <details ${edit?'open':''}><summary>提交身份</summary>${input('提交人','author',e.author,'使用本机 Git 默认值')}${input('邮箱','email',e.email,'使用本机 Git 默认值')}</details>
      <div class="gw-bar">${clone||(edit&&s.repo?.entry.id===id&&s.repo.remote)?'<button class="gw-btn" data-login>登录并测试连接</button>':''}
      <button class="gw-btn gw-primary" data-ok>${edit?'保存':clone?'克隆并打开':'关联并打开'}</button></div>`);
    const params=()=>Object.fromEntries([...d.querySelectorAll('input[name]')].map(x=>[x.name,x.value.trim()]));
    const picker=d.querySelector('.gw-folders');
    async function browse(path){
      const result=await api('/api/folders/list',{method:'POST',body:{path}});
      picker.hidden=false;
      picker.innerHTML=`<strong>${esc(result.path)}</strong><div class="gw-bar"><button class="gw-btn" data-use>选用此目录</button>
        ${[result.parent,...result.drives].filter(Boolean).map(p=>`<button class="gw-btn" data-folder="${attr(p)}">${p===result.parent?'上级':esc(p)}</button>`).join('')}</div>`+
        result.folders.map(f=>`<button class="gw-btn" data-folder="${attr(f.path)}">${dirIcon}${esc(f.name)}</button>`).join('');
      picker.querySelectorAll('[data-folder]').forEach(b=>b.onclick=whenDialog(d,()=>browse(b.dataset.folder)));
      picker.querySelector('[data-use]').onclick=()=>{
        const folder=params().url?.split(/[/:]/).pop().replace(/\.git$/i,'');
        d.querySelector('[name=path]').value=result.path+(clone&&folder?(result.path.includes('\\')?'\\':'/')+folder:'');
        picker.hidden=true;
      };
    }
    if(!edit)d.querySelector('[data-browse]').onclick=whenDialog(d,()=>browse(''));
    if(clone)d.querySelector('[name=url]').addEventListener('input',()=>{
      d.querySelector('[data-login]').textContent='登录并测试连接';
    });
    if(d.querySelector('[data-login]'))d.querySelector('[data-login]').onclick=whenDialog(d,async()=>{
      await call('login',clone?params():{...params(),url:s.repo.remote});d.querySelector('[data-login]').textContent='✓ 读取连接成功';
    });
    d.querySelector('[data-ok]').onclick=whenDialog(d,async()=>{
      const data=params();
      if(edit){
        await call('settings',{...data,id});
        await list();
        if(s.repo?.entry.id===id)s.repo.entry=s.entries.find(v=>v.id===id);
      }else{
        const r=await call(clone?'clone':'link',data);
        s.entries.push(r.entry);activate(r);
      }
      d.close();paintNotes();
    });
  }
  async function list(){Object.assign(s,await call('list'))}
  function activate(r){
    reset();Object.assign(s,{repo:r,mode:'files',folder:'',expanded:new Set(),folders:new Set(),query:'',hits:null,checked:new Set(),base:''});
  }
  async function refresh(){
    s.repo=await call('status');
    s.checked=new Set([...s.checked].filter(p=>Object.hasOwn(s.repo.changes,p)));
  }
  async function open(rel,edit=false){
    const f=await call('view',{rel});
    reset(edit?'edit':'preview');s.file=f;s.draft=f.body;s.folder=parent(rel);s.rel=rel;N.excelSheet=0;
    for(let p=parent(rel);p;p=parent(p))s.expanded.add(p);
  }
  async function showDiff(rel,rev=''){
    const result=await call('diff',{rel,start:rev&&rev!==s.base?s.base:'',end:rev});
    reset('diff');s.rev=rev;s.rel=rel;s.preview=result.body;s.diffRevision=result.revision;
  }
  async function network(op){
    const r=s.repo;
    const labels={fetch:'获取远程更新',pull:'拉取并快进合并同名分支',push:'推送本地提交到同名分支'};
    if(!await v2Confirm(labels[op]+'？\n'+r.remote+(op==='fetch'?'':'\n分支 '+r.branch)))return;
    await call(op,{remote:r.remote,stamp:r.stamp});
    await refresh();reset();s.mode='files';s.folder='';s.folders.clear();
    toast(({fetch:'已获取更新',pull:'已拉取',push:'推送成功'})[op]);
  }
  async function commit(){
    const files=[...s.checked],stamp=s.repo.stamp;
    const {token}=await call('review',{files,stamp});
    const d=dialog('提交到 '+s.repo.branch,`<div class="gw-summary">${files.map(p=>`<div>${esc(p)}</div>`).join('')}</div>
      <label>提交说明<textarea rows="3" maxlength="4000" placeholder="简要说明本次修改"></textarea></label>
      <div class="gw-bar"><button class="gw-btn gw-primary" data-commit>${s.repo.merging?'完成合并提交':'提交 '+files.length+' 个文件'}</button>
      ${s.repo.remote?'<button class="gw-btn" data-push>提交并推送</button>':''}</div>`);
    const submit=push=>whenDialog(d,async()=>{
      const message=d.querySelector('textarea').value;
      await call('commit',{files,stamp,token,message});
      d.close();reset();s.checked.clear();await refresh();paintNotes();toast('已提交到本地');
      if(push)await run('push');
    });
    d.querySelector('[data-commit]').onclick=submit(false);
    if(s.repo.remote)d.querySelector('[data-push]').onclick=submit(true);
    d.querySelector('textarea').focus();
  }
  async function upload(rel,revision=''){
    const d=dialog(revision?'替换文件':'上传至 '+(rel||'仓库根目录'),'<input type="file"><p>单个文件最大 16 MB</p><button class="gw-btn gw-primary" data-ok>确认写入</button>');
    d.querySelector('[data-ok]').onclick=whenDialog(d,async()=>{
      const file=d.querySelector('input').files[0];
      if(!file||file.size>16777216)throw Error('请选择 16 MB 以内的文件');
      const content=await new Promise((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('读取失败'));reader.readAsDataURL(file);
      });
      const path=revision?rel:join(rel,file.name);
      await call('upload',{rel:path,content,revision});d.close();reset();await refresh();await open(path);paintNotes();
    });
  }
  function menu(rel){
    const actions=[['open','打开'],['fileLog','文件历史'],['download','下载'],['move','重命名或移动'],['replace','替换文件'],['delete','删除文件']];
    dialog(name(rel),`<div class="gw-menu">${actions.map(([k,v])=>btn(k,v,rel,k==='delete'?'gw-danger':'')).join('')}</div>
      <div class="gw-bar gw-wrap">${[['star','★ 收藏'],['red','红'],['green','绿'],['blue','蓝'],['orange','橙'],['','清除']].map(([key,text])=>btn('mark',text,rel,'gw-'+key,`data-color="${key}"`)).join('')}</div>`);
  }
  async function run(op,value='',el=null){
    if(s.busy)return;
    if(op==='exit'){if(await leave())paintNotes();return}
    const keep=['save','tree','detail','search','select','sheet','files','changes','commit','mark','more'];
    if(!keep.includes(op)&&!await discard())return;
    if(op==='search'&&!s.query)return;
    if(op==='commit'&&s.pane==='edit'){toast('请先保存文件');return}
    s.busy=true;
    const root=document.querySelector('.notes-workspace');
    root?.setAttribute('aria-busy','true');
    const edit=document.querySelector('#gw-edit');
    if(edit)edit.readOnly=true;
    const r=s.repo;
    const revision=async rel=>s.file?.rel===rel?s.file.revision:(await call('view',{rel})).revision;
    try{
      if(!s.active){
        if(N.busy)await onNotesPage();
        if(N.busy||!await confirmDraft())return;
        await list();s.active=true;activate(null);
      }
      if(op==='enter'||op==='repos'){if(op==='repos')await list();activate(null)}
      else if(['add','link','settings'].includes(op)){setup(op,value)}
      else if(op==='repo'){activate(await call('status',{id:value}))}
      else if(op==='remove'){
        if(await v2Confirm('只移除仓库关联？本地文件和远程仓库均会保留。')){
          await call('remove',{id:value});await list();activate(null);
        }
      }
      else if(op==='tree'||op==='detail')s.mobile=op;
      else if(op==='overview'||op==='folder'){
        const path=op==='overview'?'':value;
        if(path){if(s.expanded.has(path))s.expanded.delete(path);else s.expanded.add(path)}
        reset();s.folder=path;
        if(op==='folder'&&path)s.mobile='tree';
      }
      else if(op==='files'||op==='changes'){s.mode=op;s.mobile='tree'}
      else if(op==='refresh'){activate(await call('status'))}
      else if(op==='search'){s.hits=await call('search',{query:s.query});s.mobile='tree'}
      else if(op==='open')await open(value);
      else if(op==='sheet')N.excelSheet=Number(el.dataset.sheet);
      else if(op==='edit'){s.pane='edit';s.pos={start:0,end:0,scroll:0,focus:true}}
      else if(op==='cancel')s.pane='preview';
      else if(op==='save'){
        const f=s.file;
        if(!f||s.pane!=='edit')return;
        await call('save',{rel:f.rel,revision:f.revision,body:s.draft});
        await open(f.rel);await refresh();toast('已保存到本地工作区');
      }
      else if(op==='create'||op==='mkdir'){
        const title=op==='create'?'新建文件':'新建目录';
        const filename=await v2Prompt(title,'相对仓库根目录的路径',join(s.folder,op==='create'?'未命名.md':'新目录'));
        if(!filename)return;
        await call(op,{rel:filename});await refresh();
        s.query='';s.mode='files';
        if(op==='create')await open(filename,true);
        else{reset();s.folders.add(filename);s.expanded.add(filename);s.folder=filename}
      }
      else if(op==='upload')await upload(s.folder);
      else if(op==='more')menu(value);
      else if(op==='mark')r.entry.marks=await call('mark',{rel:value,color:el.dataset.color});
      else if(op==='download'){
        const data=await call('download',{rel:value}),a=document.createElement('a');
        a.download=name(value);a.href=blob(data.content,'application/octet-stream');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      }
      else if(op==='replace'){const rev=await revision(value);if(!rev)throw Error('文件过大');await upload(value,rev)}
      else if(op==='move'||op==='delete'){
        const rev=await revision(value);
        const target=op==='move'?await v2Prompt('移动或重命名','相对仓库根目录的路径',value):'';
        if(op==='move'&&(!target||target===value))return;
        if(op==='delete'&&!await v2Confirm('从磁盘删除 '+value+'？未提交的内容无法恢复。'))return;
        await call(op,{rel:value,revision:rev,target});reset();await refresh();if(target)await open(target);
      }
      else if(op==='select')s.checked=new Set(s.checked.size===count()?[]:Object.keys(r.changes));
      else if(op==='change')await showDiff(value);
      else if(op==='log'||op==='fileLog'){
        s.history=await call('history',{rel:value});s.historyRel=value;s.mode='log';s.base='';
        reset();if(s.history.length)await showDiff(value,s.history[0][0]);s.mobile='tree';
      }
      else if(op==='split')s.split=!s.split;
      else if(op==='revision')await showDiff(s.historyRel,value);
      else if(op==='base'){s.base=s.base?'':value;s.mobile='tree';toast(s.base?'再选择一条提交进行比较':'已取消比较基准')}
      else if(op==='past'){s.preview=(await call('historical',{rel:s.rel,oid:value})).body;s.pane='past'}
      else if(op==='recover'){
        if(changeFor(s.rel).includes('D')||!r.files.includes(s.rel)){
          if(!await v2Confirm('恢复已删除的文件到工作区？不会覆盖同名文件。'))return;
          await call('restoreDeleted',{rel:s.rel,oid:s.rev});
          await refresh();await open(s.rel);return;
        }
        if(!await v2Confirm('把这个版本载入编辑器？确认保存后才会写入工作区。'))return;
        const body=s.preview;
        await open(s.rel,true);
        if(!['text','markdown'].includes(s.file.format)){s.pane='preview';throw Error('当前文件不支持文本恢复')}
        s.draft=body;
      }
      else if(op==='branches'){s.branches=await call('branches');reset('branches')}
      else if(['newBranch','switch','dropBranch','track','merge','mergeRemote'].includes(op)){
        const branch=op==='newBranch'?await v2Prompt('新建并切换分支','从当前版本创建',''):value;
        if(!branch)return;
        const prompt=op==='dropBranch'?'删除本地分支 '+branch+'？':op.startsWith('merge')?'将 '+branch+' 合并到 '+r.branch+'？可能生成合并提交或需要处理冲突。':'切换到 '+branch+'？';
        if(op!=='newBranch'&&!await v2Confirm(prompt))return;
        await call(op==='mergeRemote'?'merge':op,{branch,stamp:r.stamp,remoteBranch:op==='mergeRemote'});
        activate(await call('status'));toast('分支已更新');
      }
      else if(['undo','resolve','resolvedDelete'].includes(op)){
        const deleted=op==='resolvedDelete'||(op==='undo'&&changeFor(value).includes('D'));
        const rev=op==='undo'?s.diffRevision:deleted?'':await revision(value);
        if(!await v2Confirm((op==='undo'?'丢弃工作区和暂存区修改，恢复到最近提交？':deleted?'确认使用删除结果解决冲突？':'确认已编辑并解决冲突？')+'\n'+value))return;
        await call(op==='undo'?op:'resolve',{rel:value,revision:rev,deleted,stamp:r.stamp});reset();await refresh();
      }
      else if(op==='commit')await commit();
      else if(['fetch','pull','push'].includes(op))await network(op);
    }catch(e){
      if(['merge','mergeRemote','pull','push'].includes(op)){
        try{await refresh();if(s.repo.merging){s.mode='changes';reset()}}catch{}
      }
      toast(e.message,true);
    }finally{
      s.busy=false;root?.removeAttribute('aria-busy');if(edit)edit.readOnly=false;paintNotes();
    }
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-git]');
    if(!b)return;
    e.preventDefault();b.closest('.gw-dialog')?.close();void run(b.dataset.git,b.dataset.val,b);
  });
  document.addEventListener('input',e=>{
    if(e.target.id==='gw-edit')s.draft=e.target.value;
    if(e.target.id==='gw-find'){
      s.query=e.target.value.trim();s.hits=null;document.getElementById('gw-tree').innerHTML=tree();
    }
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='gw-repo')void run('repo',e.target.value);
    if(e.target.hasAttribute('data-gcheck')){
      const path=e.target.dataset.gcheck;
      if(e.target.checked)s.checked.add(path);else s.checked.delete(path);
      document.querySelector('[data-git="commit"]').textContent='提交选中项 · '+s.checked.size;
      document.querySelector('[data-git="select"]').textContent=s.checked.size===count()?'取消全选':'全选';
    }
  });
  document.addEventListener('contextmenu',e=>{
    const b=e.target.closest('.gw-node[data-git]');
    if(!b||!['folder','open'].includes(b.dataset.git))return;
    e.preventDefault();
    if(b.dataset.git==='open')void run('more',b.dataset.val);
    else if(!s.busy){
      s.folder=b.dataset.val;
      dialog(name(s.folder)||s.repo.entry.name,btn('create','新建文件')+btn('mkdir','新建目录')+btn('upload','上传文件'));
    }
  });
  document.addEventListener('keydown',e=>{
    if(!s.active||state.page!=='notes'||document.querySelector('dialog[open]')||e.isComposing)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void run('save')}
    if(e.target.id==='gw-find'&&e.key==='Enter'){e.preventDefault();void run('search')}
    if(e.key==='F2'&&s.file){e.preventDefault();void run('move',s.file.rel)}
  });
  window.addEventListener('pagehide',capture);
  return {entry,view,capture,restore,dirty,leave,get active(){return s.active}};
})();
