/* Local appearance bootstrap. Runs before CSS to prevent a light flash. */
(() => {
  const key = 'work-notes-appearance';
  const themes = ['workbench', 'tahoe', 'prism', 'celadon', 'ink-paper', 'light', 'dark', 'ocean', 'forest', 'sand', 'garden', 'auto'];
  const defaults = { theme: 'workbench', density: 'regular', motion: 'full' };
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  try { saved = JSON.parse(document.querySelector('meta[name="workbench-appearance"]').content) || saved; } catch {}
  const value = {
    theme: themes.includes(saved.theme) ? saved.theme : defaults.theme,
    density: ['comfy', 'regular', 'compact'].includes(saved.density) ? saved.density : defaults.density,
    motion: saved.motion === 'reduced' ? 'reduced' : 'full',
  };
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const selected=value.theme==='auto'?(dark.matches?'dark':'light'):value.theme;
    document.documentElement.dataset.theme=selected;
    document.documentElement.dataset.homeLayout=['workbench','celadon','tahoe','ink-paper'].includes(selected)?'desk':'standard';
    document.documentElement.dataset.density = value.density;
    document.documentElement.dataset.motion = value.motion;
  };
  const update = (patch) => {
    if (themes.includes(patch.theme)) value.theme = patch.theme;
    if (['comfy', 'regular', 'compact'].includes(patch.density)) value.density = patch.density;
    if (['full', 'reduced'].includes(patch.motion)) value.motion = patch.motion;
    apply();
    let persisted = true;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { persisted = false; }
    document.dispatchEvent(new CustomEvent('work-notes-appearance', { detail: { persisted } }));
    return persisted;
  };
  let pending = Promise.resolve();
  const persist = () => {
    const snapshot = { ...value };
    pending = pending.catch(() => {}).then(async () => {
      const response = await fetch('/api/appearance', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': document.querySelector('meta[name="workbench-token"]').content },
        body: JSON.stringify(snapshot),
      });
      if (!response.ok) throw new Error('外观偏好未能保存，请重试');
      return response.json();
    });
    return pending;
  };
  window.WorkNotesAppearance = { value, update, persist };
  apply();
  dark.addEventListener('change', () => { if (value.theme === 'auto') apply(); });
  window.addEventListener('storage', (event) => {
    if (event.key !== key) return;
    try {
      const next = JSON.parse(event.newValue) || defaults;
      value.theme = themes.includes(next.theme) ? next.theme : defaults.theme;
      value.density = ['comfy', 'regular', 'compact'].includes(next.density) ? next.density : defaults.density;
      value.motion = next.motion === 'reduced' ? 'reduced' : 'full';
      apply();
      document.dispatchEvent(new CustomEvent('work-notes-appearance', { detail: { persisted: true } }));
    } catch {}
  });
})();
