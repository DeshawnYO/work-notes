/* GitHub Releases update checker, bottom-right toast card, and native installer handoff. */
(() => {
  const U = {
    info: null,
    dismissed: false,
    notesOpen: false,
    pollTimer: null,
    autoChecked: false,
    installTriggeredFor: '',
    userInitiatedError: false,
    busy: false,
  };

  function isDesktopBridge() {
    return Boolean(window.WorkNotesDesktop && window.chrome?.webview);
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function syncInfo(next) {
    if (!next || typeof next !== 'object') return;
    U.info = next;
    if (state.data) state.data.app_update = next;
    renderUpdateAlert();
    refreshUpdateSettingsCard();
    if (next.state === 'downloading' || next.state === 'verifying') {
      schedulePoll();
    } else {
      clearPoll();
    }
    if (next.state === 'ready' && next.latest_version && U.installTriggeredFor !== next.latest_version) {
      U.installTriggeredFor = next.latest_version;
      if (isDesktopBridge()) {
        toast('安装包校验通过，正在启动自动更新…');
        window.chrome.webview.postMessage('apply-update');
      }
    }
  }

  function clearPoll() {
    if (U.pollTimer) {
      clearTimeout(U.pollTimer);
      U.pollTimer = null;
    }
  }

  function schedulePoll() {
    clearPoll();
    U.pollTimer = setTimeout(async () => {
      U.pollTimer = null;
      try {
        const res = await api('/api/update/status');
        syncInfo(res);
      } catch {
        // Backend may have shut down during update handoff.
      }
    }, 450);
  }

  function shouldShowCornerCard(info) {
    if (!info) return false;
    if (info.state === 'downloading' || info.state === 'verifying' || info.state === 'ready') return true;
    if (info.state === 'error' && U.userInitiatedError) return true;
    if (info.state === 'available' && info.has_update) {
      if (U.dismissed) return false;
      if (info.skipped_version && info.skipped_version === info.latest_version) return false;
      return true;
    }
    return false;
  }

  function renderUpdateAlert() {
    const box = document.getElementById('app-update-alert');
    if (!box) return;
    const info = U.info || state.data?.app_update;
    if (!shouldShowCornerCard(info)) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const sizeText = formatSize(info.asset_size);
    const dlText = formatSize(info.downloaded_bytes);
    let body = '';
    if (info.state === 'downloading' || info.state === 'verifying') {
      const label = info.state === 'verifying'
        ? '正在校验安装包完整性（SHA-256）…'
        : `正在下载 V${esc(info.latest_version)}… ${info.progress}%${sizeText ? `（${dlText || '0 B'} / ${sizeText}）` : ''}`;
      body = `<div class="update-alert-head">${uiIcon('download')}<div><strong>正在准备更新</strong><p>${label}</p></div></div>
        <div class="update-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${info.progress}"><span style="width:${info.progress}%"></span></div>
        <div class="update-alert-actions"><button type="button" class="text-btn" data-action="update-cancel">取消下载</button></div>`;
    } else if (info.state === 'ready') {
      body = `<div class="update-alert-head">${uiIcon('check-circle')}<div><strong>V${esc(info.latest_version)} 已准备就绪</strong><p>校验通过且已自动备份数据库，安装完成后将自动重新打开。</p></div>
        <button type="button" class="notes-icon" data-action="update-dismiss" aria-label="稍后安装">${uiIcon('close')}</button></div>
        <div class="update-alert-actions">
          <button type="button" class="primary-btn" data-action="update-apply">立即重启并安装</button>
          <button type="button" class="text-btn" data-action="update-dismiss">稍后</button>
        </div>`;
    } else if (info.state === 'error') {
      body = `<div class="update-alert-head">${uiIcon('alert')}<div><strong>更新未能完成</strong><p>${esc(info.error || '请稍后重试或前往 GitHub 手动下载')}</p></div>
        <button type="button" class="notes-icon" data-action="update-dismiss" aria-label="关闭提示">${uiIcon('close')}</button></div>
        <div class="update-alert-actions">
          <button type="button" class="primary-btn" data-action="update-download">重试</button>
          <a class="outline-btn update-link-btn" href="${attr(info.html_url)}" target="_blank" rel="noopener noreferrer">前往 GitHub 下载</a>
        </div>`;
    } else {
      const notes = (info.notes || '').trim();
      const canAuto = Boolean(info.can_auto_install && isDesktopBridge());
      body = `<div class="update-alert-head">${uiIcon('spark')}<div><strong>发现新版本 V${esc(info.latest_version)}</strong><p>当前 V${esc(info.current_version)}${sizeText ? ' · ' + esc(sizeText) : ''}</p></div>
        <button type="button" class="notes-icon" data-action="update-dismiss" aria-label="稍后提醒">${uiIcon('close')}</button></div>
        ${notes ? `<div class="update-notes ${U.notesOpen ? 'is-open' : ''}">${esc(notes)}</div>` : ''}
        <div class="update-alert-actions">
          ${canAuto
            ? '<button type="button" class="primary-btn" data-action="update-download">立即更新</button>'
            : `<a class="primary-btn update-link-btn" href="${attr(info.html_url)}" target="_blank" rel="noopener noreferrer">前往 GitHub 下载</a>`}
          ${notes ? `<button type="button" class="text-btn" data-action="update-toggle-notes">${U.notesOpen ? '收起说明' : '更新说明'}</button>` : ''}
          <button type="button" class="text-btn" data-action="update-skip" data-version="${attr(info.latest_version)}">跳过此版本</button>
        </div>`;
    }
    box.innerHTML = `<section class="task-alert update-alert-card">${body}</section>`;
    box.hidden = false;
  }

  function updateSettingsMarkup() {
    const info = U.info || state.data?.app_update || {
      current_version: state.data?.product_version || '',
      state: 'idle',
      auto_check: true,
      mirror_base: '',
      skipped_version: '',
      repo: 'DeshawnYO/work-notes',
      releases_url: 'https://github.com/DeshawnYO/work-notes/releases/latest',
      html_url: 'https://github.com/DeshawnYO/work-notes/releases/latest',
    };
    const statusText = info.state === 'checking' ? '正在连接 GitHub 检查新版本…'
      : info.state === 'downloading' ? `正在下载 V${info.latest_version}（${info.progress}%）…`
      : info.state === 'verifying' ? '正在校验安装包 SHA-256…'
      : info.state === 'ready' ? `V${info.latest_version} 已下载并校验通过，随时可安装。`
      : info.state === 'available' && info.has_update ? `发现新版本 V${info.latest_version}${info.skipped_version === info.latest_version ? '（当前已跳过右下角提醒）' : ''}`
      : info.state === 'up_to_date' ? `当前已是最新版本（V${info.current_version}）`
      : info.state === 'error' ? info.error
      : `当前版本 V${info.current_version}，支持从 GitHub Release 检查更新。`;
    const canAuto = Boolean(info.can_auto_install && isDesktopBridge());
    return `<section class="panel settings-card" id="app-update-settings-card">
      <h2>软件更新</h2>
      <p class="hint">当前版本：<strong>V${esc(info.current_version)}</strong> · 发布仓库：<a href="${attr(info.releases_url)}" target="_blank" rel="noopener noreferrer">${esc(info.repo)}</a></p>
      <p class="hint update-status-line ${info.state === 'error' ? 'danger-text' : ''}" role="status">${esc(statusText)}${info.checked_at ? ` · 上次检查 ${esc(info.checked_at)}` : ''}</p>
      <label class="v25-switch">
        <input type="checkbox" role="switch" id="update-auto-check" ${info.auto_check ? 'checked' : ''} ${U.busy ? 'disabled' : ''}>
        <span><strong>启动时自动检查新版本</strong><small>仅只读查询 GitHub 公开 Release 版本号，不上传任何本机数据。</small></span>
      </label>
      <div class="field update-mirror-field">
        <label for="update-mirror-base">国内镜像加速前缀（可选）</label>
        <div class="row row-wrap">
          <input type="text" id="update-mirror-base" value="${attr(info.mirror_base || '')}" placeholder="留空直连 GitHub；如需加速可填 https:// 开头的镜像前缀">
          <button type="button" class="outline-btn" data-action="update-save-mirror" ${U.busy ? 'disabled' : ''}>保存镜像</button>
        </div>
        <p class="hint">无论是否使用镜像，自动安装前都会强制核对安装包 SHA-256 校验值并自动备份数据库。</p>
      </div>
      <div class="row row-wrap update-settings-actions">
        <button type="button" class="outline-btn" data-action="update-check" ${U.busy || info.state === 'checking' || info.state === 'downloading' ? 'disabled' : ''}>${info.state === 'checking' ? '检查中…' : '立即检查更新'}</button>
        ${info.state === 'ready' ? '<button type="button" class="primary-btn" data-action="update-apply">立即重启并安装</button>'
          : info.has_update && canAuto && info.state !== 'downloading' && info.state !== 'verifying'
            ? `<button type="button" class="primary-btn" data-action="update-download">下载并更新至 V${esc(info.latest_version)}</button>`
            : info.has_update
              ? `<a class="primary-btn update-link-btn" href="${attr(info.html_url)}" target="_blank" rel="noopener noreferrer">前往 GitHub 下载 V${esc(info.latest_version)}</a>`
              : ''}
        ${info.skipped_version ? '<button type="button" class="text-btn" data-action="update-unskip">恢复提醒已跳过版本</button>' : ''}
      </div>
    </section>`;
  }

  function refreshUpdateSettingsCard() {
    const card = document.getElementById('app-update-settings-card');
    if (!card) return;
    const focusedMirror = document.activeElement?.id === 'update-mirror-base';
    const mirrorDraft = focusedMirror ? document.getElementById('update-mirror-base').value : null;
    card.outerHTML = updateSettingsMarkup();
    if (focusedMirror) {
      const inp = document.getElementById('update-mirror-base');
      if (inp) { inp.value = mirrorDraft; inp.focus(); }
    }
  }

  window.updateSettingsMarkup = updateSettingsMarkup;

  async function runCheck(force) {
    U.busy = true;
    if (force) { U.dismissed = false; U.userInitiatedError = false; }
    refreshUpdateSettingsCard();
    try {
      const res = await api('/api/update/check', { method: 'POST', body: { force: Boolean(force) } });
      syncInfo(res);
      if (force) {
        if (res.state === 'available' && res.has_update) toast(`发现新版本 V${res.latest_version}`);
        else if (res.state === 'up_to_date') toast('当前已是最新版本');
        else if (res.state === 'error' && res.error) toast(res.error, true);
      }
    } catch (error) {
      if (force) toast(error.message || '检查更新失败', true);
    } finally {
      U.busy = false;
      refreshUpdateSettingsCard();
    }
  }

  async function runDownload() {
    U.dismissed = false;
    U.userInitiatedError = true;
    U.installTriggeredFor = '';
    try {
      const res = await api('/api/update/download', { method: 'POST', body: {} });
      syncInfo(res);
    } catch (error) {
      toast(error.message || '启动下载失败', true);
    }
  }

  const prevHandle = handleV2;
  handleV2 = async function(action, el) {
    if (!action.startsWith('update-')) return prevHandle(action, el);
    if (action === 'update-check') { await runCheck(true); return true; }
    if (action === 'update-download') { await runDownload(); return true; }
    if (action === 'update-cancel') {
      const res = await api('/api/update/cancel', { method: 'POST', body: {} });
      U.userInitiatedError = false;
      syncInfo(res);
      toast('已取消下载');
      return true;
    }
    if (action === 'update-apply') {
      if (isDesktopBridge()) {
        window.chrome.webview.postMessage('apply-update');
      } else {
        toast('请在 Windows 安装版窗口中执行自动安装', true);
      }
      return true;
    }
    if (action === 'update-dismiss') {
      U.dismissed = true;
      U.userInitiatedError = false;
      renderUpdateAlert();
      return true;
    }
    if (action === 'update-toggle-notes') {
      U.notesOpen = !U.notesOpen;
      renderUpdateAlert();
      return true;
    }
    if (action === 'update-skip') {
      const ver = el.dataset.version || U.info?.latest_version || '';
      const res = await api('/api/update/skip', { method: 'POST', body: { version: ver } });
      syncInfo(res);
      toast(`已跳过 V${ver} 的更新提醒`);
      return true;
    }
    if (action === 'update-unskip') {
      const res = await api('/api/update/skip', { method: 'POST', body: { version: '' } });
      U.dismissed = false;
      syncInfo(res);
      toast('已恢复新版本提醒');
      return true;
    }
    if (action === 'update-save-mirror') {
      const val = document.getElementById('update-mirror-base')?.value || '';
      const res = await api('/api/update/settings', { method: 'POST', body: { mirror_base: val } });
      syncInfo(res);
      toast(val.trim() ? '镜像加速地址已保存' : '已恢复 GitHub 直连');
      return true;
    }
    return prevHandle(action, el);
  };

  document.addEventListener('change', async event => {
    if (event.target.id !== 'update-auto-check') return;
    const enabled = event.target.checked;
    try {
      const res = await api('/api/update/settings', { method: 'POST', body: { auto_check: enabled } });
      syncInfo(res);
      toast(enabled ? '已开启启动自动检查更新' : '已关闭自动检查更新');
    } catch (error) {
      event.target.checked = !enabled;
      toast(error.message || '保存失败', true);
    }
  });

  if (isDesktopBridge()) {
    window.chrome.webview.addEventListener('message', event => {
      if (event.data?.type !== 'apply-update-result') return;
      if (!event.data.ok) {
        U.installTriggeredFor = '';
        toast(event.data.message || '安装已取消', true);
        renderUpdateAlert();
      }
    });
  }

  const prevRender = render;
  render = function() {
    prevRender();
    if (state.data?.app_update && !U.info) U.info = state.data.app_update;
    renderUpdateAlert();
    if (!U.autoChecked && state.data?.app_update) {
      U.autoChecked = true;
      if (state.data.app_update.auto_check) {
        setTimeout(() => { void runCheck(false); }, 4000);
      }
    }
  };
})();
