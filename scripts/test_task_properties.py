"""Generated regression cases against an isolated SQLite database."""
import json
import os
import random
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
DAY = datetime(2026, 12, 8, 9)
TODAY = DAY.date().isoformat()
YESTERDAY = (DAY.date() - timedelta(days=1)).isoformat()
TOMORROW = (DAY.date() + timedelta(days=1)).isoformat()
TERMINAL = ('已完成', '已取消')


class TaskProperties(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = ROOT / '.local' / 'dev-runs' / f'task-properties-{uuid4().hex}'
        directory.mkdir(parents=True)

        def clean_database():
            for suffix in ('', '-wal', '-shm', '-journal'):
                (directory / ('workbench.sqlite3' + suffix)).unlink(missing_ok=True)
            directory.rmdir()

        cls.addClassCleanup(clean_database)
        environment = patch.dict(os.environ, {'PERSONAL_WORKBENCH_DATA_DIR': str(directory),
                                              'PERSONAL_WORKBENCH_DISABLE_SCHEDULER': '1'})
        environment.start()
        cls.addClassCleanup(environment.stop)
        global core, workbench_v2
        import core
        import workbench_v2
        cls.addClassCleanup(setattr, core, 'DB_PATH', core.DB_PATH)
        core.DB_PATH = directory / 'workbench.sqlite3'
        core.init_db()

    def setUp(self):
        clock = patch.object(core, 'today', return_value=TODAY)
        clock.start()
        self.addCleanup(clock.stop)
        with core.db() as con:
            for table in ('tasks', 'goals', 'projects', 'events', 'settings'):
                con.execute(f'DELETE FROM {table}')

    def test_patching_deadline_preserves_fields_owned_by_other_workflows(self):
        rng = random.Random(236)
        goal = core.create_goal({'title': 'Goal', 'week_start': core.week_start(DAY.date())})
        for index in range(42):
            status = core.STATUSES[index % len(core.STATUSES)]
            planned, due, followup = [rng.choice([None, YESTERDAY, TODAY, TOMORROW]) for _ in range(3)]
            task = core.create_task({'title': 'Before', 'status': status, 'goal_id': goal['id'],
                                     'planned_date': planned, 'due_date': due, 'followup_date': followup})
            for deadline in (TODAY, TOMORROW, ''):
                changed = core.update_task(task['id'], {'title': 'After', 'due_date': deadline})
                self.assertEqual(changed['due_date'], deadline or None)
                for key in ('status', 'planned_date', 'followup_date', 'goal_id', 'completed_at'):
                    self.assertEqual(changed[key], task[key])

    def test_deadline_candidates_match_date_status_and_individual_acknowledgment(self):
        expected = set()
        all_tasks = []
        for status in core.STATUSES:
            for due in (None, YESTERDAY, TODAY, TOMORROW):
                for planned in (None, YESTERDAY, TODAY, TOMORROW):
                    task = core.create_task({'title': 'Deadline', 'status': status,
                                             'due_date': due, 'planned_date': planned})
                    all_tasks.append(task['id'])
                    if due == TODAY and status not in TERMINAL:
                        expected.add(task['id'])
        due_ids = lambda: {t['id'] for t in core.task_reminder_state(DAY)['deadlines']['tasks']}
        self.assertEqual(due_ids(), expected)
        first = set(sorted(expected)[::2])
        stale = set(all_tasks) - expected
        for _ in range(2):
            core.acknowledge_deadlines({'date': TODAY, 'task_ids': sorted(first | stale)})
            self.assertEqual(due_ids(), expected - first)

        # New and rescheduled deadlines still appear after dismissing earlier items.
        new = core.create_task({'title': 'New deadline', 'due_date': TODAY})['id']
        later = core.create_task({'title': 'Rescheduled deadline', 'due_date': TOMORROW})['id']
        core.update_task(later, {'due_date': TODAY})
        self.assertEqual(due_ids(), (expected - first) | {new, later})
        core.init_db()
        self.assertEqual(due_ids(), (expected - first) | {new, later})
        with self.assertRaises(ValueError):
            core.acknowledge_deadlines({'date': YESTERDAY, 'task_ids': [new]})

    def test_overlapping_acknowledgments_keep_both_selections(self):
        with ThreadPoolExecutor(max_workers=2) as executor:
            for _ in range(8):
                left, right = [core.create_task({'title': 'Due', 'due_date': TODAY})['id'] for _ in range(2)]
                ready = Barrier(2)

                def dismiss(task_id):
                    ready.wait(timeout=5)
                    return core.acknowledge_deadlines({'date': TODAY, 'task_ids': [task_id]})

                self.assertEqual(list(executor.map(dismiss, (left, right))), [{'date': TODAY}] * 2)
                self.assertEqual(core.task_reminder_state(DAY)['deadlines']['tasks'], [])

    def test_historical_backfills_are_not_carryovers_and_moving_keeps_deadline(self):
        for age in range(1, 13):
            source = (DAY.date() - timedelta(days=age)).isoformat()
            historical = core.create_task({'title': 'Backfill', 'planned_date': source, 'due_date': TODAY})
            with patch.object(core, 'today', return_value=source):
                original = core.create_task({'title': 'Left unfinished', 'planned_date': source, 'due_date': TOMORROW})
            carry_ids = {t['id'] for t in core.carryover_state(TODAY)['tasks']}
            self.assertNotIn(historical['id'], carry_ids)
            self.assertIn(original['id'], carry_ids)
            action = 'move' if age % 2 else 'ignore'
            core.confirm_carryover({'date': TODAY, 'task_ids': [original['id']] * 2, 'action': action})
            moved = core.one('SELECT * FROM tasks WHERE id=?', (original['id'],))
            self.assertEqual(moved['planned_date'], TODAY if action == 'move' else source)
            self.assertEqual(moved['due_date'], TOMORROW)
            self.assertNotIn(original['id'], {t['id'] for t in core.carryover_state(TODAY)['tasks']})

    def test_closing_reminder_window_is_half_open_and_ack_does_not_hide_deadlines(self):
        # Non-core tasks (等待跟进 01, 顺手杂事 00, 待判断 None) must NOT trigger closing reminder.
        core.create_task({'title': 'Wait', 'planned_date': TODAY, 'important': 0, 'urgent': 1})
        core.create_task({'title': 'Misc', 'planned_date': TODAY, 'important': 0, 'urgent': 0})
        core.create_task({'title': 'Unclassified', 'planned_date': TODAY})
        core.task_reminder_settings({'weekdays': [DAY.weekday()], 'start': '09:00',
            'end': '18:00', 'enabled': True})
        self.assertIsNone(core.task_reminder_state(DAY.replace(hour=17, minute=45))['closing'])

        # Core tasks (important=1: 必办推进 11 / 深度攻坚 10) trigger closing reminder.
        core.create_task({'title': 'Today core', 'planned_date': TODAY, 'due_date': TODAY, 'important': 1, 'urgent': 1})
        core.create_task({'title': 'Today deep', 'planned_date': TODAY, 'important': 1, 'urgent': 0})
        for end_hour in (10, 12, 18, 23):
            core.task_reminder_settings({'weekdays': [DAY.weekday()], 'start': '09:00',
                'end': f'{end_hour:02}:00', 'enabled': True})
            end = DAY.replace(hour=end_hour)
            for minute in (0, 1, 29, 30, 31, 90):
                reminders = core.task_reminder_state(end - timedelta(minutes=minute))
                self.assertEqual(bool(reminders['closing']), 0 < minute <= 30)
                if reminders['closing']:
                    self.assertEqual(reminders['closing']['remaining'], 2)
                self.assertEqual(len(reminders['deadlines']['tasks']), 1)
        core.acknowledge_task_reminder({'date': TODAY})
        reminders = core.task_reminder_state(DAY.replace(hour=22, minute=59))
        self.assertIsNone(reminders['closing'])
        self.assertEqual(len(reminders['deadlines']['tasks']), 1)

    def test_followup_reminders_include_due_and_overdue_and_support_ack(self):
        overdue = core.create_task({'title': 'Overdue followup', 'planned_date': YESTERDAY, 'followup_date': YESTERDAY, 'important': 0, 'urgent': 1})['id']
        due_today = core.create_task({'title': 'Due today followup', 'planned_date': TODAY, 'followup_date': TODAY, 'important': 0, 'urgent': 1})['id']
        future = core.create_task({'title': 'Future followup', 'planned_date': TODAY, 'followup_date': TOMORROW, 'important': 0, 'urgent': 1})['id']
        done = core.create_task({'title': 'Done followup', 'planned_date': TODAY, 'followup_date': TODAY, 'status': '已完成'})['id']
        followup_ids = lambda: {t['id'] for t in core.task_reminder_state(DAY)['followups']['tasks']}
        self.assertEqual(followup_ids(), {overdue, due_today})
        self.assertNotIn(future, followup_ids())
        self.assertNotIn(done, followup_ids())
        core.acknowledge_followups({'date': TODAY, 'task_ids': [overdue]})
        self.assertEqual(followup_ids(), {due_today})
        # Rescheduling future task to today surfaces it even after acknowledging earlier ones.
        core.update_task(future, {'followup_date': TODAY})
        self.assertEqual(followup_ids(), {due_today, future})
        with self.assertRaises(ValueError):
            core.acknowledge_followups({'date': YESTERDAY, 'task_ids': [due_today]})

    def test_parent_and_children_keep_invariant_for_generated_action_sequences(self):
        rng = random.Random(3851)
        for _ in range(16):
            parent = core.create_task({'title': 'Parent'})['id']
            child_state = {}
            status = '待安排'
            for _ in range(24):
                action = rng.choice(['add', 'complete', 'reopen', 'cancel', 'toggle', 'delete child'])
                if action == 'add':
                    if status in TERMINAL:
                        with self.assertRaises(ValueError):
                            workbench_v2.subtask({'title': 'Child', 'task_id': parent})
                    else:
                        child = workbench_v2.subtask({'title': 'Child', 'task_id': parent})
                        child_state[child['id']] = False
                elif action == 'complete' and not all(child_state.values()):
                    with self.assertRaises(ValueError):
                        core.update_task(parent, {'status': '已完成'})
                elif action in ('complete', 'reopen', 'cancel'):
                    status = {'complete': '已完成', 'reopen': '待安排', 'cancel': '已取消'}[action]
                    core.update_task(parent, {'status': status})
                elif child_state:
                    child_id = rng.choice(list(child_state))
                    if action == 'delete child':
                        workbench_v2.delete_subtask(child_id)
                        del child_state[child_id]
                    elif status == '已完成':
                        with self.assertRaises(ValueError):
                            workbench_v2.subtask({'completed': False}, child_id)
                    else:
                        child_state[child_id] = not child_state[child_id]
                        workbench_v2.subtask({'completed': child_state[child_id]}, child_id)
                row = core.one('SELECT status,completed_at FROM tasks WHERE id=?', (parent,))
                self.assertEqual(row['status'], status)
                self.assertEqual(bool(row['completed_at']), status == '已完成')
                children = core.rows('SELECT id,completed FROM subtasks WHERE task_id=?', (parent,))
                self.assertEqual({child['id']: bool(child['completed']) for child in children}, child_state)
            core.delete_task(parent, expected_subtask_ids=list(child_state))
            self.assertFalse(core.rows('SELECT id FROM subtasks WHERE task_id=?', (parent,)))

    def test_deletion_applies_only_to_the_selected_row_and_confirmed_children(self):
        other_parent = core.create_task({'title': 'Other parent'})['id']
        other_child = workbench_v2.subtask({'title': 'Other child', 'task_id': other_parent})['id']
        for count in range(1, 6):
            parent = core.create_task({'title': 'Parent'})['id']

            def add_child():
                return workbench_v2.subtask({'title': 'Child', 'task_id': parent})['id']

            children = [add_child() for _ in range(count)]
            with self.assertRaises(core.TaskDeleteConflict) as unconfirmed:
                core.delete_task(parent)
            self.assertEqual(set(unconfirmed.exception.subtask_ids), set(children))
            self.assertFalse(core.rows("SELECT id FROM events WHERE subject_id=? AND event_type='删除'", (parent,)))

            workbench_v2.delete_subtask(children[0])
            self.assertIsNotNone(core.one('SELECT id FROM tasks WHERE id=?', (parent,)))
            self.assertEqual({item['id'] for item in core.rows('SELECT id FROM subtasks WHERE task_id=?', (parent,))}, set(children[1:]))
            current = [*children[1:], add_child()]
            with self.assertRaises(core.TaskDeleteConflict) as stale:
                core.delete_task(parent, expected_subtask_ids=children)
            self.assertEqual(set(stale.exception.subtask_ids), set(current))
            self.assertIsNotNone(core.one('SELECT id FROM tasks WHERE id=?', (parent,)))

            core.delete_task(parent, expected_subtask_ids=list(reversed(current)))
            self.assertIsNone(core.one('SELECT id FROM tasks WHERE id=?', (parent,)))
            self.assertFalse(core.rows('SELECT id FROM subtasks WHERE task_id=?', (parent,)))
            self.assertIsNotNone(core.one('SELECT id FROM subtasks WHERE id=?', (other_child,)))

        empty_parent = core.create_task({'title': 'Empty'})['id']
        self.assertEqual(core.delete_task(empty_parent), {'deleted': True, 'id': empty_parent})

    def test_parent_completion_and_child_write_are_serialized(self):
        with ThreadPoolExecutor(max_workers=2) as executor:
            for index in range(24):
                parent = core.create_task({'title': 'Parent'})['id']
                ready = Barrier(2)
                child = None if index % 2 == 0 else workbench_v2.subtask(
                    {'title': 'Child', 'task_id': parent, 'completed': True})['id']

                def race(operation):
                    ready.wait(timeout=5)
                    try:
                        operation()
                        return True
                    except ValueError:
                        return False

                def leave_unfinished():
                    if child:
                        workbench_v2.subtask({'completed': False}, child)
                    else:
                        workbench_v2.subtask({'title': 'Child', 'task_id': parent})

                outcomes = list(executor.map(race, (lambda: core.update_task(parent, {'status': '已完成'}),
                                                    leave_unfinished)))
                self.assertEqual(sorted(outcomes), [False, True])
                events = core.rows('SELECT payload FROM events WHERE subject_id=? AND event_type=?', (parent, '更新'))
                self.assertEqual(len(events), int(outcomes[0]))
                if events:
                    self.assertEqual(json.loads(events[0]['payload'])['after']['status'], '已完成')

    def test_goal_reassignment_and_task_creation_keep_project_agreement(self):
        with core.db() as con:
            con.executemany('INSERT INTO projects(id,name,root,created_at) VALUES(?,?,?,?)',
                [(key, key, key, DAY.isoformat()) for key in ('first', 'second')])
        with ThreadPoolExecutor(max_workers=2) as executor:
            for _ in range(12):
                goal = core.create_goal({'title': 'Goal', 'project_id': 'first', 'week_start': core.week_start(DAY.date())})
                ready = Barrier(2)

                def add_task():
                    ready.wait(timeout=5)
                    return core.create_task({'title': 'Inherit project', 'goal_id': goal['id']})

                def reassign_goal():
                    ready.wait(timeout=5)
                    try:
                        core.update_goal(goal['id'], {'project_id': 'second'})
                    except ValueError:
                        return 'first'
                    return 'second'

                task = executor.submit(add_task)
                project = executor.submit(reassign_goal)
                self.assertEqual(task.result()['project_id'], project.result())

    def test_reopening_database_keeps_records_and_migrations_idempotent(self):
        task = core.create_task({'title': 'Preserve'})
        before = core.rows('SELECT * FROM schema_migrations ORDER BY version')
        for _ in range(3):
            core.init_db()
            self.assertEqual(core.rows('SELECT * FROM schema_migrations ORDER BY version'), before)
            self.assertEqual(core.one('SELECT * FROM tasks WHERE id=?', (task['id'],)), task)


if __name__ == '__main__':
    unittest.main()
