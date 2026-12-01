/* Shared rich text, subtasks and project file navigation. */
state.fileListing=null;
let rteRange=null,rteImage=null;
function v2Question(title,body,value){return new Promise(resolve=>{
  const dialog=document.createElement('dialog');dialog.className='v2-question';
  const asking=value!==undefined;
  dialog.innerHTML=`<div class="modal-inner"><h2 id="v2-question-title">${esc(title)}</h2><p>${esc(body)}</p><form><div class="field">${asking?`<label for="v2-question-input">${esc(body)}</label><input id="v2-question-input" value="${attr(value)}" autofocus required>`:''}</div><div class="form-actions"><button type="button" class="outline-btn" data-question-cancel>取消</button><button class="primary-btn" type="submit">确认</button></div></form></div>`;
  dialog.setAttribute('aria-labelledby','v2-question-title');document.body.appendChild(dialog);
  let done=false;const finish=result=>{if(done)return;done=true;dialog.close();dialog.remove();resolve(result)};
  dialog.querySelector('form').addEventListener('submit',e=>{e.preventDefault();finish(asking?dialog.querySelector('input').value:true)});
  dialog.querySelector('[data-question-cancel]').addEventListener('click',()=>finish(asking?null:false));
  dialog.addEventListener('cancel',e=>{e.preventDefault();finish(asking?null:false)});
  dialog.showModal();if(asking)dialog.querySelector('input').select();
})}
function v2Confirm(text){return v2Question('请确认',text)}
function v2Prompt(title,text,value){return v2Question(title,text,value)}
const rteTags=new Set('P DIV BR H1 H2 H3 H4 H5 H6 STRONG B EM I U S DEL UL OL LI BLOCKQUOTE A TABLE THEAD TBODY TR TD TH IMG SPAN PRE CODE HR'.split(' '));

function safeRich(value){
  const template=document.createElement('template');template.innerHTML=String(value||'');
  const clean=node=>{
    for(const child of [...node.children]){
      if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH','LINK','META'].includes(child.tagName)){child.remove();continue}
      clean(child);
      if(!rteTags.has(child.tagName)){child.replaceWith(...child.childNodes);continue}
      for(const a of [...child.attributes]){
        const key=a.name;
        if(child.tagName==='IMG'&&['src','alt','width','height'].includes(key))continue;
        if(child.tagName==='A'&&key==='href'&&/^(https?:\/\/|mailto:|#)/i.test(a.value))continue;
        if(['TD','TH'].includes(child.tagName)&&['rowspan','colspan'].includes(key)&&/^\d+$/.test(a.value))continue;
        if(key==='style'){
          const keep=[];for(const prop of ['font-weight','font-style','text-decoration','text-align']){
            const v=child.style.getPropertyValue(prop);if(/^(bold|700|600|italic|underline|line-through|left|right|center)$/.test(v))keep.push(prop+':'+v)
          }
          if(keep.length){child.setAttribute('style',keep.join(';'));continue}
        }
        child.removeAttribute(key);
      }
      if(child.tagName==='IMG'&&!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(child.getAttribute('src')||''))child.replaceWith(document.createTextNode('[图片需上传或粘贴]'));
      if(child.tagName==='A'){child.setAttribute('rel','noopener noreferrer');child.setAttribute('target','_blank')}
    }
  };clean(template.content);return template.innerHTML;
}
function richPlain(value){const d=document.createElement('div');d.innerHTML=safeRich(value);d.querySelectorAll('img').forEach(x=>x.replaceWith(document.createTextNode('[图片]')));return d.innerText||d.textContent||''}
function richFromText(value){return '<p>'+esc(value||'').replaceAll('\n','<br>')+'</p>'}
function rte(id,value='',placeholder='开始输入，可直接粘贴截图…',compact=false){
  const tools=[['bold','加粗','B'],['italic','斜体','I'],['underline','下划线','U'],['insertUnorderedList','无序列表','•'],['insertOrderedList','有序列表','1.'],['quote','引用','❞'],['link','超链接','链接'],['undo','撤销','↶'],['redo','重做','↷']];
  return `<div class="rte-shell ${compact?'rte-compact':''}"><div class="rte-toolbar" role="toolbar" aria-label="${attr(placeholder)}格式工具"><select data-rte-heading="${id}" aria-label="标题与正文"><option value="p">正文</option>${[1,2,3].map(n=>`<option value="h${n}">标题 ${n}</option>`).join('')}</select>${tools.map(([cmd,label,text])=>`<button type="button" data-rte-cmd="${cmd}" data-rte-target="${id}" title="${label}" aria-label="${label}">${text}</button>`).join('')}<button type="button" data-rte-cmd="table" data-rte-target="${id}" title="插入表格">表格</button><button type="button" data-rte-cmd="table-row" data-rte-target="${id}" title="在光标所在行下添加一行">＋行</button><button type="button" data-rte-cmd="table-col" data-rte-target="${id}" title="在光标所在列后添加一列">＋列</button><button type="button" data-rte-cmd="table-delete" data-rte-target="${id}" title="删除光标所在表格">删表</button><label class="rte-image-upload" title="插入图片">图片<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-rte-image="${id}" hidden></label><button type="button" data-rte-cmd="resize" data-rte-target="${id}" title="先点击图片再调整宽度">缩放</button></div><div id="${id}" class="rte-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${attr(placeholder)}" data-placeholder="${attr(placeholder)}" spellcheck="false">${safeRich(value)}</div></div>`;
}
function selectionEditor(){return window.getSelection()?.anchorNode?.parentElement?.closest('.rte-editor')}
function rememberRange(){const s=window.getSelection();if(s?.rangeCount&&selectionEditor())rteRange=s.getRangeAt(0).cloneRange()}
function focusRte(id){const e=document.getElementById(id);if(!e)return null;e.focus();const s=window.getSelection();if(rteRange&&e.contains(rteRange.commonAncestorContainer)){s.removeAllRanges();s.addRange(rteRange)}else{const r=document.createRange();r.selectNodeContents(e);r.collapse(false);s.removeAllRanges();s.addRange(r)}return e}
function insertRich(id,value){const e=focusRte(id);if(!e)return;document.execCommand('insertHTML',false,safeRich(value));rememberRange();e.dispatchEvent(new Event('input',{bubbles:true}))}
async function insertImage(id,file){const original=document.getElementById(id);if(file.size>8*1024*1024)throw new Error('单张图片不能超过 8 MB');const result=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('图片读取失败'));r.readAsDataURL(file)});if(document.getElementById(id)!==original)throw new Error('编辑区域已切换，请在目标记录重新插入图片');insertRich(id,`<img src="${attr(result)}" alt="截图" width="560"><p><br></p>`)}
document.addEventListener('selectionchange',rememberRange);
document.addEventListener('mousedown',e=>{if(e.target.closest('[data-rte-cmd]')){rememberRange();e.preventDefault()}});
document.addEventListener('click',async e=>{const img=e.target.closest('.rte-editor img');if(img){document.querySelectorAll('.rte-selected-image').forEach(x=>x.classList.remove('rte-selected-image'));rteImage=img;img.classList.add('rte-selected-image')}const b=e.target.closest('[data-rte-cmd]');if(!b)return;const editor=focusRte(b.dataset.rteTarget);if(!editor)return;let cmd=b.dataset.rteCmd;
  if(cmd==='link'){const href=await v2Prompt('插入链接','输入链接（https://、http:// 或 mailto:）','https://');if(!href)return;if(!/^(https?:\/\/|mailto:)/i.test(href)){toast('请输入有效的链接',true);return}focusRte(editor.id);document.execCommand('createLink',false,href)}
  else if(cmd==='quote')document.execCommand('formatBlock',false,'blockquote');
  else if(cmd==='table'){const answer=await v2Prompt('插入表格','表格行数 × 列数','3×3');if(!answer)return;const size=answer.split(/[x×*，, ]+/).map(Number);if(size.length!==2||size.some(n=>!Number.isInteger(n)||n<1||n>20)){toast('请输入 1～20 的行数和列数，例如 3×3',true);return}insertRich(editor.id,'<table><tbody>'+Array.from({length:size[0]},()=>'<tr>'+Array.from({length:size[1]},()=>'<td><p>　</p></td>').join('')+'</tr>').join('')+'</tbody></table><p><br></p>')}
  else if(cmd.startsWith('table-')){const cell=window.getSelection()?.anchorNode?.parentElement?.closest('td,th'),table=cell?.closest('table');if(!table||!editor.contains(table)){toast('先把光标放到表格里');return}if(cmd==='table-row'){const row=table.insertRow(cell.parentElement.rowIndex+1);for(let i=0;i<cell.parentElement.cells.length;i++)row.insertCell().innerHTML='<p>　</p>'}else if(cmd==='table-col'){for(const row of table.rows)row.insertCell(Math.min(cell.cellIndex+1,row.cells.length)).innerHTML='<p>　</p>'}else if(await v2Confirm('删除当前表格？'))table.remove()}
  else if(cmd==='resize'){if(!rteImage||!editor.contains(rteImage)){toast('先点击需要调整的图片');return}const width=await v2Prompt('调整图片大小','图片宽度（像素，保持比例）',rteImage.getAttribute('width')||'560');if(width===null)return;const n=Number(width);if(!Number.isFinite(n)||n<40||n>2400){toast('宽度应为 40～2400 像素',true);return}rteImage.setAttribute('width',Math.round(n));rteImage.removeAttribute('height')}
  else document.execCommand(cmd,false,null);
  editor.dispatchEvent(new Event('input',{bubbles:true}));rememberRange();
});
document.addEventListener('change',async e=>{try{if(e.target.dataset.rteHeading){focusRte(e.target.dataset.rteHeading);document.execCommand('formatBlock',false,e.target.value);document.getElementById(e.target.dataset.rteHeading)?.dispatchEvent(new Event('input',{bubbles:true}))}if(e.target.dataset.rteImage){const f=e.target.files?.[0];if(f)await insertImage(e.target.dataset.rteImage,f);e.target.value=''}}catch(error){toast(error.message,true)}});
document.addEventListener('paste',async e=>{const editor=e.target.closest('.rte-editor');if(!editor)return;const images=[...(e.clipboardData?.items||[])].filter(i=>i.kind==='file'&&i.type.startsWith('image/'));e.preventDefault();rememberRange();try{if(images.length){for(const i of images)await insertImage(editor.id,i.getAsFile())}else{const markup=e.clipboardData.getData('text/html');insertRich(editor.id,markup||richFromText(e.clipboardData.getData('text/plain')))}}catch(error){toast(error.message,true)}});
document.addEventListener('drop',async e=>{const editor=e.target.closest('.rte-editor');if(!editor)return;e.preventDefault();try{for(const f of e.dataTransfer.files)if(f.type.startsWith('image/'))await insertImage(editor.id,f)}catch(error){toast(error.message,true)}});

function subtaskAddButton(t){return `<button type="button" class="text-btn subtask-add-icon" data-action="subtask-new" data-id="${t.id}" draggable="false" title="添加子事项" aria-label="为 ${attr(t.title)} 添加子事项" ${['已完成','已取消'].includes(t.status)?'disabled':''}><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v10a3 3 0 0 0 3 3h3M17 11v10m-5-5h10"/></svg></button>`}
function childrenView(t){const children=(state.data.subtasks||[]).filter(s=>s.task_id===t.id);if(!children.length)return '';return `<div class="subtasks"><div class="subtask-summary">${children.filter(x=>x.completed).length} / ${children.length} 子事项完成</div>${children.map(s=>`<div class="subtask-row"><input type="checkbox" data-action="subtask-toggle" data-id="${s.id}" ${s.completed?'checked':''} aria-label="完成子事项 ${attr(s.title)}"><button class="subtask-title ${s.completed?'done':''}" data-action="subtask-edit" data-id="${s.id}">${esc(s.title)}</button><button class="text-btn danger-text" data-action="subtask-delete" data-id="${s.id}" aria-label="删除子事项 ${attr(s.title)}">×</button></div>`).join('')}</div>`}

function showSubtask(item,parent){state.modalKind='v2-subtask';state.editing=item||{task_id:parent.id};modalContent.innerHTML=`<div class="modal-inner"><h2 id="modal-title">${item?'编辑':'添加'}子事项</h2><p>${esc(parent.title)} · 日期与项目跟随父事项，父事项由你确认完成。</p><form id="v2-subtask-form"><div class="field"><label for="subtask-title">名称</label><input id="subtask-title" name="title" required value="${attr(item?.title||'')}" autofocus></div><div class="field"><label>进度说明</label>${rte('subtask-details',item?.details_html||'','子事项进度，可粘贴图片',true)}</div><div class="form-actions"><button type="button" class="outline-btn" data-action="close-modal">取消</button><button class="primary-btn" type="submit">保存</button></div></form></div>`;modal.setAttribute('aria-labelledby','modal-title');modal.showModal()}

function filesView(p){if(!state.fileListing){void loadFiles();return '<p class="muted">正在读取文件夹…</p>'}const folders=state.dir.split('/').filter(Boolean);return `<div class="files-browser"><div class="file-breadcrumb"><button class="text-btn" data-action="files-dir" data-path="">${esc(p.name)}</button>${folders.map((n,i)=>`<span>/</span><button class="text-btn" data-action="files-dir" data-path="${attr(folders.slice(0,i+1).join('/'))}">${esc(n)}</button>`).join('')}<button class="text-btn" data-action="files-refresh">刷新</button></div><div class="file-list">${state.fileListing.map(f=>`<div class="file-list-row"><button class="file-name" data-action="${f.directory?'files-dir':'files-preview'}" data-path="${attr(f.path)}" ${f.linked?'disabled':''}>${uiIcon(f.directory?'projects':'reports')}<span>${esc(f.name)}</span></button><span class="file-modified">${esc(f.modified||'')}</span>${!f.directory?`<button class="text-btn" data-action="files-native" data-path="${attr(f.path)}">打开</button>`:''}</div>`).join('')||'<div class="empty-sm">此文件夹没有文件。</div>'}</div>${state.fileData?`<section class="file-content-preview"><h3>${esc(state.fileData.path||'文件预览')}</h3><p class="hint">Word 图片与排版请用“打开”或下载文件查看。</p><pre>${esc(state.fileData.body||state.fileData.text||'')}</pre></section>`:''}</div>`}
async function loadFiles(){const pid=state.project,dir=state.dir;try{const result=await api('/api/files?'+qs({project_id:pid,dir}));if(pid!==state.project||dir!==state.dir)return;state.fileListing=result;if(state.page==='projects')render()}catch(e){state.fileListing=[];if(state.page==='projects')render();toast(e.message,true)}}

async function handleV2(action,el){
  if(action==='subtask-new'){showSubtask(null,state.data.tasks.find(x=>x.id===el.dataset.id))}
  else if(action==='subtask-edit'){const item=state.data.subtasks.find(x=>x.id===el.dataset.id);showSubtask(item,state.data.tasks.find(x=>x.id===item.task_id))}
  else if(action==='subtask-toggle'){try{await api('/api/subtasks/'+el.dataset.id,{method:'PATCH',body:{completed:el.checked}});await load()}catch(e){el.checked=!el.checked;throw e}}
  else if(action==='subtask-delete'){if(!(await v2Confirm('删除这个子事项？')))return;await api('/api/subtasks/'+el.dataset.id,{method:'DELETE'});await load()}
  else if(action==='delete-model'){const m=state.data.models.find(x=>x.id===el.dataset.id);if(!(await v2Confirm('删除模型连接“'+m.name+'”？'+(state.data.active_model===m.id?'当前模型将停用。':''))))return;await mutate('/api/models/'+m.id,undefined,'DELETE','模型连接已删除')}
  else if(action==='project-tab'){if(dossierDirty())throw new Error('请先保存或取消当前档案修改');state.projectTab=el.dataset.tab;state.fileListing=null;state.fileData=null;render()}
  else if(action==='files-dir'){state.dir=el.dataset.path||'';state.fileListing=null;state.fileData=null;render()}
  else if(action==='files-refresh'){state.fileListing=null;render()}
  else if(action==='files-native')await api('/api/file/open',{method:'POST',body:{project_id:state.project,path:el.dataset.path}});
  else if(action==='files-preview'){state.fileData=await api('/api/file?'+qs({project_id:state.project,path:el.dataset.path}));render()}
  else return false;
  return true;
}
document.addEventListener('submit',async e=>{if(e.target.id!=='v2-subtask-form')return;e.preventDefault();const b=e.target.querySelector('[type=submit]');setButtonBusy(b,true);try{const d={title:e.target.elements.title.value,details_html:safeRich(document.getElementById('subtask-details').innerHTML),task_id:state.editing.task_id};await api('/api/subtasks'+(state.editing.id?'/'+state.editing.id:''),{method:state.editing.id?'PATCH':'POST',body:d});closeModal();await load();toast('子事项已保存')}catch(error){toast(error.message,true)}finally{setButtonBusy(b,false)}});
