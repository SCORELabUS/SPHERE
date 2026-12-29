"""Original instrumental score for SPHERE × SPACE. No samples or network.
120 bpm / 48 kHz stereo. Three buses: dry transients, instruments and delay send.
"""
from pathlib import Path
import json
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io.wavfile import write

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'public'
cue=json.loads((ROOT/'src/cues.json').read_text())
rng=np.random.default_rng(21072026)
sr=48000
beat=60/cue['bpm']
n=sr*cue['seconds']
pad,drums,keys=[np.zeros((n,2)) for _ in range(3)]
tau=2*np.pi

def axis(s):
    return np.arange(round(sr*s))/sr

def hz(midi):
    return 440.*2**((midi-69)/12)

def ease(x):
    x=np.clip(x,0.,1.)
    return x*x*(3-2*x)

def env(t,attack,decay,hold=0):
    return ease(t/attack)*np.exp(-np.maximum(t-hold,0)/decay)*ease((t[-1]-t)/.014)

def filt(x,cut,kind='lowpass',order=2):
    return sosfilt(butter(order,cut,btype=kind,fs=sr,output='sos'),x,axis=0)

def put(bus,sec,x,gain,pan=0):
    i=int(round(sec*sr))
    k=min(len(x),n-i)
    if k<=0:return
    bus[i:i+k]+=x[:k,None]*gain*np.sqrt([1-pan,1+pan])

def bell(start,midi,amp,pan=0,tail=.49,soft=.0):
    f=hz(midi)
    t=axis(min(3.2,tail*6))
    p=tau*t*f
    # A felt attack blended with a short glass FM partial.
    a=np.sin(p+(.71-soft*.45)*np.exp(-17*t)*np.sin(2.001*p)+.003*np.sin(27*t))
    b=.25*np.sin(2.0015*p)*np.exp(-3*t)+.08*np.sin(3.004*p)*np.exp(-8*t)
    put(keys,start,(a+b)*env(t,.004+.012*soft,tail),amp,pan)

def cloud(start,duration,chord,gain):
    t=axis(duration+1.7)
    for i,m in enumerate(chord):
        pan=[-.47,.32,-.1,.57,-.36,.21][i]
        contour=ease(t/(.36+.05*i))*ease((duration+1.67-t)/1.72)
        for drift in [-1,1]:
            p=tau*hz(m)*t*(1+drift*.0018)+i*2.17+.083*np.sin(t*3+drift)
            a=np.sin(p)+.29*np.sin(p*2)+.11*np.sin(p*3)+.05*np.sin(p*4)
            put(pad,start,a*contour*(1+.13*np.sin(t*3.15+i)),gain*(1-.057*i),pan+drift*.27)

def bass(start,midi,duration,amp):
    t=axis(duration+.18)
    p=tau*hz(midi)*(t+.00009*np.sin(14*t))
    a=np.sin(p)+.41*np.sin(p*2)+.21*np.sin(3*p)*np.exp(-6*t)+.1*np.sin(4*p)*np.exp(-12*t)
    put(pad,start,np.tanh(a)*env(t,.018,.92,duration*.6)*ease((duration+.17-t)/.18),amp)

def kick(start,gain):
    t=axis(.49)
    p=tau*(52*t+97*.024*(1-np.exp(-t/.024))+2.6*.071*(1-np.exp(-t/.071)))
    a=np.sin(p)+.12*np.sin(2*p)*np.exp(-24*t)
    a+=.042*filt(rng.normal(size=len(t)),2600)*np.exp(-155*t)
    put(drums,start,np.tanh(1.38*a)*env(t,.0023,.101),gain)

def hat(start,gain,wide=False):
    t=axis(.29)
    a=filt(rng.normal(size=len(t)),[5400,11500],'bandpass')
    put(drums,start,a*env(t,.002,.061 if wide else .024),gain,rng.uniform(-.55,.55))

def snap(start,gain):
    t=axis(.23)
    dry=filt(rng.normal(size=len(t)),[1180,6800],'bandpass')
    a=dry*(env(t,.001,.032)+.56*env(t-.011,.002,.032))
    a+=.23*np.sin(2*np.pi*184*t)*env(t,.001,.035)
    put(drums,start,a,gain,.1)

def air(at,length,gain):
    t=axis(length+.63)
    for pan in [-.79,.79]:
        wind=filt(rng.normal(size=len(t)),[360,4900],'bandpass')
        contour=ease(t/length)**2*np.exp(-np.maximum(t-length,0)*9)*ease((t[-1]-t)/.14)
        put(pad,at-length,wind*contour,gain,pan)

# Voicings travel by common tones. The top note becomes a new arpeggio accent.
D=(38,[50,57,61,64,66]); F=(30,[49,56,57,61,64]); E=(40,[52,56,59,61,66])
A=(33,[52,57,59,61,64]); B=(35,[50,54,57,61,66]); Sus=(40,[52,57,59,62,66])
C=(37,[49,56,59,61,64])
sections=[
    (0,5,F),(5,4,D),(9,3,B),(12,3,C),(15,3,F),(18,2,Sus),
    (20,4,D),(24,4,A),(28,4,E),(32,4,F),(36,4,D),(40,3,B),(43,2,Sus),
    (45,4,A),(49,4,E),(53,4,F),(57,2,D),(59,4,A),(63,3,C),(66,4,D),(70,3,E),(73,2,Sus),
    (75,3,D),(78,3,F),(81,3,E),(84,6,A)]
for ix,(start,duration,(root,notes)) in enumerate(sections):
    demo=45<=start<75
    warm=start>=20
    cloud(start,duration,notes,.032 if warm else .022)
    if start==84:
        bass(start,root,2.4,.169)
        continue
    for step in range(duration*2):
        sec=start+step*beat
        if 18.94<sec<20 or 44.2<sec<45 or 74.4<sec<75: continue
        if step%2==0:
            bass(sec,root,.56 if demo else .74,.177 if demo else .131)
            if demo: bass(sec+.765,root+(12 if step%4==0 else 7),.115,.095)
        if step==0 or (demo and step%2==1) or (step%2==0 and 4<=sec<75):
            kick(sec,.27 if demo else .215 if warm else .17)
        if demo and step%2==1:
            snap(sec+.005,.13)
        if demo or (warm and sec<75 and step%2==0) or 9<=sec<15:
            hat(sec+.25,.056 if demo else .035,step%4==3)
        if demo:
            hat(sec+.132,.023)
            if step%2:hat(sec+.379,.03)
        if sec<20:
            if step%4 in (0,3):
                bell(sec,notes[(step+ix)%5]+12,.057,(-1)**step*.38,.33)
            if 6<=sec<15:
                bell(sec+.25,notes[step%3]+12,.032,.34,.169)
        elif sec<75:
            pattern=[0,2,4,3,1,3,4,2,1,3,0,4,2,3,1,2]
            for j in [0,1]:
                k=(step*2+j)%16
                if k in ([3,10] if demo else [1,3,4,7,9,11,13,14]):continue
                if 42.65<sec<45 and k%4:continue
                note=notes[pattern[k]]+12
                bell(sec+j*.25,note,(.056 if demo else .045)*(.78+.22*(k%3==0)),np.sin(k*1.75)*.54,.167 if demo else .32,.32)
        elif step%3==0:bell(sec,notes[step%5]+12,.058,-.3,.46,.8)

# Sparse original upper-register theme, with different answers in the demo.
for timing,phrase in [
  (0,[(.5,73),(2.5,76),(3.25,68)]),
  (20,[(0,78),(.75,76),(1.75,81),(3,76),(5,73),(6.5,71),(7.5,69)]),
  (32.5,[(0,76),(1.5,73),(3.5,69),(4.25,76),(5.5,78),(7.5,71)]),
  (45,[(0,76),(.75,73),(1.75,81),(3.5,76),(4.5,71),(6.25,73),(7,68)]),
  (53,[(0,73),(1.5,76),(2,78),(4,81),(5.5,76),(6,73),(6.75,71),(8,69)]),
  (62.5,[(0,76),(1.5,73),(3.5,81),(4.25,78),(5.5,76),(7,71),(9,68)]),
  (75,[(0,78),(.75,76),(1.5,73),(3,76),(4.5,73),(6,71),(7,68)]),
  (84,[(0,69),(.25,76),(.75,83),(1.5,85),(2.5,81)])]:
    for i,(at,m) in enumerate(phrase):
        bell(timing+at,m,.064 if timing<84 else .052,-.19+i%3*.2,.66 if timing<84 else 1.04,.68)
for stop in [5,15,20,25,32.5,40,45,49.5,59,66,75,84]:
    air(stop,1.6 if stop in [20,45,75] else .97,.040 if stop in [20,45,75] else .019)
print('Synthesized instruments',flush=True)
# Tempo-synced stereo reflections and diffuse, high-passed room.
echo=keys.copy()
for i in range(1,5):
    delay=round(.375*i*sr)
    echo[delay:]+=keys[:-delay,::(-1 if i%2 else 1)]*(.34**i)
t=axis(2.35)
for ch in (0,1):
    ir=filt(rng.normal(size=len(t)),[280,6400],'bandpass')*np.exp(-t*3)*ease(t/.035)
    ir*=.245/np.linalg.norm(ir)
    echo[:,ch]+=fftconvolve(keys[:,ch]+drums[:,ch]*.14+pad[:,ch]*.11,ir)[:n]
time=axis(cue['seconds'])
phase=np.where((time>=45)&(time<75),time%.5,time%1)
bus=pad*(1-.23*np.exp(-phase*13))[:,None]+drums+echo
bus=filt(filt(bus,33,'highpass'),14900)
bus=np.tanh(1.58*bus)
bus*=.81/np.max(abs(bus))
bus*=(ease(time/.035)*ease((90-time)/3))[:,None]
def wav(file,x):
    print(file,round(20*np.log10(np.max(abs(x))),2),'dBFS peak',round(10*np.log10(np.mean(x*x)),2),'dBFS RMS')
    write(OUT/file,sr,np.round(np.clip(x,-1,1)*32767).astype('<i2'))
wav('musica_fondo.wav',bus)
# Tactile switch, soft two-part onset. No clipped edges or abrupt file tails.
t=axis(.25)
tap=(.41*np.sin(tau*980*t)+.21*np.sin(tau*1440*t)+.12*rng.normal(size=len(t)))*env(t,.00065,.009)
tap+=.36*np.sin(tau*660*t)*env(t-.014,.0015,.019)
tap+=.18*np.sin(tau*228*t)*env(t,.002,.036)
tap=filt(tap,5400)
wav('sfx_clic.wav',np.stack([tap,tap],axis=1))
t=axis(1.1)
sweep=[]
for c in (-1,1):
    curve=ease(t/.52)**2*ease((1.02-t)/.6)
    noise=filt(rng.normal(size=len(t)),[345,4300],'bandpass')
    sw=curve*(.18*noise*(1+c*.5*np.sin((t-.5)*6))+.037*np.sin(tau*(90*t+92*t**2)))
    sw+=.109*np.sin(tau*(84*t+3.1*np.exp(-9*np.maximum(t-.5,0))))*env(t-.5,.009,.12)
    sweep.append(sw)
wav('sfx_transicion.wav',np.stack(sweep,axis=1))
