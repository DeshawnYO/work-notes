"""Permission checks and the Work Notes tools exposed to local MCP clients."""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
from contextlib import nullcontext
from datetime import date
from pathlib import Path

import core
import notes
import richtext
import workbench_v2
from mcp_bridge import GROUPS, TOOLS

ENDPOINT = Path(os.environ.get('PERSONAL_WORKBENCH_MCP_ENDPOINT') or
                core.DATA / '.worknotes-mcp.json').resolve()
QUADRANTS = {
    '必办推进': (1, 1), '深度攻坚': (1, 0),
    '等待跟进': (0, 1), '顺手杂事': (0, 0),
    '重要紧急': (1, 1), '重要不紧急': (1, 0),
    '不重要紧急': (0, 1), '不重要不紧急': (0, 0),
    '紧急且重要': (1, 1), '不紧急但重要': (1, 0),
    '紧急但不重要': (0, 1), '不紧急不重要': (0, 0),
    '待判断': (None, None),
}
TASK_FIELDS = ('id', 'title', 'details', 'project_id', 'goal_id', 'status', 'planned_date',
               'due_date', 'followup_date', 'is_interrupt', 'created_at', 'updated_at', 'completed_at')
CREATE_TABLES = {'add_work_record': 'logs',
                 'add_task': 'tasks', 'add_subtask': 'subtasks', 'add_goal': 'goals'}
PUBLIC_PROJECT = "({item}.project_id IS NULL OR {project}.local_only = 0)"
VISIBLE_TASK = PUBLIC_PROJECT.format(item='t', project='p') + ' AND ' + PUBLIC_PROJECT.format(item='g', project='gp')
TASK_JOINS = (' LEFT JOIN projects p ON p.id=t.project_id '
              'LEFT JOIN goals g ON g.id=t.goal_id LEFT JOIN projects gp ON gp.id=g.project_id')
TASK_SOURCE = 'tasks t' + TASK_JOINS
NOTE_SOURCE = ('scratch_notes n LEFT JOIN logs l ON l.id=n.source_log_id '
               'LEFT JOIN projects lp ON lp.id=l.project_id '
               'LEFT JOIN tasks t ON t.id=n.task_id' + TASK_JOINS)
VISIBLE_NOTE = ("n.note_root='inbox' AND instr(n.note_rel,'/')=0 AND "
                '(n.source_log_id IS NULL OR (l.id IS NOT NULL AND ' +
                PUBLIC_PROJECT.format(item='l', project='lp') + ')) AND ' + VISIBLE_TASK)


def settings(data=None, *, connection=None):
    if data is not None:
        if (not isinstance(data, dict) or set(data) != {'enabled', *GROUPS}
                or type(data['enabled']) is not bool
                or any(not isinstance(data[group], dict) or set(data[group]) != {'read', 'add'}
                       or any(type(flag) is not bool for flag in data[group].values()) for group in GROUPS)):
            raise ValueError('MCP 接入设置不完整')
        core.put_setting('mcp_access', json.dumps(data))
        return data
    row = core.one("SELECT value FROM settings WHERE key='mcp_access'", connection=connection)
    if row:
        return json.loads(row['value'])
    return {'enabled': True, **{group: {'read': False, 'add': False} for group in GROUPS}}


def client_config():
    executable = Path(sys.executable)
    if getattr(sys, 'frozen', False):
        arguments = ['--mcp-stdio', '--endpoint', str(ENDPOINT)]
    else:
        if executable.name.lower() == 'pythonw.exe':
            executable = executable.with_name('python.exe')
        arguments = ['-E', '-s', '-B', str(core.HERE / 'mcp_bridge.py'), '--endpoint', str(ENDPOINT)]
    return {'mcpServers': {'work-notes': {'command': str(executable), 'args': arguments}}}


def publish_endpoint(port, token):
    ENDPOINT.parent.mkdir(parents=True, exist_ok=True)
    # The temporary file is private from its creation on Unix. Windows inherits the user's directory ACL.
    from tempfile import NamedTemporaryFile
    with NamedTemporaryFile(dir=ENDPOINT.parent, delete=False) as temporary:
        path = Path(temporary.name)
        try:
            temporary.write(json.dumps({'port': port, 'token': token}).encode('utf-8'))
        except BaseException:
            temporary.close()
            path.unlink(missing_ok=True)
            raise
    try:
        path.replace(ENDPOINT)
    finally:
        path.unlink(missing_ok=True)


def clear_endpoint(token):
    try:
        if json.loads(ENDPOINT.read_text(encoding='utf-8')).get('token') == token:
            ENDPOINT.unlink(missing_ok=True)
    except (OSError, ValueError, AttributeError):
        pass


def validate(name, arguments):
    schema = TOOLS[name][2]['inputSchema']
    properties = schema['properties']
    if not isinstance(arguments, dict) or set(arguments) - properties.keys():
        raise ValueError('工具参数有误，请核对可用字段')
    if set(schema['required']) - arguments.keys():
        raise ValueError('缺少必填字段：' + '、'.join(sorted(set(schema['required']) - arguments.keys())))
    clean = {}
    for key, value in arguments.items():
        spec = properties[key]
        if spec['type'] == 'string':
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f'{key} 应为非空文字')
            value = value.strip() if key not in ('body', 'details') else value
            if (not spec['minLength'] <= len(value) <= spec['maxLength']
                    or ('pattern' in spec and not re.fullmatch(spec['pattern'], value))
                    or ('enum' in spec and value not in spec['enum'])):
                raise ValueError(f'{key} 的值不符合要求')
            if spec.get('format') == 'date':
                core.validate_day(value, True)
        elif spec['type'] == 'integer':
            if type(value) is not int or not spec['minimum'] <= value <= spec['maximum']:
                raise ValueError(f'{key} 超出允许范围')
        elif type(value) is not bool:
            raise ValueError(f'{key} 应为布尔值')
        clean[key] = value
    return clean


def project(con, identifier):
    if not identifier:
        return None
    rows = con.execute('''SELECT id FROM projects WHERE deleted_at IS NULL AND local_only=0
        AND (id=? OR name=?) ORDER BY id=? DESC LIMIT 2''', (identifier, identifier, identifier)).fetchall()
    if not rows:
        raise ValueError('未找到可关联的项目，请用 find_projects 确认项目名称或编号')
    if len(rows) > 1 and rows[0]['id'] != identifier:
        raise ValueError('有多个同名项目，请用 find_projects 查询后指定项目编号')
    return rows[0]['id']


def result_page(con, source, fields, conditions, values, order, args):
    limit, offset = args.get('limit', 20), args.get('offset', 0)
    where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
    sql = f'SELECT {fields} FROM {source}{where} ORDER BY {order} LIMIT ? OFFSET ?'
    rows = con.execute(sql, (*values, limit + 1, offset)).fetchall()
    return {'items': [dict(row) for row in rows[:limit]],
            'next_offset': offset + limit if len(rows) > limit else None}


def filters(args, fields, conditions, values):
    for key, field in fields.items():
        if key in args:
            conditions.append(f'{field}=?')
            values.append(args[key])


def date_range(args, field, conditions, values):
    if args.get('start', '') > args.get('end', '9999-12-31'):
        raise ValueError('起始日期不能晚于结束日期')
    for key, operator in (('start', '>='), ('end', '<=')):
        if key in args:
            conditions.append(f'{field}{operator}?')
            values.append(args[key])


def by_project(con, args, field, conditions, values):
    if 'project' in args:
        conditions.append(f'{field}=?')
        values.append(project(con, args['project']))


def keyword(args, expression, conditions, values):
    if 'keyword' in args:
        conditions.append(f'instr(lower({expression}),lower(?))>0')
        values.append(args['keyword'])


def excerpt(row, field, full):
    if not full and len(row[field]) > 1000:
        row[field] = row[field][:1000]
        row['truncated'] = True
    return row


def find_projects(con, args):
    conditions, values = ['deleted_at IS NULL', 'local_only=0'], []
    keyword(args, 'name', conditions, values)
    return result_page(con, 'projects', 'id,name', conditions, values, 'name,id', args)


def list_work_records(con, args):
    conditions, values = [PUBLIC_PROJECT.format(item='l', project='p')], []
    filters(args, {'id': 'l.id', 'kind': 'l.kind'}, conditions, values)
    date_range(args, 'l.event_date', conditions, values)
    by_project(con, args, 'l.project_id', conditions, values)
    keyword(args, 'l.body', conditions, values)
    result = result_page(con, 'logs l LEFT JOIN projects p ON p.id=l.project_id',
                         'l.id,l.body,l.event_date,l.kind,l.project_id,p.name AS project_name,l.created_at',
                         conditions, values, 'l.event_date DESC,l.created_at DESC,l.id DESC', args)
    for row in result['items']:
        excerpt(row, 'body', 'id' in args)
    return result


def list_scratch_notes(con, args):
    con.create_function('note_text', 1, notes.mcp_body, deterministic=True)
    conditions, values = [VISIBLE_NOTE, 'note_text(n.note_rel) IS NOT NULL'], []
    filters(args, {'id': 'n.id'}, conditions, values)
    date_range(args, 'substr(n.created_at,1,10)', conditions, values)
    if 'keyword' in args:
        keyword(args, 'note_text(n.note_rel)', conditions, values)
    result = result_page(con, NOTE_SOURCE, 'n.id,n.note_rel,n.created_at,n.updated_at',
                         conditions, values, 'n.created_at DESC,n.id DESC', args)
    for row in result['items']:
        row['body'] = notes.mcp_body(row.pop('note_rel')) or ''
        excerpt(row, 'body', 'id' in args)
    return result


def task_payload(con, row, full):
    result = {key: row[key] for key in TASK_FIELDS}
    result['quadrant'] = next((name for name, pair in QUADRANTS.items()
                              if pair == (row['important'], row['urgent'])), '待判断')
    result['subtasks'] = []
    for child in con.execute('''SELECT * FROM subtasks WHERE task_id=?
        ORDER BY created_at,id LIMIT ?''', (row['id'], 201 if full else 21)):
        result['subtasks'].append(subtask_payload(child, full))
    child_limit = 200 if full else 20
    if len(result['subtasks']) > child_limit:
        result['subtasks'].pop()
        result['subtasks_truncated'] = True
    return excerpt(result, 'details', full)


def subtask_payload(row, full):
    result = {key: row[key] for key in ('id', 'task_id', 'title', 'completed', 'created_at', 'updated_at')}
    result['details'] = richtext.plain(row['details_html'])
    return excerpt(result, 'details', full)


def list_tasks(con, args):
    conditions, values = [VISIBLE_TASK], []
    day = args.get('date', core.today())
    if args.get('scope', 'day') == 'day' and 'id' not in args:
        conditions.append('''(t.planned_date=? OR substr(t.completed_at,1,10)=? OR
            (t.planned_date IS NULL AND t.due_date IS NOT NULL AND
             ((t.status='已完成' AND t.due_date=?) OR (t.status!='已完成' AND t.due_date<=?))))''')
        values.extend((day, day, day, day))
    if 'status' not in args and 'id' not in args:
        conditions.append("t.status!='已取消'")
    filters(args, {'id': 't.id', 'status': 't.status'}, conditions, values)
    by_project(con, args, 't.project_id', conditions, values)
    keyword(args, "t.title||' '||t.details", conditions, values)
    if args.get('quadrant') == '待判断':
        conditions.append('(t.important IS NULL OR t.urgent IS NULL)')
    elif 'quadrant' in args:
        conditions.append('t.important=? AND t.urgent=?')
        values.extend(QUADRANTS[args['quadrant']])
    result = result_page(con, TASK_SOURCE, 't.*,p.name AS project_name,g.title AS goal_title',
                         conditions, values, "t.status='已完成',t.updated_at DESC,t.id DESC", args)
    result['items'] = [task_payload(con, row, 'id' in args) |
                       {'project_name': row['project_name'], 'goal_title': row['goal_title']}
                       for row in result['items']]
    if args.get('scope', 'day') == 'day' and 'id' not in args:
        result['date'] = day
    return result


def list_goals(con, args):
    conditions, values = [PUBLIC_PROJECT.format(item='g', project='p')], []
    if 'id' not in args:
        day = date.fromisoformat(args.get('date', core.today()))
        conditions.extend(("g.status!='已取消'", '''((g.period_kind='周' AND g.week_start=?)
            OR (g.period_kind='月' AND g.week_start=?))'''))
        values.extend((core.week_start(day), day.replace(day=1).isoformat()))
    filters(args, {'id': 'g.id', 'period': 'g.period_kind'}, conditions, values)
    by_project(con, args, 'g.project_id', conditions, values)
    keyword(args, 'g.title', conditions, values)
    return result_page(con, 'goals g LEFT JOIN projects p ON p.id=g.project_id',
                       'g.*,p.name AS project_name', conditions, values, 'g.created_at DESC,g.id DESC', args)


def text_html(value):
    return '<p>' + html.escape(value).replace('\n', '<br>') + '</p>'


def visible_target(con, name, record_id, *, for_create=False):
    if name == 'add_task':
        sql = f'SELECT t.* FROM {TASK_SOURCE} WHERE t.id=? AND {VISIBLE_TASK}'
    elif name == 'add_subtask':
        sql = (f'SELECT s.* FROM subtasks s JOIN tasks t ON t.id=s.task_id{TASK_JOINS}'
               f' WHERE s.id=? AND {VISIBLE_TASK}')
    elif name == 'add_scratch_note':
        sql = f'SELECT n.* FROM {NOTE_SOURCE} WHERE n.id=? AND {VISIBLE_NOTE}'
    else:
        table = CREATE_TABLES[name]
        sql = (f'SELECT x.* FROM {table} x LEFT JOIN projects p ON p.id=x.project_id '
               f'WHERE x.id=? AND {PUBLIC_PROJECT.format(item="x", project="p")}')
        if name == 'add_goal' and for_create:
            sql += " AND x.status!='已取消' AND (p.id IS NULL OR p.deleted_at IS NULL)"
    row = con.execute(sql, (record_id,)).fetchone()
    if row is None or (name == 'add_scratch_note' and row['pending_md'] is None
                       and notes.mcp_body(row['note_rel']) is None):
        raise ValueError('目标记录不存在或当前连接无权访问')
    return row


def create(con, name, args):
    values = args.copy()
    request_id = values.pop('request_id')
    fingerprint = hashlib.sha256(json.dumps([name, values], ensure_ascii=False, sort_keys=True)
                                 .encode('utf-8')).hexdigest()
    prior = con.execute('SELECT fingerprint,record_id FROM mcp_create_requests WHERE request_id=?',
                        (request_id,)).fetchone()
    if prior:
        if prior['fingerprint'] != fingerprint:
            raise ValueError('该请求编号已用于其他内容，请在确认新增后使用新的编号')
        row = visible_target(con, name, prior['record_id'])
        return {'saved_to': GROUPS[TOOLS[name][0]], 'record': {'id': row['id']}, 'replayed': True}
    else:
        if 'project' in values:
            values['project_id'] = project(con, values.pop('project'))
        if name == 'add_work_record':
            values.setdefault('kind', '工作进展')
            row = core.create_log(values, connection=con)
        elif name == 'add_scratch_note':
            row = notes.prepare_capture(con, values['body'])
        elif name == 'add_task':
            if 'goal_id' in values:
                visible_target(con, 'add_goal', values['goal_id'], for_create=True)
            values.setdefault('planned_date', core.today())
            values['important'], values['urgent'] = QUADRANTS[values.pop('quadrant', '待判断')]
            row = core.create_task(values, connection=con)
        elif name == 'add_subtask':
            visible_target(con, 'add_task', values['task_id'])
            values['details_html'] = text_html(values.pop('details')) if 'details' in values else ''
            row = workbench_v2.subtask(values, connection=con)
        else:
            day = date.fromisoformat(values.pop('date', core.today()))
            values['period_kind'] = values.pop('period')
            values['week_start'] = (core.week_start(day) if values['period_kind'] == '周'
                                    else day.replace(day=1).isoformat())
            row = core.create_goal(values, connection=con)
        con.execute('INSERT INTO mcp_create_requests VALUES(?,?,?,?)',
                    (request_id, fingerprint, row['id'], core.now()))
    if name == 'add_scratch_note':
        record = {'id': row['id'], 'body': notes.markdown_summary(values['body']), 'created_at': row['created_at']}
    elif name == 'add_task':
        record = task_payload(con, row, True)
    elif name == 'add_subtask':
        record = subtask_payload(row, True)
    else:
        record = dict(row)
    return {'saved_to': GROUPS[TOOLS[name][0]], 'record': record, 'replayed': False}


QUERIES = {'find_projects': find_projects, 'list_work_records': list_work_records,
           'list_scratch_notes': list_scratch_notes, 'list_tasks': list_tasks, 'list_goals': list_goals}


def invoke(data):
    if not isinstance(data, dict) or not isinstance(data.get('name'), str) or data['name'] not in TOOLS:
        raise ValueError('MCP 工具不存在')
    name = data['name']
    group, adds_record, _ = TOOLS[name]
    args = validate(name, data.get('arguments', {}))
    with notes.LOCK if group == 'notes' else nullcontext():
        with core.db() as con:
            con.execute('BEGIN IMMEDIATE' if adds_record else 'BEGIN')
            access = settings(connection=con)
            if not access['enabled']:
                raise PermissionError('Puppy Assistant MCP 接入已关闭')
            if group is None:
                allowed = any(flag for key in ('records', 'today') for flag in access[key].values())
            else:
                allowed = access[group]['add' if adds_record else 'read']
            if not allowed:
                raise PermissionError('请先在 Puppy Assistant 的「Agent 接入」中授予相应权限')
            result = create(con, name, args) if adds_record else QUERIES[name](con, args)
        if name == 'add_scratch_note':
            notes.finish_capture(result['record']['id'])
        return result
