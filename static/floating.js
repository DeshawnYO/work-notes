/* Global Desktop Floating Bar & Lightweight Quick-Capture Controller */
(() => {
  const TOKEN = document.querySelector('meta[name="workbench-token"]')?.content || '';
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') === 'capture' ? 'capture' : 'bar';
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
    taskPriority: '00', // Default: 不紧急不重要 per user confirmation
    taskProjectId: '',
    reqProjectId: '',
    reqRequestId: null,
    noteCaptureId: null,
    busy: false,
    doneFlash: false,
    error: '',
  };

  const PRIORITY_CYCLES = [
    ['00', '不紧急不重要'],
    ['11', '紧急且重要'],
    ['10', '不紧急但重要'],
    ['01', '紧急但不重要'],
    ['?', '待判断'],
  ];

  const BUTTON_LABELS = {
    task: '录入待办事项',
    note: '录入随手记录',
    requirement: '录入需求',
  };

  function iconMarkup(kind) {
    return `<svg aria-hidden="true"><use href="#i-ft-${kind}"/></svg>`;
  }

  async function refreshState() {
    const info = await api('/api/floating-widget');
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

  /* ── Mode 1: Floating Toolbar Pill ─────────────────────────────────────── */
  if (mode === 'bar') {
    let idleTimer = 0;
    let activeHighlight = '';

    function resetIdle() {
      const bar = root.querySelector('.float-bar');
      bar?.classList.remove('is-idle');
      clearTimeout(idleTimer);
      if (!activeHighlight) {
        idleTimer = setTimeout(() => {
          root.querySelector('.float-bar')?.classList.add('is-idle');
        }, 3200);
      }
    }

    function computeBarSize() {
      const count = Math.max(1, state.settings.buttons.length);
      const mainAxis = 21 + count * 32 + (count - 1) * 4;
      const crossAxis = 40;
      return state.settings.orientation === 'vertical'
        ? {w: crossAxis, h: mainAxis}
        : {w: mainAxis, h: crossAxis};
    }

    function renderBar() {
      const vertical = state.settings.orientation === 'vertical';
      const buttons = state.settings.buttons;
      root.innerHTML = `<div class="float-bar ${vertical ? 'is-vertical' : ''}" role="toolbar" aria-label="工作笔记快捷悬浮栏">
        <span class="float-grip" title="按住拖动位置 · 右键更多选项" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        ${buttons.map(kind => `<button type="button" class="float-btn ${activeHighlight === kind ? 'is-active' : ''}" data-kind="${kind}" title="${esc(BUTTON_LABELS[kind])}（右键可关闭悬浮窗）" aria-label="${esc(BUTTON_LABELS[kind])}">${iconMarkup(kind)}</button>`).join('')}
      </div>`;
      const size = computeBarSize();
      post(`float-bar-state:${state.settings.enabled ? '1' : '0'}:${size.w}:${size.h}:${state.settings.orientation}`);
      resetIdle();
    }

    let dragCandidate = null;
    document.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      if (event.target.closest('.float-grip')) {
        event.preventDefault();
        post('float-drag');
        return;
      }
      const btn = event.target.closest('.float-btn');
      if (btn) {
        dragCandidate = {x: event.screenX, y: event.screenY, kind: btn.dataset.kind, dragged: false};
      }
    });

    document.addEventListener('pointermove', event => {
      resetIdle();
      if (!dragCandidate || dragCandidate.dragged) return;
      if (Math.hypot(event.screenX - dragCandidate.x, event.screenY - dragCandidate.y) > 5) {
        dragCandidate.dragged = true;
        post('float-drag');
      }
    });

    window.addEventListener('pointerup', () => {
      if (dragCandidate && !dragCandidate.dragged) {
        post('float-open:' + dragCandidate.kind);
      }
      dragCandidate = null;
    });

    document.addEventListener('pointerenter', resetIdle);
    document.addEventListener('pointerleave', resetIdle);

    document.addEventListener('contextmenu', event => {
      event.preventDefault();
      post('float-menu');
    });

    if (hasNative) {
      window.chrome.webview.addEventListener('message', async event => {
        const msg = event.data;
        if (msg === 'sync' || msg?.type === 'sync') {
          try {
            await refreshState();
            renderBar();
          } catch {}
        } else if (msg?.type === 'active-kind') {
          activeHighlight = msg.kind || '';
          renderBar();
        }
      });
    }

    refreshState().then(renderBar).catch(() => renderBar());
    return;
  }

  /* ── Mode 2: Quick-Capture Card ────────────────────────────────────────── */
  function syncCaptureHeight() {
    requestAnimationFrame(() => {
      const card = root.querySelector('.capture-card');
      if (card) {
        const h = Math.ceil(card.getBoundingClientRect().height);
        post(`float-capture-height:${Math.max(76, h)}`);
      }
    });
  }

  function currentDraftValue() {
    return (state.drafts[state.activeCaptureKind] || '').trim();
  }

  function renderCapture(focusInput = false) {
    const kind = state.activeCaptureKind;
    const draft = state.drafts[kind] || '';
    const multiline = kind === 'note';
    const pLabel = PRIORITY_CYCLES.find(([q]) => q === state.taskPriority)?.[1] || '不紧急不重要';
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
      metaLeft = `<button type="button" class="capture-badge" id="fc-cycle-priority" title="点击可切换四象限优先级（默认：不紧急不重要）">优先级：${esc(pLabel)}</button>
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
        <button type="button" class="capture-link-btn" data-open-main="${kind === 'note' ? 'notes' : kind === 'requirement' ? 'projects' : 'home'}" title="在工作笔记主窗口中打开">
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
