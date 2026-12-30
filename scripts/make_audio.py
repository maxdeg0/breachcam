"""BREACHCAM audio generator: original music, ambience, gunshots, foley and radio lines.

Usage (from the repository root):  python3 scripts/make_audio.py [all|music|sfx|radio]
Needs numpy, scipy and ffmpeg; the radio lines additionally need the `edge-tts` command
(Microsoft Edge online TTS, voice en-US-GuyNeural) and network access.
Everything is written to public/assets/audio/ (radio.json is also copied to src/audio/ by hand
or by the test:slice check, which fails when the two copies differ).
All music, ambience and sound effects are synthesized here from scratch (no samples).
"""
import numpy as np, subprocess, json, wave, os, shutil
from pathlib import Path
from scipy import signal
from concurrent.futures import ThreadPoolExecutor

D=Path(__file__).resolve().parent.parent/'public'/'assets'/'audio'
D.mkdir(parents=True,exist_ok=True)
EDGE_TTS=shutil.which('edge-tts') or '/home/box/.local/bin/edge-tts'
T=Path('/tmp/breach_audio');T.mkdir(exist_ok=True)
SR=44100
rng=np.random.default_rng(42)

def filt(x,lo=None,hi=None):
    if lo and hi: sos=signal.butter(2,[lo,hi],btype='bandpass',fs=SR,output='sos')
    elif lo: sos=signal.butter(2,lo,btype='highpass',fs=SR,output='sos')
    else: sos=signal.butter(2,hi,btype='lowpass',fs=SR,output='sos')
    return signal.sosfilt(sos,x,axis=0)

def noise(n): return rng.standard_normal(n)
def midi(m):return 440*2**((m-69)/12)

def save(name,x,peak=.88,stereo=True):
    x=np.asarray(x,dtype=np.float64)
    x=x/max(1e-9,np.max(np.abs(x)))*peak
    if x.ndim==1 and stereo:x=np.stack([x,x],axis=1)
    ch=1 if x.ndim==1 else x.shape[1]
    p=T/(name+'.wav')
    with wave.open(str(p),'wb') as w:
        w.setnchannels(ch);w.setsampwidth(2);w.setframerate(SR)
        w.writeframes((np.clip(x,-1,1)*32767).astype('<i2').tobytes())
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i',str(p),'-codec:a','libmp3lame','-b:a','160k' if 'music' in name else '96k',str(D/(name+'.mp3'))],check=True)

def music(name,bpm,bars,intense=False):
    beat=60/bpm; length=bars*4*beat;N=int(round(length*SR))
    out=np.zeros((N,2))
    def add(x,start,gain=1,pan=0):
        idx=int(round(start*SR))%N
        l=np.cos((pan+1)*np.pi/4)*1.414;r=np.sin((pan+1)*np.pi/4)*1.414
        y=np.stack([x*l,x*r],axis=1)*gain
        # wrap tails around to make a seamless loop
        pos=0
        while pos<len(y):
            n=min(len(y)-pos,N-idx)
            out[idx:idx+n]+=y[pos:pos+n]
            pos+=n;idx=0

    def pad(notes,dur):
        n=int(dur*SR);t=np.arange(n)/SR
        y=np.zeros(n)
        for m in notes:
            f=midi(m)
            for det in [-.004,0,.0045]:
                ph=rng.random()*6.28
                for h in range(1,9):
                    y+=np.sin(2*np.pi*f*(1+det)*h*t+ph*h)/(h**1.35)
        env=np.minimum(1,t/1.3)*np.minimum(1,(dur-t)/1.8)
        return filt(y,hi=1500 if not intense else 1900)*env/(len(notes)*3)

    def pluck(m,dur=1.6):
        t=np.arange(int(dur*SR))/SR;f=midi(m)
        y=sum(np.sin(2*np.pi*f*h*t)*np.exp(-t*(2.2+h*.8))/(h**1.2) for h in range(1,7))
        return y*np.minimum(1,t/.004)

    def drum(kind):
        if kind=='kick':
            t=np.arange(int(1.1*SR))/SR
            phase=2*np.pi*(42*t+70*.045*(1-np.exp(-t/.045)))
            return np.sin(phase)*np.exp(-t*4.2)+filt(noise(len(t)),hi=1200)*np.exp(-t*45)*.25
        if kind=='tom':
            t=np.arange(int(.8*SR))/SR
            phase=2*np.pi*(65*t+55*.06*(1-np.exp(-t/.06)))
            return np.sin(phase)*np.exp(-t*5.5)+filt(noise(len(t)),100,1800)*np.exp(-t*12)*.35
        if kind=='snare':
            t=np.arange(int(.5*SR))/SR
            return (filt(noise(len(t)),500,5500)*.65*np.exp(-t*11)+np.sin(2*np.pi*180*t)*np.exp(-t*20)*.3)
        if kind=='tick':
            t=np.arange(int(.16*SR))/SR
            return filt(noise(len(t)),3500,11000)*np.exp(-t*35)*.45
        if kind=='riser':
            t=np.arange(int(2*4*beat*SR))/SR
            return filt(noise(len(t)),700,6000)*(t/t[-1])**2*.3

    # D minor: Dm, Bb, Gm, A / second half variation
    chords=[(38,[50,53,57,62,64]),(34,[46,50,53,57,62]),(31,[43,50,55,58,62]),(33,[45,49,52,57,61]),
            (38,[50,53,57,62,65]),(34,[46,50,53,58,62]),(31,[43,50,53,55,58]),(33,[45,49,52,55,61])]
    for c in range(bars//2):
        root,notes=chords[c%8]
        st=c*8*beat;dur=8*beat+1.8
        add(pad(notes,dur),st,.75,-.45)
        add(pad([n for n in notes],dur),st,.75,.45)
        t=np.arange(int(8*beat*SR))/SR
        bass=np.sin(2*np.pi*midi(root)*t)+.35*np.sin(4*np.pi*midi(root)*t)
        add(bass*np.minimum(1,t/.4)*np.minimum(1,(t[-1]-t)/.5),st,.20)

    cache={k:drum(k) for k in ['kick','tom','snare','tick','riser']}
    for b in range(bars):
        section=b//8
        root,notes=chords[(b//2)%8]
        st=b*4*beat
        full=(section%2==1) or intense
        if b>=2 or intense:
            add(cache['kick'],st,.8)
            add(cache['kick'],st+1.5*beat,.38)
            if full:
                add(cache['kick'],st+2.5*beat,.65)
                add(cache['snare'],st+2*beat,.38,.05)
                add(cache['tom'],st+3.5*beat,.32,-.3)
            if b%8==7:
                for j in range(4):
                    add(cache['tom'],st+(2+j*.5)*beat,.25+j*.09,(-1)**j*.4)
        for e in range(8):
            if intense or b>=1:
                add(cache['tick'],st+e*.5*beat,.16 if e%2 else .25, .35 if e%2 else -.35)
            m=notes[[0,2,3,2,1,3,4,2][e]]+12
            if b<2 and e%2:continue
            add(pluck(m),st+e*.5*beat,.075 if not intense else .09,.5 if e%2 else -.5)
            if intense:
                t=np.arange(int(.24*SR))/SR
                bs=filt(signal.sawtooth(2*np.pi*midi(root+12)*t),hi=420)*np.exp(-t*9)
                add(bs,st+e*.5*beat,.20)
        if b%8==6:
            add(cache['riser'],st,.5)
        if b%4==0:
            melody=[74,70,67,73,77,74,70,73][(b//4)%8]
            add(pluck(melody,3.5),st,.13,.1)
            add(pluck(melody-2 if b%8 else melody-3,2.8),st+2.5*beat,.09,-.1)

    # circular stereo reverb
    dry=out.copy()
    irlen=int(3.5*SR)
    for ch in range(2):
        t=np.arange(irlen)/SR
        ir=filt(noise(irlen),180,4500)*np.exp(-t*1.8)
        ir[:int(.025*SR)]=0
        ir/=np.sqrt(np.sum(ir**2))
        fullir=np.zeros(N);fullir[:irlen]=ir
        wet=np.fft.irfft(np.fft.rfft(dry[:,ch]) * np.fft.rfft(fullir),n=N)
        out[:,ch]=dry[:,ch]+wet*.38
    out=filt(out,lo=28)
    out=np.tanh(out/np.max(np.abs(out))*1.6)
    save(name,out,.86)
    print(name,round(length,2),flush=True)

def sfx():
 def tt(d):return np.arange(int(d*SR))/SR
 def gun(seed,enemy=False):
    global rng
    t=tt(.18+1.8)
    crack=filt(noise(len(t)),1200,12000)*np.exp(-t*75)
    body=filt(noise(len(t)),100,3200 if not enemy else 1800)*np.exp(-t*18)
    sub=np.sin(2*np.pi*(48*t+100*.03*(1-np.exp(-t/.03))))*np.exp(-t*16)
    tail=filt(noise(len(t)),80,1100)*np.exp(-t*3.8)*.22
    y=crack*.9+body*.9+sub*.8+tail
    for delay,g in [(.073,.28),(.141,.2),(.237,.14),(.39,.08)]:
        k=int(delay*SR);y[k:]+=filt(body+crack*.3,hi=1800)[:-k]*g
    y[:30]*=np.linspace(0,1,30)
    return np.tanh(y*1.5)
 for i in range(3):save(f'rifle_{i+1}',gun(i),.9,False)
 save('rifle_enemy',gun(4,True),.88,False)

 surfaces=['wood','concrete','metal','gravel']
 for s in surfaces:
  for i in range(2):
    t=tt(.32)
    heel=np.exp(-t*32)
    if s=='wood':
        y=filt(noise(len(t)),100,1400)*heel*.7+np.sin(2*np.pi*(155+i*13)*t)*np.exp(-t*25)*.6+np.sin(2*np.pi*310*t)*np.exp(-t*35)*.2
    elif s=='concrete':
        y=filt(noise(len(t)),200,3800)*heel*.8+np.sin(2*np.pi*95*t)*np.exp(-t*35)*.5
    elif s=='metal':
        y=filt(noise(len(t)),400,5000)*np.exp(-t*45)*.45+sum(np.sin(2*np.pi*f*t)*np.exp(-t*d)*a for f,d,a in [(280+i*20,18,.4),(617,15,.25),(1130,22,.15),(1780,28,.1)])
    else:
        env=np.minimum(1,t/.015)*np.exp(-t*12)
        grain=(rng.random(len(t))>.93).astype(float)
        y=filt(noise(len(t)),400,6000)*env*.35+filt(noise(len(t))*grain,800,7000)*env*2
        y+=filt(noise(len(t)),hi=300)*heel*.5
    k=int(.075*SR)
    toe=y.copy();y[k:]+=toe[:-k]*.45
    y*=np.minimum(1,t/.003)
    save(f'step_{s}_{i+1}',y,.7,False)

 def mech(dur,events):
    t=tt(dur);y=np.zeros(len(t))
    for at,f,g in events:
        k=int(at*SR);u=t[:len(t)-k]
        z=filt(noise(len(u)),f*.5,min(f*2.5,15000))*np.exp(-u*65)
        z+=sum(np.sin(2*np.pi*f*m*u)*np.exp(-u*(30+j*8))*.3 for j,m in enumerate([1,1.47,2.13]))
        y[k:]+=z*g
    return y
 save('magout',mech(.28,[(0,1800,.6),(.035,700,.5),(.12,1100,.25)]),.75,False)
 save('magin',mech(.35,[(0,650,.8),(.018,1300,.8),(.075,2400,.45)]),.8,False)
 save('bolt',mech(.4,[(0,2200,.65),(.045,900,.4),(.13,1600,1),(.17,2800,.5)]),.8,False)

 def ambient(name,kind):
    dur=20;t=tt(dur);n=len(t)
    chans=[]
    for ch in range(2):
        if kind=='safehouse':
            y=filt(noise(n),300,5000)*.12 # rain
            y+=filt(noise(n),hi=180)*.3
            y+=.025*np.sin(2*np.pi*60*t)+.012*np.sin(2*np.pi*120*t)
            for sec in range(dur):
                k=int((sec+.1)*SR);u=np.arange(int(.025*SR))/SR
                y[k:k+len(u)]+=filt(noise(len(u)),1500,5000)*np.exp(-u*180)*.15
            for at in [3.2,8.7,13.1,17.6]:
                k=int((at+ch*.013)*SR);u=np.arange(int(.18*SR))/SR
                y[k:k+len(u)]+=np.sin(2*np.pi*(1100*u-1500*u*u))*np.exp(-u*25)*.08
        elif kind=='warehouse':
            y=filt(noise(n),hi=350)*.65*(.8+.2*np.sin(2*np.pi*t/10))
            y+=.055*np.sin(2*np.pi*50*t)+.035*np.sin(2*np.pi*100*t)+.015*np.sin(2*np.pi*150*t)
            y+=filt(noise(n),800,2400)*.018
            for at,f in [(2.5,310),(9.1,427),(15.3,263)]:
                k=int((at+ch*.07)*SR);u=np.arange(int(2.5*SR))/SR
                y[k:k+len(u)]+=(np.sin(2*np.pi*f*u)+.5*np.sin(2*np.pi*f*1.53*u)+.3*np.sin(2*np.pi*f*2.71*u))*np.exp(-u*2.5)*.07
        else:
            y=filt(noise(n),70,900)*.7*(.55+.45*(.5+.5*np.sin(2*np.pi*t/10+ch))**2)
            y+=filt(noise(n),1000,3000)*.04*(.5+.5*np.sin(2*np.pi*t/5+.4))
            chirp=(np.sin(2*np.pi*28*t)>0.3).astype(float)*(np.mod(t,.8)<.32)
            y+=np.sin(2*np.pi*(4300+ch*180)*t)*filt(chirp,hi=150)*.035
            for at in [6.4,14.2]:
                k=int((at+ch*.02)*SR);u=np.arange(int(.5*SR))/SR
                bark=filt(signal.sawtooth(2*np.pi*(330*u-90*u*u)),250,1200)*np.sin(np.pi*u/.5)**2
                y[k:k+len(u)]+=bark*.035
        chans.append(y)
    x=np.stack(chans,axis=1)
    # crossfade end into beginning
    f=int(.5*SR)
    a=np.linspace(0,1,f)[:,None]
    x[:f]=x[-f:]*(1-a)+x[:f]*a
    x=x[:-f]
    save(name,x,.65)

 ambient('amb_safehouse','safehouse')
 ambient('amb_warehouse','warehouse')
 ambient('amb_compound','compound')

LINES={
'start_safehouse':'All units, breach the safehouse. Clear the ground floor and move upstairs. Watch your corners.',
'start_warehouse':'Team, enter the warehouse. Hostiles reported on the floor and on the catwalks. Stay in formation.',
'start_compound':'Night operation is a go. Enter the outer yard and secure the compound. Expect heavy resistance.',
'start_tdm':'Control to all operators. Team deathmatch is live. Push with your squad and hold your sectors.',
'start_coop':'Control to rescue team. There is a civilian inside. Reach the hostage and get them out alive.',
'clear':'Area clear. All hostiles neutralized. Move to the civilian.',
'locate_hostage':'The civilian should be nearby. Get to the hostage and release them.',
'secured':'Civilian is secure. Escort them to extraction. Stay close together.',
'extract':'You are at the extraction point. Hold position until the team gets out.',
'time':'Control here. Two minutes remaining. Finish the objective and get out.',
'urgent':'One minute left on the clock. Move now.',
'complete':'Excellent work, operators. Mission accomplished. Return to base.',
'failed':'Mission failed. Abort the operation and fall back.',
'contact':'Contact, contact! Hostiles in the area. Take cover and engage.',
'victory':'Round over. Your team has won the engagement. Good shooting.',
'defeat':'Round over. We lost this engagement. Regroup for another round.',
}

def radio(item):
 key,text=item
 p=T/(key+'_raw.mp3')
 if not p.exists():
   subprocess.run([EDGE_TTS,'--voice','en-US-GuyNeural','--rate','+8%','--text',text,'--write-media',str(p)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
 data=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(p),'-f','f32le','-ac','1','-ar',str(SR),'-'])
 x=np.frombuffer(data,dtype='<f4').astype(float).copy()
 x=filt(x,350,3300)
 x=np.tanh(x/max(.01,np.max(np.abs(x)))*2.2)
 rr=np.random.default_rng(len(key))
 pre=int(.16*SR);post=int(.20*SR)
 y=np.concatenate([np.zeros(pre),x,np.zeros(post)])
 y+=filt(rr.standard_normal(len(y)),800,5000)*.035
 for a,b in [(0,pre),(len(y)-post,len(y))]:
   n=b-a;y[a:b]+=filt(rr.standard_normal(n),700,6000)*np.linspace(.35,.05,n)
 y[-int(.06*SR):]+=.0
 return key,y

def _safe(item):
 try:return radio(item)
 except Exception as e:
   print('radio failed',item[0],type(e).__name__,flush=True)
   return item[0],None

if __name__=='__main__':
 import sys
 mode=sys.argv[1] if len(sys.argv)>1 else 'all'
 if mode in ('all','music'):
   music('music_menu',90,32,False)
   music('music_combat',112,32,True)
 if mode in ('all','sfx'):sfx()
 if mode in ('all','radio'):
   with ThreadPoolExecutor(3) as ex:
    res=[]
    for k,y in ex.map(lambda item:_safe(item),LINES.items()):
      if y is not None:
       save('radio_'+k,y,.8,False);res.append(k)
   (D/'radio.json').write_text(json.dumps({k:v for k,v in LINES.items()},indent=2))
   print('radio',len(res),flush=True)

