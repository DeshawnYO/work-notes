/* Local desktop startup and MCP permissions. */
const agentGroups = {records: '工作日志', notes: '随手记', today: '首页待办'};
let agentSettingsSaving = false;
let agentConfigText = '';

if (initialPage === 'settings' && new URLSearchParams(location.search).get('tab') === 'agent') {
  V22.settingsTab = 'agent';
}

function agentSettingsContent() {
  const startup = state.data.desktop_startup;
  const access = state.data.mcp_access;
  return `<div class="v22-settings-content agent-settings">
    ${typeof updateSettingsMarkup === 'function' ? updateSettingsMarkup() : ''}
    <section class="panel settings-card">
      <h2>启动设置</h2>
      <label class="v25-switch">
        <input type="checkbox" role="switch" id="desktop-startup-enabled" ${startup.enabled?'checked':''} ${!startup.supported||agentSettingsSaving?'disabled':''}>
        <span><strong>开机启动</strong><small>${startup.supported?'登录 Windows 后自动启动，驻留系统托盘。':'随系统登录启动可在 Windows 安装版中设置。'}</small></span>
      </label>
      ${startup.error?`<p role="alert" class="error">${esc(startup.error)}</p>`:''}
    </section>
    <section class="panel settings-card">
      <h2>Agent 接入（MCP）</h2>
      <label class="v25-switch">
        <input type="checkbox" role="switch" id="mcp-enabled" ${access.enabled?'checked':''} ${agentSettingsSaving?'disabled':''}>
        <span><strong>启用本地 MCP</strong><small>Puppy Assistant 运行时可连接。接入后，查询返回的信息可能进入 Agent 使用的模型。</small></span>
      </label>
      <table class="agent-permissions">
        <caption>数据权限</caption>
        <thead><tr><th scope="col">数据</th><th scope="col">查询</th><th scope="col">新增</th></tr></thead>
        <tbody>${Object.entries(agentGroups).map(([id,label])=>`<tr><th scope="row">${label}</th>${[['read','查询'],['add','新增']].map(([mode,verb])=>`<td><input type="checkbox" id="mcp-${id}-${mode}" data-mcp-group="${id}" data-mcp-mode="${mode}" aria-label="${verb}${label}" ${access[id][mode]?'checked':''} ${!access.enabled||agentSettingsSaving?'disabled':''}></td>`).join('')}</tr>`).join('')}</tbody>
      </table>
      <p class="hint">「仅本地处理」的项目数据不对外部 Agent 提供。随手记为单独授权。</p>
      <button class="outline-btn" data-action="copy-mcp-config">复制 MCP 配置</button>
      ${agentConfigText?`<label class="field agent-config">本机客户端配置<textarea rows="7" readonly spellcheck="false" id="mcp-config-text">${esc(agentConfigText)}</textarea></label>`:''}
    </section>
  </div>`;
}

document.addEventListener('change', async event => {
  const el = event.target;
  const startup = el.id === 'desktop-startup-enabled';
  if (!startup && el.id !== 'mcp-enabled' && !el.dataset.mcpGroup) return;
  if (agentSettingsSaving) return;
  const access = {
    enabled: state.data.mcp_access.enabled,
    ...Object.fromEntries(Object.keys(agentGroups).map(group=>[group,{...state.data.mcp_access[group]}])),
  };
  if (el.id === 'mcp-enabled') access.enabled = el.checked;
  if (el.dataset.mcpGroup) access[el.dataset.mcpGroup][el.dataset.mcpMode] = el.checked;
  agentSettingsSaving = true;
  const group = el.closest('.agent-settings');
  const controls = Array.from(group.querySelectorAll('input[type="checkbox"]'));
  controls.forEach(input => { input.disabled = true; });
  try {
    if (startup) {
      state.data.desktop_startup = await api('/api/desktop/startup',{method: 'POST', body: {enabled: el.checked}});
      toast('开机启动设置已保存');
    } else {
      state.data.mcp_access = await api('/api/mcp/settings',{method: 'POST', body: access});
      toast('Agent 接入设置已保存');
    }
  } catch (error) {
    toast(error.message,true);
  } finally {
    agentSettingsSaving = false;
    if (state.page === 'settings' && ['agent','mcp'].includes(V22.settingsTab)) {
      render();
      document.getElementById(el.id)?.focus({preventScroll:true});
    }
  }
});

const agentLegacyHandle = handleV2;
handleV2 = async function(action, el) {
  if (action !== 'copy-mcp-config') return agentLegacyHandle(action,el);
  setButtonBusy(el,true);
  try {
    const config = await api('/api/mcp/config',{method:'POST',body:{}});
    const content = JSON.stringify(config,null,2);
    try {
      await navigator.clipboard.writeText(content);
      toast('MCP 配置已复制');
    } catch {
      agentConfigText = content;
      if (state.page === 'settings' && ['agent','mcp'].includes(V22.settingsTab)) {
        render();
        document.getElementById('mcp-config-text')?.select();
      }
    }
  } finally {
    setButtonBusy(el,false);
  }
  return true;
};
