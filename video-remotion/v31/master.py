"""Splice the two retakes into V3 at closed GOP boundaries. Times are 30 fps."""
from pathlib import Path
import json
import shutil
import subprocess as sp

BASE = Path(__file__).resolve().parents[1]
WORK = BASE / 'tmp' / 'v31'
V3 = BASE / 'SPHERE-SPACE-EN-V3.mp4'
FINAL = BASE / 'SPHERE-SPACE-EN-V3.1.mp4'


def ff(*args):
    sp.run(['ffmpeg', '-v', 'error', '-nostdin', '-xerror', '-y', *args], check=True)


def probe(path):
    return json.loads(sp.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                       '-show_format', '-of', 'json', path]))


def part(first):
    return WORK / f'part-{first}.mp4'


def copy(first, end):
    ff('-ss', str(first / 30), '-i', V3, '-map', '0:v:0', '-c:v', 'copy',
       '-frames:v', str(end-first), '-video_track_timescale', '90000', part(first))


def encode(first, end, sources, graph, extra=()):
    ff('-filter_complex_threads', '5', *sources, '-filter_complex', graph, '-map', '[video]',
       '-an', '-frames:v', str(end-first), '-r', '30', '-c:v', 'libx264',
       '-preset', 'fast', '-crf', '13', '-pix_fmt', 'yuv420p', '-threads:v', '7',
       '-video_track_timescale', '90000', '-colorspace', 'bt709', '-color_trc', 'bt709',
       '-color_primaries', 'bt709', *extra, part(first))


def build():
    WORK.mkdir(exist_ok=True, parents=True)
    assert all((WORK / 'dev' / f'{i}.jpg').is_file() for i in range(480, 764))
    # 480, 911, 1215 and 1442 are random-access points in the original film.
    for start, stop in [(0,480), (911,1215), (1442,1800)]:
        copy(start, stop)
    normalize = 'setsar=1,settb=1/30,setpts=N'
    encode(480, 911, [
        '-framerate', '30', '-start_number', '480', '-i', WORK / 'dev' / '%d.jpg',
        '-ss', str(764 / 30), '-i', V3,
    ], '[0:v]trim=end_frame=284,scale=1920:1080:in_range=full:out_range=tv:'
       'in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p,' + normalize + '[dev];'
       '[1:v]trim=end_frame=147,' + normalize + '[rest];'
       '[dev][rest]concat=n=2:v=1:a=0,' + normalize + '[video]')
    encode(1215, 1442, [
        '-ss', str(1215 / 30), '-i', V3, '-i', WORK / 'timer.mp4',
        '-ss', str(1416 / 30), '-i', V3,
    ], '[0:v]trim=end_frame=39,' + normalize + '[lead];'
       '[1:v]trim=end_frame=162,' + normalize + '[timer];'
       '[2:v]trim=end_frame=26,' + normalize + '[tail];'
       '[lead][timer][tail]concat=n=3:v=1:a=0,' + normalize + '[video]')

    boundaries = [0,480,911,1215,1442,1800]
    with (WORK / 'cuts.ffconcat').open('w') as cuts:
        cuts.write('ffconcat version 1.0\n')
        for a,b in zip(boundaries,boundaries[1:]):
            video = probe(part(a))['streams'][0]
            assert int(video['nb_frames']) == b-a, (a,video['nb_frames'])
            assert float(video['start_time']) == 0, (a,video['start_time'])
            cuts.write(f'file {part(a).name}\nduration {(b-a)/30:.9f}\n')
    dest = WORK / 'finished.mp4'
    ff('-f', 'concat', '-i', WORK / 'cuts.ffconcat', '-i', V3, '-map', '0:v:0', '-map', '1:a:0',
       '-c', 'copy', '-map_metadata', '1', '-metadata', 'title=SPHERE × SPACE | The Last Paragraph · V3.1',
       '-metadata:s:a:0', 'language=eng', '-video_track_timescale', '90000',
       '-movflags', '+faststart', dest)
    v,a = probe(dest)['streams']
    assert int(v['nb_frames']) == 1800 and float(v['duration']) == float(a['duration']) == 60
    ff('-i', dest, '-f', 'null', '-')
    shutil.copyfile(dest, FINAL)
    shutil.copyfile(V3.with_suffix('.srt'), FINAL.with_suffix('.srt'))
    print(FINAL)


if __name__ == '__main__':
    build()
