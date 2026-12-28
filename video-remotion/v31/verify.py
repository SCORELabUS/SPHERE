"""Validate the edit, including every frame of the full timer ring."""
import subprocess as sp
import sys

import numpy as np
from master import V3, FINAL, BASE, probe
from timer import dial, FIRST, LAST

sys.path.insert(0, str(BASE / "v3"))
from verify import audio, frames


def check():
    video, sound = probe(FINAL)['streams']
    assert (video['width'],video['height'],video['r_frame_rate']) == (1920,1080,'30/1')
    assert video['time_base'] == '1/90000'
    pts = sp.check_output(['ffprobe','-v','error','-select_streams','v:0',
                           '-show_entries','packet=pts','-of','csv=p=0',FINAL])
    assert sorted(int(row.split(b',')[0]) for row in pts.splitlines()) == list(range(0,5400000,3000))
    assert all(float(s['start_time']) == 0 and float(s['duration']) == 60 for s in (video,sound))
    assert audio(V3) == audio(FINAL)
    assert V3.with_suffix('.srt').read_bytes() == FINAL.with_suffix('.srt').read_bytes()
    print('Clock and audio OK. 1800 frames, 60 s, unchanged AAC and SRT.')
    before = frames(V3)
    after = frames(FINAL)
    for a,b in [(0,480),(764,911),(911,1215),(1215,FIRST),(LAST+1,1442),(1442,1800)]:
        delta = np.abs(after[a:b].astype('int16') - before[a:b]).mean((1,2))
        print(f'Frames {a} through {b-1}, maximum luma MAE {delta.max():.3f}')
        assert delta.max() < 1.5

    scene = after[480:764].astype('int16')
    delta = np.abs(np.diff(scene,axis=0)).mean((1,2))
    print('Developer cuts above 12',[(int(i+481),round(float(delta[i]),1)) for i in np.flatnonzero(delta>12)])
    assert delta[:270].max() < 12
    region = lambda x: x.reshape(-1,9,20,16,20).mean((2,4))
    transient = region(np.minimum(abs(scene[1:-1]-scene[:-2]),abs(scene[1:-1]-scene[2:]))) - .5*region(abs(scene[:-2]-scene[2:]))
    print('Transient blocks', [(int(i+481),round(float(transient[i].max()),1))
          for i in np.flatnonzero(transient.max((1,2))>22)])

    angles = np.arange(2160)*np.pi/1080
    src = sp.Popen(['ffmpeg','-v','error','-xerror','-ss',str(FIRST/30),'-i',FINAL,
                    '-an','-frames:v',str(LAST-FIRST+1),'-pix_fmt','rgb24','-f','rawvideo','pipe:1'],stdout=sp.PIPE)
    minimum = 1
    for i in range(FIRST,LAST+1):
        image = np.frombuffer(src.stdout.read(1920*1080*3),np.uint8).reshape(1080,1920,3)
        x,y,r = dial(i)
        pixels = image[(y+r*np.sin(angles)).astype(int),(x+r*np.cos(angles)).astype(int)].astype(int)
        red,green,blue = pixels.T
        active = (red>green+18) if i<1269 else (green>red+14)
        minimum = min(minimum,float(active.mean()))
        assert active.mean() > .998, (i,active.mean())
    assert src.wait()==0
    print('Minimum active portion of dial',minimum)
    print('PASS')


if __name__=='__main__':
    check()
