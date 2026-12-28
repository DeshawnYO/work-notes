/* Desktop quick-capture controller */
(() => {
  const TOKEN = document.querySelector('meta[name="workbench-token"]')?.content || '';
  const params = new URLSearchParams(location.search);
  const root = document.getElementById('float-app');
  const hasNative = Boolean(window.chrome?.webview);

  const post = msg => {
    if (hasNative) window.chrome.webview.postMessage(msg);
  };

  function esc(s) {
    return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  }

  async function api(url, options = {}) {
    const method = options.method || 'GET';
    const headers = {...(options.headers || {})};
    if (method !== 'GET') headers['X-Workbench-Token'] = TOKEN;
    let body = options.body;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(url, {method, headers, body});
    const data = await res.json().catch(() => ({error: '本地服务响应异常'}));
    if (!res.ok) throw new Error(data.error || `操作失败（${res.status}）`);
    return data;
  }

  const state = {
    settings: {enabled: true, buttons: ['task', 'note', 'requirement'], orientation: 'horizontal', last_project_id: ''},
    projects: [],
    models: [],
    activeModel: '',
    today: '',
    activeCaptureKind: params.get('kind') || 'task',
    drafts: {task: '', note: '', requirement: ''},
    taskPriority: '00', // Default: 顺手杂事 per user confirmation
    taskProjectId: '',
    reqProjectId: '',
    reqRequestId: null,
    noteCaptureId: null,
    busy: false,
    doneFlash: false,
    error: '',
  };

  const PRIORITY_CYCLES = [
    ['00', '顺手杂事'],
    ['11', '必办推进'],
    ['10', '深度攻坚'],
    ['01', '等待跟进'],
    ['?', '待判断'],
  ];

  function iconMarkup(kind) {
    return `<svg aria-hidden="true"><use href="#i-ft-${kind}"/></svg>`;
  }

  async function refreshState() {
    const info = await api('/api/floating-widget');
    PetCompanion.appearance(info.portrait,info.companion.kind);
    state.settings = info.settings;
    state.projects = info.projects || [];
    state.models = info.models || [];
    state.activeModel = info.active_model || '';
    state.today = info.today || new Date().toISOString().slice(0, 10);
    if (info.appearance && window.WorkNotesAppearance) {
      WorkNotesAppearance.update(info.appearance);
    }
    if (!state.reqProjectId || !state.projects.some(p => p.id === state.reqProjectId)) {
      const preferred = state.settings.last_project_id;
      state.reqProjectId = state.projects.some(p => p.id === preferred)
        ? preferred
        : (state.projects[0]?.id || '');
    }
    return info;
  }

  function syncCaptureHeight() {
    const measure = () => {
      const card = root.querySelector('.capture-card');
      if (card) {
        const h = Math.ceil(card.getBoundingClientRect().height);
        post(`float-capture-height:${Math.max(76, h)}`);
      }
    };
    measure();
    requestAnimationFrame(measure);
  }

  function currentDraftValue() {
    return (state.drafts[state.activeCaptureKind] || '').trim();
  }


  const puppyPost = body=>api('/api/dog-assistant/puppy',{method:'POST',body});
  let snapshot=[], generation=0;
  async function puppyPanel(){
    let mine=++generation;
    try{
      const info=await api('/api/dog-assistant',{headers:{'X-Workbench-Token':TOKEN}});
      if(mine!==generation||state.activeCaptureKind!=='puppy')return;
      if(!info.config.enabled){state.activeCaptureKind='task';renderCapture(true);return}
      if(info.policy.ai_reminders===false)info.inbox=[];
      snapshot=info.inbox.filter(x=>x.source==='card').map(x=>info.cards.find(c=>c.id===x.id));
      const paused=Date.parse(info.policy.quiet)>Date.now();
      const ready=info.inbox.filter(j=>j.category==='result');
      const questions=info.inbox.filter(j=>j.category==='confirm'||(j.source==='job'&&j.category==='follow'));
      const rows=snapshot.slice(0,3).map((c,i)=>{
        const a=ReminderActions.card(c);
        const options=[a.done,a.later,a.close].map(([op,label])=>
          `<button data-later="${i}" data-choice="${esc(op)}">${esc(label)}</button>`).join('');
        return `<article><div class="mini-rem-head"><b class="mini-topic ${c.kind==='brief'?'is-brief':'is-follow'}">${c.kind==='brief'?'汇报机会':'后续跟进'}</b>${c.project?`<small>· ${esc(c.project)}</small>`:''}</div><strong class="mini-rem-title">${esc(a.message)}</strong><small>${esc(c.outline||c.title)}</small>
          <div><button data-mini="${c.kind}">${a.open}</button>${options}</div></article>`;
      }).join('');
      root.innerHTML=`<section class="capture-card puppy-mini">
        <div><img width="34" data-partner-image="/dog-assistant.png" src="/dog-assistant.png" alt=""><strong>Puppy Assistant</strong>
        ${info.policy.ai_reminders===false?'<small>AI 提醒已关闭</small>':`<button data-mini="pause">${paused?'恢复提醒':'专注 1 小时'}</button>`}<button data-mini="close" aria-label="关闭">×</button></div>
        <div><button data-mini="follow">${info.inbox.filter(x=>x.category==='follow').length} 项跟进</button>
        <button data-mini="brief">${snapshot.filter(x=>x.kind==='brief').length} 项汇报</button>
        <button data-mini="results">${ready.length} 份新成果</button></div>
        ${questions.length?`<button class="mini-ask-banner" data-mini="tasks"><b class="mini-topic is-ask">待处理</b><span>有 ${questions.length} 件事，等你拿个主意 →</span></button>`:''}
        <section>${rows||'<p>当前没有待处理的建议。</p>'}</section>
        <div><button data-mini="task">＋ 记待办</button><button data-mini="note">随手记</button><button data-mini="friend">和伙伴聊聊</button></div>
        <div><input id="mini-input" maxlength="1000" placeholder="交给助理继续讨论…" value="${esc(state.drafts.puppy||'')}"><button data-mini="chat">继续 →</button></div></section>`;
      const area=root.querySelector('#mini-input');
      area.oninput=()=>state.drafts.puppy=area.value;
      area.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)root.querySelector('[data-mini=chat]').click()};
      root.querySelectorAll('[data-mini],[data-later]').forEach(b=>b.onclick=async()=>{
        const cmd=b.dataset.mini;
        if(cmd==='close')return post('float-close-capture');
        if(cmd==='friend')return post('float-companion');
        if(['task','note'].includes(cmd))return post('float-quick:'+cmd);
        if(cmd==='chat'){post('float-puppy:text:'+area.value);state.drafts.puppy='';return}
        if(cmd&&cmd!=='pause')return post('float-puppy:tab:'+cmd);
        b.disabled=true;
        try{
          if(cmd==='pause')await puppyPost({op:'policy',pause:!paused});
          else{
            const c=snapshot[+b.dataset.later];
            await puppyPost({op:'decide',id:c.id,stamp:c.stamp,ids:c.refs.map(r=>r.card),choice:b.dataset.choice});
          }
          await puppyPanel();
        }catch(e){b.textContent=e.message}
      });
      syncCaptureHeight();
    }catch(e){
      if(state.activeCaptureKind==='puppy'){root.innerHTML='<section class="capture-card">'+esc(e.message)+'</section>';syncCaptureHeight()}
    }
  }

  function renderCapture(focusInput = false) {
    if(state.activeCaptureKind==='companion'){
      generation++;root.innerHTML='<div data-pet-conversation style="width:100%"></div>';
      void PetCompanion.chat(root.firstElementChild,true,true);return;
    }
    if(state.activeCaptureKind==='puppy'){void puppyPanel();return}
    const kind = state.activeCaptureKind;
    const draft = state.drafts[kind] || '';
    const multiline = kind === 'note';
    const pLabel = PRIORITY_CYCLES.find(([q]) => q === state.taskPriority)?.[1] || '顺手杂事';
    const modelProfile = state.models.find(m => m.id === state.activeModel);
    const chosenProj = state.projects.find(p => p.id === state.reqProjectId);
    const localBlocked = Boolean(chosenProj?.local_only && modelProfile && modelProfile.provider !== 'ollama');

    let inputHtml = '';
    if (kind === 'task') {
      inputHtml = `<input id="fc-main-input" class="capture-input" type="text" maxlength="240" autocomplete="off" value="${esc(draft)}" placeholder="记下待办事项，回车即存…" ${state.busy ? 'disabled' : ''}>`;
    } else if (kind === 'note') {
      inputHtml = `<textarea id="fc-main-input" class="capture-textarea" rows="2" maxlength="20000" placeholder="随手记录想法，回车保存（Shift+Enter 换行）…" ${state.busy ? 'disabled' : ''}>${esc(draft)}</textarea>`;
    } else {
      inputHtml = `<input id="fc-main-input" class="capture-input" type="text" maxlength="2000" autocomplete="off" value="${esc(draft)}" placeholder="输入一句话需求，回车或点对勾创建…" ${state.busy ? 'disabled' : ''}>`;
    }

    let metaLeft = '';
    if (kind === 'task') {
      metaLeft = `<button type="button" class="capture-badge" id="fc-cycle-priority" title="点击可切换行动分区（默认：顺手杂事）">分区：${esc(pLabel)}</button>
        <select id="fc-task-project" class="capture-select" aria-label="关联项目" ${state.busy ? 'disabled' : ''}>
          <option value="">暂不关联项目</option>
          ${state.projects.map(p => `<option value="${esc(p.id)}" ${p.id === state.taskProjectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>`;
    } else if (kind === 'note') {
      metaLeft = `<span class="capture-badge">存入：随手记录 / 收件箱</span>`;
    } else {
      if (!state.projects.length) {
        metaLeft = `<span class="capture-badge">尚未创建项目</span><button type="button" class="capture-link-btn" data-open-main="projects">去新建项目</button>`;
      } else {
        metaLeft = `<select id="fc-req-project" class="capture-select is-wide" aria-label="所属项目" ${state.busy ? 'disabled' : ''}>
          ${state.projects.map(p => `<option value="${esc(p.id)}" ${p.id === state.reqProjectId ? 'selected' : ''}>项目：${esc(p.name)}</option>`).join('')}
        </select>
        <span class="capture-badge" title="${modelProfile ? esc(modelProfile.name) : '需先在设置启用模型'}">${modelProfile ? (localBlocked ? '需切本地模型' : 'AI 提炼') : '未启用模型'}</span>`;
      }
    }

    const canSubmit = !state.busy && Boolean(draft.trim()) && (kind !== 'requirement' || (Boolean(state.reqProjectId) && Boolean(modelProfile) && !localBlocked));

    root.innerHTML = `<form class="capture-card" id="fc-form">
      <div class="capture-row ${multiline ? 'is-multiline' : ''}">
        <span class="capture-lead-icon">${iconMarkup(kind)}</span>
        ${inputHtml}
        <button type="submit" id="fc-submit" class="capture-check-btn ${state.doneFlash ? 'is-done' : ''}" ${canSubmit || state.doneFlash ? '' : 'disabled'} title="保存（Enter）" aria-label="保存">
          ${state.busy ? '<span class="capture-spinner"></span>' : '<svg aria-hidden="true"><use href="#i-ft-check"/></svg>'}
        </button>
      </div>
      <div class="capture-meta">
        <div class="capture-meta-left">${metaLeft}</div>
        <button type="button" class="capture-link-btn" data-open-main="${kind === 'note' ? 'notes' : kind === 'requirement' ? 'projects' : 'home'}" title="在 Puppy Assistant 主窗口中打开">
          <svg aria-hidden="true"><use href="#i-ft-open"/></svg><span>主窗口</span>
        </button>
      </div>
      ${state.error ? `<div class="capture-feedback" role="alert">${esc(state.error)}</div>` : ''}
      ${state.doneFlash ? `<div class="capture-feedback is-ok" role="status">${kind === 'task' ? '✓ 已添加到今日「' + esc(pLabel) + '」待办' : kind === 'note' ? '✓ 已存入随手记录收件箱' : '✓ 已通过 AI 整理加入本月需求表'}</div>` : ''}
    </form>`;

    syncCaptureHeight();
    if (focusInput) {
      const input = document.getElementById('fc-main-input');
      if (input) {
        input.focus();
        const len = input.value.length;
        try { input.setSelectionRange(len, len); } catch {}
      }
    }
  }

  function updateSubmitButtonState() {
    const btn = document.getElementById('fc-submit');
    if (!btn || state.busy || state.doneFlash) return;
    const kind = state.activeCaptureKind;
    const hasText = Boolean(currentDraftValue());
    const modelProfile = state.models.find(m => m.id === state.activeModel);
    const chosenProj = state.projects.find(p => p.id === state.reqProjectId);
    const localBlocked = Boolean(chosenProj?.local_only && modelProfile && modelProfile.provider !== 'ollama');
    const ok = hasText && (kind !== 'requirement' || (Boolean(state.reqProjectId) && Boolean(modelProfile) && !localBlocked));
    btn.disabled = !ok;
  }

  async function submitCapture() {
    if (state.busy) return;
    const kind = state.activeCaptureKind;
    const text = currentDraftValue();
    if (!text) return;

    state.error = '';
    if (kind === 'requirement') {
      if (!state.reqProjectId) {
        state.error = '请先选择一个所属项目';
        renderCapture(true);
        return;
      }
      const modelProfile = state.models.find(m => m.id === state.activeModel);
      if (!modelProfile) {
        state.error = '尚未启用 AI 模型，请点击右下角「主窗口」前往设置启用模型';
        renderCapture(true);
        return;
      }
      const chosenProj = state.projects.find(p => p.id === state.reqProjectId);
      if (chosenProj?.local_only && modelProfile.provider !== 'ollama') {
        state.error = '该项目仅允许本地模型处理，请先切换为本地 Ollama 模型';
        renderCapture(true);
        return;
      }
    }

    state.busy = true;
    post('float-busy:1');
    renderCapture(false);

    try {
      const localToday = state.today || (() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })();

      if (kind === 'task') {
        const q = state.taskPriority;
        await api('/api/tasks', {
          method: 'POST',
          body: {
            title: text,
            project_id: state.taskProjectId || '',
            planned_date: localToday,
            important: q === '?' ? null : Number(q[0]),
            urgent: q === '?' ? null : Number(q[1]),
          },
        });
        state.drafts.task = '';
        state.taskPriority = '00';
      } else if (kind === 'note') {
        state.noteCaptureId ||= crypto.randomUUID().replaceAll('-', '');
        await api('/api/notes/capture', {
          method: 'POST',
          body: {id: state.noteCaptureId, body: text},
        });
        state.drafts.note = '';
        state.noteCaptureId = null;
      } else {
        state.reqRequestId ||= crypto.randomUUID();
        if (state.settings.last_project_id !== state.reqProjectId) {
          api('/api/floating-widget', {method: 'POST', body: {last_project_id: state.reqProjectId}}).catch(() => {});
          state.settings.last_project_id = state.reqProjectId;
        }
        await api('/api/requirements/ai', {
          method: 'POST',
          body: {
            project_id: state.reqProjectId,
            month: localToday.slice(0, 7),
            sentence: text,
            request_id: state.reqRequestId,
            model_id: state.activeModel,
          },
        });
        state.drafts.requirement = '';
        state.reqRequestId = null;
      }

      state.busy = false;
      state.doneFlash = true;
      renderCapture(false);
      setTimeout(() => {
        state.doneFlash = false;
        post('float-busy:0');
        post('float-saved:' + kind);
      }, 340);
    } catch (err) {
      state.busy = false;
      post('float-busy:0');
      state.error = err.message || '保存失败，请重试';
      renderCapture(true);
    }
  }

  document.addEventListener('input', event => {
    if (event.target.id === 'fc-main-input') {
      state.drafts[state.activeCaptureKind] = event.target.value;
      if (state.activeCaptureKind === 'requirement') state.reqRequestId = null;
      if (state.error) {
        state.error = '';
        renderCapture(true);
      } else {
        updateSubmitButtonState();
      }
    }
  });

  document.addEventListener('change', event => {
    if (event.target.id === 'fc-task-project') {
      state.taskProjectId = event.target.value;
    } else if (event.target.id === 'fc-req-project') {
      state.reqProjectId = event.target.value;
      state.reqRequestId = null;
      state.error = '';
      renderCapture(true);
    }
  });

  document.addEventListener('click', event => {
    if (event.target.closest('#fc-cycle-priority')) {
      const idx = PRIORITY_CYCLES.findIndex(([q]) => q === state.taskPriority);
      state.taskPriority = PRIORITY_CYCLES[(idx + 1) % PRIORITY_CYCLES.length][0];
      renderCapture(true);
      return;
    }
    const openBtn = event.target.closest('[data-open-main]');
    if (openBtn) {
      post('float-show-main:' + openBtn.dataset.openMain);
    }
  });

  document.addEventListener('submit', event => {
    if (event.target.id === 'fc-form') {
      event.preventDefault();
      void submitCapture();
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!state.busy) post('float-close-capture');
      return;
    }
    if (event.key === 'Enter' && event.target.id === 'fc-main-input') {
      if (event.isComposing || event.keyCode === 229) return;
      if (state.activeCaptureKind === 'note' && event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) void submitCapture();
    }
  });

  if (hasNative) {
    window.chrome.webview.addEventListener('message', async event => {
      const msg = event.data;
      if (msg?.type === 'open-capture') {
        state.activeCaptureKind = msg.kind || 'task';
        state.error = '';
        state.doneFlash = false;
        if (state.activeCaptureKind === 'task') state.taskPriority = '00';
        try { await refreshState(); } catch {}
        renderCapture(true);
      } else if (msg === 'sync' || msg?.type === 'sync') {
        try { await refreshState(); renderCapture(false); } catch {}
      }
    });
  }

  refreshState().then(() => renderCapture(true)).catch(() => renderCapture(true));
})();
