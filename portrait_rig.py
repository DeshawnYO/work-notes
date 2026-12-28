"""Single-photo, pose-conditioned animation. Loaded only in the private model process."""
import math
import sys
import zipfile

import numpy as np
import onnxruntime as ort
from PIL import Image

SIZE = (256, 288)
CLIPS = (24, 12, 20, 16, 12, 12)  # idle, listen, greet, celebrate, think, rest


def session(path):
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    opts.intra_op_num_threads = 3
    if path.suffix == '.zip':
        with zipfile.ZipFile(path) as archive:
            source = archive.read(next(n for n in archive.namelist() if n.endswith('end2end.onnx')))
    else:
        source = str(path)
    return ort.InferenceSession(source, sess_options=opts, providers=['CPUExecutionProvider'])


def predict(model, rgb):
    return model.run(None, {model.get_inputs()[0].name: rgb.transpose(2, 0, 1)[None].astype('float32')})


def single_dog(model, image, check):
    # YOLOX tiny, letterbox at top left, BGR, COCO dog. Suppress duplicate boxes.
    size = 416
    sample = image.copy()
    sample.thumbnail((size, size))
    canvas = Image.new('RGB', (size, size), (114,)*3)
    canvas.paste(sample)
    results = predict(model, np.asarray(canvas)[:, :, ::-1])[0][0]
    if not check:
        return
    grids, scales = [], []
    for stride in (8, 16, 32):
        n = size // stride
        grids.append(np.indices((n,n))[::-1].reshape(2,-1).T)
        scales.extend([stride]*(n*n))
    grid = np.concatenate(grids)
    scores = results[:,4]*results[:,21]
    boxes = []
    for i in scores.argsort()[::-1]:
        if scores[i] < .32:
            break
        center = (results[i,:2]+grid[i])*scales[i]
        half = np.exp(results[i,2:4])*scales[i]/2
        lo, hi = center-half, center+half
        if boxes:
            a,b = boxes[0]
            overlap = np.maximum(0, np.minimum(b,hi)-np.maximum(a,lo)).prod()
            if overlap < .4*min((hi-lo).prod(),(b-a).prod()) and scores[i] > .45:
                sys.exit(26)
        else:
            boxes.append((lo,hi))
    if not boxes:
        sys.exit(25)


def landmarks(net, image):
    _,_,h,w = net.get_inputs()[0].shape
    f = min(h/image.height,w/image.width)*.93
    nw,nh = max(1,round(image.width*f)), max(1,round(image.height*f))
    x,y = (w-nw)//2,(h-nh)//2
    canvas = Image.new('RGB',(w,h))
    canvas.paste(image.resize((nw,nh)),(x,y))
    rgb = (np.array(canvas)-[123.675,116.28,103.53])/[58.395,57.12,57.375]
    a,b = predict(net,rgb)
    pts = (np.stack([a[0].argmax(1),b[0].argmax(1)],1)/2-[x,y])/[nw,nh]
    return pts*image.size, np.minimum(a[0].max(1),b[0].max(1))


def prepare(weights, image, dog, check):
    if dog:
        single_dog(session(weights/'detect.onnx'),image,check)
    pts, score = landmarks(session(weights/('petpose.zip' if dog else 'bodypose.zip')),image)
    small = np.array(image.resize((320,320)), dtype='float32')
    if dog:
        small = (small/255-[.485,.456,.406])/[.229,.224,.225]
    else:
        small = small/127.5-1
    mask = predict(session(weights/('petmask.onnx' if dog else 'mask.onnx')),small)[0].squeeze()
    if not check:
        return
    if dog:
        if score[3] < .3 or max(score[7],score[10]) < .3:
            sys.exit(25)
        mask = (mask-mask.min())/max(.001,float(np.ptp(mask)))
    else:
        if min(score[5],score[6]) < .35 or np.linalg.norm(pts[5]-pts[6]) < .14*image.width:
            sys.exit(24)
    alpha = Image.fromarray(((mask-.055)*285).clip(0,255).astype('uint8')).resize(image.size)
    bounds = alpha.point(lambda n: 255 if n>105 else 0).getbbox()
    if not bounds:
        sys.exit(25 if dog else 24)
    x,y,r,b = bounds
    if not dog:
        shoulder = np.mean(pts[5:7],axis=0)
        hip = np.mean(pts[11:13],axis=0)[1]
        bottom = hip if min(score[11:13])>.4 else shoulder[1]+1.24*np.linalg.norm(pts[5]-pts[6])
        # A relaxed hand often falls below the hip estimate. Leave a margin for
        # finger tips and the soft lower edge, without fitting the entire torso.
        for start in (91,112):
            hand=pts[start:start+21][score[start:start+21]>.32]
            if len(hand)>=8:
                bottom=max(bottom,float(hand[:,1].max())+.10*np.linalg.norm(pts[5]-pts[6]))
        b = min(b,int(max(bottom,shoulder[1]+(shoulder[1]-y)*.65)))
    if b-y < 100 or r-x < 80:
        sys.exit(25 if dog else 24)
    scale = min(228/(r-x),266/(b-y))
    origin = np.array([(256-(r+x)*scale)/2, (288-(b+y)*scale)/2])
    return alpha, pts*scale+origin, score, scale, origin


def gestures(p, scores, dog):
    if dog:
        return []
    arms = []
    for elbow,wrist,start in ((7,9,91),(8,10,112)):
        fingers = p[start:start+21][scores[start:start+21]>.32]
        if len(fingers)<5 or scores[wrist]<.3 or not 5<p[wrist,1]<278:
            continue
        palm = fingers.mean(0)
        if not (0<palm[0]<256 and 0<palm[1]<280):
            continue
        raised = (scores[elbow]>.32 and palm[1]<p[elbow,1]-14 and
                  palm[1]<p[5:7,1].mean() and p[wrist,1]>palm[1]+9)
        extent = np.linalg.norm(fingers-palm,axis=1).max()
        arms.append((p[elbow],p[wrist],palm,raised,extent))
    if not arms:
        sys.exit(24)
    return sorted(arms,key=lambda arm: (not arm[3],arm[2][1]))


def validate(pose,arms,label):
    # Landmark coverage is a screening step, not an assertion about finger count or identity.
    alpha,p,score,f,origin=pose
    if len(arms)!=2 or min(score[[5,6,9,10]])<.3:
        sys.exit(27)
    for start in (91,112):
        pts=p[start:start+21][score[start:start+21]>.32]
        src=(pts-origin)/f/alpha.size
        if len(pts)<8 or src.min()<.012 or src.max()>.988 or pts[:,1].max()>278:
            sys.exit(27)
    if label=='wave' and not arms[0][3]:
        sys.exit(28)


def mesh(p, scores, dog, arms, clip, t, zoom=1):
    # Inverse skinning on a regular grid, with falloff around the detected joints.
    # All motions begin and end at the source pose. Keep the floor anchor fixed.
    y,x = np.mgrid[0:289:8,0:257:8].astype(float)
    pulse = math.sin(math.pi*t)**2
    swing = math.sin(math.pi*4*t)*pulse
    def near(center,rx,ry):
        return np.exp(-((x-center[0])/rx)**2-((y-center[1])/ry)**2)
    def rotate(joint,angle,weight):
        a = angle*weight
        u,v = x-joint[0],y-joint[1]
        x[:] = joint[0]+u*np.cos(a)-v*np.sin(a)
        y[:] = joint[1]+u*np.sin(a)+v*np.cos(a)
    if dog:
        neck = p[3]
        eyes = p[:2].mean(0)
        radius = np.clip(np.linalg.norm(neck-eyes)*1.7,36,105)
        face = near(eyes,radius,radius)
        rotate(neck,[.023,.15,-.09,.08,-.14,.035][clip]*pulse,face)
        y += face*pulse*[1,0,4,5,1,-5][clip]
        # Move visible fur beyond the tail root only. Leave rear legs grounded.
        root = p[4]
        if scores[4]>.42 and abs(root[0]-neck[0])>30:
            side = np.sign(root[0]-neck[0])
            tail = ((x-root[0])*side/38).clip(0,1)*((root[1]+26-y)/35).clip(0,1)
            rotate(root,swing*(.24 if clip in (2,3) else .075),tail)
        if clip in (2,3):
            paw = max((7,10),key=lambda i:scores[i])
            if scores[paw]>.5:
                y += near(p[paw],20,30)*pulse*4
    else:
        shoulder = p[5:7].mean(0)
        span = np.linalg.norm(p[5]-p[6])
        face = near(p[0],span*.63,span*.72)
        rotate(shoulder,pulse*[.008,.046,-.023,.017,-.05,.015][clip],face)
        y += ((280-y)/180).clip(0,1)*pulse*[1.6,2,1,3,1,-2][clip]
        elbow,wrist,palm,raised,extent = arms[0]
        if clip in (2,3) and raised:
            reach = np.linalg.norm(wrist-elbow)
            # Keep the palm and fingers together. Limit travel close to a face or frame edge.
            radius = np.clip(extent*1.18,24,68)
            guard = 1-near(p[0],span*.36,span*.45)
            hand = np.minimum(1,2.3*near(palm,radius,radius))*guard
            travel = np.clip((np.linalg.norm(palm-p[0])-span*.28)*.33,4,12)
            angle = min(.21,travel/(np.linalg.norm(palm-wrist)+extent))
            rotate(wrist,swing*angle,hand)
            rotate(elbow,swing*min(.09,4/max(1,reach)),near(wrist,radius,radius*1.4)*guard)
        elif clip in (1,2,3,4):
            # Follow the elbow for a small lift, while keeping the face and opposite arm still.
            radius=np.clip(extent*1.3,22,56)
            lift={1:5,2:3,3:4,4:1.5}[clip]
            guard=1-near(p[0],span*.34,span*.41)
            blend=np.minimum(1,1.8*near(palm,radius,radius)+near(wrist,radius,radius))
            y += guard*blend*pulse*lift
            if np.linalg.norm(wrist-elbow)>10:
                rotate(elbow,pulse*min(.025,2/np.linalg.norm(wrist-elbow))*float(np.sign(wrist[0]-elbow[0])),blend*guard)
    grid = np.stack((x,y),axis=-1)*zoom
    n=int(8*zoom)
    return [((i*n,j*n,i*n+n,j*n+n), tuple(grid[[j,j+1,j+1,j],[i,i,i+1,i+1]].flat))
            for j in range(36) for i in range(32)]


def render(output, image, rig, arms, faces=None, box=None, extra=None):
    alpha,p,score,f,origin = rig
    dog = faces is None
    zoom=1 if dog else 1.5
    w,h=map(lambda v:int(v*zoom),SIZE)
    def fit(source,pose=rig):
        alpha,_,_,f,origin=pose
        layer = source.convert('RGBA')
        layer.putalpha(alpha)
        # Crop to the visible rectangle before resampling a large or elongated source.
        corner = np.floor(-origin/f).astype(int)
        far = np.ceil((np.array(SIZE)-origin)/f).astype(int)
        canvas = layer.crop((*corner,*far)).resize((w,h),Image.Resampling.LANCZOS)
        if not dog:
            fade = np.minimum(1,np.arange(h-1,-1,-1)/(22*zoom))[:,None]
            canvas.putalpha(Image.fromarray((np.array(canvas.getchannel('A'))*fade).astype('uint8')))
        return canvas.convert('RGBa')
    layers = [fit(image)]
    if faces:
        l,top,r,b = box
        side = r-l
        yy,xx = np.mgrid[:side,:side]/side
        blend = Image.fromarray(((1-((xx-.5)/.31)**2-((yy-.55)/.36)**2)*700).clip(0,255).astype('uint8'))
        for face in faces:
            source = image.copy()
            source.paste(face.resize((side,side)),(l,top),blend)
            layers.append(fit(source))
    center = p[:2].mean(0) if dog else p[0]
    radius = int(np.clip(np.linalg.norm(p[3]-center)*1.4 if dog else .62*(box[2]-box[0])*f,24,110))
    x,y = np.rint(center*zoom).astype(int)
    radius=int(radius*zoom)
    layers[0].convert('RGBA').crop((x-radius,y-radius,x+radius,y+radius)).resize((112,112)).save(output/'avatar.png')
    sheet = Image.new('RGBA',(12*w,8*h))
    poses={idx:(fit(ref,other),other[1],other[2],joints)
           for idx,(ref,other,joints) in (extra or {}).items()}
    peaks=[50]*6
    timing=output/'timing.json'
    if not dog and timing.exists():
        import json
        peaks[1:5]=json.loads(timing.read_text('ascii'))
    frames = []
    for clip,count in enumerate(CLIPS):
        for k in range(count):
            t = k/(count-1)
            # Preserve identical rest frames at both ends. Only vary timing, never anatomy.
            if peaks[clip]!=50:
                peak=peaks[clip]/100
                t=.5*t/peak if t<=peak else .5+.5*(t-peak)/(1-peak)
            strength = round(4*math.sin(math.pi*t)**2)
            idx = 0
            if not dog:
                if clip == 0 and 9<=k<=13:
                    idx = (0,2,4,2,0)[k-9]
                elif strength:
                    idx = (0,8,4,4,0,8)[clip]+strength if clip!=0 else 0
            layer,points,confidence,joints=poses.get(clip,(layers[idx],p,score,arms))
            frame = layer.transform((w,h),Image.Transform.MESH,mesh(points,confidence,dog,joints,clip,t,zoom),
                                    Image.Resampling.BICUBIC)
            if clip in poses:
                # Short dissolve at the pose boundary. Both ends return to the same resting frame.
                mix=min(1,min(k,count-1-k)/2)
                if mix<1:
                    frame=Image.blend(layers[0],frame,mix)
            frame=frame.convert('RGBA')
            i = len(frames)
            sheet.paste(frame,((i%12)*w,(i//12)*h))
            frames.append(frame)
            print(14+int(81*len(frames)/96),flush=True)
    sheet.save(output/'atlas.png',compress_level=2)
    frames[0].save(output/'cover.png')
    frames[0].save(output/'preview.webp',save_all=True,append_images=frames[1:],quality=90,loop=0,duration=78)
    (output/'motion.txt').write_text('pet' if dog else 'wave' if 2 in poses or arms[0][3] else 'nod',encoding='ascii')
    print(96,flush=True)
