/* Pearl Glass interactions, adapted from scaffold-master (MIT), commit 577079e9.
   Its GSAP timing/easing and material vocabulary are retained; business handlers stay in app/v2*.js. */
(() => {
  const appearance = WorkNotesAppearance;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const skip = () => reducedQuery.matches || appearance.value.motion === 'reduced' || document.hidden || !window.gsap;
  const ease = { reveal: 'expo.out', glide: 'power4.out', exit: 'power2.in', settle: 'back.out(1.6)' };
  const liquidThemes = [
    ['workbench', '一体平面', '薄荷绿与水墨山景 · 独立消息栏和对话栏'],
    ['tahoe', '晴光浮岛', '浅色晨曦液态玻璃 · 左悬浮岛与顶周历'],
    ['prism', '曜石棱镜', '深空光学液态玻璃 · 顶悬浮坞与满宽三栏'],
    ['celadon', '水墨琉璃', '东方青瓷液态玻璃 · 极简图标轨与一体桌板'],
    ['ink-paper', '暖灰墨蓝', '暖灰背景、墨蓝操作与淡暖鼠标光晕'],
  ];
  const themes = [['light','珍珠浅色'],['dark','曜石深色'],['ocean','雾蓝'],['forest','森林'],['sand','暖砂'],['garden','花园手记'],['auto','跟随系统']];
  let appearanceNotice = '';
  const segmented = (key, options) => `<div class="pearl-segmented" role="group" aria-label="${key === 'density' ? '内容密度' : '动态效果'}">${options.map(([value, label]) => `<button type="button" data-action="pearl-preference" data-key="${key}" data-value="${value}" aria-pressed="${appearance.value[key] === value}">${label}</button>`).join('')}</div>`;
  function themeCardMarkup(id, label, desc = '') {
    const previewInner = id === 'workbench'
      ? '<span class="wb-prev-top"><i></i><b></b></span><span class="wb-prev-body"><i></i><b></b><em></em></span>'
      : id === 'prism'
      ? '<span class="lg-prev-dock"><i></i><b></b><i></i></span><span class="lg-prev-cols"><em></em><em></em><em></em></span>'
      : id === 'celadon' || id === 'ink-paper'
      ? '<span class="lg-prev-slim"><i></i><i></i><i></i></span><span class="lg-prev-wings"><b></b><em></em></span>'
      : id === 'tahoe'
      ? '<span class="lg-prev-island"><i></i><i></i><i></i></span><span class="lg-prev-stage"><b></b><em></em></span>'
      : '<span class="pearl-preview-rail"><i></i><i></i><i></i></span><span class="pearl-preview-main"><i></i><b></b><em></em></span>';
    return `<button type="button" class="pearl-theme-card ${desc ? 'lg-theme-card' : ''}" role="radio" aria-checked="${appearance.value.theme === id}" tabindex="${appearance.value.theme === id ? '0' : '-1'}" data-action="pearl-theme" data-theme="${id}" aria-label="${label}"><span class="pearl-theme-preview" data-preview="${id}" aria-hidden="true">${previewInner}</span><span class="lg-theme-meta"><span><strong>${label}</strong>${desc ? `<small>${desc}</small>` : ''}</span><span class="pearl-theme-check" aria-hidden="true">✓</span></span></button>`;
  }
  function appearanceContent() {
    return `<div class="pearl-appearance"><section class="panel"><h2>工作台主题</h2><p class="hint">点击主题即可预览，选择会保存在本机。</p><div class="pearl-theme-grid lg-theme-grid" role="radiogroup" aria-label="液态玻璃主题">${liquidThemes.map(([id, label, desc]) => themeCardMarkup(id, label, desc)).join('')}</div></section><section class="panel"><h2>经典外观</h2><p class="hint">保留原有珍珠玻璃、深色及插画外观；跟随系统会随操作系统自动切换浅色与深色。</p><div class="pearl-theme-grid" role="radiogroup" aria-label="经典界面主题">${themes.map(([id, label]) => themeCardMarkup(id, label)).join('')}</div></section><section class="panel"><div class="pearl-preference"><div><strong>内容密度</strong><p class="hint">调整列表间距、卡片留白与控件高度。</p></div>${segmented('density',[['comfy','宽松'],['regular','标准'],['compact','紧凑']])}</div><div class="pearl-preference"><div><strong>动态效果</strong><p class="hint">页面入场、导航滑动、按钮反馈与弹窗展开。系统的减少动态效果设置始终优先。</p></div>${segmented('motion',[['full','完整动效'],['reduced','减少动效']])}</div></section><p class="hint" id="pearl-preference-status" role="status">${esc(appearanceNotice)}</p></div>`;
  }
  const legacySettings = settingsView;
  settingsView = function() {
    const view = document.createElement('div');
    view.innerHTML = legacySettings();
    const tabs = view.querySelector('.settings-tabs');
    tabs?.insertAdjacentHTML('beforeend', `<button class="tab ${V22.settingsTab === 'appearance' ? 'active' : ''}" role="tab" aria-selected="${V22.settingsTab === 'appearance'}" data-action="v22-settings-tab" data-tab="appearance">外观设置</button>`);
    if (V22.settingsTab === 'appearance') {
      [...view.children].forEach(child => { if (!child.matches('.page-head,.settings-tabs')) child.remove(); });
      view.insertAdjacentHTML('beforeend', appearanceContent());
    }
    return view.innerHTML;
  };
  const initialTab = new URLSearchParams(location.search).get('tab');
  if (initialTab === 'appearance') V22.settingsTab = 'appearance';

  const legacyHandle = handleV2;
  handleV2 = async function(action, el) {
    if (action === 'pearl-theme' || action === 'pearl-preference') {
      const patch = action === 'pearl-theme' ? { theme: el.dataset.theme } : { [el.dataset.key]: el.dataset.value };
      appearance.update(patch);
      appearanceNotice = '正在保存外观偏好…';
      syncAppearanceControls();
      try { await appearance.persist(); appearanceNotice = '外观偏好已保存在本机。'; }
      catch { appearanceNotice = '外观已应用，但保存失败，请重新选择以重试。'; }
      const status = document.getElementById('pearl-preference-status'); if (status) status.textContent = appearanceNotice;
      return true;
    }
    if (action === 'pearl-open-appearance') {
      // Enter through existing navigation guards before changing the settings tab.
      if (state.page === 'settings') await legacyHandle('v22-settings-tab', { dataset: { tab: 'appearance' } });
      else { V22.settingsTab = 'appearance'; page('settings'); }
      return true;
    }
    return legacyHandle(action, el);
  };
  function syncAppearanceControls() {
    document.querySelectorAll('[data-action="pearl-theme"]').forEach(el => {
      const active = el.dataset.theme === appearance.value.theme;
      el.setAttribute('aria-checked', String(active)); el.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('[data-action="pearl-preference"]').forEach(el => el.setAttribute('aria-pressed', String(appearance.value[el.dataset.key] === el.dataset.value)));
  }
  document.addEventListener('keydown', event => {
    const el = event.target.closest('[data-action="pearl-theme"]');
    if (!el || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...document.querySelectorAll('[data-action="pearl-theme"]')];
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (buttons.indexOf(el) + (['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length;
    buttons[index].focus(); buttons[index].click();
  });

  if (!document.querySelector('.liquid-ambient')) {
    const ambient = document.createElement('div');
    ambient.className = 'liquid-ambient';
    ambient.setAttribute('aria-hidden', 'true');
    ambient.innerHTML = '<span></span><span></span><span></span>';
    document.body.prepend(ambient);
  }
  const sidebar = document.querySelector('.sidebar');
  const thumb = sidebar.querySelector('.pearl-nav-thumb');
  const topbar = document.querySelector('.pearl-topbar');
  if (!topbar.querySelector('.wb-topbar-left')) {
    const left = document.createElement('div');
    left.className = 'wb-topbar-left';
    left.innerHTML = '<span class="wb-top-brand"><svg class="ui-icon" aria-hidden="true"><use href="#i-records"/></svg><strong>工作笔记</strong></span>';
    topbar.prepend(left);
  }
  function syncThumb(instant = false) {
    const active = sidebar.querySelector('.nav-item.active');
    if (!active || matchMedia('(max-width:767px)').matches) return;
    const isTopDock = document.documentElement.dataset.theme === 'prism';
    const railRect = sidebar.getBoundingClientRect(), rect = active.getBoundingClientRect();
    const y = rect.top - railRect.top + sidebar.scrollTop;
    const x = rect.left - railRect.left + sidebar.scrollLeft;
    if (!isTopDock) {
      if (window.gsap) gsap.set(thumb, { x: 0, clearProps: 'width' });
      else { thumb.style.width = ''; }
      if (skip() || instant) { if (window.gsap) gsap.set(thumb, { y, height: rect.height }); else thumb.style.transform = `translateY(${y}px)`; }
      else gsap.to(thumb, { y, height: rect.height, duration: .52, ease: ease.glide, overwrite: true });
    } else {
      if (skip() || instant) {
        if (window.gsap) gsap.set(thumb, { x, y, width: rect.width, height: rect.height });
        else { thumb.style.width = rect.width + 'px'; thumb.style.height = rect.height + 'px'; thumb.style.transform = `translate(${x}px,${y}px)`; }
      } else {
        gsap.to(thumb, { x, y, width: rect.width, height: rect.height, duration: .52, ease: ease.glide, overwrite: true });
      }
    }
  }
  new ResizeObserver(() => syncThumb(true)).observe(sidebar);
  window.addEventListener('resize', () => syncThumb(true));
  sidebar.addEventListener('transitionend', () => syncThumb(true));
  sidebar.addEventListener('scroll', () => syncThumb(true), { passive: true });

  const legacyPaper = renderPaper;
  let lastSurface = '', pageTimeline;
  renderPaper = function(markup) {
    const surface = state.page + (state.page === 'settings' ? ':' + V22.settingsTab : '');
    const changed = surface !== lastSurface;
    if (pageTimeline) { pageTimeline.progress(1); pageTimeline.kill(); pageTimeline = null; }
    const oldTab = main.querySelector('.settings-tabs .tab.active')?.getBoundingClientRect();
    // A noninteractive visual copy gives the old surface its 180ms exit, while the
    // original synchronous render/focus/unsaved handling remains authoritative.
    let ghost;
    if (changed && lastSurface && !skip()) {
      const rect = main.getBoundingClientRect(), computed = getComputedStyle(main);
      ghost = main.cloneNode(true); ghost.removeAttribute('id'); ghost.classList.add('pearl-page-ghost');
      ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
      ghost.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      ghost.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;padding:${computed.padding};display:grid;grid-template-rows:auto minmax(0,1fr);overflow:hidden;z-index:4;pointer-events:none;background:var(--ghost-bg,var(--canvas))`;
      document.body.appendChild(ghost);
      gsap.to(ghost, { opacity: 0, scale: .988, duration: .18, ease: ease.exit, onComplete: () => ghost.remove() });
    }
    legacyPaper(markup);
    lastSurface = surface;
    const scroll = document.getElementById('page-scroll');
    const syncTopbar = () => topbar.classList.toggle('is-scrolled', scroll.scrollTop > 8);
    scroll.addEventListener('scroll', syncTopbar, { passive: true }); syncTopbar();
    syncThumb();
    syncAppearanceControls();
    revealCompleted(); tweenNumbers(); pulseNav();
    const tabs = main.querySelector('.settings-tabs'), targetTab = tabs?.querySelector('.tab.active');
    if (tabs && targetTab && !skip()) {
      tabs.classList.add('pearl-sliding');
      const tabThumb = document.createElement('span'); tabThumb.className = 'pearl-tab-thumb'; tabThumb.ariaHidden = 'true'; tabs.prepend(tabThumb);
      const rect = tabs.getBoundingClientRect(), target = targetTab.getBoundingClientRect();
      gsap.fromTo(tabThumb, { x: (oldTab?.left ?? target.left) - rect.left - tabs.clientLeft, width: oldTab?.width ?? target.width }, { x: target.left - rect.left - tabs.clientLeft, width: target.width, duration: .52, ease: ease.glide });
    }
    // Glow sits behind content; it never intercepts editor, drag or click events.
    main.querySelectorAll('.goals-panel,.home-side,.pearl-theme-card').forEach(el => {
      el.classList.add('pearl-glow');
      const glow = document.createElement('span'); glow.className = 'pearl-glow-layer'; glow.ariaHidden = 'true'; el.prepend(glow);
    });
    if (skip() || !changed) return;
    const items = [...scroll.children];
    pageTimeline = gsap.timeline({ delay: ghost ? .12 : 0 });
    const actions=main.querySelector('.page-head:not(.is-empty)');
    if(actions)pageTimeline.fromTo(actions, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: .62, ease: ease.reveal, clearProps: 'opacity,transform' }, 0);
    if (items.length) pageTimeline.fromTo(items, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: .72, stagger: .045, ease: ease.reveal, clearProps: 'opacity,transform' }, .04);
  };

  const pressed = new Set();
  function release() {
    pressed.forEach(el => {
      if (!el.isConnected || !window.gsap) return;
      if (skip()) gsap.set(el, { clearProps: 'transform' });
      else gsap.to(el, { scale: 1, duration: .46, ease: ease.settle, overwrite: 'auto', clearProps: 'transform' });
    });
    pressed.clear();
  }
  let lastPointer = null;
  function ripple(button, x, y) {
    if (skip()) return;
    const rect = button.getBoundingClientRect(), px = x === undefined ? rect.width / 2 : x - rect.left, py = y === undefined ? rect.height / 2 : y - rect.top;
    const radius = Math.max(Math.hypot(px, py), Math.hypot(rect.width - px, py), Math.hypot(px, rect.height - py), Math.hypot(rect.width - px, rect.height - py));
    let clip = button.querySelector(':scope > .pearl-ripple-clip');
    if (!clip) { clip = document.createElement('span'); clip.className = 'pearl-ripple-clip'; clip.ariaHidden = 'true'; button.appendChild(clip); }
    const dot = document.createElement('span'); dot.className = 'pearl-ripple-dot'; clip.appendChild(dot);
    gsap.set(dot, { left: px, top: py, xPercent: -50, yPercent: -50 });
    gsap.timeline({ onComplete: () => { dot.remove(); if (!clip.children.length) clip.remove(); } })
      .to(dot, { scale: radius * 2.2 / 20, duration: .62, ease: ease.reveal }, 0)
      .to(dot, { opacity: 0, duration: .42 }, .2);
  }
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    lastPointer = { x: event.clientX, y: event.clientY, at: performance.now() };
    if (skip()) return;
    const el = event.target.closest('.primary-btn,.outline-btn,.quiet-btn,.text-btn,.nav-item,.tab,.priority-chip,.pearl-theme-card,.pearl-segmented button');
    if (!el || el.disabled || el.closest('.rte-toolbar')) return;
    pressed.add(el); gsap.to(el, { scale: .955, duration: .14, ease: 'power2.out', overwrite: 'auto' });
    if (el.matches('.primary-btn')) ripple(el, event.clientX, event.clientY);
  }, { passive: true });
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  window.addEventListener('blur', release);
  document.addEventListener('keydown', event => {
    if (!['Enter',' '].includes(event.key)) return;
    lastPointer = null;
    const button = event.target.closest('.primary-btn');
    if (button && !button.disabled) ripple(button);
  });
  document.addEventListener('pointerover', event => {
    if (skip() || !matchMedia('(hover:hover)').matches) return;
    const el = event.target.closest('.pearl-theme-card,.report-arrow');
    if (el && !el.contains(event.relatedTarget)) gsap.to(el, { y: -3, duration: .34, ease: ease.glide, overwrite: 'auto' });
  });
  document.addEventListener('pointerout', event => {
    const el = event.target.closest('.pearl-theme-card,.report-arrow');
    if (el && !el.contains(event.relatedTarget) && window.gsap) gsap.to(el, { y: 0, duration: skip() ? 0 : .42, ease: ease.settle, overwrite: 'auto' });
  });
  let glowFrame = 0;
  document.addEventListener('pointermove', event => {
    if (skip() || glowFrame || !matchMedia('(hover:hover)').matches) return;
    const el = event.target.closest('.pearl-glow'); if (!el) return;
    const x = event.clientX, y = event.clientY;
    glowFrame = requestAnimationFrame(() => { const rect = el.getBoundingClientRect(); el.style.setProperty('--px', `${x - rect.left}px`); el.style.setProperty('--py', `${y - rect.top}px`); glowFrame = 0; });
  }, { passive: true });

  // Observe dialog visibility so existing validation, promises and close guards own their lifecycle.
  const observer = new MutationObserver(records => {
    if (skip()) return;
    for (const record of records) {
      const el = record.target;
      if (!el.matches('dialog')) continue;
      gsap.killTweensOf(el);
      if (!el.open) { gsap.set(el, { clearProps: 'opacity,transform,transformOrigin' }); continue; }
      const rect = el.getBoundingClientRect();
      const pointer = lastPointer && performance.now() - lastPointer.at < 600 ? lastPointer : null;
      const origin = pointer ? `${Math.min(Math.max(pointer.x - rect.left, -rect.width * .25), rect.width * 1.25)}px ${Math.min(Math.max(pointer.y - rect.top, -rect.height * .25), rect.height * 1.25)}px` : '50% 50%';
      const drawer = el.id === 'rq-dialog';
      gsap.fromTo(el, drawer ? { opacity: 0, x: 36 } : { opacity: 0, scale: pointer ? .86 : .975, y: pointer ? 0 : 14, transformOrigin: origin }, { opacity: 1, x: 0, y: 0, scale: 1, duration: drawer ? .52 : .48, ease: ease.reveal, clearProps: 'opacity,transform,transformOrigin' });
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  const oldToast = toast;
  toast = function(message, isError = false) {
    oldToast(message, isError);
    if (skip()) return;
    gsap.fromTo(toastBox, { opacity: 0, y: 16, scale: .96 }, { opacity: 1, y: 0, scale: 1, duration: .46, ease: ease.settle, clearProps: 'opacity,transform' });
    gsap.fromTo(toastBox.querySelector('.ui-icon'), { scale: .6 }, { scale: 1, duration: .42, ease: ease.settle, clearProps: 'transform' });
  };
  function finishMotion() {
    if (!window.gsap) return;
    gsap.globalTimeline.getChildren(false, true, true).forEach(t => t.progress(1, false));
    release();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) finishMotion(); });
  reducedQuery.addEventListener('change', () => { if (skip()) finishMotion(); });
  document.addEventListener('work-notes-appearance', () => { if (skip()) finishMotion(); syncAppearanceControls(); requestAnimationFrame(() => syncThumb(true)); });
  if (!skip()) gsap.fromTo('.brand,.nav-list,.pearl-topbar>*', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: .6, stagger: .06, ease: ease.reveal, clearProps: 'opacity,transform' });

  // ── 交互增强（阶段 2）──────────────────────────────────────────────────
  // 约束：所有变更都走 mutate → load → render 全量重渲染，DOM 会被替换。
  // 因此动效一律在重渲染后以「标记式入场」实现，不依赖原节点、不改业务逻辑。
  // 全部受 skip() 守卫，motion=reduced 与系统减少动态效果时自动降级。

  // 1) 完成反馈：勾选后重渲染，对刚完成的事项做淡入与标题归位
  const completedIds = new Set();
  document.addEventListener('change', event => {
    const box = event.target.closest('.task-checkbox, .daily-task-checkbox');
    if (!box || !box.checked || !box.dataset.id) return;
    completedIds.add(box.dataset.id);
  }, true);

  function revealCompleted() {
    if (!completedIds.size) return;
    const ids = [...completedIds];
    completedIds.clear();
    if (skip()) return;
    ids.forEach(id => {
      const card = document.querySelector(`[data-task-id="${CSS.escape(id)}"]`);
      if (!card || !card.classList.contains('completed')) return;
      const title = card.querySelector('.task-title, .daily-task-title');
      gsap.fromTo(card, { opacity: .3 }, { opacity: 1, duration: .46, ease: ease.reveal, clearProps: 'opacity' });
      if (title) gsap.fromTo(title, { x: -8 }, { x: 0, duration: .52, ease: ease.settle, clearProps: 'transform' });
    });
  }

  // 2) 统计数字：仅在文本真正变化时反馈，跨重渲染用签名比对
  let numberSignature = '';
  function tweenNumbers() {
    const nodes = [...document.querySelectorAll('.matrix-total, .task-count')];
    if (!nodes.length) return;
    const signature = nodes.map(node => node.textContent).join('|');
    const changed = numberSignature && numberSignature !== signature;
    numberSignature = signature;
    if (!changed || skip()) return;
    nodes.forEach(node => gsap.fromTo(node,
      { opacity: .4, y: 4 },
      { opacity: 1, y: 0, duration: .38, ease: ease.settle, clearProps: 'opacity,transform' }));
  }

  // 3) 移动端底部导航：桌面滑块在 ≤767px 被跳过，这里补一个轻量切换反馈
  let lastActiveNav = null;
  function pulseNav() {
    if (skip() || !matchMedia('(max-width:767px)').matches) return;
    const active = document.querySelector('.sidebar .nav-item.active');
    if (!active || active === lastActiveNav) return;
    const first = lastActiveNav === null;
    lastActiveNav = active;
    if (first) return;
    gsap.fromTo(active, { scale: .9 }, { scale: 1, duration: .42, ease: ease.settle, clearProps: 'transform' });
  }

  // 4) Toast 退场：app.js 在 4100ms 直接切 display，这里提前做淡出衔接
  let toastExitTimer = 0;
  const toastWithEnter = toast;
  toast = function(message, isError = false) {
    toastWithEnter(message, isError);
    clearTimeout(toastExitTimer);
    if (skip()) return;
    toastExitTimer = setTimeout(() => {
      gsap.to(toastBox, { opacity: 0, y: 8, duration: .3, ease: ease.exit });
    }, 3700);
  };
})();
