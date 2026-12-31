#!/usr/bin/env python3
"""
BREACHCAM X Gameplay Video v2 Builder
- 56.00s exact (28 bars @ 120 BPM, 3360 frames @ 60fps)
- 4-second rapid-fire cold-open hook across all 3 maps + 2-player multiplayer
- Beat-synced cuts on exact 0.50s / 1.00s boundaries, 1.0x native 60fps (zero freezes)
- Original procedurally synthesized 120 BPM dark tactical action soundtrack (NumPy/SciPy, 100% royalty-free)
- Game SFX (rifle shots, enemy fire, teammate fire, footsteps, hit/kill markers, map ambience) mixed with dynamic ducking
- Loudness normalized to -14 LUFS
- Single deterministic FFmpeg filter_complex (frame-exact trim + concat + static PNG tag overlay)
"""
import json, math, os, subprocess, sys, wave
from pathlib import Path
import numpy as np
from scipy import signal
from PIL import Image, ImageDraw, ImageFont

CLIPS = Path("/tmp/bct/clips")
AUD = Path("/workspace/breachcam_expansion/prepared/audio")
OUT_DIR = Path("/workspace/bodycam_fps/final")
TMP = Path("/tmp/bct_v2")
TMP.mkdir(parents=True, exist_ok=True)
OUT_DIR.mkdir(parents=True, exist_ok=True)

G = "/usr/share/fonts/truetype/sand-box/google/"
BAR = G + "Barlow Condensed/BarlowCondensed-Bold.ttf"
if not os.path.exists(BAR):
    BAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

FPS = 60
SR = 48000
BPM = 120.0
BEAT = 60.0 / BPM  # 0.500s = 30 exact frames
BAR_DUR = 4 * BEAT  # 2.000s = 120 exact frames

def run(cmd):
    subprocess.run(cmd, check=True)

def load_clips_and_events():
    clips, events = {}, {}
    for m in ["safehouse", "warehouse", "compound"]:
        d = json.loads((CLIPS / f"{m}.json").read_text())
        for k, v in d["clips"].items():
            if v["frames"] > 0 and (CLIPS / f"{k}.mp4").exists():
                clips[k] = v["frames"]
        for e in d["events"]:
            events.setdefault(e["clip"], []).append(e)
    return clips, events

def build_plan(clips):
    """
    28 bars @ 120 BPM = 56.00s = 3360 frames @ 60fps.
    Every cut lands on an exact 0.50s (30-frame) beat boundary.
    All segments are 1.0x native 60fps (no slow-mo, no duplicated frames).
    """
    raw_seq = [
        # --- COLD-OPEN RAPID-FIRE HOOK (Bars 1-2: 0.00 - 4.00s) ---
        ("safehouse_b",      0.00, 1.00),  # 0.00-1.00: Instant muzzle-flash corridor double kill
        ("warehouse_a",      0.00, 1.00),  # 1.00-2.00: Red-alert Warehouse ADS double kill
        ("compound_b",       1.10, 1.00),  # 2.00-3.00: Compound brick doorway breach + kill
        ("warehouse_duo",    2.10, 1.00),  # 3.00-4.00: 2-player multiplayer co-op shootout

        # --- MAIN ASSAULT DROP (Bars 3-10: 4.00 - 20.00s) ---
        ("safehouse_a",      0.00, 2.50),  # 4.00-6.50: Safehouse 3 kills under enemy fire
        ("warehouse_b",      0.00, 2.50),  # 6.50-9.00: Warehouse container alley breach, 2 kills
        ("compound_a",       0.00, 3.00),  # 9.00-12.00: Compound gate breach into courtyard, 2 kills
        ("safehouse_b",      1.50, 4.50),  # 12.00-16.50: Safehouse room clear + ADS doorway kills
        ("warehouse_duo",    0.00, 3.50),  # 16.50-20.00: Multiplayer co-op advancing & firing together

        # --- ESCALATION / HEAVY FIREFIGHTS (Bars 11-18: 20.00 - 36.00s) ---
        ("compound_b",       2.00, 4.50),  # 20.00-24.50: Compound heavy firefight (enemy fire + 3 kills)
        ("warehouse_b",      2.50, 3.50),  # 24.50-28.00: Warehouse shelving aisle ADS shootout, 2 kills
        ("compound_a",       3.50, 3.00),  # 28.00-31.00: Compound container push + 2 kills
        ("warehouse_a",      0.00, 2.50),  # 31.00-33.50: Warehouse close-quarters 3-kill burst
        ("compound_c",       0.00, 2.50),  # 33.50-36.00: Compound vehicle road assault + kill

        # --- FULL-THROTTLE CLIMAX (Bars 19-28: 36.00 - 56.00s) ---
        ("safehouse_a",      2.50, 2.50),  # 36.00-38.50: Safehouse flashlight tactical sweep
        ("warehouse_duo",    3.50, 2.50),  # 38.50-41.00: Multiplayer dual-rifle suppression
        ("compound_b",       0.00, 2.50),  # 41.00-43.50: Compound breach under incoming fire
        ("warehouse_a",      3.50, 2.50),  # 43.50-46.00: Warehouse night flank + enemy fire
        ("safehouse_b",      0.00, 2.50),  # 46.00-48.50: Safehouse aggressive corridor clear, 3 kills
        ("compound_c",       2.50, 3.00),  # 48.50-51.50: Compound climax road firefight, double kill
        ("warehouse_b",      3.00, 2.00),  # 51.50-53.50: Warehouse final takedown
        ("safehouse_rescue", 0.00, 2.50),  # 53.50-56.00: Hostage rescue under heavy enemy fire
    ]

    plan = []
    t = 0.0
    for clip, st, dur in raw_seq:
        sf = int(round(st * FPS))
        nf = int(round(dur * FPS))
        max_f = clips[clip]
        if sf + nf > max_f:
            sf = max(0, max_f - nf)
        plan.append({
            "clip": clip,
            "start_frame": sf,
            "end_frame": sf + nf,
            "num_frames": nf,
            "start": sf / FPS,
            "dur": nf / FPS,
            "out_start": t,
            "out_end": t + nf / FPS,
        })
        t += nf / FPS
    return plan

def make_tag_overlay(path, W, H):
    S = W / 1920.0
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    label = "Sponsored by MiniMax  #ad"
    f = ImageFont.truetype(BAR, int(round(22 * S)))
    tw = d.textlength(label, font=f) / S
    x = 960 - tw / 2
    d.rounded_rectangle(
        ((x - 14) * S, 1024 * S, (x + tw + 14) * S, 1060 * S),
        radius=5 * S,
        fill=(0, 0, 0, 150),
    )
    d.text((960 * S, 1042 * S), label, font=f, fill=(255, 255, 255, 230), anchor="mm")
    im.save(path)

def decode_audio(path):
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"]
    )
    return np.frombuffer(raw, dtype="<f4").reshape(-1, 2).copy()

def synth_tactical_music(total_dur, cut_times):
    """
    Original 120 BPM dark tactical action track (D minor, 48kHz stereo).
    100% procedurally synthesized with NumPy/SciPy (no third-party samples).
    """
    rng = np.random.default_rng(2026)
    N = int(round(total_dur * SR))
    out = np.zeros((N, 2), dtype=np.float64)

    def add_st(x, start_s, gain=1.0, pan=0.0):
        i = int(round(start_s * SR))
        if i >= N or i + len(x) <= 0:
            return
        if i < 0:
            x = x[-i:]
            i = 0
        m = min(len(x), N - i)
        if x.ndim == 1:
            l = math.cos((pan + 1.0) * math.pi / 4.0) * 1.4142
            r = math.sin((pan + 1.0) * math.pi / 4.0) * 1.4142
            out[i:i+m, 0] += x[:m] * gain * l
            out[i:i+m, 1] += x[:m] * gain * r
        else:
            out[i:i+m] += x[:m] * gain

    def lp(x, cutoff, order=3):
        sos = signal.butter(order, min(cutoff, SR * 0.45), btype="lowpass", fs=SR, output="sos")
        return signal.sosfilt(sos, x, axis=0)

    def hp(x, cutoff, order=2):
        sos = signal.butter(order, max(20, cutoff), btype="highpass", fs=SR, output="sos")
        return signal.sosfilt(sos, x, axis=0)

    def bp(x, lo, hi, order=2):
        sos = signal.butter(order, [lo, min(hi, SR * 0.45)], btype="bandpass", fs=SR, output="sos")
        return signal.sosfilt(sos, x, axis=0)

    # Pre-synthesize punchy drum hits
    # 1. Hard tactical kick (sub pitch-drop + click transient)
    tk = np.arange(int(0.32 * SR)) / SR
    f_kick = 46.0 + 135.0 * np.exp(-tk * 38.0)
    ph_kick = 2 * np.pi * np.cumsum(f_kick) / SR
    kick_body = np.sin(ph_kick) * np.exp(-tk * 11.5)
    kick_click = bp(rng.standard_normal(len(tk)), 1200, 4500) * np.exp(-tk * 160.0) * 0.45
    kick = np.tanh((kick_body + kick_click) * 1.6) * 0.9

    # 2. Snappy tactical snare / clap
    ts = np.arange(int(0.24 * SR)) / SR
    sn_tone = np.sin(2 * np.pi * (185.0 + 70.0 * np.exp(-ts * 45.0)) * ts) * np.exp(-ts * 24.0)
    sn_noise = bp(rng.standard_normal(len(ts)), 900, 7500) * np.exp(-ts * 18.0)
    snare = np.tanh((sn_tone * 0.55 + sn_noise * 0.85) * 1.5) * 0.72

    # 3. Crisp 16th hi-hat (closed & open)
    th = np.arange(int(0.06 * SR)) / SR
    hat_c = hp(rng.standard_normal(len(th)), 7500) * np.exp(-th * 85.0) * 0.28
    tho = np.arange(int(0.18 * SR)) / SR
    hat_o = hp(rng.standard_normal(len(tho)), 6500) * np.exp(-tho * 22.0) * 0.26

    # 4. Cinematic sub-impact hit for big transitions (bars 3, 11, 19, 27)
    ti = np.arange(int(1.2 * SR)) / SR
    f_imp = 38.0 + 90.0 * np.exp(-ti * 16.0)
    imp = np.sin(2 * np.pi * np.cumsum(f_imp) / SR) * np.exp(-ti * 3.8)
    imp_n = lp(rng.standard_normal(len(ti)), 900) * np.exp(-ti * 9.0) * 0.4
    impact = np.tanh((imp + imp_n) * 1.4) * 0.85

    # 5. Tension riser (2.0s)
    tr = np.arange(int(2.0 * SR)) / SR
    riser_n = bp(rng.standard_normal(len(tr)), 400, 6000) * (tr / 2.0) ** 2.2
    riser_s = np.sin(2 * np.pi * np.cumsum(110.0 * (2.0 ** (tr * 1.2))) / SR) * (tr / 2.0) ** 2.0 * 0.35
    riser = (riser_n * 0.4 + riser_s) * 0.5

    def midi(m):
        return 440.0 * (2.0 ** ((m - 69) / 12.0))

    # D minor tactical progression (per bar): D, D, Bb, C | D, D, F, A
    roots = [38, 38, 34, 36, 38, 38, 41, 33]  # D2, D2, Bb1, C2, D2, D2, F2, A1

    # Bassline + dark synth arp + drums across 28 bars
    num_bars = int(round(total_dur / BAR_DUR))
    for bar in range(num_bars):
        b0 = bar * BAR_DUR
        root = roots[bar % len(roots)]
        f0 = midi(root)

        # Section energy shaping
        is_hook = bar < 2
        is_breakdown = 10 <= bar < 12
        is_finale = bar >= 26
        full_energy = (2 <= bar < 10) or (12 <= bar < 26)

        # Big transition impacts
        if bar in (0, 2, 10, 12, 18, 26):
            add_st(impact, b0, 0.72 if bar != 0 else 0.55)
        if bar in (1, 11, 17):
            add_st(riser, b0, 0.65)

        # Driving saw + sub bass (16th-note pulse)
        if not is_finale:
            sub_steps = 16 if full_energy else 8
            step_dur = BAR_DUR / sub_steps
            for s in range(sub_steps):
                t_st = b0 + s * step_dur
                # Slight octave jump on off-beats in climax
                note_f = f0 * (2.0 if (bar >= 18 and s % 4 == 2) else 1.0)
                tn = np.arange(int(step_dur * 0.92 * SR)) / SR
                # Rich saw + sub
                saw = 2.0 * ((tn * note_f) % 1.0) - 1.0
                saw2 = 2.0 * ((tn * note_f * 1.006) % 1.0) - 1.0
                sub = np.sin(2 * np.pi * (f0 * 0.5) * tn)
                cutoff = 1100.0 if full_energy else (650.0 if is_hook else 500.0)
                b_sig = lp((saw + saw2) * 0.32, cutoff) + sub * 0.55
                env = np.minimum(1.0, tn / 0.006) * np.exp(-tn * (9.0 if full_energy else 6.0))
                # Sidechain duck on kick beats
                sc = 0.45 if (s % 4 == 0 and full_energy) else 1.0
                gain = (0.42 if full_energy else 0.28) * sc
                add_st(np.tanh(b_sig * env * 1.4), t_st, gain)
        else:
            # Finale sustained dark sub drone
            tf = np.arange(int(BAR_DUR * SR)) / SR
            sub = np.sin(2 * np.pi * (midi(38) * 0.5) * tf) + 0.4 * np.sin(2 * np.pi * midi(38) * tf)
            env = np.minimum(1.0, tf / 0.05) * np.exp(-tf * (0.4 if bar == 26 else 1.4))
            add_st(sub * env, b0, 0.45)

        # Dark tactical synth arp / motif (D minor pentatonic/natural: D, F, G, A, Bb, C)
        if full_energy or is_hook:
            arp_notes = [root + 24, root + 27, root + 31, root + 27, root + 24, root + 31, root + 34, root + 31]
            for s in range(8):
                t_st = b0 + s * (BEAT / 2.0)
                nf = midi(arp_notes[s % len(arp_notes)])
                ta = np.arange(int(0.22 * SR)) / SR
                sig = (2.0 * ((ta * nf) % 1.0) - 1.0) * 0.5 + np.sin(2 * np.pi * nf * ta) * 0.5
                sig = bp(sig, 350, 2600 if bar >= 18 else 1600)
                env = np.minimum(1.0, ta / 0.005) * np.exp(-ta * 14.0)
                pan = -0.35 if s % 2 == 0 else 0.35
                g = 0.16 if bar >= 18 else (0.11 if full_energy else 0.08)
                add_st(sig * env, t_st, g, pan=pan)

        # Drums
        if is_hook:
            # Punchy 4-on-the-floor kick + crisp hats on hook cuts
            for b in range(4):
                add_st(kick, b0 + b * BEAT, 0.78)
                add_st(hat_c, b0 + (b + 0.5) * BEAT, 0.55, pan=0.15)
            if bar == 1:
                add_st(snare, b0 + 3.0 * BEAT, 0.75)
                add_st(snare, b0 + 3.5 * BEAT, 0.85)
        elif is_breakdown:
            add_st(kick, b0, 0.85)
            add_st(kick, b0 + 2.5 * BEAT, 0.70)
            add_st(snare, b0 + 2.0 * BEAT, 0.70)
            for s in range(8):
                add_st(hat_c, b0 + s * (BEAT / 2.0), 0.35, pan=-0.15 if s % 2 else 0.15)
        elif full_energy:
            # Hard driving tactical beat
            add_st(kick, b0 + 0.0 * BEAT, 0.92)
            add_st(kick, b0 + 1.5 * BEAT, 0.65)
            add_st(kick, b0 + 2.0 * BEAT, 0.88)
            if bar % 2 == 1:
                add_st(kick, b0 + 3.5 * BEAT, 0.72)
            add_st(snare, b0 + 1.0 * BEAT, 0.78, pan=0.04)
            add_st(snare, b0 + 3.0 * BEAT, 0.86, pan=-0.04)
            for s in range(16):
                t_st = b0 + s * (BEAT / 4.0)
                if s % 4 == 2:
                    add_st(hat_o, t_st, 0.45, pan=0.22)
                else:
                    vel = 0.55 if s % 2 == 0 else 0.28
                    add_st(hat_c, t_st, vel, pan=-0.18 if s % 2 else 0.18)
        elif bar == 26:
            # Climax hits
            add_st(kick, b0, 0.95)
            add_st(snare, b0 + 2.0 * BEAT, 0.85)

    # Subtle stereo glue + soft clip
    out = np.tanh(out * 1.1) / 1.1
    # Clean fade-in (0.15s) and fade-out (1.2s)
    t_arr = np.arange(N) / SR
    fade_in = np.clip(t_arr / 0.15, 0.0, 1.0)
    fade_out = np.clip((total_dur - t_arr) / 1.2, 0.0, 1.0)
    out *= (fade_in * fade_out)[:, None]
    peak = float(np.max(np.abs(out)))
    if peak > 1e-6:
        out = out * (0.85 / peak)
    return out.astype(np.float32)

def build_audio(plan, events, wav_path):
    total = sum(p["dur"] for p in plan)
    n = int(round(total * SR))
    sfx = np.zeros((n, 2), np.float32)
    amb = np.zeros((n, 2), np.float32)
    shot_env = np.zeros(n, np.float32)
    cache = {}

    def get(k):
        if k not in cache:
            cache[k] = decode_audio(AUD / f"{k}.mp3")
        return cache[k]

    def add(buf, x, t, g=1.0):
        i = int(round(t * SR))
        if i < 0:
            x = x[-i:]
            i = 0
        if i >= n or len(x) == 0:
            return
        m = min(len(x), n - i)
        buf[i:i+m] += x[:m] * g

    counter = 0
    cut_times = []
    for p in plan:
        t = p["out_start"]
        cut_times.append(t)
        m = p["clip"].split("_")[0]
        dur = p["dur"]

        # Map ambience
        a = get("amb_" + m)
        loop = np.tile(a, (int(math.ceil(dur / (len(a) / SR))) + 1, 1))[:int(round(dur * SR))].copy()
        f = min(len(loop) // 2, int(0.04 * SR))
        if f:
            loop[:f] *= np.linspace(0, 1, f)[:, None]
            loop[-f:] *= np.linspace(1, 0, f)[:, None]
        add(amb, loop, t, 0.22)

        for e in events.get(p["clip"], []):
            if not (p["start"] <= e["time"] < p["start"] + p["dur"]):
                continue
            at = t + (e["time"] - p["start"])
            counter += 1
            typ = e["type"]
            if typ == "shot":
                add(sfx, get(f"rifle_{counter % 3 + 1}"), at, 0.95)
                i0 = max(0, int(at * SR))
                i1 = min(n, i0 + int(0.14 * SR))
                shot_env[i0:i1] = np.maximum(shot_env[i0:i1], 1.0)
            elif typ == "enemy":
                add(sfx, get("rifle_enemy"), at, 0.48 / max(1.0, e.get("d", 8.0) / 10.0))
                i0 = max(0, int(at * SR))
                i1 = min(n, i0 + int(0.10 * SR))
                shot_env[i0:i1] = np.maximum(shot_env[i0:i1], 0.5)
            elif typ == "other":
                add(sfx, get("rifle_2"), at, 0.55)
                i0 = max(0, int(at * SR))
                i1 = min(n, i0 + int(0.10 * SR))
                shot_env[i0:i1] = np.maximum(shot_env[i0:i1], 0.6)
            elif typ == "step":
                surface = {"safehouse": "wood", "warehouse": "concrete", "compound": "gravel"}[m]
                add(sfx, get(f"step_{surface}_{counter % 2 + 1}"), at, 0.30)
            elif typ in ("hit", "kill", "secure"):
                u = np.arange(int(0.16 * SR)) / SR
                freq = 1850 if typ == "hit" else 1080 if typ == "kill" else 720
                y = np.sin(2 * np.pi * freq * u + (5200 * u * u if typ != "hit" else 0)) * np.exp(-u * 26)
                add(sfx, np.stack([y, y], 1).astype(np.float32), at, 0.14 if typ == "hit" else 0.30)

    # Subtle indoor/courtyard echo on gunfire
    for delay, g in [(0.10, 0.16), (0.21, 0.08)]:
        k = int(delay * SR)
        sfx[k:] += sfx[:-k].copy() * g

    # Synthesize original 120 BPM tactical music
    music = synth_tactical_music(total, cut_times)

    # Smooth dynamic ducking of music during gunfire so gunshots hit hard
    sos = signal.butter(1, 12.0, btype="lowpass", fs=SR, output="sos")
    duck = 1.0 - 0.30 * np.clip(signal.sosfilt(sos, shot_env), 0.0, 1.0)
    music_mixed = music * (0.42 * duck)[:, None]

    # Combine & master
    end_env = np.clip((total - np.arange(n) / SR) / 0.9, 0.0, 1.0)
    mix = (sfx * 0.92 + amb + music_mixed) * end_env[:, None]
    mix = np.tanh(mix * 1.12) / 1.12
    peak = float(np.max(np.abs(mix)))
    if peak > 0.94:
        mix *= 0.94 / peak

    raw_wav = TMP / "mix_raw.wav"
    with wave.open(str(raw_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes((mix * 32767).astype("<i2").tobytes())

    # Normalize loudness to -14 LUFS, true peak -1.2 dBTP
    run([
        "ffmpeg", "-y", "-v", "error",
        "-i", str(raw_wav),
        "-af", "loudnorm=I=-13.8:TP=-1.5:LRA=7,alimiter=limit=-1.2dB:attack=2:release=40",
        "-ar", str(SR), "-ac", "2",
        str(wav_path),
    ])
    return total

def encode_resolution(plan, wav_path, W, H, out_mp4):
    tag = TMP / f"tag_{W}.png"
    make_tag_overlay(tag, W, H)

    # Map unique source clip files to FFmpeg input indices
    unique_clips = []
    clip_idx = {}
    for p in plan:
        if p["clip"] not in clip_idx:
            clip_idx[p["clip"]] = len(unique_clips)
            unique_clips.append(p["clip"])

    cmd = ["ffmpeg", "-y", "-v", "error"]
    for c in unique_clips:
        cmd += ["-i", str(CLIPS / f"{c}.mp4")]
    tag_idx = len(unique_clips)
    cmd += ["-i", str(tag)]
    aud_idx = tag_idx + 1
    cmd += ["-i", str(wav_path)]

    # Build single deterministic filter_complex:
    # Frame-exact trim on each raw 60fps clip -> concat -> scale/grade -> static PNG overlay -> yuv420p
    fc = []
    for i, p in enumerate(plan):
        ci = clip_idx[p["clip"]]
        fc.append(
            f"[{ci}:v]trim=start_frame={p['start_frame']}:end_frame={p['end_frame']},"
            f"setpts=PTS-STARTPTS[v{i}]"
        )
    concat_in = "".join(f"[v{i}]" for i in range(len(plan)))
    scale_part = f"scale={W}:{H}:flags=lanczos," if (W != 1920 or H != 1080) else ""
    fc.append(
        f"{concat_in}concat=n={len(plan)}:v=1:a=0,"
        f"{scale_part}setsar=1,fps=60,"
        f"eq=contrast=1.06:saturation=1.07:brightness=0.01[base]"
    )
    fc.append(f"[base][{tag_idx}:v]overlay=0:0,scale=in_range=full:out_range=tv,format=yuv420p[out]")

    fc_file = TMP / f"fc_{W}.txt"
    fc_file.write_text(";\n".join(fc))

    total_frames = sum(p["num_frames"] for p in plan)
    total_dur = total_frames / FPS
    level = "5.1" if W == 3840 else "4.2"
    maxrate = "28M" if W == 3840 else "10M"
    bufsize = "56M" if W == 3840 else "20M"
    crf = "18" if W == 3840 else "19"
    extra = ["-tag:v", "avc1"] if W == 1920 else []

    cmd += [
        "-filter_complex_script", str(fc_file),
        "-map", "[out]", "-map", f"{aud_idx}:a:0",
        "-frames:v", str(total_frames),
        "-c:v", "libx264", "-profile:v", "high", "-level:v", level,
        "-preset", "fast", "-crf", crf, "-maxrate", maxrate, "-bufsize", bufsize,
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", "60", *extra, "-threads", "4",
        "-c:a", "aac", "-b:a", "192k", "-ar", str(SR), "-ac", "2",
        "-movflags", "+faststart", "-shortest",
        str(out_mp4),
    ]
    run(cmd)
    print(f"ENCODED {W}x{H}: {out_mp4} ({out_mp4.stat().st_size/1e6:.2f} MB, {total_dur:.2f}s, {total_frames} frames)", flush=True)

def encode_clean_base(plan, out_mp4):
    unique_clips, clip_idx = [], {}
    for p in plan:
        if p["clip"] not in clip_idx:
            clip_idx[p["clip"]] = len(unique_clips)
            unique_clips.append(p["clip"])
    cmd = ["ffmpeg", "-y", "-v", "error"]
    for c in unique_clips:
        cmd += ["-i", str(CLIPS / f"{c}.mp4")]
    fc = []
    for i, p in enumerate(plan):
        ci = clip_idx[p["clip"]]
        fc.append(f"[{ci}:v]trim=start_frame={p['start_frame']}:end_frame={p['end_frame']},setpts=PTS-STARTPTS[v{i}]")
    concat_in = "".join(f"[v{i}]" for i in range(len(plan)))
    fc.append(f"{concat_in}concat=n={len(plan)}:v=1:a=0,setsar=1,fps=60,eq=contrast=1.06:saturation=1.07:brightness=0.01,format=yuv420p[out]")
    fc_file = TMP / "fc_clean.txt"
    fc_file.write_text(";\n".join(fc))
    cmd += [
        "-filter_complex_script", str(fc_file), "-map", "[out]",
        "-frames:v", str(sum(p["num_frames"] for p in plan)), "-an",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", "-r", "60", "-threads", "3",
        str(out_mp4),
    ]
    run(cmd)

def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "1080"
    clips, events = load_clips_and_events()
    plan = build_plan(clips)
    total = sum(p["dur"] for p in plan)
    print(f"PLAN: {len(plan)} cuts, total={total:.2f}s ({sum(p['num_frames'] for p in plan)} frames)", flush=True)
    wav = TMP / "breachcam_v2_audio.wav"
    if not wav.exists() or mode in ("1080", "audio", "both"):
        build_audio(plan, events, wav)
        print("AUDIO WRITTEN:", wav, flush=True)
    if mode == "1080":
        encode_resolution(plan, wav, 1920, 1080, OUT_DIR / "breachcam_x_gameplay_1080p_v2.mp4")
    elif mode == "4k":
        encode_resolution(plan, wav, 3840, 2160, OUT_DIR / "breachcam_x_gameplay_4k_v2.mp4")
    elif mode == "4k_fast":
        # Two-step low-memory 4K: lossless-grade 1080p clean cut (no tag) -> 4K lanczos upscale + native 4K tag
        clean_1080 = TMP / "clean_1080_notag.mp4"
        encode_clean_base(plan, clean_1080)
        tag4k = TMP / "tag_3840.png"
        make_tag_overlay(tag4k, 3840, 2160)
        out4k = OUT_DIR / "breachcam_x_gameplay_4k_v2.mp4"
        run([
            "ffmpeg", "-y", "-v", "error",
            "-i", str(clean_1080), "-i", str(tag4k), "-i", str(wav),
            "-filter_complex",
            "[0:v]scale=3840:2160:flags=lanczos,setsar=1,fps=60[v4k];"
            "[v4k][1:v]overlay=0:0,scale=in_range=full:out_range=tv,format=yuv420p[out]",
            "-map", "[out]", "-map", "2:a:0",
            "-frames:v", str(sum(p["num_frames"] for p in plan)),
            "-c:v", "libx264", "-profile:v", "high", "-level:v", "5.1",
            "-preset", "fast", "-crf", "18", "-maxrate", "28M", "-bufsize", "56M",
            "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-r", "60", "-threads", "3",
            "-c:a", "aac", "-b:a", "192k", "-ar", str(SR), "-ac", "2",
            "-movflags", "+faststart", "-shortest", str(out4k),
        ])
        clean_1080.unlink(missing_ok=True)
        print(f"ENCODED 3840x2160: {out4k} ({out4k.stat().st_size/1e6:.2f} MB)", flush=True)
    elif mode == "both":
        encode_resolution(plan, wav, 1920, 1080, OUT_DIR / "breachcam_x_gameplay_1080p_v2.mp4")
        encode_resolution(plan, wav, 3840, 2160, OUT_DIR / "breachcam_x_gameplay_4k_v2.mp4")

if __name__ == "__main__":
    main()
