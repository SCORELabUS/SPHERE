"""Inspect the delivered video, its decoded sound and transitions. Run from the project root."""
import json
from pathlib import Path
import re
from subprocess import check_output, run, Popen, PIPE
import numpy as np
from scipy.io.wavfile import read
from scipy.signal import correlate, butter, sosfilt

P=Path(__file__).resolve().parents[1]
target=P/'comercial_final.mp4'
out=P/'tmp/review'
out.mkdir(exist_ok=True, parents=True)
cue=json.loads((P/'src/cues.json').read_text())
duration=cue['seconds']
fps=cue['fps']
metadata=json.loads(check_output(['ffprobe','-hide_banner','-loglevel','error','-show_format','-show_streams','-of','json',target]))
v,a=[next(s for s in metadata['streams'] if s['codec_type']==m) for m in ('video','audio')]
fields=['codec_name','width','height','pix_fmt','r_frame_rate','duration','nb_frames','sample_rate','channels','color_space','start_time']
report={'video':{k:v[k] for k in fields if k in v},'audio':{k:a[k] for k in fields if k in a},
        'total':metadata['format']['duration'],'size':metadata['format']['size']}
print(report,flush=True)
assert int(v['nb_frames'])==2700 and (v['width'],v['height'])==(1920,1080)
assert v['r_frame_rate']=='30/1' and float(v['duration'])==90
assert int(a['channels'])==2 and float(a['duration'])==90 and a['sample_rate']=='48000'
ticks=check_output(['ffprobe','-v','error','-select_streams','v','-show_entries','packet=pts','-of','csv=p=0',target])
pts=sorted(int(line.split(',')[0]) for line in ticks.decode().strip().splitlines())
assert pts==list(range(0,8100000,3000)) and v['time_base']=='1/90000'
report['distinct_frame_times']=len(set(pts))
assert all((t*fps)%15==0 for t in cue['clicks']+cue['transitions'])
analysis=run(['ffmpeg','-nostats','-hide_banner','-i',target,'-vn','-af','ebur128=peak=true','-f','null','-'],stderr=PIPE,check=True).stderr.decode().split('Summary:')[-1]
print(analysis)
report['measurement']=analysis.strip()
peak=float(re.search(r'Peak:\s+(-?[\d.]+) dBFS',analysis)[1])
sr=48000
wave=np.frombuffer(check_output(['ffmpeg','-loglevel','error','-i',target,'-vn','-ac','2','-ar',str(sr),'-f','f32le','-']),dtype='<f4').reshape(-1,2)
wave=wave[:duration*sr].mean(axis=1)
def rms(x):
    return round(10*np.log10(1e-14+np.mean(x**2)),1)
levels=[float(rms(wave[i*sr:(i+1)*sr])) for i in range(90)]
report['levels_dBFS_1s']=levels
print('Tail levels (dBFS)',levels[-5:],'last 100 ms',rms(wave[-4800:]))
print('Act RMS (dBFS)',[rms(wave[lo*sr:hi*sr]) for lo,hi in [(0,20),(20,45),(45,75),(75,90)]])
sr_fx,click=read(P/'public/sfx_clic.wav')
assert sr_fx==sr
hp=butter(4,570,fs=sr,output='sos',btype='highpass')
def high(w):
    return sosfilt(hp,w)
clip=high(click[:int(sr*.06)].astype(float).mean(axis=1)/32768)
# Search for each click in the actual AAC decode. A hit is not inferred from the cue sheet.
deviations=[]
for t in cue['clicks']:
    i=int(sr*t)
    span=high(wave[i-sr//10:i+sr//10])
    corr=correlate(span,clip,mode='valid')
    best=int(corr.argmax())
    delay=round((best-sr//10)*1000/sr,2)
    deviations.append(delay)
report['click_error_ms']=deviations
print('Click offsets from beat, in ms',deviations,flush=True)
# Every decoded frame, not sparse thumbnails. Report discontinuities for manual review.
w,h=384,216
change=[]
luma=[]
prev=None
with Popen(['ffmpeg','-loglevel','error','-i',target,'-an','-vf',f'scale={w}:{h}:flags=area,format=gray','-f','rawvideo','-'],stdout=PIPE) as decoder:
    while True:
        data=decoder.stdout.read(w*h)
        if not data:break
        frame=np.frombuffer(data,dtype=np.uint8).astype(np.int16)
        change.append(float(np.mean(np.abs(frame-prev))) if prev is not None else 0.)
        luma.append(float(frame.mean()))
        prev=frame
assert len(luma)==2700
report['decoded_frames']=len(luma)
changes=[(i,round(x,1)) for i,x in enumerate(change) if x>18]
report['cuts_over_18']=changes
print('Luminance changes over 18/255 (frame, difference)',changes)
print('Black frames',[i for i,l in enumerate(luma) if l<3])
np.savetxt(out/'changes.csv',np.column_stack([luma,change]),header='mean_luminance,mean_frame_difference',comments='',delimiter=',',fmt='%.4f')
(out/'verification.json').write_text(json.dumps(report,indent=2))
assert max(abs(d) for d in deviations)<1000/fps
assert peak<=-1.0
assert not any(l<3 for l in luma[:-15])
assert levels[-1]<levels[-2]<levels[-3] and rms(wave[-4800:]) < -55
assert float(report['total'])==90.
print('PASS')
