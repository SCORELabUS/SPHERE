"""Prepare the four production shots from licensed SHVETS production 4K rushes."""
from pathlib import Path
import argparse
import colorsys
import subprocess as sp

BASE = Path(__file__).resolve().parents[1]
WORK = BASE / "tmp" / "v3"
TAKES = BASE / "v3" / "takes"
# File id, first frame, duration, crop with framing in native sensor pixels.
# The last shot follows the camera move to protect the space for the left-aligned titles.
SHOTS = {
    "study": (7988260, 36, 93, "1200:674:960:1392"),
    "idea": (7988266, 195, 69, "2240:1260:1008:114"),
    "hand": (7988266, 110, 35, "1376:774:974:1378"),
    "ending": (7988266, 0, 203, "2400:1350:1440-845*(1-cos(PI*n/202))/2:90"),
}


def smooth(x, low, high):
    x = max(0., min(1., (x - low) / (high - low)))
    return x*x*(3-2*x)


def look(r, g, b, warmth):
    # Keep the flash of amber in the street lights. Isolate the violet fabric
    # from the skin tones before balancing the blue light from the display.
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    fabric = (smooth(h, .60, .70) * (1 - smooth(h, .78, .881))
              * smooth(s, .06, .36) * smooth(v, .025, .125))
    if warmth:
        red, green, blue = colorsys.hsv_to_rgb(.043, min(.77, s*1.17), v*.93)
        r, g, b = (a + fabric*(c - a) for a, c in zip((r, g, b), (red, green, blue)))
    else:
        r, g, b = colorsys.hsv_to_rgb(h, s*(1-.28*fabric), v)
    lum = .2126*r + .7152*g + .0722*b
    shadow = 1 - smooth(lum, .025, .35)
    mid = smooth(lum, .07, .48) * (1 - smooth(lum, .74, .98))
    # Soft toe, extra exposure on faces, and warm highlights.
    def curve(x):
        return .008 + .99*x + .118*(4*x*(1-x))*smooth(x, .028, .28)
    return (curve(r) - .018*shadow + .029*mid,
            curve(g) + .018*shadow + .021*mid,
            curve(b) + .032*shadow - .027*mid)


def write_lut(warmth):
    lut = WORK / ('warm.cube' if warmth else 'night.cube')
    with lut.open('w') as f:
        f.write('LUT_3D_SIZE 49\n')
        for b in range(49):
            for g in range(49):
                for r in range(49):
                    rgb = look(r/48, g/48, b/48, warmth)
                    f.write(' '.join(f'{max(0., min(1., x)):.6f}' for x in rgb) + '\n')
    return lut


def prepare(sources, target, warmth, preview):
    target.mkdir(exist_ok=True, parents=True)
    lut = write_lut(warmth)
    for name, (file_id, start, count, crop) in SHOTS.items():
        source = next(sources.glob(f'{file_id}-uhd_*.mp4'))
        vf = [f'trim=start_frame={start}:end_frame={start+count}', 'settb=1/30', 'setpts=N',
              f'crop={crop}', 'setsar=1']
        if preview:
            vf.append(f"select='eq(n,{count//2})'")
        vf += ['scale=1920:1080:flags=lanczos+accurate_rnd:in_color_matrix=bt709:out_range=full',
               'format=gbrp16le', f'lut3d=file={lut}:interp=tetrahedral',
               'scale=iw:ih:out_color_matrix=bt709:in_range=full:out_range=limited:flags=accurate_rnd',
               'format=yuv420p', 'setsar=1']
        cmd = ['ffmpeg', '-v', 'error', '-nostdin', '-y', '-threads', '4', '-i', source,
               '-an', '-filter_threads', '4', '-vf', ','.join(vf)]
        if preview:
            cmd += ['-frames:v', '1', '-q:v', '1', target / f'{name}.jpg']
        else:
            cmd += ['-fps_mode', 'cfr', '-r', '30', '-c:v', 'libx264', '-crf', '12', '-preset', 'fast',
                    '-threads', '5', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
                    '-metadata', f'comment=Edited from Pexels {file_id}, SHVETS production',
                    '-movflags', '+faststart', target / f'{name}.mp4']
        sp.run(cmd, check=True)
        print(name, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('sources', type=Path)
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('--warm', action='store_true')
    args = parser.parse_args()
    WORK.mkdir(exist_ok=True, parents=True)
    folder = WORK / ('warm' if args.warm else 'night') if args.preview else TAKES
    prepare(args.sources, folder, args.warm, args.preview)
