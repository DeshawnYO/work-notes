const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({
  URLSearchParams,
  location: {search: ''},
  document: {querySelector: () => ({content: ''}), getElementById() {}, addEventListener() {}},
  window: {addEventListener() {}},
  setInterval() {},
});
for (const file of ['app.js', 'v2.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'static', file), 'utf8'), context, {filename: file});
}

const dates = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
const optional = [null, ...dates];
const statuses = ['待安排', '已安排', '等待反馈', '进行中', '受阻', '已完成', '已取消'];
let dateCases = 0;
for (const planned of optional) {
  for (const due of optional) {
    for (const completion of optional) {
      for (const created of dates) {
        for (const status of statuses) {
          const task = {planned_date: planned, due_date: due, created_at: created + 'T10:00:00',
            completed_at: completion && completion + 'T10:00:00', status};
          const expected = planned ? [planned] : [...new Set([
            completion, ...(due ? (status === '已完成' ? [due] : dates.slice(dates.indexOf(due))) : [created]),
          ])];
          assert.deepEqual(dates.filter(day => context.taskVisibleOnDay(task, day)),
            dates.filter(day => expected.includes(day)));
          dateCases++;
        }
      }
    }
  }
}

for (let count = 0; count < 260; count += 7) {
  const items = Array.from({length: count}, (_, index) => ({id: index, task_id: `p-${(index * index + count) % 19}`}));
  const indexed = context.indexSubtasks(items);
  for (let parent = 0; parent < 20; parent++) {
    const key = `p-${parent}`;
    assert.deepEqual(Array.from(indexed.get(key) || []), items.filter(item => item.task_id === key));
  }
  assert.equal(context.indexSubtasks(items), indexed);
}
const todayStr = context.localDate(new Date());
for (const status of statuses) {
  for (const followup of [null, '2026-12-07', todayStr, '2099-01-01']) {
    const task = {planned_date: '2026-12-06', due_date: null, followup_date: followup,
      created_at: '2026-12-06T10:00:00', completed_at: null, status};
    const active = status !== '已完成' && status !== '已取消';
    const visibleToday = context.taskVisibleOnDay(task, todayStr);
    const expectedToday = ('2026-12-06' === todayStr) || (active && Boolean(followup) && followup <= todayStr);
    assert.equal(visibleToday, expectedToday);
    if (followup) {
      assert.equal(context.taskVisibleOnDay(task, followup), active || followup === '2026-12-06');
    }
    dateCases++;
  }
}
console.log(`Passed ${dateCases} date scenarios and 760 indexed group comparisons.`);

if (process.argv.includes('--benchmark')) {
  const measure = operation => {
    const measurements = [];
    for (let attempt = 0; attempt < 13; attempt++) {
      const start = performance.now();
      operation();
      measurements.push(performance.now() - start);
    }
    return measurements.slice(2).sort((a, b) => a - b)[5];
  };
  for (const [cards, total] of [[50, 5000], [1000, 25000]]) {
    const parents = Array.from({length: cards}, (_, index) => `p-${index}`);
    const items = Array.from({length: total}, (_, index) => ({id: index, task_id: `p-${index % (cards * 3)}`}));
    const scan = () => parents.map(key => items.filter(item => item.task_id === key));
    const lookup = source => {
      const grouped = context.indexSubtasks(source);
      return parents.map(key => grouped.get(key) || []);
    };
    assert.deepEqual(lookup(items).map(group => Array.from(group)), scan());
    const before = measure(scan), cold = measure(() => lookup([...items])), warm = measure(() => lookup(items));
    console.log({cards, total, scanMs: before.toFixed(3), buildAndLookupMs: cold.toFixed(3),
      cachedLookupMs: warm.toFixed(3), coldSpeedup: (before / cold).toFixed(1), warmSpeedup: (before / warm).toFixed(1)});
  }
}
