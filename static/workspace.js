/* Local workspace preferences and the trusted desktop window bridge. */
const quadrantDrafts = {};
function quadrantComposer(q, title) {
  const draft=quadrantDrafts[q];
  return draft?`<form class="quadrant-compose" data-q="${q}" aria-label="添加${title}事项"><input id="quadrant-title-${q}" name="title" required autocomplete="off" aria-label="${title}事项名称" placeholder="输入事项，回车保存" value="${attr(draft.title)}"><select name="project_id" aria-label="关联项目">${selectProjects(draft.project_id,'暂不关联项目')}</select><div class="row"><button class="primary-btn" type="submit">添加</button><button class="text-btn" type="button" data-action="quadrant-cancel" data-q="${q}">收起</button></div></form>`:'';
}
(() => {
  const previous=handleV2;
  handleV2=async function(action,el){
    if(action==='quadrant-add'){
      const q=el.dataset.q;quadrantDrafts[q]??={title:'',project_id:state.quickProjectId||''};render();document.getElementById('quadrant-title-'+q)?.focus();return true;
    }
    if(action==='quadrant-cancel'){delete quadrantDrafts[el.dataset.q];render();return true}
    return previous(action,el);
  };
  document.addEventListener('input',e=>{const form=e.target.closest('.quadrant-compose');if(form&&quadrantDrafts[form.dataset.q])quadrantDrafts[form.dataset.q][e.target.name]=e.target.value});
  document.addEventListener('submit',async e=>{
    const form=e.target;if(!form.matches('.quadrant-compose'))return;e.preventDefault();
    if(form.dataset.saving)return;
    const title=form.elements.title.value.trim();if(!title)return;
    form.dataset.saving='1';const button=form.querySelector('[type=submit]');setButtonBusy(button,true);
    try{const q=form.dataset.q;await api('/api/tasks',{method:'POST',body:{title,project_id:form.elements.project_id.value,planned_date:state.date,important:Number(q[0]),urgent:Number(q[1])}});quadrantDrafts[q].title='';await load();document.getElementById('quadrant-title-'+q)?.focus();toast(state.date===localDate(new Date())?'事项已添加到当前象限':`已添加到 ${humanDay(state.date)}`)}
    catch(error){toast(error.message,true)}finally{delete form.dataset.saving;setButtonBusy(button,false)}
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||!e.target.matches('#quick-title,.quadrant-compose input[name=title],#modal-form input[name=title]'))return;
    if(e.target.closest('#modal-form')&&state.modalKind!=='task')return;
    if(e.isComposing||e.keyCode===229){e.preventDefault();return}
    e.preventDefault();if(!e.repeat)e.target.form?.requestSubmit();
  },true);
})();
(() => {
  const splitKey = 'work-notes-scratch-ratio';
  let ratio = .32;
  try { const saved = Number(localStorage.getItem(splitKey)); if (saved >= .2 && saved <= .6) ratio = saved; } catch {}
  const desktop = Boolean(window.WorkNotesDesktop && window.chrome?.webview);
  const sendWindow = command => { if (desktop) window.chrome.webview.postMessage(command); };
  if (desktop) {
    document.documentElement.classList.add('native-window');
    document.querySelector('.window-controls').hidden = false;
    window.chrome.webview.addEventListener('message', event => {
      if (event.data?.type !== 'window-state') return;
      const button = document.querySelector('[data-window="maximize"]');
      const label = event.data.maximized ? '还原窗口' : '最大化';
      button.title = label; button.setAttribute('aria-label', label);
      button.classList.toggle('is-maximized', Boolean(event.data.maximized));
      document.documentElement.classList.toggle('window-maximized', Boolean(event.data.maximized));
    });
    for (const edge of ['n','s','e','w','ne','nw','se','sw']) {
      const grip = document.createElement('div'); grip.className = 'native-resize native-resize-' + edge;
      grip.setAttribute('aria-hidden','true');
      grip.addEventListener('pointerdown', event => { if (event.button === 0) { event.preventDefault(); sendWindow('resize-' + edge); } });
      document.body.append(grip);
    }
    document.querySelector('.pearl-topbar').addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button,a,input,select')) return;
      if (event.detail === 2) sendWindow('maximize'); else sendWindow('drag');
    });
    document.querySelector('.sidebar')?.addEventListener('pointerdown', event => {
      if (document.documentElement.dataset.theme !== 'prism') return;
      if (event.button !== 0 || event.target.closest('button,a,input,select')) return;
      if (event.detail === 2) sendWindow('maximize'); else sendWindow('drag');
    });
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-window]');
    if (button) sendWindow(button.dataset.window);
  });
  document.addEventListener('submit', event => {
    if (event.target.id !== 'record-export-form') return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    if (!data.start || !data.end || data.end < data.start) { toast('结束日期不能早于开始日期', true); return; }
    window.location.href = '/api/logs/export?' + qs(data);
    closeModal();
  });
  const previousHandle = handleV2;
  handleV2 = async function(action, el) {
    if (action !== 'records-weekly') return previousHandle(action, el);
    if (reportDirty()) { toast('请先保存或取消当前报告编辑'); return true; }
    if (!state.data.models.some(model => model.id === state.data.active_model)) { toast('请先在设置中启用模型，再自动生成周报',true); return true; }
    v22ReportDialog('周报');
    const form = document.getElementById('v22-report-form');
    form.elements.kind.value = '周报'; form.elements.kind.closest('.field').hidden = true;
    form.elements.mode.value = 'ai'; form.elements.mode.closest('.field').hidden = true;
    const title = modalContent.querySelector('h2'); title.id = 'modal-title'; title.textContent = '写周报'; modal.setAttribute('aria-labelledby','modal-title');
    const hint = document.createElement('p'); hint.className = 'hint';
    hint.textContent = '请选择日期范围。生成完成后会自动保存在工作报告中，并提示你前往查看。';
    form.querySelector(':scope > p.hint').textContent = '周报只根据所选日期内的工作事项生成，包含起止两天。';
    form.before(hint); v24ReportFormChanged(form); form.elements.start.focus();
    return true;
  };

  function applySplit(layout) {
    const width = layout.getBoundingClientRect().width;
    const side = Math.max(260, Math.min(width * ratio, width - 480 - 20));
    layout.style.setProperty('--scratch-width', side + 'px');
    const grip = layout.querySelector('.scratch-resizer');
    if (grip) { grip.setAttribute('aria-valuenow', Math.round(side)); grip.setAttribute('aria-valuemax', Math.round(Math.max(260,width - 500))); }
  }
  function saveSplit() { try { localStorage.setItem(splitKey, String(ratio)); } catch { toast('本次宽度已调整，偏好暂时无法保存',true); } }
  let observer;
  function setupSplit() {
    observer?.disconnect();
    const layout = document.querySelector('.home-layout'), side = layout?.querySelector('.home-side');
    if (!side) return;
    const grip = document.createElement('div');
    grip.className = 'scratch-resizer'; grip.tabIndex = 0;
    grip.setAttribute('role','separator'); grip.setAttribute('aria-orientation','vertical');
    grip.setAttribute('aria-label','调整随手记录宽度，左右方向键可微调，双击恢复默认');
    grip.setAttribute('aria-valuemin','260'); grip.innerHTML = '<span aria-hidden="true">⋮</span>';
    side.prepend(grip);
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault(); grip.setPointerCapture(event.pointerId);
      layout.classList.add('is-resizing');
      const move = e => {
        const rect = layout.getBoundingClientRect();
        ratio = Math.max(.2, Math.min(.6, (rect.right - e.clientX) / rect.width));
        applySplit(layout);
      };
      const stop = () => {
        layout.classList.remove('is-resizing'); saveSplit();
        grip.removeEventListener('pointermove',move); grip.removeEventListener('pointerup',stop); grip.removeEventListener('pointercancel',stop); grip.removeEventListener('lostpointercapture',stop);
      };
      grip.addEventListener('pointermove',move); grip.addEventListener('pointerup',stop); grip.addEventListener('pointercancel',stop); grip.addEventListener('lostpointercapture',stop);
    });
    grip.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const width = layout.getBoundingClientRect().width;
      const current = side.getBoundingClientRect().width;
      ratio = event.key === 'Home' ? .2 : event.key === 'End' ? .6 : (current + (event.key === 'ArrowLeft' ? 24 : -24)) / width;
      ratio = Math.max(.2, Math.min(.6,ratio)); applySplit(layout); saveSplit();
    });
    grip.addEventListener('dblclick', () => { ratio = .32; applySplit(layout); saveSplit(); });
    observer = new ResizeObserver(() => applySplit(layout)); observer.observe(layout); applySplit(layout);
  }

  function art(kind) {
    const start = '<svg class="garden-art" viewBox="0 0 240 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">';
    if (kind === 'notes') return start + '<ellipse cx="126" cy="100" rx="91" ry="6" fill="#d9dfc9"/><path d="M41 94V36l59-9 51 10v59l-51-9z" fill="#fffdf2" stroke="#53745a" stroke-width="2"/><path d="M100 28v60m-46-40 30-5m-30 17 30-5m-30 17 21-4m39-12 24 5m-24 8 24 5" stroke="#bdc9aa" stroke-width="3" stroke-linecap="round"/><path d="m156 26 6-9 6 4-5 10-17 36-8 4 1-9z" fill="#d9a26d"/><path d="m141 62 6 4-8 5z" fill="#53745a"/><path d="M176 78q-12-26 2-44 15 15 1 43m2-10q10-26 27-20 0 21-27 27" fill="#9dbb8e" stroke="#6a8b64" stroke-width="2"/><path d="M166 76h34l-5 23h-24z" fill="#e3b495"/><circle cx="38" cy="19" r="5" fill="#e4b66d"/><path d="m200 19 3 7 8 1-6 5 1 8-6-4-7 4 2-8-6-5 8-1z" fill="#e5c780"/></svg>';
    return start + '<ellipse cx="124" cy="100" rx="101" ry="6" fill="#d9dfc9"/><path d="M23 94q13-22 30-7 17-38 42-9 10-25 32-9 20-36 49-7 26-11 42 31" fill="#dce7cc"/><path d="M58 81q-10-26-1-41 17 15 6 39m-1-11q12-20 28-14-3 23-25 27" fill="#9eb88d" stroke="#64805c" stroke-width="2"/><path d="M48 78h30l-4 20H52z" fill="#d2a080"/><path d="M110 91V48l44-7 20 9v43l-20-6z" fill="#fffdf2" stroke="#64805c" stroke-width="2"/><path d="M154 42v45m-35-28 25-4m-25 14 25-4m-25 14 25-4" stroke="#c1ceb0" stroke-width="2"/><path d="M186 88q-11-20 1-27 10-4 14 6l11 2-10 6q3 21-15 20-11 0-13-9z" fill="#efd28a" stroke="#ad8849" stroke-width="2"/><circle cx="195" cy="66" r="1.6" fill="#4e5947"/><circle cx="178" cy="23" r="11" fill="#eac986"/><path d="m93 22 3 8 8 1-7 4 1 8-6-5-7 4 2-8-6-5 9-1z" fill="#d9b690"/><path d="M29 33q10-8 20 0m-8-9q10-8 20 0" fill="none" stroke="#8eaa88" stroke-width="2" stroke-linecap="round"/></svg>';
  }
  function decorateGarden() {
    document.querySelectorAll('.garden-decoration').forEach(el => el.remove());
    if (WorkNotesAppearance.value.theme !== 'garden') return;
    const heading = main.querySelector('.page-head');
    if (heading) heading.insertAdjacentHTML('beforeend','<div class="garden-decoration garden-heading">'+art('desk')+'</div>');
    const notes = main.querySelector('.scratch-panel>.label-row');
    if (notes) notes.insertAdjacentHTML('afterend','<div class="garden-decoration garden-notes">'+art('notes')+'<span>留一点空间，给突然冒出的想法。</span></div>');
    main.querySelectorAll('.empty-page').forEach(el => el.insertAdjacentHTML('afterbegin','<div class="garden-decoration garden-empty">'+art('desk')+'</div>'));
  }
  const previousRender = render;
  render = function() { previousRender(); setupSplit(); decorateGarden(); };
  document.addEventListener('work-notes-appearance', decorateGarden);
  if (state.data) { setupSplit(); decorateGarden(); }
})();
