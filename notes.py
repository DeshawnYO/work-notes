"""Markdown notes in user-selected folders and the managed inbox."""
from __future__ import annotations

import hashlib
import base64
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import datetime
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit

import core
import office_preview
import richtext

INBOX = 'inbox'
DATA_FOLDER = '随手记录'
MAX_NOTE = 24 * 1024 * 1024
MAX_IMAGE = 8 * 1024 * 1024
LOCK = core.LOCK
VIEW_KEY = 'notes_workspace_view'
FAVORITES_KEY = 'notes_favorites'
WINDOWS_DEVICE = re.compile(r'(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)', re.I)
IMAGE_TYPES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
               '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml'}
TEXT_TYPES = {'.txt', '.log', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml', '.ini', '.toml',
              '.html', '.htm', '.css', '.js', '.py', '.sql', '.ps1', '.sh', '.rst'}
DOCUMENT_TYPES = office_preview.WPS_DOCUMENT_TYPES
IMAGE_MD = re.compile(r'!\[([^\]\n]*)\]\((?:<([^>\n]*)>|([^\s)]+))\)')


def inbox():
    return core.DATA / DATA_FOLDER / '收件箱'


def verify_path(path):
    for part in (path, *path.parents):
        if part.is_symlink() or part.is_junction():
            raise ValueError('随手记录不支持符号链接或目录联接，请使用实际路径')
    return path


def directory(path):
    verify_path(path)
    if not path.is_dir():
        raise FileNotFoundError('目录不存在或暂时不可访问，请检查本机路径')
    return path


def inside(rel, parent):
    return rel == parent or rel.startswith(parent + '/') or not parent


def at(root, rel=''):
    if not isinstance(rel, str) or '\\' in rel or ':' in rel:
        raise ValueError('笔记路径无效')
    if rel and any(part in ('', '.', '..') or (os.name == 'nt' and
                   (part.rstrip(' .') != part or WINDOWS_DEVICE.match(part)))
                   for part in rel.split('/')):
        raise ValueError('笔记路径无效')
    return verify_path(root.joinpath(*PurePosixPath(rel).parts))


def local_volumes():
    isolated = os.environ.get('PERSONAL_WORKBENCH_EXPLORER_ROOT')
    if isolated:
        return {'disk:fixture': directory(Path(isolated).resolve())}
    if os.name == 'nt':
        from ctypes import windll
        return {'disk:' + drive[:1].upper(): Path(drive) for drive in os.listdrives()
                if windll.kernel32.GetDriveTypeW(drive) in (2, 3, 5)}
    return {'disk:root': Path('/')}


def root_path(root_id):
    if root_id == INBOX:
        return directory(inbox())
    if root_id.startswith('disk:'):
        path = local_volumes().get(root_id)
        if path is None:
            raise FileNotFoundError('该本机磁盘暂时不可访问')
        return directory(path)
    row = core.one('SELECT path FROM note_roots WHERE id=?', (root_id,))
    if not row:
        raise FileNotFoundError('此目录已从随手记录移除')
    return directory(Path(row['path']))


def folder(root_id, rel=''):
    path = at(root_path(root_id), rel)
    for item in core.rows('SELECT rel FROM note_hidden WHERE root_id=?', (root_id,)):
        if inside(rel, item['rel']):
            raise FileNotFoundError('此目录已从随手记录移除')
    return directory(path)


def file_path(root_id, rel):
    path = at(root_path(root_id), rel)
    if not rel or path.suffix.lower() != '.md':
        raise ValueError('请选择 Markdown 笔记')
    folder(root_id, parent_rel(rel))
    if not path.is_file():
        raise FileNotFoundError('笔记已被移动、删除或暂时不可访问')
    return path


def local_file_path(root_id, rel):
    path = at(root_path(root_id), rel)
    folder(root_id, parent_rel(rel))
    if not rel or not path.is_file():
        raise FileNotFoundError('文件已移动、删除或暂时不可访问')
    return path


def parent_rel(rel):
    return rel.rpartition('/')[0]


def join_rel(rel, name):
    return f'{rel}/{name}' if rel else name


def valid_name(value, *, allow_hidden=False):
    name = str(value or '').strip()
    if (not name or len(name) > 180 or name.endswith('.') or name.startswith('.worknotes-')
            or (not allow_hidden and name.startswith('.'))
            or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or WINDOWS_DEVICE.match(name)):
        raise ValueError('名称无效，请输入不含路径或系统保留字符的名称')
    return name


def note_name(value):
    name = valid_name(value)
    return name if name.lower().endswith('.md') else name + '.md'


def markdown_summary(body):
    text = IMAGE_MD.sub(lambda m: '[' + (m[1] or '图片') + ']', body)
    return text.strip()


def capture_name(stamp, body, nid):
    first = next((line.strip(' #\t') for line in markdown_summary(body).splitlines() if line.strip()), '')
    title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', ' ', first)[:26].strip('. ') or '随手记录'
    day = re.sub(r'[^0-9-]', '', stamp[:10]) or core.today()
    return f'{day} {title} {nid[:12]}.md'


def encoded(body):
    if not isinstance(body, str):
        raise ValueError('笔记正文必须是文本')
    data = body.encode('utf-8')
    if len(data) > MAX_NOTE:
        raise ValueError('笔记超过 24 MiB，请缩小正文或附件')
    return data


def read_bytes(path, limit=MAX_NOTE):
    with path.open('rb') as source:
        raw = source.read(limit + 1)
    if len(raw) > limit:
        raise ValueError('文件超过此操作支持的大小')
    return raw


def decode_with_encoding(raw):
    choices = ('utf-16',) if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else ('utf-8-sig', 'gb18030')
    for encoding in choices:
        try:
            body = raw.decode(encoding)
            if '\0' not in body:
                return body.replace('\r\n', '\n').replace('\r', '\n'), encoding
        except UnicodeError:
            continue
    raise ValueError('无法识别文件编码，请用本机编辑器转换成 UTF-8')


def decode(raw):
    return decode_with_encoding(raw)[0]


def revision(raw):
    return hashlib.sha256(raw).hexdigest()


def checked_bytes(path, expected):
    raw = read_bytes(path)
    if revision(raw) != expected:
        raise ValueError('笔记已在本机被修改。当前输入已保留，请先复制或对照磁盘版本。')
    return raw


def atomic_write(path, data, *, expected=None):
    if expected is None and path.exists():
        raise FileExistsError('目标已有同名文件，请更换名称')
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.worknotes-', suffix='.tmp',
                                     delete=False) as dest:
        temp = Path(dest.name)
        try:
            dest.write(data)
            dest.flush()
            os.fsync(dest.fileno())
            dest.close()
            if expected is not None:
                checked_bytes(path, expected)
                os.replace(temp, path)
            elif os.name == 'nt':
                temp.rename(path)  # Windows rename fails if the target already exists.
            else:
                os.link(temp, path)
        finally:
            dest.close()
            temp.unlink(missing_ok=True)


def move_file(source, target, expected):
    if source == target:
        return
    raw = checked_bytes(source, expected)
    atomic_write(target, raw)
    try:
        checked_bytes(source, expected)
        source.unlink()
    except (OSError, ValueError):
        if target.is_file() and revision(read_bytes(target)) == expected:
            target.unlink()
        raise


def prepare_capture(con, body, nid=None):
    if not isinstance(body, str) or not body.strip():
        raise ValueError('请输入笔记正文')
    encoded(body)
    nid = nid or core.uid()
    stamp = core.now()
    existing = con.execute('SELECT * FROM scratch_notes WHERE id=?', (nid,)).fetchone()
    if existing:
        return dict(existing)
    rel = capture_name(stamp, body, nid)
    con.execute('''INSERT INTO scratch_notes(id,body_html,created_at,updated_at,note_rel,pending_md)
                   VALUES(?,?,?,?,?,?)''', (nid, '', stamp, stamp, rel, body))
    return dict(con.execute('SELECT * FROM scratch_notes WHERE id=?', (nid,)).fetchone())


def materialize(row):
    legacy = not row['note_rel']
    if not legacy and row['pending_md'] is None:
        return
    body = richtext.to_markdown(row['body_html']) if legacy else row['pending_md']
    rel = row['note_rel'] or capture_name(row['created_at'], body, row['id'])
    path = at(inbox(), rel)
    data = encoded(body)
    if not path.exists():
        atomic_write(path, data)
    elif read_bytes(path) != data:
        raise ValueError(f'收件箱有同名文件，原记录已保留。请移开「{path.name}」后重试')
    if legacy:
        stamp = datetime.fromisoformat(row['updated_at']).timestamp()
        os.utime(path, (stamp, stamp))
    with core.db() as con:
        con.execute('UPDATE scratch_notes SET note_rel=?,pending_md=NULL WHERE id=?', (rel, row['id']))


def recover():
    with LOCK:
        directory_root = verify_path(inbox())
        directory_root.mkdir(parents=True, exist_ok=True)
        for row in core.rows("SELECT * FROM scratch_notes WHERE note_rel='' OR pending_md IS NOT NULL"):
            try:
                materialize(row)
            except (OSError, ValueError):
                # Keep the source row so a write error on one note doesn't block app startup.
                continue
        return {'pending': migration_pending()}


def migration_pending():
    return core.one("SELECT count(*) AS n FROM scratch_notes WHERE note_rel='' OR pending_md IS NOT NULL")['n']


def finish_capture(nid):
    with LOCK:
        row = core.one('SELECT * FROM scratch_notes WHERE id=?', (nid,))
        if not row:
            raise FileNotFoundError('随手记录不存在')
        materialize(row)
        return {'root': row['note_root'], 'rel': row['note_rel'], 'id': nid}


def capture(data):
    if 'body_html' in data:
        body = richtext.to_markdown(richtext.clean(data['body_html']))
    else:
        body = data.get('body')
    nid = data.get('id')
    if nid is not None and (not isinstance(nid, str) or not re.fullmatch('[0-9a-f]{32}', nid)):
        raise ValueError('记录编号无效')
    with LOCK:
        with core.db() as con:
            row = prepare_capture(con, body, nid)
        return finish_capture(row['id'])


def metadata(root_id, rel):
    root_id, rel = metadata_ref(root_id, rel)
    return core.one('SELECT id,created_at,updated_at,task_id FROM scratch_notes WHERE note_root=? AND note_rel=?',
                    (root_id, rel)) or {}


def metadata_ref(root_id, rel):
    if not root_id.startswith('disk:'):
        return root_id, rel
    path = root_path(root_id).joinpath(*PurePosixPath(rel).parts)
    if path == inbox() or inbox() in path.parents:
        relative = path.relative_to(inbox())
        return INBOX, '' if path == inbox() else relative.as_posix()
    for item in core.rows('SELECT id,path FROM note_roots'):
        registered = Path(item['path'])
        if path == registered or registered in path.parents:
            return item['id'], '' if path == registered else path.relative_to(registered).as_posix()
    return root_id, rel


def info(root_id, rel, path, meta=None):
    if meta is None:
        meta = metadata(root_id, rel)
    name = path.stem.removesuffix(' ' + meta['id'][:12]) if meta.get('id') else path.stem
    return {'root': root_id, 'rel': rel, 'name': name, 'path': str(path), **meta,
            'updated_at': datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec='seconds')}


def home_notes():
    with LOCK:
        result = []
        entries = sorted(list_files({'root': INBOX, 'rel': ''}), key=lambda item: item['updated_at'], reverse=True)
        for entry in entries[:8]:
            try:
                raw = read_bytes(file_path(INBOX, entry['rel']))
                result.append({**entry, 'revision': revision(raw), 'summary': markdown_summary(decode(raw))[:350]})
            except (OSError, ValueError):
                continue
        return result


def list_files(data):
    root_id, rel = data['root'], data['rel']
    path = folder(root_id, rel)
    known = {row['note_rel']: row for row in core.rows(
        'SELECT note_rel,id,created_at,updated_at,task_id FROM scratch_notes WHERE note_root=?', (root_id,))}
    result = []
    for child in sorted(path.iterdir(), key=lambda p: p.name.casefold()):
        if not child.name.startswith('.') and child.suffix.lower() == '.md' and not child.is_symlink() and not child.is_junction() and child.is_file():
            key = join_rel(rel, child.name)
            try:
                meta = known.get(key, {}).copy()
                meta.pop('note_rel', None)
                result.append(info(root_id, key, child, meta))
            except FileNotFoundError:
                continue
    return result


def note(data):
    root_id, rel = data['root'], data['rel']
    path = file_path(root_id, rel)
    raw = read_bytes(path)
    return {**info(root_id, rel, path), 'body': decode(raw), 'revision': revision(raw)}


def save(data):
    path = file_path(data['root'], data['rel'])
    raw = checked_bytes(path, data.get('revision'))
    body = data['body'].replace('\r\n', '\n').replace('\r', '\n')
    _, encoding = decode_with_encoding(raw)
    original = raw.decode(encoding)
    if '\r\n' in original:
        body = body.replace('\n', '\r\n')
    if encoding == 'utf-8-sig' and not raw.startswith(b'\xef\xbb\xbf'):
        encoding = 'utf-8'
    if encoding == 'utf-16':
        encoding = 'utf-16-be' if raw.startswith(b'\xfe\xff') else 'utf-16-le'
        content = raw[:2] + body.encode(encoding)
    else:
        content = body.encode(encoding)
    if len(content) > MAX_NOTE:
        raise ValueError('笔记超过 24 MiB，请缩小正文或附件')
    editor = data.get('editor')
    if editor:
        # Keep the draft even if the final version check or disk write fails.
        draft_key = recovery_key(editor)
        history_key = 'notes.previous.' + revision(os.path.normcase(str(path)).encode('utf-8'))
        previous = {**navigation_ref(data), 'body': decode(raw), 'time': core.now()}
        with core.db() as con:
            save_note_preference(history_key, previous, connection=con)
            con.execute("""DELETE FROM settings WHERE key IN
                (SELECT key FROM settings WHERE key GLOB 'notes.previous.*'
                 ORDER BY json_extract(value,'$.time') DESC, rowid DESC LIMIT -1 OFFSET 8)""")
    atomic_write(path, content, expected=data['revision'])
    with core.db() as con:
        con.execute('UPDATE scratch_notes SET updated_at=? WHERE note_root=? AND note_rel=?',
                    (core.now(), *metadata_ref(data['root'], data['rel'])))
        if editor:
            con.execute("DELETE FROM settings WHERE key=? AND json_extract(value,'$.body')=?",
                        (draft_key, data['body']))
    return {**info(data['root'], data['rel'], path), 'body': decode(content), 'revision': revision(content)}


def recovery_key(editor):
    if not isinstance(editor, str) or not re.fullmatch(r'[0-9a-f]{32}', editor):
        raise ValueError('无效的笔记编辑会话')
    return 'notes.draft.' + editor


def checkpoint(data):
    ref = navigation_ref(data)
    if not ref['rel'].lower().endswith('.md'):
        raise ValueError('请选择 Markdown 笔记')
    encoded(data['body'])
    save_note_preference(recovery_key(data['editor']), {**ref, 'time': core.now(), 'body': data['body']})
    return {'stored': True}


def note_recovery(data):
    key = data.get('key')
    if key is None:
        return core.rows("""SELECT key, json_extract(value,'$.rel') AS rel,
            json_extract(value,'$.time') AS time FROM settings
            WHERE key GLOB 'notes.draft.*' OR key GLOB 'notes.previous.*'
            ORDER BY time DESC, rowid DESC""")
    if not re.fullmatch(r'notes\.(draft\.[0-9a-f]{32}|previous\.[0-9a-f]{64})', key):
        raise ValueError('无效的恢复记录')
    item = note_preference(key, {})
    if not item:
        raise ValueError('恢复记录已更新，请重新打开')
    if data.get('remove'):
        if not key.startswith('notes.draft.') or data.get('body') != item['body']:
            raise ValueError('恢复记录已变化，请重新查看')
        with core.db() as con:
            con.execute('DELETE FROM settings WHERE key=?', (key,))
        return {'removed': True}
    return item


def recover_copy(data):
    item = note_recovery({'key': data['key']})
    if item['body'] != data.get('body'):
        raise ValueError('恢复记录已变化，请重新查看')
    stem = Path(item['rel']).stem[:60]
    name = note_name(f'{stem}-恢复-{core.uid()[:8]}')
    target = at(inbox(), name)
    atomic_write(target, encoded(item['body']))
    return note({'root': INBOX, 'rel': name})


def create(data):
    root_id, rel = data['root'], data['rel']
    path = folder(root_id, rel)
    name = note_name(data.get('name'))
    target = at(path, name)
    atomic_write(target, b'')
    return note({'root': root_id, 'rel': join_rel(rel, name)})


def mkdir(data):
    root_id, rel = data['root'], data['rel']
    if root_id != INBOX and not root_id.startswith('disk:'):
        raise ValueError('请在文件树选择本机目录')
    base = folder(root_id, rel)
    path = at(base, valid_name(data.get('name')))
    path.mkdir()
    return {'root': root_id, 'rel': join_rel(rel, path.name)}


def update_paths(con, table, root_id, old, new):
    column = 'note_rel' if table == 'scratch_notes' else 'rel'
    root_column = 'note_root' if table == 'scratch_notes' else 'root_id'
    con.execute(f'''UPDATE {table} SET {column}=?||substr({column},?)
                    WHERE {root_column}=? AND ({column}=? OR instr({column},?||'/')=1)''',
                (new, len(old) + 1, root_id, old, old))


def rename_folder(data):
    root_id, rel = data['root'], data['rel']
    if not rel and (root_id == INBOX or root_id.startswith('disk:')):
        raise ValueError('不能重命名本机磁盘或 Puppy Assistant 的存储根目录')
    source = folder(root_id, rel)
    if source in (inbox(), core.DATA, core.HERE) or any(source in path.parents for path in (inbox(), core.HERE)):
        raise ValueError('不能重命名正在使用的程序或数据目录')
    target = at(source.parent, valid_name(data.get('name'), allow_hidden=True))
    new_rel = join_rel(parent_rel(rel), target.name) if rel else ''
    if str(source) == str(target):
        return {'root': root_id, 'rel': rel}
    stored_root, stored_old = metadata_ref(root_id, rel)
    _, stored_new = metadata_ref(root_id, new_rel)
    case_only = source == target
    if target.exists() and not case_only:
        raise ValueError('目标已有同名目录')
    if os.name != 'nt' and not case_only:
        target.mkdir()
        try:
            source.rename(target)
        except OSError:
            target.rmdir()
            raise
    else:
        source.rename(target)
    try:
        with core.db() as con:
            if rel:
                if stored_root == root_id or stored_old:
                    update_paths(con, 'scratch_notes', stored_root, stored_old, stored_new)
                for item in con.execute('SELECT id,path FROM note_roots').fetchall():
                    registered = Path(item['path'])
                    if registered == source or source in registered.parents:
                        con.execute('UPDATE note_roots SET path=? WHERE id=?',
                                    (str(target / registered.relative_to(source)), item['id']))
                update_paths(con, 'note_hidden', root_id, rel, new_rel)
                update_favorite_paths(con, root_id, rel, root_id, new_rel)
            else:
                con.execute('UPDATE note_roots SET path=? WHERE id=?', (str(target), root_id))
    except Exception:
        target.rename(source)
        raise
    return {'root': root_id, 'rel': new_rel}


def move(data):
    root_id, rel = data['root'], data['rel']
    to_root, to_dir = data['to_root'], data['to_rel']
    source = file_path(root_id, rel)
    name = note_name(data['name']) if 'name' in data else source.name
    target = at(folder(to_root, to_dir), name)
    new_rel = join_rel(to_dir, name)
    source_ref = metadata_ref(root_id, rel)
    destination_ref = metadata_ref(to_root, new_rel)
    checked_bytes(source, data.get('revision'))
    if str(source) == str(target):
        return note(data)
    case_only = source == target
    if case_only:
        source.rename(target)
    else:
        move_file(source, target, data['revision'])
    try:
        with core.db() as con:
            con.execute('UPDATE scratch_notes SET note_root=?,note_rel=? WHERE note_root=? AND note_rel=?',
                        (*destination_ref, *source_ref))
            update_favorite_paths(con, root_id, rel, to_root, new_rel)
    except Exception:
        if case_only:
            target.rename(source)
        else:
            move_file(target, source, data['revision'])
        raise
    return note({'root': to_root, 'rel': new_rel})


def delete(data):
    path = file_path(data['root'], data['rel'])
    checked_bytes(path, data.get('revision'))
    path.unlink()
    with core.db() as con:
        con.execute('DELETE FROM scratch_notes WHERE note_root=? AND note_rel=?',
                    metadata_ref(data['root'], data['rel']))
        update_favorite_paths(con, data['root'], data['rel'])
    return {'deleted': True}


def file_snapshot(path):
    info = path.stat()
    return ':'.join(str(value) for value in (
        info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))


def inspect_file(data):
    path = local_file_path(data['root'], data['rel'])
    if core.DATA in path.parents and inbox() not in path.parents:
        raise ValueError('Puppy Assistant 内部数据文件不能在文件树中修改')
    if (core.HERE / 'installed.marker').is_file() and core.HERE.parent in path.parents:
        raise ValueError('Puppy Assistant 程序文件不能在文件树中修改')
    return path, file_snapshot(path)


def file_version(data):
    path, snapshot = inspect_file(data)
    return {'path': str(path), 'name': path.name, 'snapshot': snapshot}


def checked_file(data):
    path, snapshot = inspect_file(data)
    if snapshot != data.get('snapshot'):
        raise ValueError('文件已变化，请刷新后重试')
    if path.suffix.lower() == '.md' and data.get('revision'):
        checked_bytes(path, data['revision'])
    return path


def rename_local_file(data):
    source = checked_file(data)
    name = valid_name(data.get('name'), allow_hidden=True)
    if source.suffix and not Path(name).suffix:
        name += source.suffix
    if source.suffix.lower() == '.md' and Path(name).suffix.lower() != '.md':
        raise ValueError('重命名 Markdown 笔记时请保留 .md 扩展名')
    target = at(source.parent, name)
    root, rel = data['root'], data['rel']
    new_rel = join_rel(parent_rel(rel), target.name)
    if str(source) == str(target):
        return {'root': root, 'rel': rel}
    if target.exists() and source != target:
        raise FileExistsError()
    old_ref, new_ref = metadata_ref(root, rel), metadata_ref(root, new_rel)
    # Windows rename refuses to replace the destination. On POSIX, create an exclusive
    # link first so a file created concurrently under the new name is preserved.
    if os.name == 'nt':
        source.rename(target)
    else:
        os.link(source, target)
        try:
            source.unlink()
        except OSError:
            target.unlink()
            raise
    try:
        with core.db() as con:
            con.execute('UPDATE scratch_notes SET note_root=?,note_rel=? WHERE note_root=? AND note_rel=?',
                        (*new_ref, *old_ref))
            update_favorite_paths(con, root, rel, root, new_rel)
    except Exception:
        if not source.exists():
            target.rename(source)
        raise
    return {'root': root, 'rel': new_rel}


def delete_local_file(data):
    path = checked_file(data)
    path.unlink()
    with core.db() as con:
        con.execute('DELETE FROM scratch_notes WHERE note_root=? AND note_rel=?',
                    metadata_ref(data['root'], data['rel']))
        update_favorite_paths(con, data['root'], data['rel'])
    return {'deleted': True}


def to_task(data):
    current = note(data)
    root_id, rel = current['root'], current['rel']
    body = markdown_summary(current['body'])
    with core.db() as con:
        con.execute('BEGIN IMMEDIATE')
        old = con.execute('SELECT id,task_id FROM scratch_notes WHERE note_root=? AND note_rel=?',
                          (root_id, rel)).fetchone()
        if old and old['task_id']:
            return {'id': old['task_id']}
        stamp = core.now()
        task = core.create_task({'title': (body.splitlines()[0].strip(' #')[:140] if body else '') or current['name'],
                                 'details': body, 'planned_date': data.get('planned_date') or core.today()},
                                connection=con)
        if old:
            con.execute('UPDATE scratch_notes SET task_id=? WHERE id=?', (task['id'], old['id']))
        else:
            con.execute('''INSERT INTO scratch_notes(id,body_html,created_at,updated_at,task_id,note_root,note_rel)
                           VALUES(?,?,?,?,?,?,?)''', (core.uid(), '', stamp, stamp, task['id'], root_id, rel))
    return {'id': task['id']}


def mcp_body(rel):
    if not rel or '/' in rel:
        return None
    try:
        return markdown_summary(decode(read_bytes(file_path(INBOX, rel))))
    except (ValueError, OSError):
        return None


def image(data):
    note_file = file_path(data['root'], data['rel'])
    location = urlsplit(data['src'])
    relative = unquote(location.path)
    if location.scheme or location.netloc or relative.startswith(('/', '\\')) or '\\' in relative or ':' in relative:
        raise ValueError('预览只读取笔记目录内的本机图片')
    root = root_path(data['root'])
    candidate = verify_path(Path(os.path.abspath(note_file.parent / relative)))
    if root not in candidate.parents or candidate.suffix.lower() not in IMAGE_TYPES:
        raise ValueError('图片必须位于已接入目录内')
    folder(data['root'], candidate.parent.relative_to(root).as_posix() if candidate.parent != root else '')
    if not candidate.is_file():
        raise FileNotFoundError('本机图片不存在')
    return read_bytes(candidate, MAX_IMAGE), IMAGE_TYPES[candidate.suffix.lower()]


def explorer_item(root_id, rel, path, kind, *, hidden=False, system_hidden=False):
    return {'root': root_id, 'rel': rel, 'path': str(path), 'name': path.name or str(path),
            'kind': kind, 'hidden': hidden, 'system_hidden': system_hidden,
            'editable': kind == 'file' and path.suffix.lower() == '.md',
            'can_open_wps': kind == 'file' and office_preview.is_wps_supported(path)}


def note_preference(key, default, *, connection=None):
    try:
        value = json.loads(core.setting(key, connection=connection) or 'null')
        return value if isinstance(value, type(default)) else default
    except ValueError:
        return default


def save_note_preference(key, value, *, connection=None):
    core.put_setting(key, json.dumps(value, ensure_ascii=False), connection=connection)


def navigation_ref(ref):
    root, rel = ref['root'], ref['rel']
    if (not isinstance(root, str) or (root != INBOX and not root.startswith('disk:')) or len(root) > 64
            or not isinstance(rel, str) or len(rel) > 32768 or '\\' in rel or ':' in rel or '\0' in rel
            or (rel and any(piece in ('', '.', '..') for piece in rel.split('/')))):
        raise ValueError('文件树位置无效')
    return {'root': root, 'rel': rel}


def navigation_item(ref):
    root_id, rel = ref['root'], ref['rel']
    root = root_path(root_id)
    path = at(root, rel)
    kind = 'folder' if path.is_dir() else 'file'
    if kind == 'folder':
        folder(root_id, rel)
    else:
        local_file_path(root_id, rel)
    system_hidden = any(hidden_on_disk(part) for part in (path, *path.parents) if root in part.parents)
    item = explorer_item(root_id, rel, path, kind, system_hidden=system_hidden)
    if root_id == INBOX and not rel:
        item.update(name='随手记录', fixed=True)
    return item


def color_tags(data):
    key = 'notes_colors'
    if 'colors' in data:
        ref = navigation_ref(data)
        colors = data['colors']
        if not ref['rel'] or not isinstance(colors, list) or any(type(c) != int or not 0 <= c < 7 for c in colors):
            raise ValueError('标签无效')
        with core.db() as con:
            con.execute('BEGIN IMMEDIATE')
            navigation_item(ref)
            items = [i for i in note_preference(key, [], connection=con) if navigation_ref(i) != ref]
            if colors:
                items.append({**ref, 'colors': sorted(set(colors))})
            save_note_preference(key, items, connection=con)
    items = note_preference(key, [])
    if 'filter' not in data:
        return items
    result = []
    hidden = core.rows('SELECT root_id, rel FROM note_hidden')
    for item in items:
        if any(item['root']==h['root_id'] and inside(item['rel'],h['rel']) for h in hidden):
            continue
        if data['filter'] not in item['colors']:
            continue
        try:
            node = navigation_item(item)
            if not node.get('hidden') and (data.get('show_hidden') or not node.get('system_hidden')):
                result.append(node)
        except (ValueError, OSError):
            continue
    return result


def favorites(data):
    saved = note_preference(FAVORITES_KEY, [])
    if 'favorite' in data:
        ref = navigation_ref(data)
        if not isinstance(data['favorite'], bool):
            raise ValueError('收藏状态无效')
        exists = any(navigation_ref(item) == ref for item in saved)
        if data['favorite'] and not exists:
            item = navigation_item(ref)
            saved.append({**ref, 'name': item['name'], 'kind': item['kind']})
            save_note_preference(FAVORITES_KEY, saved)
        elif not data['favorite'] and exists:
            saved = [item for item in saved if navigation_ref(item) != ref]
            save_note_preference(FAVORITES_KEY, saved)
    result = []
    for item in saved:
        try:
            result.append(navigation_item(item))
        except (ValueError, OSError):
            result.append({**item, 'unavailable': True})
    return result


def workspace_view(data):
    if 'view' in data:
        view = data['view']
        saved = {key: [navigation_ref(ref) for ref in view.get(key, [])] for key in ('expanded', 'favorite_expanded')}
        for key in ('selected', 'open'):
            saved[key] = navigation_ref(view[key]) if view.get(key) is not None else None
        scroll = view.get('tree_scroll', 0)
        saved.update(mode='preview' if view.get('mode') == 'preview' else 'md',
                     mobile_view='detail' if view.get('mobile_view') == 'detail' else 'tree',
                     show_hidden=view.get('show_hidden') is True,
                     tree_scroll=max(0, scroll) if type(scroll) is int else 0)
        save_note_preference(VIEW_KEY, saved)
        return {'saved': True}
    view = note_preference(VIEW_KEY, {})
    selected = None
    if view.get('selected'):
        try:
            selected = navigation_item(view['selected'])
        except (ValueError, OSError):
            pass
    return {'view': view, 'selected': selected, 'favorites': favorites({})}


def update_favorite_paths(con, root, rel, target_root=None, target_rel=''):
    for key in (FAVORITES_KEY, 'notes_colors'):
        items = note_preference(key, [], connection=con)
        updated = []
        for item in items:
            if item['root'] != root or not inside(item['rel'], rel):
                updated.append(item)
            elif target_root is not None:
                new_rel = target_rel + item['rel'][len(rel):]
                updated.append({**item, 'root': target_root, 'rel': new_rel, 'name': PurePosixPath(new_rel).name})
        if updated != items:
            unique = {(item['root'], item['rel']): item for item in updated}
            save_note_preference(key, list(unique.values()), connection=con)


def hidden_on_disk(path):
    return path.name.startswith('.') or bool(
        getattr(path.stat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_HIDDEN)


def explorer(data):
    root_id, rel = data.get('root'), data.get('rel', '')
    if not root_id:
        managed = {**explorer_item(INBOX, '', inbox(), 'folder'), 'name': '随手记录', 'fixed': True}
        return [managed] + [explorer_item(key, '', path, 'folder') for key, path in local_volumes().items()]
    if root_id != INBOX and not root_id.startswith('disk:'):
        raise ValueError('请选择一个本机磁盘')
    root = root_path(root_id)
    path = directory(at(root, rel)) if data.get('show_hidden') else folder(root_id, rel)
    hidden = {row['rel'] for row in core.rows('SELECT rel FROM note_hidden WHERE root_id=?', (root_id,))}
    result = []
    show_hidden = bool(data.get('show_hidden'))
    try:
        for item in path.iterdir():
            try:
                if item.is_symlink() or item.is_junction() or item.name.startswith('.worknotes-'):
                    continue
                system_hidden = hidden_on_disk(item)
                if system_hidden and not show_hidden:
                    continue
                if item == inbox():
                    continue
                key = join_rel(rel, item.name)
                if item.is_dir() and (show_hidden or key not in hidden):
                    result.append(explorer_item(root_id, key, item, 'folder', hidden=key in hidden,
                                                system_hidden=system_hidden))
                elif item.is_file():
                    result.append(explorer_item(root_id, key, item, 'file', system_hidden=system_hidden))
            except OSError:
                continue
    except PermissionError as exc:
        raise ValueError('当前账户没有权限读取此文件夹') from exc
    return sorted(result, key=lambda node: (node['kind'] != 'folder', node['name'].casefold()))


def search_words(data):
    query = str(data.get('query', '')).strip().casefold()
    if not query or len(query) > 200:
        raise ValueError('请输入 1 至 200 个字符')
    return query.split()


def search_files(words, show_hidden=False):
    """Yield matches and progress while traversing accessible local volumes."""
    roots = {INBOX: inbox(), **local_volumes()}
    hidden = {}
    for item in core.rows('SELECT root_id, rel FROM note_hidden'):
        hidden.setdefault(item['root_id'], set()).add(item['rel'])
    private = {os.path.normcase(str(inbox())), os.path.normcase(str(core.DATA))}
    found, skipped, batch = 0, 0, []
    last = time.monotonic()

    def skip(_error):
        nonlocal skipped
        skipped += 1

    def matches(name):
        folded = name.casefold()
        for word in words:
            if word in folded:
                continue
            letters = iter(folded)
            if not all(char in letters for char in word):
                return False
        return True

    for root_id, root in roots.items():
        try:
            directory(root)
        except (OSError, ValueError):
            skipped += 1
            continue
        top = explorer_item(root_id, '', root, 'folder')
        if root_id == INBOX:
            top['name'] = '随手记录'
        if matches(top['name']):
            batch.append(top)
            found += 1
        for base, dirs, files in os.walk(root, onerror=skip):
            base = Path(base)
            rel = base.relative_to(root).as_posix().removeprefix('./')
            if rel == '.':
                rel = ''
            folders = []
            for name, kind in ((name, kind) for names, kind in ((dirs, 'folder'), (files, 'file')) for name in names):
                path, key = base / name, join_rel(rel, name)
                try:
                    if (name.startswith('.worknotes-') or path.is_symlink() or path.is_junction()
                            or os.path.normcase(str(path)) in private
                            or key in hidden.get(root_id, ())
                            or (not show_hidden and hidden_on_disk(path))):
                        continue
                except OSError:
                    skipped += 1
                    continue
                if kind == 'folder':
                    folders.append(name)
                if matches(name):
                    batch.append(explorer_item(root_id, key, path, kind))
                    found += 1
                if found >= 200:
                    yield {'items': batch, 'done': True, 'limited': True, 'skipped': skipped}
                    return
                if len(batch) >= 20 or time.monotonic() - last > .4:
                    yield {'items': batch}
                    batch = []
                    last = time.monotonic()
            dirs[:] = folders
            if time.monotonic() - last > .4:
                yield {'items': batch}
                batch = []
                last = time.monotonic()
    yield {'items': batch, 'done': True, 'skipped': skipped}


def hide_folder(data):
    root_id, rel = data['root'], data['rel']
    if not rel or (root_id != INBOX and not root_id.startswith('disk:')):
        raise ValueError('请选择磁盘内的一个文件夹')
    directory(at(root_path(root_id), rel))
    with core.db() as con:
        if data.get('hide'):
            con.execute('INSERT OR IGNORE INTO note_hidden VALUES(?,?)', (root_id, rel))
        else:
            con.execute('DELETE FROM note_hidden WHERE root_id=? AND rel=?', (root_id, rel))
    return {'hidden': bool(data.get('hide'))}


def local_view(data):
    root_id, rel = data['root'], data['rel']
    path = local_file_path(root_id, rel)
    ext = path.suffix.lower()
    result = {**explorer_item(root_id, rel, path, 'file'), 'bytes': path.stat().st_size,
              'body': '', 'editable': False, 'format': 'file', 'status': '此格式可在本机文件夹中查看'}
    if ext == '.md':
        if result['bytes'] > MAX_NOTE:
            return {**result, 'status': '笔记过大，可在本机应用中查看'}
        try:
            return {**note(data), 'editable': True, 'format': 'markdown'}
        except ValueError as exc:
            return {**result, 'status': str(exc)}
    if ext in IMAGE_TYPES:
        if result['bytes'] > MAX_IMAGE:
            return {**result, 'status': '图片过大，可在本机应用中查看'}
        raw = read_bytes(path, MAX_IMAGE)
        result.update(format='image', mime=IMAGE_TYPES[ext], body=base64.b64encode(raw).decode('ascii'), status='')
    elif ext in TEXT_TYPES:
        if result['bytes'] > MAX_NOTE:
            return {**result, 'status': '文件过大，可在本机应用中查看'}
        raw = read_bytes(path, MAX_NOTE)
        try:
            body = decode(raw)
        except ValueError as exc:
            return {**result, 'status': str(exc)}
        result.update(format='text', body=body[:300000], status='预览前 30 万字符' if len(body) > 300000 else '')
    elif ext in DOCUMENT_TYPES:
        result.update(office_preview.preview_document(path))
    return result


def locate_markdown(data):
    value = data.get('path')
    if not isinstance(value, str) or not value or '\x00' in value:
        raise ValueError('请选择本机 Markdown 文件')
    path = Path(value)
    if not path.is_absolute() or path.suffix.lower() != '.md' or '..' in path.parts:
        raise ValueError('请选择本机 Markdown 文件')
    for root_id, root in ((INBOX, inbox().resolve()), *local_volumes().items()):
        if path.is_relative_to(root):
            verify_path(path)
            path = path.resolve(strict=True)
            if not path.is_relative_to(root):
                break
            relative = path.relative_to(root)
            if any(part.startswith('.worknotes-') for part in relative.parts):
                raise ValueError('请选择文件树中可见的 Markdown 文件')
            rel = relative.as_posix()
            resolved = file_path(root_id, rel)
            show_hidden = any(hidden_on_disk(part) for part in (resolved, *resolved.parents)
                              if part.is_relative_to(root) and part != root)
            return {'root': root_id, 'rel': rel, 'show_hidden': show_hidden}
    raise ValueError('请选择随手记录文件树可访问的本机磁盘上的笔记')


def raw_pdf(data):
    path = local_file_path(data['root'], data['rel'])
    if path.suffix.lower() != '.pdf':
        raise ValueError('仅支持内嵌预览 PDF 文件')
    return read_bytes(path, office_preview.MAX_PDF_BYTES), 'application/pdf'


def open_wps(data):
    path = local_file_path(data['root'], data['rel'])
    return office_preview.open_with_wps(path)


def show_in_folder(data):
    path = at(root_path(data['root']), data['rel'])
    if not path.is_file() and not path.is_dir():
        raise FileNotFoundError('文件或文件夹已不存在')
    if os.name == 'nt':
        subprocess.Popen(['explorer.exe', str(path) if path == path.parent else '/select,' + str(path)])
    elif sys.platform == 'darwin':
        subprocess.Popen(['open', '-R', str(path)])
    else:
        subprocess.Popen(['xdg-open', str(path.parent)])
    return {'shown': True}


ROUTES = {'read': note, 'save': save, 'new': create,
          'checkpoint': checkpoint, 'recovery': note_recovery, 'recover-copy': recover_copy,
          'mkdir': mkdir, 'rename-folder': rename_folder,
          'move': move, 'delete': delete, 'capture': capture, 'task': to_task,
          'home': lambda _data: home_notes(), 'retry-import': lambda _data: recover(),
          'explorer': explorer, 'view': local_view, 'locate-markdown': locate_markdown, 'hide-folder': hide_folder,
          'colors': color_tags, 'workspace': workspace_view, 'favorites': favorites,
          'file-version': file_version, 'rename-file': rename_local_file, 'delete-file': delete_local_file,
          'show-in-folder': show_in_folder, 'open-wps': open_wps}


def dispatch(action, data):
    if action not in ROUTES:
        raise FileNotFoundError('接口不存在')
    try:
        if action in ('explorer', 'view', 'show-in-folder', 'open-wps'):
            return ROUTES[action](data)
        with LOCK:
            return ROUTES[action](data)
    except FileExistsError as exc:
        raise ValueError('目标已有同名文件或目录，请更换名称') from exc
    except (KeyError, AttributeError, TypeError) as exc:
        raise ValueError('笔记操作参数不完整') from exc
