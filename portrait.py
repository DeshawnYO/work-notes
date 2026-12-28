"""Local portrait jobs. Public entry points accept neither paths nor download URLs."""
import portrait_motion as clips
import base64
import io
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time

import core
import portrait_install as install
import portrait_cloud as cloud

_lock = threading.RLock()
_stop = threading.Event()
_job = {'busy': False, 'phase': 'idle', 'message': ''}
_root = core.DATA / 'portraits'
_key = 'desktop.portraits.v1'


_verified = {}


_recovered = False


def _recover_partners():
    # Recover interrupted swaps only on first use under the job lock, never during import.
    global _recovered
    if _recovered:
        return
    _recovered=True
    if not _root.is_dir():
        return
    for path in _root.glob('*.previous'):
        if re.fullmatch('[0-9a-f]{32}',path.stem) and not path.with_suffix('').exists():
            try:
                path.rename(path.with_suffix(''))
            except OSError:
                pass


def _library(con=None):
    try:
        saved = json.loads(core.setting(_key, '{}',connection=con))
        ids = [i for i in saved.get('ids', []) if isinstance(i, str) and re.fullmatch('[0-9a-f]{32}', i)
               and (_root/i/'atlas.png').is_file() and (_root/i/'preview.webp').is_file()]
        types = saved.get('types', {})
        return dict(ids=ids, types={i: 'dog' if types.get(i)=='dog' else 'human' for i in ids}, active=saved.get('active') if saved.get('active') in ids else '')
    except (TypeError, ValueError, AttributeError):
        return dict(ids=[], types={}, active='')


def active():
    return _library()['active']


def _save(shelf,con):
    core.put_setting(_key, json.dumps(shelf),connection=con)


_GIFS=clips.ORDER
_BASIC={'notice':'点头回应','wave':'微笑招呼','like':'开心鼓励','think':'侧头思考'}


def choices():
    import companion
    with core.db() as con:
        shelf = _library(con)
        items = []
        for i in ['',*shelf['ids']]:
            kind = shelf['types'].get(i,'dog')
            cfg = companion.profile(con,i,kind)['config']
            motion = _root/i/'motion.txt'
            action = 'legacy' if i else 'builtin'
            if i:
                try:
                    label = motion.read_text('ascii').strip()
                    if label in ('wave','nod','pet','clips'):
                        action = label
                except (OSError, UnicodeError):
                    pass
            items.append(dict(id=i,kind=kind,name=cfg['name'],trait=cfg['trait'],motion=action,gifs=[k for k in _GIFS if i and (_root/i/(k+'.gif')).is_file()],extend=bool(i and (_root/i/'standard.png').is_file())))
        return items


def _choose():
    if not install.accelerated() or (install.HOME/'standard').exists():
        return 'cpu'
    folder = install.HOME
    while not folder.exists() and folder.parent != folder:
        folder = folder.parent
    return 'cuda' if shutil.disk_usage(folder).free >= install.estimate('cuda')[1] else 'cpu'


def _status(kind):
    ready = install.ready(kind)
    engine = ready or ('dog' if kind=='dog' else _choose())
    remaining, space = install.estimate(engine)
    return dict(**_job, active=active(), items=choices(), ready=bool(ready and _verified.get(kind)==ready), supported=install.SUPPORTED,
                remaining=remaining, space=space, cached=install.HOME.exists())


def _update(**values):
    with _lock:
        _job.update(values)


def _notice(label, count, total):
    _update(phase='prepare', message=label, done=count, total=total)


def _clean_photo(photo,edge=1600):
    from PIL import Image, ImageOps
    if not isinstance(photo, str) or not 0 < len(photo) <= 16*1024**2:
        raise ValueError('请选择一张 12 MB 以内的照片。')
    try:
        with Image.open(io.BytesIO(base64.b64decode(photo, validate=True)),
                        formats=['JPEG','PNG','WEBP']) as src:
            if min(src.size) < 160 or src.width*src.height > 32_000_000:
                raise ValueError
            image = ImageOps.exif_transpose(src).convert('RGB')
            image.thumbnail((edge,edge))
            image.info.clear()
            buffer = io.BytesIO()
            image.save(buffer, 'PNG')
            return buffer.getvalue()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise ValueError('请换一张清晰的照片，支持 JPG、PNG 和 WebP。') from None


class RuntimeFailure(ValueError):
    pass


def _run(engine, out, photo, mode='render'):
    import PIL
    import typing_extensions
    _update(phase='start', message='正在识别照片中的姿势' if photo else '正在启动本机模型，首次使用需要多等一会儿')
    args = [sys.executable, '-I', '-B', '-S', '-X', 'utf8', str(Path(__file__).with_name('portrait_worker.py')),
            str(install.HOME), str(out), engine, str(Path(PIL.__file__).resolve().parents[1]),
            str(Path(typing_extensions.__file__).resolve().parent)]
    args.append(mode)
    if mode!='render':
        _update(phase='source' if mode=='source' else 'quality',total=0,done=0,
                message='本机正在检查人脸，尚未发送' if mode=='source' else '本机正在检查生成图的脸、肩膀和双手')
    # No shell, no photo path on the command line. Only fixed status codes cross the pipe.
    with subprocess.Popen(args, cwd=install.HOME, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW) as proc:
        messages = []
        def communicate():
            try:
                proc.stdin.write(photo)
            except OSError:
                pass
            finally:
                proc.stdin.close()
            for line in proc.stdout:
                value = line.strip()
                if value in (b'cpu', b'cuda', b'dog'):
                    _update(device=value.decode(), message='正在生成第一帧' if photo else '正在试运行模型')
                if value.isdigit() and photo:
                    frame = min(96, int(value))
                    _update(phase='generate', done=frame, total=96,
                            message='正在保存动画' if frame == 96 else '正在制作小狗动作' if engine=='dog' else '正在制作表情和肢体动作')
                if value == b'ok':
                    messages.append(value)
        reader = threading.Thread(target=communicate, daemon=True)
        reader.start()
        end = time.monotonic() + (3600 if photo else 300)
        while proc.poll() is None:
            if _stop.wait(.25) or time.monotonic() > end:
                proc.kill()
                proc.wait()
                reader.join()
                if _stop.is_set():
                    raise install.Stopped
                raise ValueError('本机处理时间过长，请关闭占用较大的程序后再试。')
        reader.join()
        errors = {21: '没有找到清晰的正脸，请换一张光线充足的照片。',
                  22: '照片里有多个人，请只保留一张正脸。',
                  23: '脸在照片里太小了，请换一张半身照。',
                  24: '请换一张露出双肩、上半身和手的照片，试试朝镜头挥手。',
                  25: '请让一只小狗单独入镜，露出头、身体和前爪。',
                  26: '照片里有多只小狗，请只保留一只。',
                  27: '没有识别出两只完整的手。请换一张双手入镜的照片，或使用云端补全。',
                  28: '这张图没有清晰的挥手姿势。可以保留其他动作。'}
        if proc.returncode in errors:
            raise ValueError(errors[proc.returncode])
        if proc.returncode or not messages:
            install.marker(engine).unlink(missing_ok=True)
            raise RuntimeFailure('本机暂时无法制作动画，请关闭占用较大的程序后重试。')


def _work(engine, photo, download, kind, name, trait, extras, draft_id):
    final = dict(phase='error', message='未能完成制作，请重试。')
    try:
        try:
            install.prepare(engine, _notice, _stop, download)
        except install.AcceleratorUnavailable:
            engine = 'cpu'
            (install.HOME/'standard').touch()
            _update(message='正在改用更适合这台电脑的方式')
            install.prepare(engine, _notice, _stop, True)
        if _stop.is_set():
            raise install.Stopped
        _root.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=_root) as folder:
            out = Path(folder)
            if draft_id:
                _update(message='正在保存所选动作和桌面预览')
                def check():
                    if _stop.is_set():
                        raise install.Stopped
                clips.render(out,photo,extras,check)
            else:
                try:
                    _run(engine, out, photo)
                except RuntimeFailure:
                    if not download or engine != 'cuda':
                        raise
                    engine = 'cpu'
                    (install.HOME/'standard').touch()
                    install.prepare(engine, _notice, _stop, True)
                    _run(engine, out, photo)
            if _stop.is_set():
                raise install.Stopped
            with _lock:
                install.marker(kind).write_text(engine, 'ascii')
                _verified[kind] = engine
            if photo:
                from PIL import Image
                w,h=(256,288) if kind=='dog' else (384,432)
                for filename,dims in [('atlas.png',(w*12,h*8)), ('preview.webp',(w,h)), ('cover.png',(w,h)), ('avatar.png',(112,112))]:
                    with Image.open(out/filename) as image:
                        if image.size != dims:
                            raise ValueError('动画不完整，请重试。')
                        image.verify()
                with _lock:
                    if _stop.is_set():
                        raise install.Stopped
                    target=_studio.get('target') if draft_id else None
                    if target:
                        if target not in _library()['ids']:
                            raise ValueError('原伙伴已删除，请退出重试。')
                        ident=target
                        # Keep the previous atlas available for recovery even if rollback also fails.
                        destination=_root/ident
                        prior=_root/(ident+'.previous')
                        if prior.exists():
                            raise ValueError('上次更新留下了恢复文件。请保留原伙伴，另建一个伙伴。')
                        destination.rename(prior)
                        try:
                            out.rename(destination)
                        except OSError:
                            prior.rename(destination)
                            raise
                        shutil.rmtree(prior,ignore_errors=True)
                    else:
                        ident = secrets.token_hex(16)
                        import companion
                        with core.db() as con:
                            con.execute("BEGIN IMMEDIATE")
                            shelf = _library(con)
                            state = companion.profile(con,ident,kind)
                            state['config'].update(name=name,trait=trait)
                            companion.save(con,state)
                            out.rename(_root/ident)
                            shelf['ids'].insert(0, ident)
                            shelf['types'][ident] = kind
                            _save(shelf,con)
                    if draft_id:
                        _studio.clear()
        final = dict(phase='complete', created=ident if photo else '', message='动画已生成，看看效果吧。' if photo else '模型已通过试运行，选一张照片就能制作。')
    except install.Stopped:
        final = dict(phase='stopped', message='已停止制作，可重新选择照片。' if photo else '已停止。下次可继续安装，已做好的伙伴不受影响。')
    except cloud.Problem as error:
        final.update(message=str(error),code=error.code)
    except ValueError as error:
        final['message'] = str(error)
    except OSError as error:
        final['message'] = '空间不足，请清理磁盘后继续。' if error.errno == 28 else '无法写入本机文件，请检查可用空间后重试。'
    finally:
        if photo and final['phase']=='error' and not final.get('code'):
            final.update(code='photo',message='本机制作未完成。'+final['message'])
        _update(busy=False, **final)



def _manage(op, ident):
    import companion
    from PIL import Image
    with core.db() as con:
        con.execute('BEGIN IMMEDIATE')
        shelf = _library(con)
        if ident not in shelf['ids'] and not (op=='select' and ident==''):
            raise ValueError('找不到该伙伴，请刷新后重试。')
        if op=='select':
            if ident:
                try:
                    with Image.open(_root/ident/'atlas.png') as im:
                        if im.size not in ((3072,2304),(4608,3456),(2304,1536)):
                            raise OSError
                        im.verify()
                except (OSError, SyntaxError):
                    raise ValueError('这个伙伴的动作文件已损坏，请重新制作。') from None
            if ident!=shelf['active']:
                companion.switch(con,shelf,ident)
                shelf['active']=ident
        elif op=='delete':
            if shelf['active']==ident:
                raise ValueError('请先切换到其他伙伴。')
            shelf['ids'].remove(ident)
            shelf['types'].pop(ident)
            con.execute("DELETE FROM settings WHERE key=?",(companion.profile_key(ident),))
            for filename in ('preview.webp','atlas.png','cover.png','avatar.png','motion.txt','clips.txt','timing.json','standard.png','wave.png','notice.png','like.png','think.png',*(k+'.gif' for k in _GIFS)):
                (_root/ident/filename).unlink(missing_ok=True)
            (_root/ident).rmdir()
        _save(shelf,con)


# One temporary studio per local desktop process. Source and candidates never enter settings.
_studio = {}


def _draft(token):
    if time.monotonic()>_studio.get('until',0):
        _studio.clear()
    if not token or _studio.get('id')!=token:
        raise ValueError('临时预览已过期，请重新选照片。没有发起新请求。')
    _studio['until']=time.monotonic()+3600
    return _studio


def _studio_action(data, engine):
    op=data['op']
    if op=='cloud-discard':
        if data.get('draft')==_studio.get('id'):
            _studio.clear()
        return dict(ok=True)
    if op=='cloud-existing':
        ident=data.get('id')
        if not ident or ident not in _library()['ids'] or not (_root/ident/'standard.png').is_file():
            raise ValueError('当前伙伴没有保存标准形象，请重新选照片创建。')
        images={'base1':(_root/ident/'standard.png').read_bytes()}
        legacy=not (_root/ident/'clips.txt').is_file()
        if not legacy:
            for label in _GIFS:
                path=_root/ident/(label+'.gif')
                if path.is_file() and not path.is_symlink():
                    images[label]=path.read_bytes()
        _studio.clear()
        _studio.update(id=secrets.token_hex(24),target=ident,images=images,selected='base1',until=time.monotonic()+3600)
        return dict(draft=_studio['id'],legacy=legacy)
    if op=='cloud-start':
        source=_clean_photo(data.get('photo'))
        _studio.clear()
        _studio.update(id=secrets.token_hex(24),source=source,images={},selected='',until=time.monotonic()+3600)
        return dict(draft=_studio['id'])
    draft=_draft(data.get('draft'))
    images=draft['images']
    if op=='cloud-review':
        return dict(images={k:('data:image/png;base64,' if k.startswith('base') else 'data:image/gif;base64,')+
                            base64.b64encode(v).decode('ascii') for k,v in images.items()},selected=draft['selected'])
    if op=='cloud-select':
        chosen=data.get('chosen')
        if chosen not in images or not chosen.startswith('base'):
            raise ValueError('请先选择标准形象。')
        if chosen!=draft['selected']:
            draft['selected']=chosen
            draft.pop('source',None)
            for key in list(images):
                if not key.startswith('base'):
                    del images[key]
            draft.pop('ticket',None)
        return dict(ok=True)
    imported=None
    if op in ('cloud-quote','cloud-import'):
        pose=data.get('pose')
        poses=data.get('poses') if pose=='batch' else [pose]
        if pose=='base':
            if draft['selected'] or len(images)>=3:
                raise ValueError('已完成候选制作，请选择一张作为标准形象。')
        elif (not draft['selected'] or not isinstance(poses,list) or not 1<=len(poses)<=len(_GIFS)
              or any(not isinstance(k,str) or k not in _GIFS for k in poses) or len(set(poses))!=len(poses)):
            raise ValueError('请先确认标准形象，再选择不同的动作。')
        draft.pop('ticket',None)
        if op=='cloud-quote':
            c=cloud.connection(data.get('connection'))
            if c.get('tested') is False:
                raise ValueError('请先完成助手的色块出图测试。照片尚未发送。')
            refs=data.get('refs',[])
            if not isinstance(refs,list) or len(refs)>(9 if pose=="base" else 10):
                raise ValueError('一次最多使用 10 张原始照片。')
            if refs and c['provider']=='compatible':
                raise ValueError('这个兼容服务尚未确认支持多图。请移除辅助照片，或换用 OpenAI、Gemini 或 Codex。')
            refs=[_clean_photo(x,640) for x in refs]
            if sum(map(len,refs))+len(draft.get('source') or images[draft['selected']])>14*1024**2:
                raise ValueError('照片处理后仍然过大，请减少几张辅助照再确认。')
            ticket=secrets.token_hex(24)
            draft.update(ticket=ticket,poses=poses,refs=refs,connection=data['connection'],deadline=time.monotonic()+300)
            return dict(ticket=ticket,base=c['base'],model=c['model'],label='、'.join(cloud.POSES[k][0] for k in poses),
                        reference='选中的原照片' if pose=='base' else '已确认的标准形象',count=len(poses))
        if pose=='batch':
            raise ValueError('请先选择要导入的动作。')
        imported=data.get('photo')
        if not isinstance(imported,str) or not imported:
            raise ValueError('请先选择图片。')
        c={}
    else:
        if op!='cloud-generate' or data.get('consent') is not True or not data.get('ticket') or (
                draft.get('ticket')!=data['ticket'] or draft['deadline']<time.monotonic()):
            raise ValueError('请重新核对发送范围和费用，再确认一次。没有重复提交。')
        draft.pop('ticket')
        c=cloud.connection(draft['connection'])
        c['refs']=draft.pop('refs',[])
        poses=draft['poses']
    pose=poses[0]
    source=draft['source'] if pose=='base' else images[draft['selected']]
    _stop.clear()
    _job.clear()
    _job.update(busy=True,kind='human',action='cloud',phase='source',pose=pose,
                message='检查照片和本机环境，尚未发送',done=0,total=0)
    threading.Thread(target=_cloud_work,args=(engine,c,source,poses,imported),daemon=True).start()
    return _status('human')


def _wait_for_edit(c,source,pose):
    # A provider can take minutes. A late answer must not enter this or a later draft.
    finished=threading.Event()
    abort=threading.Event()
    result={}
    def run():
        try:
            if not abort.is_set():
                result['raw']=cloud.edit(dict(c,abort=abort),source,pose)
        except Exception as e:
            result['error']=e
        finally:
            finished.set()
    threading.Thread(target=run,daemon=True).start()
    while not finished.wait(.15):
        if _stop.is_set():
            abort.set()
            raise install.Stopped
    if _stop.is_set():
        raise install.Stopped
    if 'error' in result:
        raise result['error']
    return result['raw']


def _cloud_work(engine,c,source,poses,imported=None):
    completed=[]
    issues=[]
    sent=0
    final=dict(phase='error',code='local',message='本机检查未完成，请重新检查制作环境。')
    try:
        install.prepare(engine,_notice,_stop,False)
        _root.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=_root) as tmp:
            if poses==['base'] and not imported:
                _run(engine,Path(tmp),source,'source')
            for index,ref in enumerate(c.get('refs',()),1):
                try:
                    _run(engine,Path(tmp),ref,'source')
                except RuntimeFailure:
                    raise
                except ValueError as e:
                    raise ValueError(f'第 {index} 张参考图检查未通过，请移除或更换这张图。'+str(e)) from None
            for i,pose in enumerate(poses):
                if _stop.is_set():
                    raise install.Stopped
                label=cloud.POSES[pose][0]
                _update(position=i+1,planned=len(poses),pose=pose,completed=completed.copy(),issues=issues.copy())
                try:
                    raw=imported
                    if not raw:
                        _update(phase='upload',message=c.get('agent','图片服务')+' 正在生成'+label+'，请稍候',done=0,total=0)
                        submission=threading.Event()
                        try:
                            raw=_wait_for_edit(dict(c,submission=submission),source,pose)
                        finally:
                            if c.get('provider')!='cli' or submission.is_set():
                                sent+=1
                    _update(phase='quality',message='检查'+label+'的画面和完整性')
                    if pose=='base':
                        image=_clean_photo(raw)
                        _run(engine,Path(tmp),image,'review-base')
                    else:
                        image=clips.clip(raw)
                except cloud.Problem as e:
                    issues.append(label+' · '+str(e))
                    final.update(code=e.code,message=str(e))
                    # Billing, connection and missing output failures stop the entire queue.
                    break
                except RuntimeFailure:
                    raise
                except ValueError as e:
                    reason=(c.get('agent','图片服务')+' 返回的素材未通过检查。' if not imported else '导入检查未通过。')+str(e)
                    issues.append(label+' · '+reason)
                    final.update(code='quality',message=reason)
                    if c.get('agent')=='Qoder':
                        break
                    continue
                with _lock:
                    if _stop.is_set():
                        raise install.Stopped
                    images=_studio['images']
                    key='base'+str(1+len(images)) if pose=='base' else pose
                    images[key]=image
                    completed.append(key)
                    _studio['until']=time.monotonic()+3600
    except install.Stopped:
        final.update(phase='stopped',message='已停止制作。')
    except RuntimeFailure:
        final.update(message='本机识别组件不可用，请先修复运行环境。')
    except ValueError as e:
        final.update(code='photo',message='请检查主图和参考照片。'+str(e))
    except Exception:
        final.update(message='检查素材时中断，请确认文件可读且磁盘空间充足。')
    finally:
        if completed:
            if len(completed)<len(poses) and not issues:
                issues.append(final['message'])
            final.update(phase='review',candidate=completed[-1],message='本机初检通过，请确认人物相貌和双手。')
        else:
            final['message']+=(' 已提交的请求可能计费，未自动重发。' if sent else ' 照片未发送。')
        if issues and not completed and len(poses)>1:
            final['message']=f'第 {i+1}/{len(poses)} 个动作「{label}」未完成。'+final['message']
        _update(busy=False,completed=completed,issues=issues,attempted=sent,**final)


def dispatch(data):
    import companion
    if not isinstance(data, dict):
        raise ValueError('操作无效。')
    if data.get('op') in ('cloud-list','cloud-connect','cloud-agents','cloud-test-image') and not install.SUPPORTED:
        raise ValueError('目前支持 Windows 64 位桌面版。')
    if data.get('op')=='cloud-agents':
        return dict(agents=cloud.agents())
    if data.get('op')=='cloud-list':
        return dict(profiles=cloud.choices())
    if data.get('op')=='cloud-test-image':
        return cloud.test_image(data.get('connection'))
    if data.get('op')=='cloud-connect':
        return cloud.connect(data)
    with _lock:
        _recover_partners()
        op = data.get('op')
        kind = data.get('kind','human')
        if kind not in ('human','dog'):
            raise ValueError('请先选择伙伴类型。')
        if op == 'status':
            if not _job['busy'] and time.monotonic()>_studio.get('until',0):
                _studio.clear()
            return _status(kind)
        if op == 'cancel':
            if _job['busy']:
                _stop.set()
                _job['message'] = '正在停止，请稍候'
            return _status(kind)
        ident = data.get('id')
        if op in ('select','delete'):
            if op=='delete' and ident==_studio.get('target') and (_job['busy'] or time.monotonic()<_studio.get('until',0)):
                raise ValueError('这个伙伴正在修改动作。请先退出制作。')
            _manage(op,ident)
            return _status(kind)
        if op=='gifs':
            import zipfile
            if ident not in _library()['ids']:
                raise ValueError('没有找到这个伙伴。')
            buffer=io.BytesIO()
            with zipfile.ZipFile(buffer,'w') as archive:
                for k in _GIFS:
                    path=_root/ident/(k+'.gif')
                    if path.is_file() and not path.is_symlink():
                        archive.write(path,(cloud.POSES[k][0] if (path.parent/'clips.txt').is_file() or path.with_suffix('.png').is_file() else _BASIC.get(k,k))+'.gif')
                if not archive.namelist():
                    raise ValueError('还没有可导出的动作。')
            return dict(content=base64.b64encode(buffer.getvalue()).decode('ascii'))
        if op in ('preview','cover','avatar'):
            if ident not in _library()['ids']:
                raise ValueError('没有找到这个伙伴。')
            path = _root/ident/(op+'.png')
            if not path.exists():
                path = _root/ident/'preview.webp'
            return {'src':'data:image/'+path.suffix[1:]+';base64,'+base64.b64encode(path.read_bytes()).decode('ascii')}
        if _job['busy']:
            if op == 'check':
                return _status(kind)
            raise ValueError('已有任务在运行。')
        if not install.SUPPORTED:
            raise ValueError('目前支持 Windows 64 位桌面版。')
        if op == 'clear':
            if install.HOME.exists():
                shutil.rmtree(install.HOME)
            _verified.clear()
            _job.clear()
            _job.update(busy=False,phase='idle', message='已清除模型和运行组件，保留已制作的伙伴。')
            return _status(kind)
        if isinstance(op,str) and op.startswith('cloud-'):
            engine=install.ready('human')
            if op not in ('cloud-discard','cloud-review','cloud-select') and (not engine or _verified.get('human')!=engine):
                raise ValueError('请先完成本机环境检查。')
            return _studio_action(data,engine)
        if op not in ('check','download','create'):
            raise ValueError('操作无效。')
        engine = install.ready(kind)
        if op=='check' and not engine:
            # A previous install may have finished unpacking before a restart interrupted warm-up.
            options = ('dog',) if kind=='dog' else ('cpu','cuda')
            engine = next((e for e in options if all(install.present(k,v) for k,v in install.files(e).items())), '')
        if op == 'check' and (not engine or (_verified.get(kind)==engine and install.ready(kind))):
            _job.clear()
            _job.update(busy=False,phase='idle',kind=kind,message='',created='')
            return _status(kind)
        if op == 'create' and (not engine or _verified.get(kind)!=engine):
            raise ValueError('请先检查并安装本机模型。')
        draft_id=data.get('draft') if op=='create' and kind=='human' else None
        extras={}
        if data.get('motion') or (op=='create' and data.get('draft') and not draft_id):
            raise ValueError('旧版动作设计已停用。请重新选择制作助手，不会调用本机生成。')
        if draft_id:
            draft=_draft(draft_id)
            if not draft['selected']:
                raise ValueError('请先确认标准形象。')
            if draft.get('target') and data.get('replace')!=draft['target']:
                raise ValueError('请先确认更新这个伙伴的动作。')
            photo=draft['images'][draft['selected']]
            selected=data.get('poses',[])
            if not isinstance(selected,list) or len(selected)>len(_GIFS) or any(not isinstance(k,str) or k not in cloud.POSES or k=='base' or k not in draft['images'] for k in selected):
                raise ValueError('动作素材已变化，请重新选择。')
            extras={k:draft['images'][k] for k in selected}
            if not extras:
                raise ValueError('请勾选至少一个通过检查的动作。')
            draft.pop('ticket',None)
        else:
            photo = _clean_photo(data.get('photo')) if op == 'create' else b''
        name = companion.clean(data.get('name'),24) or ('小朋友' if kind=='dog' else '小安')
        trait = data.get('trait')
        if trait not in companion.TRAITS:
            trait = companion.TRAITS[0 if kind=='dog' else 1]
        engine = engine or ('dog' if kind=='dog' else _choose())
        if not photo:
            _verified.pop(kind,None)
        _stop.clear()
        _job.clear()
        _job.update(busy=True,kind=kind,action=op,phase='start',message='正在检查本机环境', done=0,total=0,device='')
        threading.Thread(target=_work,args=(engine,photo,op=='download',kind,name,trait,extras,draft_id),daemon=True).start()
        return _status(kind)
