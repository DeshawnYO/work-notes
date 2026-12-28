"""Package provider frames for the native desktop. No motion synthesis."""
import base64
import io

# Stable atlas order, also used by FloatingPetWindow.DrawPortrait.
ORDER = 'breath blink wave listen think talk notice like clap stretch yawn rest'.split()
SIZE = (384, 432)


def _frame(img):
    from PIL import Image, ImageChops
    img = img.convert('RGBA')
    r, g, b, alpha = img.split()
    green = ImageChops.subtract(g, ImageChops.lighter(r,b))
    key = green.point(lambda x: max(0,min(255, (85-x)*5)))
    if green.getpixel((0,0)) > 60 or green.getpixel((img.width-1,0)) > 60:
        alpha = ImageChops.darker(alpha, key)
        img.putalpha(alpha)
    mask = alpha.point(lambda x: 255 if x>112 else 0)
    box = mask.getbbox()
    if not box or mask.histogram()[255]<img.width*img.height*.035:
        raise ValueError('动作中有空白帧，请改用清晰的连续动作图。')
    if box[0]<1 or box[1]<1 or box[2]>=img.width or box[3]>=img.height:
        raise ValueError('画面触边或背景不透明。请导入四周有留白的透明动图或绿底九宫格。')
    ratio = min(SIZE[0]/img.width,SIZE[1]/img.height)
    img = img.resize((round(img.width*ratio),round(img.height*ratio)),Image.Resampling.LANCZOS)
    out = Image.new('RGBA',SIZE)
    out.paste(img,((SIZE[0]-img.width)//2,(SIZE[1]-img.height)//2))
    return out


def clip(raw):
    from PIL import Image, ImageChops
    if not isinstance(raw,str) or not 0<len(raw)<=16*1024**2:
        raise ValueError('动作素材过大，请使用 12 MB 以内的 GIF、WebP 或九宫格。')
    try:
        with Image.open(io.BytesIO(base64.b64decode(raw,validate=True)),formats=['GIF','WEBP','PNG','JPEG']) as src:
            w,h = src.size
            if w*h>16_000_000 or min(w,h)<96:
                raise ValueError('动作图分辨率不合适，请使用清晰的动图或九宫格。')
            if getattr(src,'is_animated',False):
                frames=[]
                for i in range(61):
                    try:
                        src.seek(i)
                    except EOFError:
                        break
                    if i>=60 or (i+1)*w*h>50_000_000:
                        raise ValueError('动图过长或过大，请缩短到 60 帧以内并降低分辨率。')
                    frames.append(_frame(src))
            else:
                if min(w,h)<480 or not .85<w/h<1.16:
                    raise ValueError('只收到单张图片。请导入透明 GIF、动态 WebP 或正方形 3×3 连续动作图。')
                frames=[_frame(src.crop((x*w//3,y*h//3,(x+1)*w//3,(y+1)*h//3))) for y in range(3) for x in range(3)]
    except (OSError, EOFError, SyntaxError, Image.DecompressionBombError):
        raise ValueError('无法解码动作文件。请检查动图或九宫格是否完整。') from None
    sample=frames[0]
    if not any(any(channel.point(
            lambda v: 255 if v>26 else 0).histogram()[255]>100 for channel in ImageChops.difference(sample,f).split()) for f in frames[1:]):
        raise ValueError('没有检测到连续变化。请换用带动作的 GIF 或九宫格。')
    images=[]
    for f in frames:
        pal=f.convert('RGB').quantize(255,method=Image.Quantize.FASTOCTREE)
        pal.paste(255,mask=f.getchannel('A').point(lambda a: 255 if a<112 else 0))
        images.append(pal)
    buf=io.BytesIO()
    images[0].save(buf,'GIF',save_all=True,append_images=images[1:],loop=0,disposal=2,
                   transparency=255,duration=max(40,round(1200/len(images))),optimize=False)
    buf.seek(0)
    with Image.open(buf) as check:
        if not getattr(check,'is_animated',False):
            raise ValueError('动作帧重复，请重新选择素材。')
    return buf.getvalue()


def render(folder,standard,clips,check):
    from PIL import Image, ImageOps
    if not clips:
        raise ValueError('请先生成或导入至少一个动作。')
    w,h=SIZE
    atlas=Image.new('RGBA',(w*12,h*8))
    first=next(k for k in ORDER if k in clips)
    (folder/'standard.png').write_bytes(standard)
    (folder/'motion.txt').write_text('clips','ascii')
    (folder/'clips.txt').write_text(''.join('1' if k in clips else '0' for k in ORDER),'ascii')
    for i,k in enumerate(ORDER):
        check()
        if k in clips:
            (folder/(k+'.gif')).write_bytes(clips[k])
            with Image.open(io.BytesIO(clips[k])) as src:
                if src.format!='GIF' or src.size!=SIZE or not 2<=src.n_frames<=60:
                    raise ValueError('保存的动作文件不完整，请重新导入。')
                frames=[]
                for j in range(8):
                    src.seek(round(j*(src.n_frames-1)/7))
                    frames.append(src.convert('RGBA'))
            if k==first:
                still=frames[0]
                still.save(folder/'cover.png')
                ImageOps.fit(still,(112,112),centering=(.5,.1)).save(folder/'avatar.png')
                frames[0].save(folder/'preview.webp',save_all=True,append_images=frames[1:],duration=150,loop=0)
        elif i>ORDER.index(first):
            frames=[still]*8
        else:
            continue
        for j,frame in enumerate(frames):
            n=i*8+j
            atlas.paste(frame,(n%12*w,n//12*h))
    for n in range(ORDER.index(first)*8):
        atlas.paste(still,(n%12*w,n//12*h))
    atlas.save(folder/'atlas.png')
