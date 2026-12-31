#!/usr/bin/env python3
"""Generate seamless 32-bar (64.0s) 120 BPM intense firefight music loop for BREACHCAM.
Original procedural synthesis (NumPy + SciPy, zero third-party samples).
"""
import math, subprocess, wave
from pathlib import Path
import numpy as np
from scipy import signal

SR = 44100
BPM = 120.0
BEAT = 60.0 / BPM
BAR = 4 * BEAT
BARS = 32
N = int(round(BARS * BAR * SR))
rng = np.random.default_rng(1337)
out = np.zeros((N, 2), dtype=np.float64)

def add_wrap(x, start_s, gain=1.0, pan=0.0):
    idx = int(round(start_s * SR)) % N
    l = math.cos((pan + 1.0) * math.pi / 4.0) * 1.4142
    r = math.sin((pan + 1.0) * math.pi / 4.0) * 1.4142
    y = np.stack([x * l, x * r], axis=1) * gain if x.ndim == 1 else x * gain
    m = len(y)
    first = min(m, N - idx)
    out[idx:idx+first] += y[:first]
    if first < m:
        out[:m-first] += y[first:]

def lp(x, c, o=3):
    return signal.sosfilt(signal.butter(o, min(c, SR * 0.45), btype="lowpass", fs=SR, output="sos"), x, axis=0)

def hp(x, c, o=2):
    return signal.sosfilt(signal.butter(o, max(20, c), btype="highpass", fs=SR, output="sos"), x, axis=0)

def bp(x, lo, hi, o=2):
    return signal.sosfilt(signal.butter(o, [lo, min(hi, SR * 0.45)], btype="bandpass", fs=SR, output="sos"), x, axis=0)

def midi(m):
    return 440.0 * (2.0 ** ((m - 69) / 12.0))

# Punchy tactical drum kit
tk = np.arange(int(0.30 * SR)) / SR
kick = np.tanh((np.sin(2 * np.pi * np.cumsum(46.0 + 135.0 * np.exp(-tk * 38.0)) / SR) * np.exp(-tk * 12.0)
                + bp(rng.standard_normal(len(tk)), 1200, 4500) * np.exp(-tk * 155.0) * 0.42) * 1.55) * 0.90

ts = np.arange(int(0.22 * SR)) / SR
snare = np.tanh((np.sin(2 * np.pi * (185.0 + 65.0 * np.exp(-ts * 45.0)) * ts) * np.exp(-ts * 24.0) * 0.55
                 + bp(rng.standard_normal(len(ts)), 950, 7200) * np.exp(-ts * 19.0) * 0.85) * 1.45) * 0.72

th = np.arange(int(0.055 * SR)) / SR
hat_c = hp(rng.standard_normal(len(th)), 7500) * np.exp(-th * 88.0) * 0.27
tho = np.arange(int(0.16 * SR)) / SR
hat_o = hp(rng.standard_normal(len(tho)), 6500) * np.exp(-tho * 24.0) * 0.24

# D minor tactical 8-bar progression (4x = 32 bars, seamless loop)
roots = [38, 38, 34, 36, 38, 38, 41, 33]

for bar in range(BARS):
    b0 = bar * BAR
    root = roots[bar % len(roots)]
    f0 = midi(root)
    phrase_hi = (bar % 16) >= 8

    # Driving 16th saw + sub bass
    step = BAR / 16.0
    for s in range(16):
        nf = f0 * (2.0 if (phrase_hi and s % 4 == 2) else 1.0)
        tn = np.arange(int(step * 0.90 * SR)) / SR
        saw = 2.0 * ((tn * nf) % 1.0) - 1.0
        saw2 = 2.0 * ((tn * nf * 1.006) % 1.0) - 1.0
        sub = np.sin(2 * np.pi * (f0 * 0.5) * tn)
        b_sig = lp((saw + saw2) * 0.30, 1250.0 if phrase_hi else 950.0) + sub * 0.55
        env = np.minimum(1.0, tn / 0.006) * np.exp(-tn * 8.5)
        sc = 0.45 if (s % 4 == 0) else 1.0
        add_wrap(np.tanh(b_sig * env * 1.35), b0 + s * step, 0.40 * sc)

    # Dark tactical arp
    arp = [root + 24, root + 27, root + 31, root + 27, root + 24, root + 31, root + 34, root + 31]
    for s in range(8):
        nf = midi(arp[s % len(arp)])
        ta = np.arange(int(0.20 * SR)) / SR
        sig = bp((2.0 * ((ta * nf) % 1.0) - 1.0) * 0.5 + np.sin(2 * np.pi * nf * ta) * 0.5, 380, 2400 if phrase_hi else 1600)
        env = np.minimum(1.0, ta / 0.005) * np.exp(-ta * 14.0)
        add_wrap(sig * env, b0 + s * (BEAT / 2.0), 0.14 if phrase_hi else 0.10, pan=-0.32 if s % 2 == 0 else 0.32)

    # Hard drums
    add_wrap(kick, b0 + 0.0 * BEAT, 0.90)
    add_wrap(kick, b0 + 1.5 * BEAT, 0.62)
    add_wrap(kick, b0 + 2.0 * BEAT, 0.86)
    if bar % 2 == 1:
        add_wrap(kick, b0 + 3.5 * BEAT, 0.70)
    add_wrap(snare, b0 + 1.0 * BEAT, 0.76, pan=0.04)
    add_wrap(snare, b0 + 3.0 * BEAT, 0.84, pan=-0.04)
    for s in range(16):
        ts_h = b0 + s * (BEAT / 4.0)
        if s % 4 == 2:
            add_wrap(hat_o, ts_h, 0.42, pan=0.20)
        else:
            add_wrap(hat_c, ts_h, 0.52 if s % 2 == 0 else 0.25, pan=-0.16 if s % 2 else 0.16)

out = np.tanh(out * 1.1) / 1.1
peak = float(np.max(np.abs(out)))
if peak > 1e-6:
    out = out * (0.88 / peak)

tmp_wav = Path("/tmp/music_combat_intense.wav")
with wave.open(str(tmp_wav), "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes((np.clip(out, -1, 1) * 32767).astype("<i2").tobytes())

dest = Path("/workspace/bodycam_fps/public/assets/audio/music_combat_intense.mp3")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_wav), "-codec:a", "libmp3lame", "-b:a", "160k", str(dest)], check=True)
tmp_wav.unlink(missing_ok=True)
print(f"WROTE {dest} ({dest.stat().st_size/1e6:.2f} MB)")
