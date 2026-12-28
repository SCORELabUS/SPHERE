"""Insert the two retakes into V3.1. Only the GOPs from 911 to 1441 are re-encoded."""
from pathlib import Path
import shutil
import subprocess as sp
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'v31'))
from master import ff, probe
from timer import dial
from windows import matte
import sound

WORK = ROOT / 'tmp' / 'v32'
SOURCE = ROOT / 'SPHERE-SPACE-EN-V3.1.mp4'
OUTPUT = ROOT / 'SPHERE-SPACE-EN-V3.2.mp4'
FF = ['ffmpeg', '-v', 'error', '-nostdin', '-xerror']
W, H = 1920, 1080
FIRST, END = 911, 1442
FLOW = (949, 1221)
TIMER = (1242, 1350)
N = W * H
SIZE = N * 3 // 2


def stream(start, stop, scene=None):
    if scene:
        path = WORK / scene
        for i in range(start, stop):
            if not (path / f'{i}.jpg').is_file():
                raise FileNotFoundError(path / f'{i}.jpg')
        inputs = ['-framerate', '30', '-start_number', str(start), '-i', path / '%d.jpg',
                  '-vf', 'scale=1920:1080:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709']
    else:
        inputs = ['-ss', str(start/30), '-i', SOURCE]
    return sp.Popen(FF + ['-threads', '4', *inputs, '-an', '-frames:v', str(stop-start),
                          '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], stdout=sp.PIPE)


def image(reader):
    frame = reader.stdout.read(SIZE)
    if len(frame) != SIZE:
        raise RuntimeError('Missing frame')
    return np.frombuffer(frame, np.uint8)


def fade(t, start, end):
    f = min(1., max(0., (t-start)/(end-start)))
    return f*f*(3-2*f)


def overlay(old, new, alpha):
    # Work directly on luma and the two chroma planes to keep the city plate intact.
    if np.isscalar(alpha):
        if alpha == 1:
            return new
        return (old*(1-np.float32(alpha)) + new*np.float32(alpha)).round().astype(np.uint8)
    result = old.copy()
    for piece, weight in [(slice(0, N), alpha.repeat(2, 0).repeat(2, 1)),
                          (slice(N, N+N//4), alpha), (slice(N+N//4, SIZE), alpha)]:
        a = weight.ravel()
        result[piece] = np.rint(old[piece]*(1-a) + new[piece]*a)
    return result


def panel(i):
    # Feather within the laptop's display, below the title bar. The clock, usage
    # text and button share the camera's subpixel drift during the pullback.
    x, y, r = dial(i)
    scale = r / (167*393/400)
    u = (2*np.arange(W//2, dtype='f') + 1 - x)/scale
    v = (2*np.arange(H//2, dtype='f')[:,None] + 1 - y)/scale
    d = np.minimum(np.minimum(u+244, 613-u), np.minimum(v+238, 244-v))
    weight = np.clip(d/26, 0, 1)
    return weight * fade(i, 1242, 1246) * (1 - fade(i, 1332, 1349))


def middle():
    original = stream(FIRST, END)
    diagram = stream(*FLOW, 'flow')
    timer = stream(*TIMER, 'timer')
    target = sp.Popen(FF + ['-y', '-f', 'rawvideo', '-video_size', '1920x1080',
                            '-pix_fmt', 'yuv420p', '-framerate', '30', '-i', '-', '-an',
                            '-c:v', 'libx264', '-crf', '13', '-preset', 'fast', '-threads', '7',
                            '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
                            '-vf', 'setsar=1', '-video_track_timescale', '90000', WORK / 'middle.mp4'],
                      stdin=sp.PIPE)
    try:
        for i in range(FIRST, END):
            picture = image(original)
            if FLOW[0] <= i < FLOW[1]:
                # The diagram is already dissolving into Ana's screen from 40.34 s.
                # Switch before the first visible letter. Blending both labels
                # here would superimpose “Validating” and “Validating plan”.
                weight = 1 if i < 1211 else 1-matte(i).astype('f')/255
                picture = overlay(picture, image(diagram), weight)
            elif TIMER[0] <= i < TIMER[1]:
                picture = overlay(picture, image(timer), panel(i))
            target.stdin.write(picture.tobytes())
    finally:
        target.stdin.close()
        for reader in [original, diagram, timer]:
            reader.stdout.close()
    assert [p.wait() for p in [target, original, diagram, timer]] == [0]*4


def assemble():
    with (WORK / 'cuts.ffconcat').open('w') as file:
        file.write('ffconcat version 1.0\n')
        for name, first, stop in [('before', 0, FIRST), ('middle', FIRST, END), ('after', END, 1800)]:
            part = WORK / (name+'.mp4')
            if name != 'middle':
                ff('-ss', str(first/30), '-i', SOURCE, '-an', '-c:v', 'copy',
                   '-frames:v', str(stop-first), '-video_track_timescale', '90000', part)
            track = probe(part)['streams'][0]
            assert int(track['nb_frames']) == stop-first and float(track['start_time']) == 0
            file.write(f'file {part.name}\nduration {(stop-first)/30:.9f}\n')
    dest = WORK / 'finished.mp4'
    ff('-f', 'concat', '-i', WORK / 'cuts.ffconcat', '-i', WORK / 'mix.wav',
       '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k',
       '-metadata', 'title=SPHERE × SPACE | The Last Paragraph · V3.2',
       '-metadata:s:a:0', 'language=eng', '-video_track_timescale', '90000', '-movflags', '+faststart', dest)
    v, a = probe(dest)['streams']
    assert int(v['nb_frames']) == 1800 and float(v['duration']) == float(a['duration']) == 60
    ff('-i', dest, '-f', 'null', '-')
    shutil.copyfile(dest, OUTPUT)
    shutil.copyfile(WORK / 'captions.srt', OUTPUT.with_suffix('.srt'))
    # Start on the first keyframe of the diagram, after “publish it”.
    ff('-ss', str(FIRST/30), '-i', OUTPUT, '-t', str((1425-FIRST)/30), '-map', '0:v:0',
       '-map', '0:a:0', '-c:v', 'libx264', '-preset', 'fast', '-crf', '15', '-threads', '6',
       '-vf', 'scale=1280:720:flags=lanczos,fade=t=out:st=16.9:d=0.23',
       '-af', 'afade=t=in:d=0.12,afade=t=out:st=16.75:d=0.37',
       '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-metadata',
       'title=SPHERE × SPACE | Plan update · V3.2', OUTPUT.with_name(OUTPUT.stem + '-preview.mp4'))
    print(OUTPUT)


if __name__ == '__main__':
    sound.build()
    middle()
    assemble()
