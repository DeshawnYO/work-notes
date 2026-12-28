"""Run in a short-lived isolated interpreter, separate from the workbench server."""
import io
import os
from pathlib import Path
import sys


def face_crop(image, detector, np):
    # Ultra-Light RFB-320, centered letterbox. Reject separate faces, never guess which to use.
    from PIL import Image
    scale = min(320/image.width, 240/image.height)
    width, height = max(1, round(image.width*scale)), max(1, round(image.height*scale))
    x, y = (320-width)//2, (240-height)//2
    box = Image.new('RGB', (320,240), (127,127,127))
    box.paste(image.resize((width, height)), (x,y))
    pixels = (np.array(box, dtype='float32')-127)/128
    scores, boxes = detector.run(None, {'input': pixels.transpose(2,0,1)[None]})
    selected = boxes[0][scores[0,:,1] > .85]
    if not len(selected):
        sys.exit(21)
    best = boxes[0, scores[0,:,1].argmax()]
    for candidate in selected:
        center = (candidate[:2]+candidate[2:])*.5
        if (center < best[:2]).any() or (center > best[2:]).any():
            sys.exit(22)
    left, top, right, bottom = (best * [320,240,320,240] - [x,y,x,y])/scale
    if right-left < 50:
        sys.exit(23)
    side = min(image.width, image.height, round(max((right-left)*1.78, (bottom-top)*1.38)))
    left = max(0, min(image.width-side, round((right+left-side)/2)))
    top = max(0, min(image.height-side, round((bottom+top)/2-.57*side)))
    return (left, top, left+side, top+side)


def run(home, output, engine):
    # -I -S: only the explicit private wheels plus the application's Pillow and typing_extensions.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from portrait_files import WHEELS
    sys.path.extend(str(home / 'libs' / key) for key in WHEELS
                    if key != ('torch' if engine == 'cuda' else 'cuda'))
    sys.path.extend([str(home), *sys.argv[4:6], str(Path(sys.base_prefix)/'Lib/site-packages')])
    # Keep this handle alive for the process. No installer, system PATH or elevation needed.
    dll_dir = os.add_dll_directory(str(home/'libs/msvc/msvc_runtime-14.51.36231.data/data'))
    import portrait_rig as rig
    from PIL import Image
    import numpy as np
    photo = sys.stdin.buffer.read()
    image = Image.open(io.BytesIO(photo)).convert('RGB') if photo else Image.new('RGB',(256,256))
    weights = home / 'weights'
    dog = engine == 'dog'
    if dog:
        print('dog',flush=True)
    else:
        detector = rig.session(weights/'face.onnx')
        box = face_crop(image, detector, np) if photo else None
        img = image.crop(box) if box else image
    mode = sys.argv[6] if len(sys.argv)>6 else 'render'
    if mode=='source':
        print('ok',flush=True)
        return
    pose = rig.prepare(weights,image,dog,bool(photo))
    arms = rig.gestures(pose[1],pose[2],dog) if photo else []
    if mode.startswith('review-'):
        rig.validate(pose,arms,mode[7:])
        print('ok',flush=True)
        return
    if dog:
        if photo:
            rig.render(output,image,pose,arms)
        print('ok',flush=True)
        return
    extra={}
    if photo:
        for clip,label in ((1,'notice'),(2,'wave'),(3,'like'),(4,'think')):
            path=output/(label+'.png')
            if path.exists():
                with Image.open(path) as input_image:
                    ref=input_image.convert('RGB')
                other=rig.prepare(weights,ref,False,True)
                joints=rig.gestures(other[1],other[2],False)
                rig.validate(other,joints,label)
                extra[clip]=(ref,other,joints)
    import torch
    import yaml
    from lp.appearance_feature_extractor import AppearanceFeatureExtractor
    from lp.motion_extractor import MotionExtractor
    from lp.warping_network import WarpingNetwork
    from lp.spade_generator import SPADEDecoder
    from lp.stitching_retargeting_network import StitchingRetargetingNetwork
    from lp.camera import headpose_pred_to_degree as degree, get_rotation_matrix as rot

    torch.set_num_threads(min(6, max(1, (os.cpu_count() or 2)//2)))
    cfg = yaml.safe_load((home/'lp/models.yaml').read_text('utf8'))['model_params']

    def load(name, cls):
        net = cls(**cfg[name+'_params'])
        net.load_state_dict(torch.load(weights/(name+'.pth'), map_location='cpu', weights_only=True))
        return net.to(device).eval()

    @torch.inference_mode()
    def generate():
        appearance = load('appearance_feature_extractor', AppearanceFeatureExtractor)
        motion = load('motion_extractor', MotionExtractor)
        warp = load('warping_module', WarpingNetwork)
        decode = load('spade_generator', SPADEDecoder)
        stitch = StitchingRetargetingNetwork(**cfg['stitching_retargeting_module_params']['stitching'])
        params = torch.load(weights/'stitching_retargeting_module.pth', map_location='cpu',
                            weights_only=True)['retarget_shoulder']
        stitch.load_state_dict({k.removeprefix('module.'): v for k,v in params.items()})
        stitch.to(device).eval()
        tensor = torch.from_numpy(np.array(img.resize((256,256)))).permute(2,0,1)[None].float().to(device)/255
        info, features = motion(tensor), appearance(tensor)
        kp = info['kp'].reshape(1,21,3)
        expr = info['exp'].reshape(1,21,3)
        pitch,yaw,roll = (degree(info[k]) for k in ('pitch','yaw','roll'))
        t = info['t'].view(1,1,3).clone()
        t[...,2] = 0
        scale = info['scale'].view(1,1,1)
        source = scale*(kp@rot(pitch,yaw,roll)+expr)+t
        frames = []
        expressions = [(0,4*i,0,0) for i in range(1,5)]
        expressions += [(0,0,i*.2,0) for i in range(1,5)]
        expressions += [(0,0,0,i) for i in range(1,5)]
        for n,pose in enumerate(expressions if photo else [(0,0,0,0)]):
            turn,blink,smile,nod = pose
            delta = expr.clone()
            # LivePortrait's expression controls, applied symmetrically to both eyes.
            for i,j,c in [(20,1,-.01),(14,1,-.02),(17,1,.0065),(17,2,.003),
                          (13,1,-.00275),(16,1,-.00275),(3,1,-.0035),(7,1,-.0035)]:
                delta[0,i,j] += c*smile
            for i,c in [(11,.001),(13,-.0003),(15,.001),(16,-.0003)]:
                delta[0,i,1] += c*blink
            target = scale*(kp@rot(pitch+nod,yaw+turn,roll)+delta)+t
            d = stitch(torch.cat((source.flatten(1),target.flatten(1)),1))
            target += d[:,:63].view(1,21,3)
            target[:,:,:2] += d[:,63:].reshape(1,1,2)
            y = decode(warp(features,kp_source=source,kp_driving=target)['out'])
            frame = y[0].permute(1,2,0).clamp(0,1).mul(255).round().byte().cpu().numpy()
            frames.append(Image.fromarray(frame))
            print(n+1, flush=True)
        return frames

    device = 'cuda' if engine == 'cuda' and torch.cuda.is_available() else 'cpu'
    print(device, flush=True)
    try:
        frames = generate()
    except RuntimeError:
        if device == 'cpu':
            raise
        device = 'cpu'
        print(device, flush=True)
        frames = generate()
    if photo:
        rig.render(output,image,pose,arms,frames,box,extra)
    print('ok', flush=True)


if __name__ == '__main__':
    run(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
