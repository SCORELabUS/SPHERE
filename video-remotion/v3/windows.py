"""Track the laptop in V2, replacing only the surrounding room with city bokeh."""
from pathlib import Path
from math import sin
import subprocess as sp
import sys
import numpy as np

BASE = Path(__file__).resolve().parents[1]
TEMP = BASE / 'tmp' / 'v3'
CLEAN = BASE / 'v3' / 'takes' / 'lights.mp4'
MASTER = BASE / 'SPHERE-SPACE-EN-V2.mp4'
RANGES = [(162, 220), (255, 480), (1211, 1455)]


def ease(t, a, b):
    # Same cubic bezier as the Remotion camera in src/motion.tsx.
    if t <= a: return 0.
    if t >= b: return 1.
    x = (t - a)/(b-a)
    lo, hi = 0., 1.
    for _ in range(20):
        p = (lo+hi)*.5
        if p**3 + 1.95*p*(1-p)**2 + .6*p*p*(1-p) < x:
            lo = p
        else:
            hi = p
    return p*p*(3-2*p)


def matte(frame):
    # Project the outer edge of the display from the camera track in Writer.tsx.
    t = frame/30
    if t < 8.3:
        zoom = 1.15 + .059*(t-5.3)
        pan = -41
    elif t >= 40:
        zoom = 1.47-.21*ease(t,43.2,46.6)+.31*ease(t,47,48.44)
        pan = 82*(1-ease(t,43,46.6))-26*ease(t,47.2,48.5)
    else:
        zoom = 1.09+.155*ease(t,8.49,10.94)+.172*ease(t,11.96,13.78)
        pan = 70*ease(t,11.91,13.79)
    scale = zoom*960/1672
    x = 480+scale*(.5-pan+1.2*sin(t*1.28)+.48*sin(t*3.2))
    top = 270+scale*(96-467+1.3*sin(t*1.15))
    bottom = 270+scale*(852-467+1.3*sin(t*1.15))
    radius = 21*scale
    distance = np.abs(np.arange(960, dtype='f')+.5-x)-585*scale
    y = np.arange(540,dtype='f')[:,None]+.5
    edge = np.maximum(distance, top-y)
    # Rounded top corners and the widening keyboard below the hinge.
    corner = np.sqrt(np.maximum(distance+radius,0)**2+np.maximum(top-y+radius,0)**2)-radius
    edge = np.where(y<top+radius, corner, edge) - np.maximum(0,y-bottom)*.91
    alpha = np.clip((edge+.8)/1.8,0,1)
    if t>40: alpha *= ease(t,40.34,40.68)
    return (255*alpha).round().astype('uint8')


def prepare_plate(path):
    # A moving section of the city, behind the right shoulder and to the left of the face.
    sp.run(['ffmpeg','-y','-v','error','-threads','4','-i',path,'-an','-vf',
            'trim=start_frame=4:end_frame=85,crop=1168:658:1340:492,scale=960:540,setsar=1,'
            'gblur=sigma=9,eq=contrast=0.73:brightness=-0.119:saturation=0.9,'
            'colorbalance=rs=-0.034:gs=0.015:bs=0.045,format=yuv420p,settb=1/30,setpts=N',
            '-c:v','libx264','-crf','11','-r','30','-color_primaries','bt709',
            '-color_trc','bt709','-colorspace','bt709',CLEAN],check=True)


def conform(first, stop):
    n = stop-first
    key = TEMP / f'key-{first}.mkv'
    write = sp.Popen(['ffmpeg','-y','-v','error','-f','rawvideo','-s','960x540','-r','30',
                      '-pix_fmt','gray','-i','pipe:0','-c:v','ffv1',key],stdin=sp.PIPE)
    for i in range(first,stop):
        write.stdin.write(matte(i).tobytes())
    write.stdin.close()
    if write.wait(): raise RuntimeError('Could not encode screen matte')
    # Slow only the far out-of-focus lights by interpolating between their frames.
    layer = (f'[1:v]settb=1/3000,setpts=N*{n*100/80:.6f},framerate=fps=30:flags=0,'
             'scale=1920:1080,setsar=1,format=yuv420p[city];'
             '[2:v]scale=1920:1080:flags=bilinear,format=gray[alpha];'
             '[city][alpha]alphamerge[room];[0:v][room]overlay=0:0:format=yuv420[out]')
    sp.run(['ffmpeg','-v','error','-y','-filter_complex_threads','4','-ss',str(first/30),
            '-i',MASTER,'-i',CLEAN,'-i',key,'-filter_complex',layer,
            '-map','[out]','-frames:v',str(n),'-c:v','libx264','-crf','11','-preset','veryfast',
            '-pix_fmt','yuv420p','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709',
            TEMP / f'laptop-{first}.mp4'],check=True)
    print(first, n, 'frames', flush=True)


if __name__ == '__main__':
    TEMP.mkdir(parents=True,exist_ok=True)
    if len(sys.argv)>1: prepare_plate(Path(sys.argv[1]))
    for interval in RANGES: conform(*interval)
