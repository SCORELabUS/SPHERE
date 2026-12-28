"""Insert the four live-action shots into the approved edit."""
from pathlib import Path
import json
import shutil
import subprocess as sp

ROOT = Path(__file__).resolve().parents[1]
TEMP = ROOT / 'tmp' / 'v3'
TAKES = ROOT / 'v3' / 'takes'
ORIGINAL = ROOT / 'SPHERE-SPACE-EN-V2.mp4'
OUTPUT = ROOT / 'SPHERE-SPACE-EN-V3.mp4'
FPS = 30
# first master frame, exclusive out, name, first frame in the selected take
EDIT = [(0, 93, 'study', 0), (93, 162, 'idea', 0), (162, 220, 'laptop', 0),
        (220, 255, 'hand', 0), (255, 480, 'laptop', 0), (480, 1211, None, 480),
        (1211, 1455, 'laptop', 0), (1455, 1597, None, 1455), (1597, 1800, 'ending', 0)]


def stream(path):
    data = sp.check_output(['ffprobe', '-loglevel', 'error', '-show_streams',
                            '-select_streams', 'v:0', '-of', 'json', path])
    return json.loads(data)['streams'][0]


def render():
    cmd = ['ffmpeg', '-y', '-nostdin', '-v', 'warning', '-xerror',
           '-filter_complex_threads', '4', '-i', ORIGINAL]
    timing = 'settb=1/30,setpts=N,setsar=1'
    tags = 'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709'
    layers = []
    labels = []
    for i, (first, end, name, offset) in enumerate(EDIT, 1):
        count = end - first
        source = TAKES / f'{name}.mp4' if name else ORIGINAL
        if name == 'laptop':
            source = TEMP / f'laptop-{first}.mp4'
        info = stream(source)
        assert int(info['nb_frames']) >= offset + count, (source, info['nb_frames'])
        assert info['r_frame_rate'] == '30/1'
        cmd += ['-threads', '3', '-ss', f'{offset/FPS:.9f}', '-i', source]
        filters = [f'trim=end_frame={count}', timing]
        if name == 'study':
            filters += ['fade=t=in:s=0:n=13:color=0x080f12']
        filters.append(tags)
        layers.append(f'[{i}:v]' + ','.join(filters) + f'[clip{i}]')
        labels.append(f'[clip{i}]')

    titles = TEMP / 'titles'
    assert all((titles / f'{i:04d}.png').exists() for i in range(203))
    cmd += ['-threads', '2', '-framerate', '30', '-start_number', '0', '-i', titles / '%04d.png']
    layers += [
        f'[{len(EDIT)+1}:v]format=rgba,' + timing + '[titles]',
        labels[-1] + '[titles]overlay=shortest=1:format=yuv420:alpha=straight,'
        'fade=t=out:s=183:n=19:color=0x080f12,format=yuv420p,' + tags + '[endcard]',
        ''.join(labels[:-1]) + f'[endcard]concat=n={len(EDIT)}:v=1:a=0,' + timing + '[picture]',
    ]
    dest = TEMP / 'master.mp4'
    cmd += ['-filter_complex', ';'.join(layers), '-map', '[picture]', '-map', '0:a:0',
            '-map_metadata', '-1', '-c:a', 'copy', '-metadata:s:a:0', 'language=eng',
            '-c:v', 'libx264', '-crf', '13', '-preset', 'fast', '-threads:v', '7',
            '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709',
            '-color_trc', 'bt709', '-video_track_timescale', '90000', '-r', '30',
            '-metadata', 'title=SPHERE × SPACE | The Last Paragraph · V3',
            '-metadata', 'comment=Ana is fictional. Live action by SHVETS production via Pexels (7988260, 7988266). AI-generated English narration and music.',
            '-movflags', '+faststart', dest]
    sp.run(cmd, check=True)
    info = stream(dest)
    assert int(info['nb_frames']) == 1800 and float(info['duration']) == 60
    shutil.copyfile(dest, OUTPUT)
    shutil.copyfile(ORIGINAL.with_suffix('.srt'), OUTPUT.with_suffix('.srt'))
    print(OUTPUT)


if __name__ == '__main__':
    render()
