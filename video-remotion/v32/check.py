"""Check the encoded master, including the continuously lit perimeter on Ana's screen."""
import subprocess as sp

import numpy as np

from finish import SOURCE, OUTPUT, WORK, probe, dial, FIRST, END, FLOW, TIMER
from verify import frames


def check_clock():
    video, sound = probe(OUTPUT)['streams']
    assert (video['width'], video['height'], video['r_frame_rate']) == (1920, 1080, '30/1')
    assert video['time_base'] == '1/90000' and video['color_space'] == 'bt709'
    assert sound['sample_rate'] == '48000' and sound['channels'] == 2
    assert all(float(s['start_time']) == 0 and float(s['duration']) == 60 for s in (video, sound))
    raw = sp.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                           '-show_entries', 'packet=pts', '-of', 'csv=p=0', OUTPUT])
    assert sorted(int(t.split(b',')[0]) for t in raw.splitlines()) == list(range(0, 5400000, 3000))
    old = SOURCE.with_suffix('.srt').read_text().strip().split('\n\n')
    new = OUTPUT.with_suffix('.srt').read_text().strip().split('\n\n')
    assert len(old) == len(new) == 16 and old[:9] == new[:9] and old[12:] == new[12:]
    assert OUTPUT.with_suffix('.srt').read_bytes() == (WORK / 'captions.srt').read_bytes()
    print('60 s, 1800 frames at 30 fps, 1080p BT.709, stereo 48 kHz, captions OK.')


def check_cuts():
    old, new = [frames(file).astype(np.int16) for file in [SOURCE, OUTPUT]]
    for a, b, tolerance in [(0, FIRST, 0), (FIRST, FLOW[0], 2), (FLOW[1], TIMER[0], 1.5),
                            (TIMER[1], END, 1.5), (END, 1800, 0)]:
        delta = np.abs(new[a:b] - old[a:b]).mean((1, 2))
        print(a, b-1, 'maximum luma difference from V3.1', round(delta.max(), 3))
        assert delta.max() <= tolerance
    # Look for missing tiles and other one-frame flashes in the two changed shots.
    def transients(scene):
        delta = abs(np.diff(scene, axis=0))
        blocks = lambda x: x.reshape(-1, 9, 20, 16, 20).mean((2, 4))
        return blocks(np.minimum(delta[1:], delta[:-1])) - .5*blocks(abs(scene[2:] - scene[:-2]))
    for a, b in [(949, 1210), TIMER]:
        assert abs(np.diff(new[a:b], axis=0)).mean(axis=(1, 2)).max() < 10
        # The tracking shot across the chip pins also produces peaks in the reference.
        extra = transients(new[a:b]) - np.maximum(0, transients(old[a:b]))
        print(a, b-1, 'largest new transient block', extra.max().round(2))
        assert extra.max() < 22


def check_dial():
    first, end = 1224, 1425
    theta = np.arange(2160)*np.pi/1080
    src = sp.Popen(['ffmpeg', '-v', 'error', '-xerror', '-ss', str(first/30), '-i', OUTPUT,
                    '-an', '-frames:v', str(end-first), '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
                   stdout=sp.PIPE)
    green, coverage = [], []
    for frame in range(first, end):
        image = np.frombuffer(src.stdout.read(1920*1080*3), np.uint8).reshape(1080, 1920, 3)
        x, y, r = dial(frame)
        pixels = image[(y+r*np.sin(theta)).astype(int), (x+r*np.cos(theta)).astype(int)].astype(int)
        red, gr, blue = pixels.T
        coverage.append(np.mean(np.maximum(red, gr) > 100))
        green.append(np.mean((gr > red+14) | (gr > 213)))
    assert src.wait() == 0
    green = np.array(green)
    print('Minimum lit fraction', min(coverage), 'over', len(coverage), 'frames')
    print('Green fraction every six frames', green[1248-first:1315-first:6].round(3))
    print('Largest forward or reverse step', np.diff(green).max().round(3), np.diff(green).min().round(3))
    assert min(coverage) > .999 and green[0] < .01 and green[-1] > .99
    assert np.max(abs(np.diff(green))) < .045
    print('PASS')


if __name__ == '__main__':
    check_clock()
    check_cuts()
    check_dial()
