"""Render a small articulated Cavalier with an orthographic camera and a depth buffer.
Build time only. Positive Y is up, Z is towards the camera. Units are design pixels.
"""
from math import pi,cos,sin,sqrt
from pathlib import Path
import numpy as np
import cv2,sys
from concurrent.futures import ProcessPoolExecutor

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'static/floating-pet'
def V(*args):return np.array(args,np.float32)
def yaw(a):return V((cos(a),0,sin(a)),(0,1,0),(-sin(a),0,cos(a)))
def roll(a):return V((cos(a),-sin(a),0),(sin(a),cos(a),0),(0,0,1))
def pitch(a):return V((1,0,0),(0,cos(a),-sin(a)),(0,sin(a),cos(a)))
I=yaw(0)
milk=V(255,246,229)
chestnut=V(202,105,47)
ear=V(162,71,32)
black=V(40,23,25)
green=V(36,130,86)
class Camera:
    def __init__(self,ss=3):
        self.s=ss
        self.depth=np.full((200*ss,256*ss),-999,np.float32)
        self.im=np.zeros((*self.depth.shape,4),np.uint8)
    def part(self,c,r,color,M=I,material='fur'):
        # Intersect rays against the rotated 3D quadric. Local coordinates also drive the coat pattern.
        A=(M/np.array(r,np.float32)).T
        Q=A.T@A
        dx,dy,_=np.linalg.norm(M*r,axis=1)
        s=self.s
        x0,y0=max(0,int((128+c[0]-dx)*s)),max(0,int((186-c[1]-dy)*s))
        x1,y1=min(256*s,int((128+c[0]+dx)*s)+1),min(200*s,int((186-c[1]+dy)*s)+1)
        if x0>=x1 or y0>=y1:return
        x=(np.arange(x0,x1,dtype='f')+.5)/s-128-c[0]
        y=186-(np.arange(y0,y1,dtype='f')[:,None]+.5)/s-c[1]
        a=Q[2,2]
        b=x*Q[2,0]+y*Q[2,1]
        d=b*b-a*(Q[0,0]*x*x+Q[1,1]*y*y+2*Q[0,1]*x*y-1)
        z=(np.sqrt(np.maximum(d,0))-b)/a
        buf=self.depth[y0:y1,x0:x1]
        j,i=np.nonzero((d>0)&(c[2]+z>buf))
        if len(i)==0:return
        buf[j,i]=z[j,i]+c[2]
        pos=np.stack((x[i],y[j,0],z[j,i]))
        n=Q@pos
        nx,ny,nz=n/np.sqrt(np.sum(n*n,axis=0)+1e-10)
        u,v,w=A@pos
        light=np.maximum(0,-.42*nx+.67*ny+.60*nz)
        rim=np.maximum(0,1-nz)**3
        val=.65+.39*light+.14*ny+.11*rim
        rgb=color[:,None]
        shine=8*rim
        if material in ('fur','head','ear','body'):
            f=(u*50+sin(1)*np.sin(v*11+w*2)*2+np.sin(v*8+w*4)*1.7+w*25+v*3)
            fiber=(np.sin(f*1.7)+np.cos(f*3.4+v*6)+np.cos(f*.72+u*v))
            val+=fiber*(.028 if material=='ear' else .012)
            if material=='head':
                split=np.abs(u)-.13-.25*np.exp(-((v+.42)/.36)**2)+.018*np.sin(7*v+3*u)+fiber*.012
                amount=np.clip(14*split+.45,0,1)
                rgb=milk[:,None]+(chestnut-milk)[:,None]*amount
                val-=.28*np.exp(-((np.abs(u)-.41)**2+(v+.06)**2)*14)
            if material=='body':
                amount=np.clip((.18-w+.32*np.sin(u*3+v*2))*6,0,1)
                rgb=milk[:,None]+(chestnut-milk)[:,None]*amount
            if material=='ear':
                val+=.085*np.sin(f*.34)
                shine+=20*np.maximum(0,1-abs(v-.28)*3)
            shine+=np.maximum(0,ny)*11
        elif material=='glass':
            shine=35*np.maximum(0,ny)+115*np.maximum(0,-nx*.25+ny*.56+nz*.79)**32
            val+=.95*np.maximum(0,-ny)
        elif material=='spot':
            val[:]=1
        elif material=='nose':
            shine=48*np.maximum(0,-nx*.32+ny*.54+nz*.77)**10
        else:shine=20*light**3
        target=self.im[y0:y1,x0:x1]
        target[j,i,:3]=np.clip(rgb*val+shine,0,255)[::-1].T
        target[j,i,3]=255
    def frame(self):
        # Downsample premultiplied pixels, then store straight alpha for PNG readers.
        out=cv2.resize(self.im,(512,400),interpolation=cv2.INTER_AREA)
        edge=(out[:,:,3]>0)&(out[:,:,3]<255)
        out[edge,:3]=np.minimum(255,out[edge,:3]*255./out[edge,3:4])
        return out
def pose(key,k,count):
    t=k/count;cycle=t*2*pi
    p=(1-cos(pi*k/(count-1)))*.5
    sit=1.;lie=0.;angle=0.;tilt=0.;look=0.;blink=1.;mouth=.25;lift=0.;breath=sin(cycle);wag=sin(cycle*2)
    stride=0.;run=0.
    if key=='lie':lie=1.;blink=max(.028,1-1.1*max(0,cos(cycle))**22)
    if key=='down':lie=p
    if key=='turn':sit=1-p;angle=p*1.42
    if key in ('walk','run'):
        sit=0.;angle=1.42;stride=1.;run=int(key=='run')
        lift=(1-cos(2*cycle))*(1.2+2.2*run)
        mouth=.58+run*.41
    if key=='sit':
        blink=max(.03,1-max(0,cos(cycle-pi))**20)
        tilt=.045*breath
    if key=='curious':tilt=.33*p;look=.12*p;mouth=.25*(1-p)
    if key=='happy':
        wag=sin(cycle*3);lift=12*max(0,sin(cycle))**2
        mouth=.25+.75*sin(pi*t);tilt=sin(cycle)*.10
    if key=='sleep':lie=1.;blink=.018;mouth=.02
    if key=='yawn':
        h=sin(pi*t)**2;blink=max(.03,1-1.4*h);look=h*.35;mouth=.25+1.05*h
    if key=='stretch':
        lie=1.;look=.25*sin(pi*t);blink=1-.93*sin(pi*t)**4
    if key=='lick':blink=1-.7*sin(pi*t)**6
    if key=='play':
        sit=1-sin(pi*t);angle=1.25*sin(pi*t);lift=23*sin(pi*t)**2
        mouth=.86;stride=sin(pi*t)
    cam=Camera()
    B=yaw(angle)
    blend=1-sit
    def body(pos,r,col,M=I,mat='fur'):cam.part(B@V(*pos),r,col,B@M,mat)
    # Spine, pelvis and shoulder girdle. Flex the lower limbs as weight shifts.
    hip=34+26*blend-1*lie+lift
    if key=="stretch":hip+=21*sin(pi*t)**2
    shoulder=67-31*lie+lift+breath*.75
    zhip=-20-15*blend-16*lie
    front=10+20*blend
    for j in range(18):
        h=j/17
        body((h*(58+wag*9)*sit,hip+4+18*h+13*sin(pi*h)+11*h*wag,zhip-15-h*41),(9-3*h,9-3*h,11-5*h),milk if j>8 else chestnut)
    body((0,hip,zhip),(33,31,36),chestnut)
    body((0,(hip+shoulder)*.5,(front+zhip)/2),(33,33-3*lie,49),milk,pitch(-.32*sit*(1-lie)),'body')
    body((0,shoulder-5,front),(30,32-3*lie,26),milk)
    def bone(a,b,r,color):
        axis=b-a;length=np.linalg.norm(axis); axis/=max(.001,length)
        lat=np.cross(axis,V(1,0,0));lat/=max(.001,np.linalg.norm(lat))
        rot=np.column_stack((np.cross(axis,lat),axis,lat))
        cam.part(B@((a+b)/2),(r,length*.56+4,r*1.02),color,B@rot)
    for sign in (-1,1):
        for fore in (False,True):
            phase=(t+(sign<0)*(.5-.34*run)+(0 if fore else .65-.18*run))%1
            stance=.61-run*.22
            swing=max(0,(phase-stance)/(1-stance))
            span=20+run*13
            step=span*(1-2*phase/stance if phase<stance else -cos(swing*pi))
            footLift=stride*(15+run*11)*sin(pi*swing)**1.7+lift*(1-stride)
            x=sign*(17 if fore else 24)
            root=V(x,shoulder if fore else hip,front if fore else zhip)
            toe=V(x+sign*lie*3,8+footLift,(front+9+lie*64 if fore else zhip+sit*28)+stride*step)
            joint=(root+toe)*.5+V(0,2 if fore else 4,(-7 if fore else 11)+stride*footLift*.37)
            if not fore:joint[1]+=sit*6
            bone(root,joint,11 if fore else 15,milk if fore else chestnut)
            bone(joint,toe,8 if fore else 9,milk)
            body(toe,(11,8.5,14),milk)
            for a in (-1,0,1):body(toe+V(a*5,-1,9-abs(a)),(4.7,6,7),milk)
    # Head parent and articulated ears.
    neck=V(0,shoulder+13-11*lie,front+5)
    C=B@V(0,shoulder+52-11*blend-29*lie,front+8+11*blend+lie*22)
    H=yaw(angle*.88)@roll(tilt)@pitch(-look+.045*stride*sin(2*cycle))
    def head(pos,r,col,M=I,mat='fur'):cam.part(C+H@V(*pos),r,col,H@M,mat)
    head((0,2,0),(45,42,41),milk,I,'head')
    head((0,-17,8),(38,24,33),milk)
    for s in (-1,1):
        root=V(s*36,18,-3)
        E=roll(s*(.18+.09*breath+.24*lift/12))@pitch(.07*wag+.18*stride)
        for l in range(6):
            L=E@V(s*(l-2)*3,-26-4*sin(l*3.2),-12+l*5)
            head(root+L,(17-l*.75,39+5*cos(l*4),12),ear+V(8*l,5*l,2*l),E@roll(.11*s*sin(l*5)),'ear')
        if s==1 and angle>1.25:continue
        head((s*18,-3,34),(11.8,12*blink+.8,6),black,I,'glass')
        if blink>.18:
            head((s*18,-4,39),(9.8,10*blink,4.6),V(111,54,23),I,'glass')
            head((s*17.6,-2,41),(7.7,9*blink,4.3),V(11,9,14),I,'glass')
            head((s*18-3,1*blink,45),(2.8,2.9*blink,1.4),V(255,255,250),I,'spot')
            head((s*18+3,-6*blink,45),(1.2,1.3*blink,1),milk,I,'spot')
        head((s*18,13,36),(7,2.1,2),V(238,161,91),roll(s*-.19))
    head((0,-27,36),(16,5+mouth*9,9),black)
    if mouth>.005:head((0,-31,43),(9*mouth+3,10*mouth,5),V(249,119,137))
    for s in (-1,1):
        head((s*9,-19,39),(15,12,13),milk)
    head((0,-12,49),(11,7.8,7),V(54,35,31),I,'nose')
    for s in (-1,1):head((s*5,-13,55),(2.8,2,1),V(22,13,12))
    if key=="lick":
        h=sin(pi*t)**3
        head((5*h,-30+h*14,46+h*12),(5.5,3+5*h,3),V(249,119,137),roll(-.5*h))
    if lie<.85:
        body(neck,(28,6,27),green)
        for s in (-1,1):body(neck+V(s*10,0,25),(11,10,5),green,roll(s*.3))
        body(neck+V(0,0,29),(6,6,6),V(35,105,74))
    return cam.frame()

COUNTS=dict(sit=30,lie=32,sleep=24,curious=16,down=22,turn=20,walk=28,run=24,happy=32,play=26,yawn=26,stretch=26,lick=18)
def build(key):
    cv2.setNumThreads(1)
    n=COUNTS[key]
    strip=np.concatenate([pose(key,i,n) for i in range(n)],axis=1)
    assert not strip[0,:,3].any() and not strip[-1,:,3].any()
    (OUT/('puppy-'+key+'.png')).write_bytes(cv2.imencode('.png',strip,[16,5])[1].tobytes())
    return key
if __name__=='__main__':
    cv2.setNumThreads(1)
    if 'sample' in sys.argv:
        frames=[pose(k,4,n) for k,n in COUNTS.items()]
        (ROOT/'.local/pet50/sample.png').write_bytes(cv2.imencode('.png',cv2.resize(np.vstack([np.hstack(frames[:5]),np.hstack(frames[5:])]),(1600,500),interpolation=cv2.INTER_AREA))[1].tobytes())
    else:
        with ProcessPoolExecutor(4) as pool:
            for key in pool.map(build,COUNTS):print(key,flush=True)
