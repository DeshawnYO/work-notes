/* Desktop global floating Liquid Glass toolbar settings & native bridge. */
(() => {
  const FLOAT_BUTTON_META = [
    {
      id: 'task',
      label: '录入待办事项',
      desc: '轻量化速记框，回车或点击右侧对勾即存，默认归入「不紧急不重要」象限。',
      badgeClass: 'is-task',
    },
    {
      id: 'note',
      label: '录入随手记录',
      desc: '随时记录一闪而过的想法与备忘，回车即存至「随手记录 / 收件箱」。',
      badgeClass: 'is-note',
    },
    {
      id: 'requirement',
      label: '录入需求',
      desc: '选择所属项目后输入一句话需求，由 AI 自动整理字段并写入当月需求表。',
      badgeClass: 'is-req',
    },
  ];

  function floatIconSvg(id) {
    if (id === 'task') {
      return `<svg viewBox="0 0 24 24" class="float-bespoke-icon" aria-hidden="true">
        <defs>
          <linearGradient id="fgi-task-card" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#60A5FA" stop-opacity="0.32"/><stop offset="100%" stop-color="#2563EB" stop-opacity="0.16"/></linearGradient>
          <linearGradient id="fgi-task-badge" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#2563EB"/></linearGradient>
        </defs>
        <rect x="3.5" y="4" width="13.5" height="16" rx="3.8" fill="url(#fgi-task-card)" stroke="#2563EB" stroke-width="1.6"/>
        <path d="M8 4V3a1.2 1.2 0 0 1 1.2-1.2h2.1A1.2 1.2 0 0 1 12.5 3v1M7 9.2h6.2M7 12.8h4" stroke="#2563EB" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="16.8" cy="16.6" r="5.2" fill="url(#fgi-task-badge)"/>
        <path d="m14.5 16.6 1.6 1.7 3.1-3.3" fill="none" stroke="#FFFFFF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    }
    if (id === 'note') {
      return `<svg viewBox="0 0 24 24" class="float-bespoke-icon" aria-hidden="true">
        <defs>
          <linearGradient id="fgi-note-sheet" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34D399" stop-opacity="0.30"/><stop offset="100%" stop-color="#0D9488" stop-opacity="0.14"/></linearGradient>
          <linearGradient id="fgi-note-pen" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2DD4BF"/><stop offset="100%" stop-color="#0F766E"/></linearGradient>
        </defs>
        <path d="M4.2 6.2A2.7 2.7 0 0 1 6.9 3.5h6.7l3.6 3.6v3.4M4.2 6.2v11.6a2.7 2.7 0 0 0 2.7 2.7h5.2" fill="url(#fgi-note-sheet)" stroke="#0D9488" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M7.5 9.2h5.2M7.5 12.8h3.6" stroke="#0D9488" stroke-width="1.6" stroke-linecap="round"/>
        <path d="m13.6 16.4 5.5-5.5a1.75 1.75 0 0 1 2.48 2.48l-5.5 5.5-3.35.87.87-3.35Z" fill="url(#fgi-note-pen)"/>
        <path d="m17.8 12.2 2.1 2.1" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>
      </svg>`;
    }
    return `<svg viewBox="0 0 24 24" class="float-bespoke-icon" aria-hidden="true">
      <defs>
        <linearGradient id="fgi-req-block" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#A78BFA" stop-opacity="0.32"/><stop offset="100%" stop-color="#6366F1" stop-opacity="0.16"/></linearGradient>
        <linearGradient id="fgi-req-star" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#C084FC"/><stop offset="100%" stop-color="#6366F1"/></linearGradient>
      </defs>
      <rect x="3.5" y="4.5" width="7.2" height="7.2" rx="2.3" fill="url(#fgi-req-block)" stroke="#6366F1" stroke-width="1.6"/>
      <rect x="3.5" y="13.8" width="7.2" height="6.4" rx="2.2" fill="url(#fgi-req-block)" stroke="#6366F1" stroke-width="1.6"/>
      <rect x="12.8" y="13.8" width="7.4" height="6.4" rx="2.2" fill="url(#fgi-req-block)" stroke="#6366F1" stroke-width="1.6"/>
      <path d="m16.6 2.8 1.45 3.45L21.5 7.7l-3.45 1.45-1.45 3.45-1.45-3.45L11.7 7.7l3.45-1.45L16.6 2.8Z" fill="url(#fgi-req-star)"/>
    </svg>`;
  }

  let floatSaving = false;
  const isDesktopShell = Boolean(window.WorkNotesDesktop && window.chrome?.webview);

  function notifyDesktopFloating(command = 'floating-sync') {
    if (isDesktopShell) {
      window.chrome.webview.postMessage(command);
    }
  }

  const initialTab = new URLSearchParams(location.search).get('tab');
  if (initialPage === 'settings' && initialTab === 'floating') {
    V22.settingsTab = 'floating';
  }

  function currentFloatSettings() {
    return state.data?.floating_widget || {
      enabled: true,
      buttons: ['task', 'note', 'requirement'],
      orientation: 'horizontal',
      last_project_id: '',
    };
  }

  function floatingSettingsMarkup() {
    const cfg = currentFloatSettings();
    const activeButtons = FLOAT_BUTTON_META.filter(item => cfg.buttons.includes(item.id));
    const previewBar = `<div class="float-preview-stage" aria-label="桌面悬浮窗实时预览">
      <div class="float-preview-pill ${cfg.orientation === 'vertical' ? 'is-vertical' : ''} ${cfg.enabled ? '' : 'is-disabled'}">
        <span class="float-preview-grip" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        ${activeButtons.map(b => `<span class="float-preview-btn ${b.badgeClass}" title="${attr(b.label)}">${floatIconSvg(b.id)}</span>`).join('')}
      </div>
      <span class="float-preview-caption">${cfg.enabled ? (isDesktopShell ? '已在桌面全局置顶显示 · 右键悬浮窗可快速关闭' : '配置已保存 · 使用 Windows 桌面版运行时将在桌面全局显示') : '当前已关闭桌面悬浮窗'}</span>
    </div>`;

    return `<div class="v22-settings-content floating-settings-wrap">
      <section class="panel settings-card">
        <div class="spread float-settings-head">
          <div>
            <h2>桌面全局悬浮窗</h2>
            <p class="hint">类似输入法悬浮工具栏的极简液态玻璃组件，常驻电脑桌面最上层，不抢占当前软件焦点；支持右键一键关闭。</p>
          </div>
        </div>
        ${previewBar}
        <label class="v25-switch float-master-switch">
          <input type="checkbox" role="switch" id="float-widget-enabled" ${cfg.enabled ? 'checked' : ''} ${floatSaving ? 'disabled' : ''}>
          <span><strong>启用桌面全局悬浮窗</strong><small>开启后无论正在使用浏览器、办公软件还是聊天工具，均可从桌面直接录入。</small></span>
        </label>
      </section>

      <section class="panel settings-card">
        <h2>展示按钮配置</h2>
        <p class="hint">自由勾选需要在悬浮窗中显示的按钮（可只保留任意 1 个按钮，也可组合展示多个，悬浮条尺寸将自动收缩贴合）。</p>
        <div class="float-btn-check-list">
          ${FLOAT_BUTTON_META.map(item => {
            const checked = cfg.buttons.includes(item.id);
            return `<label class="float-btn-check-card ${checked ? 'is-checked' : ''}">
              <input type="checkbox" data-float-btn="${item.id}" ${checked ? 'checked' : ''} ${floatSaving ? 'disabled' : ''}>
              <span class="float-btn-icon-box ${item.badgeClass}">${floatIconSvg(item.id)}</span>
              <span class="float-btn-meta">
                <strong>${esc(item.label)}</strong>
                <small>${esc(item.desc)}</small>
              </span>
            </label>`;
          }).join('')}
        </div>
      </section>

      <section class="panel settings-card">
        <h2>工具栏形态与位置</h2>
        <div class="pearl-preference">
          <div>
            <strong>排列方向</strong>
            <p class="hint">支持横向输入法条形态，或竖向贴边胶囊形态。</p>
          </div>
          <div class="pearl-segmented" role="group" aria-label="悬浮窗排列方向">
            <button type="button" data-action="float-orientation" data-value="horizontal" aria-pressed="${cfg.orientation === 'horizontal'}" ${floatSaving ? 'disabled' : ''}>横向工具栏</button>
            <button type="button" data-action="float-orientation" data-value="vertical" aria-pressed="${cfg.orientation === 'vertical'}" ${floatSaving ? 'disabled' : ''}>竖向工具栏</button>
          </div>
        </div>
        <div class="pearl-preference">
          <div>
            <strong>悬浮窗桌面位置</strong>
            <p class="hint">平时可按住悬浮窗左侧握把任意拖动并自动记忆坐标；外接显示器变化时可一键归位。</p>
          </div>
          <button type="button" class="outline-btn" data-action="float-reset-pos" ${!isDesktopShell ? 'disabled title="桌面客户端运行中可用"' : ''}>重置默认位置</button>
        </div>
      </section>
    </div>`;
  }

  const prevSettingsView = settingsView;
  settingsView = function() {
    const view = document.createElement('div');
    view.innerHTML = prevSettingsView();
    const tabs = view.querySelector('.settings-tabs');
    tabs?.insertAdjacentHTML('beforeend', `<button class="tab ${V22.settingsTab === 'floating' ? 'active' : ''}" role="tab" aria-selected="${V22.settingsTab === 'floating'}" data-action="v22-settings-tab" data-tab="floating">桌面悬浮窗</button>`);
    if (V22.settingsTab === 'floating') {
      [...view.children].forEach(child => {
        if (!child.matches('.page-head,.settings-tabs')) child.remove();
      });
      view.insertAdjacentHTML('beforeend', floatingSettingsMarkup());
    }
    return view.innerHTML;
  };

  async function saveFloatPatch(patch, successMsg, focusId = '') {
    if (floatSaving) return;
    floatSaving = true;
    try {
      const saved = await api('/api/floating-widget', {method: 'POST', body: patch});
      state.data.floating_widget = saved;
      notifyDesktopFloating('floating-sync');
      if (successMsg) toast(successMsg);
    } catch (error) {
      toast(error.message, true);
    } finally {
      floatSaving = false;
      if (state.page === 'settings' && V22.settingsTab === 'floating') {
        render();
        if (focusId) document.getElementById(focusId)?.focus({preventScroll: true});
      }
    }
  }

  document.addEventListener('change', event => {
    const el = event.target;
    if (el.id === 'float-widget-enabled') {
      void saveFloatPatch({enabled: el.checked}, el.checked ? '已开启桌面全局悬浮窗' : '已关闭桌面全局悬浮窗', 'float-widget-enabled');
      return;
    }
    if (el.dataset.floatBtn) {
      const cfg = currentFloatSettings();
      const set = new Set(cfg.buttons);
      if (el.checked) set.add(el.dataset.floatBtn);
      else set.delete(el.dataset.floatBtn);
      if (set.size === 0) {
        el.checked = true;
        toast('请至少保留 1 个展示按钮；如需隐藏悬浮窗请关闭上方总开关', true);
        return;
      }
      const nextButtons = ['task', 'note', 'requirement'].filter(id => set.has(id));
      void saveFloatPatch({buttons: nextButtons}, '悬浮窗展示按钮已更新');
    }
  });

  const prevHandle = handleV2;
  handleV2 = async function(action, el) {
    if (action === 'float-orientation') {
      await saveFloatPatch({orientation: el.dataset.value}, '悬浮窗排列方向已更新');
      return true;
    }
    if (action === 'float-reset-pos') {
      notifyDesktopFloating('floating-reset-position');
      toast('已重置桌面悬浮窗位置');
      return true;
    }
    return prevHandle(action, el);
  };

  document.addEventListener('work-notes-appearance', () => {
    notifyDesktopFloating('floating-sync');
  });

  if (isDesktopShell) {
    window.chrome.webview.addEventListener('message', async event => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'floating-updated' && msg.settings) {
        if (state.data) {
          state.data.floating_widget = msg.settings;
          if (state.page === 'settings' && V22.settingsTab === 'floating') render();
        }
      } else if (msg.type === 'floating-data-saved') {
        try {
          await load();
          if (msg.kind === 'requirement' && state.page === 'projects' && state.projectTab === '需求' && typeof rqLoad === 'function') {
            await rqLoad();
          }
        } catch {}
      } else if (msg.type === 'open-floating-settings') {
        V22.settingsTab = 'floating';
        page('settings');
      }
    });
  }
})();
