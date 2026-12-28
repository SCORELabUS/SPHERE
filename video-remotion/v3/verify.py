"""Check the V3 export against its source master, audio, cut points and frame clock."""
import json
import subprocess as sp
import sys
from pathlib import Path

import numpy as np
from edit import EDIT, ORIGINAL, OUTPUT


def audio(path):
    return sp.check_output(['ffmpeg', '-v', 'error', '-xerror', '-i', path,
                            '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts', '-'])


def frames(path):
    pixels = sp.check_output(['ffmpeg', '-v', 'error', '-xerror', '-i', path,
                              '-an', '-vf', 'scale=320:180:flags=area,format=gray',
                              '-f', 'rawvideo', '-'])
    return np.frombuffer(pixels, dtype=np.uint8).reshape(1800, 180, 320)


def check(master):
    info = json.loads(sp.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                       '-show_format', '-of', 'json', master]))
    video, sound = info['streams']
    assert video['codec_name'] == 'h264' and video['pix_fmt'] == 'yuv420p'
    assert (video['width'], video['height'], video['r_frame_rate']) == (1920, 1080, '30/1')
    assert video['time_base'] == '1/90000'
    times = sp.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v',
                             '-show_entries', 'packet=pts', '-of', 'csv=p=0', master])
    assert sorted(int(t.split(b',')[0]) for t in times.splitlines()) == list(range(0, 5400000, 3000))
    assert all(float(s['start_time']) == 0 and float(s['duration']) == 60 for s in (video, sound))
    assert sound['sample_rate'] == '48000' and sound['channels'] == 2
    assert audio(master) == audio(ORIGINAL)
    assert master.with_suffix('.srt').read_bytes() == ORIGINAL.with_suffix('.srt').read_bytes()
    print('Full HD, 30 fps, 1800 frames, 60 s. V2 AAC packets and sidecar captions identical.')
    before, after = frames(ORIGINAL), frames(master)
    for start, end, shot, _ in EDIT:
        x = after[start:end].astype(np.int16)
        if shot is None or shot == 'laptop':
            roi = (slice(None), slice(25, 155), slice(50, 270)) if shot else (slice(None),)*3
            error = np.mean(np.abs(x[roi] - before[start:end][roi]), axis=(1, 2))
            print('Original scene', start, end, 'maximum per-frame mean error', round(error.max(), 3))
            assert error.max() < 1.8
        else:
            changes = np.abs(np.diff(x, axis=0)).mean(axis=(1, 2))
            print(shot, 'interframe differences', np.round(np.percentile(changes, [0, 50, 95, 100]), 2))
            assert changes.min() > 0.015
            assert np.min(x[14:-5].mean(axis=(1, 2))) > 5
    print('PASS')


if __name__ == '__main__':
    check(Path(sys.argv[1]) if len(sys.argv) > 1 else OUTPUT)
