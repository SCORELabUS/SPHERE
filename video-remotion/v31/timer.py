"""Complete the 25:00 ring in the graded V3 master, preserving the city composite.

Run with Python 3, NumPy and FFmpeg. Frame numbers are zero-based and inclusive.
"""
from math import sin
from pathlib import Path
import subprocess as sp
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'v3'))
from windows import ease

FIRST, LAST = 1254, 1415
WIDTH, HEIGHT = 1920, 1080
MASTER = ROOT / 'SPHERE-SPACE-EN-V3.mp4'
OUTPUT = ROOT / 'tmp' / 'v31' / 'timer.mp4'


def dial(frame):
    """Project the SVG in Writer.tsx with the same lens and drift as Photography.tsx."""
    t = frame / 30
    zoom = 1.47 - .21 * ease(t, 43.2, 46.6) + .31 * ease(t, 47, 48.44)
    pan = 82 * (1 - ease(t, 43, 46.6)) - 26 * ease(t, 47.2, 48.5)
    scale = WIDTH / 1672 * zoom
    x = 263 + 152 + 43 + 393 / 2 - 836 - pan + 1.2 * sin(t * 1.28) + .48 * sin(t * 3.2)
    y = 110 + 51 + 147 + 393 / 2 - 467 + 1.3 * sin(t * 1.15)
    return WIDTH / 2 + scale*x, HEIGHT / 2 + scale*y, scale * 167 * 393 / 400


def complete(plane, cx, cy, r, pitch):
    # Both colours already exist in the master. The entire right semicircle
    # is always lit. Reflect its narrow stroke into the unlit sector, sampling
    # the same frame so the colour change, texture and exposure stay in sync.
    # H.264 4:2:0 uses left-sited chroma.
    x0 = int((cx - r - 11) / pitch)
    y0 = int((cy - r - 11) / pitch)
    x = np.arange(x0, int(cx / pitch), dtype=np.float32)*pitch + .5 - cx
    y = (np.arange(y0, int((cy + .95*r) / pitch), dtype=np.float32) + .5)*pitch - cy
    distance = abs(np.hypot(y[:, None], x) - r)
    edge = distance - r * 3/167
    iy, ix = np.nonzero(edge < 2.1)
    # Feather the join on the already-lit portion below eight o'clock.
    coverage = np.clip((2.1 - edge[iy, ix])/1.9, 0, 1)
    coverage *= np.clip((.94 - y[iy]/r)/.06, 0, 1)
    coverage *= np.clip((-x[ix] - 1)/4, 0, 1)
    sample = (cx - x[ix] - .5)/pitch
    left = np.floor(sample).astype(np.int32)
    frac = sample - left
    row = iy + y0
    col = ix + x0
    # Cubic resampling keeps the subpixel edge sharp during the pullback.
    a, b, c, d = (plane[row, left+k].astype(np.float32) for k in (-1, 0, 1, 2))
    value = b + .5*frac*(c - a + frac*(2*a - 5*b + 4*c - d + frac*(3*(b-c) + d-a)))
    value = np.clip(value, np.minimum(b, c), np.maximum(b, c))
    plane[row, col] = np.rint(plane[row, col]*(1-coverage) + value*coverage)


def render():
    OUTPUT.parent.mkdir(exist_ok=True, parents=True)
    run = ['ffmpeg', '-loglevel', 'error', '-nostdin', '-xerror']
    read = sp.Popen(run + ['-ss', str(FIRST/30), '-i', MASTER, '-an', '-frames:v',
                           str(LAST-FIRST+1), '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'],
                    stdout=sp.PIPE)
    write = sp.Popen(run + ['-y', '-f', 'rawvideo', '-pix_fmt', 'yuv420p',
                            '-s', '1920x1080', '-r', '30', '-i', '-', '-an', '-c:v', 'libx264',
                            '-preset', 'veryfast', '-crf', '8', '-colorspace', 'bt709',
                            '-color_trc', 'bt709', '-color_primaries', 'bt709',
                            '-video_track_timescale', '90000', '-movflags', '+faststart', OUTPUT],
                     stdin=sp.PIPE)
    n = HEIGHT*WIDTH
    try:
        for frame in range(FIRST, LAST+1):
            raw = bytearray(read.stdout.read(n*3//2))
            if len(raw) != n*3//2:
                raise RuntimeError(f'Incomplete source frame {frame}')
            data = np.frombuffer(raw, np.uint8)
            geom = dial(frame)
            complete(data[:n].reshape(HEIGHT, WIDTH), *geom, 1)
            for plane in data[n:].reshape(2, HEIGHT//2, WIDTH//2):
                complete(plane, *geom, 2)
            write.stdin.write(raw)
    finally:
        read.stdout.close()
        write.stdin.close()
        status = read.wait(), write.wait()
    if any(status):
        raise RuntimeError(f'FFmpeg returned {status}')
    print(OUTPUT)


if __name__ == '__main__':
    render()
