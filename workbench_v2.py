"""Permanent scratch shelf and one-level checklist items."""
import core
import richtext


def subtask(data,sid=None,*,connection=None):
    with core.db(connection) as con:
        if not con.in_transaction:
            con.execute('BEGIN IMMEDIATE')
        old=dict(con.execute('SELECT * FROM subtasks WHERE id=?',(sid,)).fetchone() or {}) if sid else {}
        if sid and not old: raise FileNotFoundError('子事项不存在')
        tid=old.get('task_id') or data.get('task_id')
        parent=con.execute('SELECT * FROM tasks WHERE id=?',(tid,)).fetchone()
        if not parent: raise FileNotFoundError('父事项不存在')
        if not sid and parent['status'] in ('已完成','已取消'): raise ValueError('请先恢复父事项，再添加子事项')
        title=str(data.get('title',old.get('title',''))).strip()
        if not title: raise ValueError('请输入子事项名称')
        body=richtext.clean(data.get('details_html',old.get('details_html','')))
        complete=int(bool(data.get('completed',old.get('completed',0))))
        if parent['status']=='已完成' and not complete: raise ValueError('请先恢复父事项，再恢复子事项')
        stamp=core.now()
        if sid: con.execute('UPDATE subtasks SET title=?,details_html=?,completed=?,updated_at=? WHERE id=?',(title,body,complete,stamp,sid))
        else:
            sid=core.uid(); con.execute('INSERT INTO subtasks VALUES(?,?,?,?,?,?,?)',(sid,tid,title,body,complete,stamp,stamp))
        return core.one('SELECT * FROM subtasks WHERE id=?',(sid,),connection=con)


def delete_subtask(sid):
    with core.db() as con:
        con.execute('DELETE FROM subtasks WHERE id=?',(sid,))
    return {'deleted':True}


def delete_model(mid):
    with core.LOCK, core.db() as con:
        if not con.execute('SELECT id FROM model_profiles WHERE id=?',(mid,)).fetchone(): raise FileNotFoundError('模型连接不存在')
        con.execute('DELETE FROM model_profiles WHERE id=?',(mid,))
        con.execute("UPDATE settings SET value='' WHERE key='active_model' AND value=?",(mid,))
    return {'deleted':True,'active_model':core.setting('active_model')}
