const reminders = {closing: null, deadlines: null, followups: null, draft: null, version: 0, busy: false};

function reminderGroups(tasks) {
  const byDate = new Map();
  for (const task of tasks) {
    if (!byDate.has(task.source_date)) byDate.set(task.source_date, []);
    byDate.get(task.source_date).push(task);
  }
  return [...byDate];
}

function carryoverView() {
  const info = state.data.carryover;
  if (!info?.tasks.length || state.date !== info.date) return '';
  if (state.carryoverDay !== info.date) {
    state.carryoverDay = info.date;
    state.carryoverOpen = false;
    state.carryoverSelection = null;
  }
  const groups = reminderGroups(info.tasks);
  const dates = groups.slice(0, 3).map(([day, items]) => `${day}（${items.length} 项）`).join('、');
  const chosen = state.carryoverOpen ? new Set(state.carryoverSelection ?? info.tasks.map(item => item.id)) : null;
  const count = chosen ? info.tasks.filter(task => chosen.has(task.id)).length : 0;
  const options = chosen ? groups.map(([day, tasks]) => `<div class="carryover-group"><h3>${esc(day)} <span>${tasks.length} 项</span></h3>
    ${tasks.map(task => `<label class="carryover-item" for="carryover-${attr(task.id)}">
      <input id="carryover-${attr(task.id)}" type="checkbox" data-carryover-id="${attr(task.id)}" ${chosen.has(task.id) ? 'checked' : ''}>
      <span><strong>${esc(task.title)}</strong><small>${esc(projectName(task.project_id))} · ${esc(task.status)}</small></span>
    </label>`).join('')}</div>`).join('') : '';
  return `<section class="carryover-notice rem-card is-carry ${state.carryoverOpen ? 'expanded' : ''}" aria-label="跨天未完成待办">
    <button type="button" class="carryover-toggle" data-action="toggle-carryover" aria-expanded="${state.carryoverOpen}" aria-controls="carryover-list">
      ${uiIcon('clock')}<span><span class="rem-head"><span class="rem-topic is-carry">跨天顺延</span></span><strong class="rem-title">还有 ${info.tasks.length} 项以前的待办未完成，加入今天？</strong>
      <small>${esc(dates)}${groups.length > 3 ? '，另有 ' + (groups.length - 3) + ' 天' : ''}</small></span>${uiIcon('chevron-right', 'carryover-chevron')}</button>
    ${state.carryoverOpen ? `<div id="carryover-list" class="carryover-list">
      <div class="carryover-list-tools"><span>已选择 ${count} / ${info.tasks.length} 项</span>
        <div><button class="text-btn" data-action="carryover-select-all">全选</button><button class="text-btn" data-action="carryover-clear">清空</button></div></div>
      <div class="carryover-groups">${options}</div>
      <div class="carryover-confirm"><p>未处理的待办会继续提醒。</p><div class="row row-wrap">
        <button class="text-btn" data-action="ignore-carryover" ${!count ? 'disabled' : ''}>不再顺延所选</button>
        <button class="primary-btn" data-action="confirm-carryover" ${!count ? 'disabled' : ''}>加入今天${count ? '（' + count + ' 项）' : ''}</button>
      </div></div></div>` : ''}</section>`;
}

function taskReminderAPI(action, body = {}) {
  return api('/api/task-reminders/' + action, {method: 'POST', body});
}
async function changeCarryover(ignore) {
  const info = state.data.carryover;
  const chosen = new Set(state.carryoverSelection ?? info.tasks.map(task => task.id));
  const ids = info.tasks.filter(task => chosen.has(task.id)).map(task => task.id);
  if (!ids.length) return;
  if (ignore && !await v2Confirm('放弃顺延这 ' + ids.length + ' 项待办？保留原待办和日期，停止提醒这次顺延。')) return;
  ++reminders.version;
  try {
    const result = await api('/api/tasks/carryover', {method: 'POST', body: {
      date: info.date, task_ids: ids, action: ignore ? 'ignore' : 'move',
    }});
    state.carryoverSelection = null;
    await load();
    toast(ignore ? `已放弃顺延 ${result.ignored} 项待办` : `已将 ${result.moved} 项待办加入今天`);
  } catch (error) {
    state.carryoverSelection = null;
    await load();
    throw error;
  }
}

function taskReminderSettingsView() {
  const value = reminders.draft ?? state.data.task_reminder_schedule;
  const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  return `<div class="v22-settings-content"><section class="panel settings-card reminder-settings">
    <h2>工作时间与提醒</h2>
    <form id="task-reminder-settings">
      <fieldset class="reminder-days">
        <legend>工作日</legend>
        <div>${days.map((day, index) => `<label><input type="checkbox" name="weekday" value="${index}" ${value.weekdays.includes(index) ? 'checked' : ''}><span>${day}</span></label>`).join('')}</div>
      </fieldset>
      <div class="reminder-hours">
        <label class="field">上班时间<input name="start" type="time" required value="${attr(value.start)}"></label>
        <label class="field">下班时间<input name="end" type="time" required value="${attr(value.end)}"></label>
      </div>
      <label class="checkbox-row"><input name="enabled" type="checkbox" role="switch" ${value.enabled ? 'checked' : ''}><span>开启下班前待办提醒</span></label>
      <p class="hint">下班前 30 分钟仅提醒上半区（必办推进、深度攻坚）未完成的核心待办。设有截止日期或跟进催办日的事项会在到点当天单独提醒。</p>
      <div class="form-actions"><button type="submit" class="primary-btn">保存配置</button></div>
    </form>
  </section></div>`;
}
function reminderFormValue(form) {
  const data = new FormData(form);
  return {weekdays: data.getAll('weekday').map(Number), start: data.get('start'),
    end: data.get('end'), enabled: data.has('enabled')};
}
function taskReminderDirty() {
  return !!reminders.draft && JSON.stringify(reminders.draft) !== JSON.stringify(state.data?.task_reminder_schedule);
}

function renderTaskAlerts() {
  const floating = document.getElementById('task-alerts');
  const inline = document.getElementById('dog-original-reminders');
  const area = inline || floating;
  if (inline) floating.hidden = true;
  if (!area || !state.data) return;
  const carry = state.data.carryover;
  const outsideToday = state.page !== 'home' || state.date !== carry.date;
  const closing = reminders.closing;
  const carryCard = outsideToday && carry.tasks.length ? `<section class="task-alert rem-card is-carry" aria-label="跨天待办提醒">
    ${uiIcon('clock')}<div class="rem-body"><div class="rem-head"><span class="rem-topic is-carry">跨天顺延</span></div><strong class="rem-title">${carry.tasks.length} 项跨天待办待处理</strong><button type="button" class="text-btn" data-action="open-carryover-alert">查看并处理</button></div></section>` : '';
  const closingCard = closing ? `<section class="task-alert rem-card is-close" aria-label="下班前待办提醒">
    ${uiIcon('clock')}<div class="rem-body"><div class="rem-head"><span class="rem-topic is-close">下班前盘点</span><em class="rem-meta">· ${esc(closing.end)}</em></div><strong class="rem-title">今天还有 ${closing.remaining} 项核心待办未完成</strong>
    <button type="button" class="text-btn" data-action="open-closing-alert">看看还剩什么</button>
    <button type="button" class="text-btn" data-action="dismiss-closing-alert">今天不盘点了</button></div></section>` : '';
  const dismissRow=(task,label)=>`<button type="button" class="text-btn close-date-row" data-action="close-date-reminder" data-id="${attr(task.id)}" aria-label="${label} · ${attr(task.title)}">${label}</button>`;
  const deadlines = reminders.deadlines;
  const deadlineCard = deadlines?.tasks.length ? `<section class="task-alert deadline-alert rem-card is-due" aria-label="截止日期提醒">
    ${uiIcon('calendar')}<div class="rem-body"><div class="rem-head"><span class="rem-topic is-due">今日截止</span></div><strong class="rem-title">今天有 ${deadlines.tasks.length} 项待办到期</strong><ul>
    ${deadlines.tasks.map(task => `<li><button type="button" class="text-btn" data-action="open-deadline-task" data-id="${attr(task.id)}">${esc(task.title)}${reminders.followups?.tasks.some(f=>f.id===task.id)?' · 同时需跟进':''}</button>${dismissRow(task,reminders.followups?.tasks.some(f=>f.id===task.id)?'两项都不提醒':'今天不再提醒')}</li>`).join('')}
    </ul></div><button type="button" class="notes-icon" data-action="dismiss-deadlines" aria-label="关闭截止日期提醒">${uiIcon('close')}</button></section>` : '';
  const followups = reminders.followups && {...reminders.followups,tasks:reminders.followups.tasks.filter(t=>!deadlines?.tasks.some(d=>d.id===t.id))};
  const followupCard = followups?.tasks.length ? `<section class="task-alert followup-alert rem-card is-follow" aria-label="跟进催办提醒">
    ${uiIcon('q01')}<div class="rem-body"><div class="rem-head"><span class="rem-topic is-follow">跟进催办</span></div><strong class="rem-title">今日有 ${followups.tasks.length} 项事项需跟进催办</strong><ul>
    ${followups.tasks.map(task => `<li><button type="button" class="text-btn" data-action="open-followup-task" data-id="${attr(task.id)}">${esc(task.title)}${task.followup_date && task.followup_date < followups.date ? ` <span class="followup-alert-tag">超期 ${esc(task.followup_date.slice(5))}</span>` : ''}</button>${dismissRow(task,'不再催了')}</li>`).join('')}
    </ul></div><button type="button" class="notes-icon" data-action="dismiss-followups" aria-label="关闭跟进催办提醒">${uiIcon('close')}</button></section>` : '';
  const markup = carryCard + closingCard + deadlineCard + followupCard;
  if (area.dataset.content !== markup) {
    area.innerHTML = markup;
    area.dataset.content = markup;
  }
  area.hidden = !markup;
  if(inline)syncReminderPanel();
}
async function refreshTaskReminders() {
  if (!state.data || document.hidden || reminders.busy) return;
  const version = reminders.version;
  reminders.busy = true;
  try {
    const data = await taskReminderAPI('status');
    if (version !== reminders.version) return;
    const old = state.data.carryover;
    state.data.carryover = data.carryover;
    reminders.closing = data.closing;
    reminders.deadlines = data.deadlines;
    reminders.followups = data.followups;
    const slot = document.getElementById('carryover-slot');
    if (slot && JSON.stringify(old) !== JSON.stringify(data.carryover)) slot.innerHTML = carryoverView();
    renderTaskAlerts();
  } catch {
    // Retry when the workbench regains focus or at the next tick.
  } finally { reminders.busy = false; }
}
async function handleTaskAlert(action, element) {
  if (action === 'open-carryover-alert') {
    page('home');
    if (state.page === 'home') {
      state.carryoverOpen = true;
      render();
      document.querySelector('.carryover-notice')?.scrollIntoView({block: 'nearest'});
    }
  } else if (action === 'open-deadline-task' || action === 'open-followup-task') {
    const id = element.dataset.id;
    const task = state.data.tasks.find(item => item.id === id) ?? (await readBootstrap()).tasks.find(item => item.id === id);
    if (!task) { void refreshTaskReminders(); throw new Error('事项已更新，请重新查看提醒'); }
    showModal('task', task);
  } else if (action === 'close-date-reminder') {
    const id=element.dataset.id;
    const due=reminders.deadlines?.tasks.find(t=>t.id===id);
    const follow=reminders.followups?.tasks.find(t=>t.id===id);
    if(!due&&!follow)return true;
    const date=(due?reminders.deadlines:reminders.followups).date;
    setButtonBusy(element,true);
    ++reminders.version;
    try {
      await taskReminderAPI('close',{date,id,title:(due||follow).title,due:!!due,followup_date:follow?.followup_date});
      for(const group of [reminders.deadlines,reminders.followups]){
        if(group?.date===date)group.tasks=group.tasks.filter(t=>t.id!==id);
      }
      renderTaskAlerts();
      toast('已关闭这条提醒，待办和日期已保留');
    } finally { setButtonBusy(element,false); }
  } else if (action === 'dismiss-deadlines') {
    const deadlines = reminders.deadlines;
    if (!deadlines?.tasks.length) return true;
    setButtonBusy(element, true);
    ++reminders.version;
    try {
      await taskReminderAPI('ack-deadlines', {date: deadlines.date, task_ids: deadlines.tasks.map(item => item.id)});
      if (reminders.deadlines?.date === deadlines.date) {
        const dismissed = new Set(deadlines.tasks.map(task => task.id));
        reminders.deadlines.tasks = reminders.deadlines.tasks.filter(task => !dismissed.has(task.id));
      }
      renderTaskAlerts();
    } finally { setButtonBusy(element, false); }
  } else if (action === 'dismiss-followups') {
    const followups = reminders.followups && {...reminders.followups,tasks:reminders.followups.tasks.filter(t=>!reminders.deadlines?.tasks.some(d=>d.id===t.id))};
    if (!followups?.tasks.length) return true;
    setButtonBusy(element, true);
    ++reminders.version;
    try {
      await taskReminderAPI('ack-followups', {date: followups.date, task_ids: followups.tasks.map(item => item.id)});
      if (reminders.followups?.date === followups.date) {
        const dismissed = new Set(followups.tasks.map(task => task.id));
        reminders.followups.tasks = reminders.followups.tasks.filter(task => !dismissed.has(task.id));
      }
      renderTaskAlerts();
    } finally { setButtonBusy(element, false); }
  } else if (action === 'open-closing-alert' || action === 'dismiss-closing-alert') {
    if (!reminders.closing) return true;
    ++reminders.version;
    await taskReminderAPI('ack', {date: reminders.closing.date});
    reminders.closing = null;
    renderTaskAlerts();
    if (action === 'open-closing-alert') {
      page('home');
      document.querySelector('.matrix')?.scrollIntoView({block: 'nearest'});
    }
  } else return false;
  return true;
}

document.addEventListener('input', event => {
  if (event.target.form?.id === 'task-reminder-settings') reminders.draft = reminderFormValue(event.target.form);
});
document.addEventListener('submit', async event => {
  if (event.target.id !== 'task-reminder-settings') return;
  event.preventDefault();
  const button = event.target.querySelector('[type=submit]');
  setButtonBusy(button, true);
  try {
    state.data.task_reminder_schedule = await taskReminderAPI('settings', reminderFormValue(event.target));
    ++reminders.version;
    reminders.closing = null;
    reminders.draft = null;
    render();
    await refreshTaskReminders();
    toast('工作时间与提醒已保存');
  } catch (error) { toast(error.message, true); }
  finally { setButtonBusy(button, false); }
});
document.addEventListener('visibilitychange', () => void refreshTaskReminders());
window.addEventListener('focus', () => void refreshTaskReminders());
window.addEventListener('beforeunload', event => {
  if (taskReminderDirty()) { event.preventDefault(); event.returnValue = ''; }
});
window.setInterval(refreshTaskReminders, 30000);
