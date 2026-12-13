#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
쇼츠닥터 BGM 라이브러리 생성기 (CC0)
=====================================
외부 음원·샘플을 하나도 쓰지 않고 numpy 로 악기 소리부터 직접 합성합니다.
→ 저작권·라이선스 걱정 없음, 출처 표기 없이 상업적 사용 가능(CC0).

  python tools/make_bgm.py                  # 16장르 × 7곡 = 112곡 전체 생성
  python tools/make_bgm.py --only lofi      # 장르 하나만
  python tools/make_bgm.py --per 1          # 장르별 1곡만(빠른 확인용)
  python tools/make_bgm.py --ffmpeg C:/ffmpeg/bin/ffmpeg.exe

결과
  assets/audio/lib/<key>.m4a        약 60초, 끝과 처음이 자연스럽게 이어지는 루프
  assets/js/bgm-catalog.js          편집 스튜디오가 읽는 곡 목록(장르·분위기·태그·BPM)
필요: numpy, ffmpeg
"""
import argparse
import glob
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import wave
from concurrent.futures import ProcessPoolExecutor
from functools import partial

import numpy as np

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "audio", "lib")
CATALOG = os.path.join(ROOT, "assets", "js", "bgm-catalog.js")
TARGET_SEC = 62.0


# ---------------------------------------------------------------------------
# 기본 도구
# ---------------------------------------------------------------------------
def mtof(m):
    return 440.0 * 2.0 ** ((m - 69) / 12.0)


def secs(x):
    return int(round(x * SR))


def tax(n):
    return np.arange(n, dtype=np.float64) / SR


def dec(t, tau):
    return np.exp(-t / max(tau, 1e-4))


def norm(x):
    p = np.max(np.abs(x)) if x.size else 0.0
    return x / (p + 1e-9)


def fft_filter(x, lo=None, hi=None, order=2):
    """제로 위상 버터워스 근사 필터 (FFT)."""
    n = x.shape[-1]
    nfft = 1 << int(math.ceil(math.log2(n + 2048)))
    X = np.fft.rfft(x, nfft, axis=-1)
    f = np.fft.rfftfreq(nfft, 1.0 / SR)
    H = np.ones_like(f)
    if hi:
        H = H / np.sqrt(1.0 + (f / hi) ** (2 * order))
    if lo:
        H = H / np.sqrt(1.0 + (lo / np.maximum(f, 1e-6)) ** (2 * order))
    return np.fft.irfft(X * H, nfft, axis=-1)[..., :n]


def gate(n, dur, rel, att=0.003):
    e = np.ones(n)
    na = min(n, max(1, secs(att)))
    e[:na] = np.linspace(0.0, 1.0, na)
    i = min(n, secs(dur))
    if i < n:
        e[i:] *= np.linspace(1.0, 0.0, n - i)
    return e


def vib_phase(f, t, depth=0.004, rate=5.5, delay=0.15):
    d = depth * np.clip((t - delay) / 0.3, 0.0, 1.0)
    inst = f * (1.0 + d * np.sin(2 * np.pi * rate * t))
    return 2 * np.pi * np.cumsum(inst) / SR


def place(bus, x, t, gain=1.0, pan=0.0):
    """버스(2,N)에 모노 소리 x 를 t초에 더한다. 끝을 넘치면 처음으로 감는다(루프)."""
    N = bus.shape[1]
    L = min(len(x), N)
    if L <= 0:
        return
    i = int(round(t * SR)) % N
    th = (max(-1.0, min(1.0, pan)) + 1.0) * math.pi / 4.0
    gl = math.cos(th) * 1.41421356 * gain
    gr = math.sin(th) * 1.41421356 * gain
    m = min(L, N - i)
    bus[0, i:i + m] += x[:m] * gl
    bus[1, i:i + m] += x[:m] * gr
    if m < L:
        bus[0, :L - m] += x[m:L] * gl
        bus[1, :L - m] += x[m:L] * gr


# ---------------------------------------------------------------------------
# 드럼
# ---------------------------------------------------------------------------
def d_kick(rng, f0=None, f1=None, tau=0.18, click=0.25, drive=1.6, length=0.5):
    n = secs(length)
    t = tax(n)
    f0 = f0 or rng.uniform(115, 160)
    f1 = f1 or rng.uniform(43, 54)
    f = f1 + (f0 - f1) * np.exp(-t / 0.03)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * dec(t, tau)
    c = fft_filter(rng.standard_normal(n) * dec(t, 0.0025), hi=6000) * click
    x = np.tanh((x + c) * drive) / np.tanh(drive)
    return x * gate(n, length - 0.03, 0.03, 0.0008)


def d_snare(rng, tone=None, tau=0.12, body=0.55, bright=8000, length=0.35):
    n = secs(length)
    t = tax(n)
    tone = tone or rng.uniform(170, 220)
    b = (np.sin(2 * np.pi * tone * t) * dec(t, 0.045) + 0.5 * np.sin(2 * np.pi * tone * 1.6 * t) * dec(t, 0.03)) * body
    nz = fft_filter(rng.standard_normal(n), lo=1200, hi=bright) * dec(t, tau)
    return norm(b + nz * 0.9) * gate(n, length - 0.02, 0.02, 0.0005)


def d_clap(rng, length=0.35):
    n = secs(length)
    t = tax(n)
    nz = fft_filter(rng.standard_normal(n), lo=900, hi=6000)
    e = np.zeros(n)
    for k, off in enumerate((0.0, 0.010, 0.021)):
        i = secs(off)
        e[i:] += dec(t[:n - i], 0.006) * (0.8 if k < 2 else 1.0)
    i = secs(0.021)
    e[i:] += 0.6 * dec(t[:n - i], 0.09)
    return norm(nz * e)


def d_hat(rng, open_=False):
    length = 0.5 if open_ else 0.09
    n = secs(length)
    t = tax(n)
    m = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (317, 421, 540, 680, 810, 1030))
    x = fft_filter(rng.standard_normal(n) * 0.6 + m * 0.25, lo=7000, hi=16000)
    x = x * dec(t, 0.2 if open_ else 0.022)
    return norm(x) * gate(n, length - 0.01, 0.01, 0.0005)


def d_shaker(rng):
    n = secs(0.12)
    t = tax(n)
    nz = fft_filter(rng.standard_normal(n), lo=4500, hi=14000)
    e = (t / 0.02) * dec(t, 0.03)
    return norm(nz * e / e.max())


def d_rim(rng):
    n = secs(0.08)
    t = tax(n)
    x = (np.sin(2 * np.pi * 1750 * t) * dec(t, 0.008) + 0.4 * np.sin(2 * np.pi * 520 * t) * dec(t, 0.012)
         + fft_filter(rng.standard_normal(n), lo=2000, hi=9000) * dec(t, 0.004))
    return norm(x)


def d_tom(rng, f=None):
    f = f or rng.uniform(85, 120)
    return d_kick(rng, f0=f * 1.7, f1=f, tau=0.28, click=0.15, drive=1.2, length=0.6)


def d_crash(rng, length=2.4):
    n = secs(length)
    t = tax(n)
    m = sum(np.sign(np.sin(2 * np.pi * f * t + rng.uniform(0, 6))) for f in (433, 587, 731, 919, 1201, 1543))
    x = fft_filter(rng.standard_normal(n) + m * 0.2, lo=3500, hi=15000) * dec(t, 0.75)
    return norm(x) * gate(n, length - 0.2, 0.2, 0.001)


def d_riser(rng, length):
    n = secs(length)
    t = tax(n)
    nz = rng.standard_normal(n)
    x = np.zeros(n)
    centers = (400, 900, 2000, 4200, 8000)
    for i, c in enumerate(centers):
        band = fft_filter(nz, lo=c * 0.7, hi=c * 1.5)
        w = np.clip(1.0 - np.abs(t / length * (len(centers) - 1) - i) / 1.2, 0.0, 1.0)
        x += band * w
    return norm(x) * (t / length) ** 2


def vinyl(rng, n):
    imp = np.zeros(n)
    k = int(n / SR * 9)
    idx = rng.integers(0, n, k)
    imp[idx] = rng.uniform(-1, 1, k) * rng.uniform(0.2, 1.0, k) ** 3
    crack = fft_filter(imp, lo=900, hi=7000)
    hiss = fft_filter(rng.standard_normal(n), lo=3000, hi=9000) * 0.03
    return norm(crack) * 0.7 + hiss


# ---------------------------------------------------------------------------
# 악기 (rng, midi, dur, vel) → 모노 배열
# ---------------------------------------------------------------------------
def i_epiano(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.35
    n = secs(dur + rel)
    t = tax(n)
    I = 1.6 * dec(t, 0.25) * vel + 0.3
    x = np.sin(2 * np.pi * f * t + I * np.sin(2 * np.pi * f * t)) * dec(t, 1.2 + 200.0 / f)
    x += 0.2 * np.sin(2 * np.pi * f * 14 * t) * dec(t, 0.012) * vel
    x *= 1.0 + 0.12 * np.sin(2 * np.pi * 4.8 * t)
    return norm(x) * gate(n, dur, rel) * vel


def i_piano(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.4
    n = secs(dur + rel)
    t = tax(n)
    x = np.zeros(n)
    B = 0.0003
    base_tau = 2.4 * (261.6 / f) ** 0.45
    for k in range(1, 13):
        fk = k * f * math.sqrt(1 + B * k * k)
        if fk > 15000:
            break
        amp = (1.0 / k ** 1.15) * (0.6 + 0.4 * vel)
        x += amp * np.sin(2 * np.pi * fk * t + rng.uniform(0, 6.28)) * dec(t, base_tau / (k ** 0.6))
    x += fft_filter(rng.standard_normal(n), lo=1500, hi=6000) * dec(t, 0.004) * 0.12 * vel
    return norm(x) * gate(n, dur, rel) * vel


def ks(rng, f, n, t60=1.5, bright=0.5):
    """Karplus-Strong 현 뜯는 소리 (블록 단위로 계산)."""
    N = max(2, int(round(SR / f - 0.5)))
    decay = 0.001 ** (1.0 / max(1.0, f * t60))
    y = np.zeros(n + N + 1)
    burst = rng.uniform(-1, 1, N + 1)
    k = max(1, int(1 + (1 - bright) * 8))
    if k > 1:
        burst = np.convolve(burst, np.ones(k) / k, "same")
    y[:N + 1] = burst
    pos = N + 1
    L = len(y)
    while pos < L:
        mm = min(N, L - pos)
        y[pos:pos + mm] = decay * 0.5 * (y[pos - N:pos - N + mm] + y[pos - N - 1:pos - N - 1 + mm])
        pos += mm
    return y[N + 1:]


def i_ks(rng, m, dur, vel, t60=2.0, bright=0.6, hi=5500, rel=0.25, maxlen=3.0):
    f = mtof(m)
    n = secs(min(dur + rel, maxlen))
    x = ks(rng, f, n, t60=t60, bright=min(1.0, bright * (0.7 + 0.4 * vel)))
    x = fft_filter(x, lo=70, hi=hi)
    return norm(x) * gate(n, dur, rel, 0.001) * vel


def i_marimba(rng, m, dur, vel):
    f = mtof(m)
    n = secs(min(1.4, dur + 0.7))
    t = tax(n)
    x = (np.sin(2 * np.pi * f * t) * dec(t, 0.45 * (440.0 / f) ** 0.3)
         + 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * dec(t, 0.06)
         + 0.12 * np.sin(2 * np.pi * f * 9.2 * t) * dec(t, 0.02))
    x += fft_filter(rng.standard_normal(n), lo=1000, hi=5000) * dec(t, 0.003) * 0.2
    return norm(x) * vel


def _partials(f, t, spec, rng):
    x = np.zeros(len(t))
    for ratio, amp, tau in spec:
        fk = f * ratio
        if fk > 16000:
            continue
        x += amp * np.sin(2 * np.pi * fk * t + rng.uniform(0, 6.28)) * dec(t, tau)
    return x


def i_glock(rng, m, dur, vel):
    f = mtof(m)
    n = secs(1.6)
    t = tax(n)
    x = _partials(f, t, ((1, 1, 1.3), (2.76, 0.35, 0.4), (5.4, 0.15, 0.15), (8.93, 0.08, 0.08)), rng)
    return norm(x) * vel


def i_bell(rng, m, dur, vel):
    f = mtof(m)
    n = secs(2.8)
    t = tax(n)
    x = _partials(f, t, ((1, 1, 2.2), (2.0, 0.25, 1.2), (2.4, 0.2, 0.8), (4.1, 0.1, 0.35)), rng)
    return norm(x) * vel


def saw_stack(f, t, fc, voices, detune, rng):
    x = np.zeros(len(t))
    for v in range(voices):
        cents = 0.0 if voices == 1 else (-detune + 2.0 * detune * v / (voices - 1))
        fv = f * 2 ** (cents / 1200.0)
        ph = 2 * np.pi * fv * t + rng.uniform(0, 6.28)
        kmax = int(min(SR * 0.45 / fv, 2.2 * fc / fv + 1, 48))
        for k in range(1, max(2, kmax + 1)):
            w = (1.0 / k) / math.sqrt(1.0 + (k * fv / fc) ** 4)
            x += w * np.sin(k * ph)
    return x / voices


def i_pad(rng, m, dur, vel, fc=1600, att=0.4, rel=0.9, voices=3, detune=9, trem=0.0):
    f = mtof(m)
    n = secs(dur + rel)
    t = tax(n)
    x = saw_stack(f, t, fc, voices, detune, rng)
    if trem:
        x *= 1.0 + trem * np.sin(2 * np.pi * 5.0 * t)
    return x * gate(n, dur, rel, att) * vel


def i_organ(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.06
    n = secs(dur + rel)
    t = tax(n)
    x = _partials(f, t, ((1, 0.8, 99), (2, 0.6, 99), (3, 0.4, 99), (4, 0.3, 99), (6, 0.2, 99), (8, 0.12, 99)), rng)
    x *= 1.0 + 0.08 * np.sin(2 * np.pi * 6.2 * t)
    return norm(x) * gate(n, dur, rel, 0.005) * vel


def i_pluck_syn(rng, m, dur, vel, bright=1.0):
    f = mtof(m)
    rel = 0.15
    n = secs(min(dur + rel, 1.6))
    t = tax(n)
    x = np.zeros(n)
    kmax = int(min(40, 12000 / f))
    for k in range(1, max(2, kmax + 1)):
        x += (1.0 / k) * np.sin(2 * np.pi * k * f * t + rng.uniform(0, 6.28)) * np.exp(-t * (3 + k * f / (1500.0 * bright) * 8))
    return norm(x) * gate(n, dur, rel, 0.002) * vel


def i_square(rng, m, dur, vel, fc=3500):
    f = mtof(m)
    rel = 0.08
    n = secs(dur + rel)
    t = tax(n)
    ph = vib_phase(f, t)
    x = np.zeros(n)
    kmax = int(min(25, SR * 0.45 / f))
    for k in range(1, kmax + 1, 2):
        x += (1.0 / k) / math.sqrt(1 + (k * f / fc) ** 4) * np.sin(k * ph)
    return norm(x) * gate(n, dur, rel, 0.01) * vel


def i_whistle(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.08
    n = secs(dur + rel)
    t = tax(n)
    ph = vib_phase(f, t, 0.006, 5.8, 0.1)
    x = np.sin(ph) + 0.08 * np.sin(2 * ph)
    x += fft_filter(rng.standard_normal(n), lo=f * 1.5, hi=f * 4) * 0.05
    return norm(x) * gate(n, dur, rel, 0.03) * vel


def i_flute(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.1
    n = secs(dur + rel)
    t = tax(n)
    ph = vib_phase(f, t, 0.005, 5.0, 0.2)
    x = np.sin(ph) + 0.25 * np.sin(2 * ph) + 0.1 * np.sin(3 * ph)
    x += fft_filter(rng.standard_normal(n), lo=f * 1.2, hi=f * 5) * 0.09
    return norm(x) * gate(n, dur, rel, 0.04) * vel


def i_sub(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.05
    n = secs(dur + rel)
    t = tax(n)
    x = np.sin(2 * np.pi * f * t) + 0.18 * np.sin(4 * np.pi * f * t)
    return np.tanh(x * 1.3) / np.tanh(1.3) * gate(n, dur, rel, 0.004) * vel


def i_808(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.06
    n = secs(dur + rel)
    t = tax(n)
    fr = f * (1.0 + 0.5 * np.exp(-t / 0.025))
    x = np.sin(2 * np.pi * np.cumsum(fr) / SR) * dec(t, 1.1)
    x = np.tanh(x * 2.2) / np.tanh(2.2)
    return x * gate(n, dur, rel, 0.001) * vel


def i_sawbass(rng, m, dur, vel, fc=800):
    f = mtof(m)
    rel = 0.05
    n = secs(dur + rel)
    t = tax(n)
    x = saw_stack(f, t, fc, 2, 6, rng) * 1.4 + 0.6 * np.sin(2 * np.pi * f * t)
    return norm(x) * gate(n, dur, rel, 0.004) * vel


def i_reese(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.08
    n = secs(dur + rel)
    t = tax(n)
    x = saw_stack(f, t, 520, 2, 24, rng) * 1.5 + 0.7 * np.sin(2 * np.pi * f * t)
    return norm(x) * gate(n, dur, rel, 0.01) * vel


def i_upright(rng, m, dur, vel):
    f = mtof(m)
    n = secs(min(dur + 0.2, 2.5))
    t = tax(n)
    x = ks(rng, f, n, t60=1.3, bright=0.3)
    x = fft_filter(x, lo=35, hi=1400) + 0.5 * np.sin(2 * np.pi * f * t) * dec(t, 0.6)
    return norm(x) * gate(n, dur, 0.2, 0.002) * vel


def i_pluckbass(rng, m, dur, vel):
    f = mtof(m)
    rel = 0.06
    n = secs(min(dur + rel, 1.5))
    t = tax(n)
    x = np.zeros(n)
    for k in range(1, 14):
        x += (1.0 / k) * np.sin(2 * np.pi * k * f * t) * np.exp(-t * (4 + k * 3.5))
    x += 0.7 * np.sin(2 * np.pi * f * t)
    return norm(x) * gate(n, dur, rel, 0.002) * vel


INST = {
    "epiano": i_epiano,
    "piano": i_piano,
    "guitar": partial(i_ks, t60=2.2, bright=0.6, hi=5500, rel=0.25),
    "uke": partial(i_ks, t60=1.0, bright=0.75, hi=7000, rel=0.15),
    "pizz": partial(i_ks, t60=0.45, bright=0.45, hi=3500, rel=0.08, maxlen=0.8),
    "muted": partial(i_ks, t60=0.12, bright=0.85, hi=4500, rel=0.03, maxlen=0.4),
    "marimba": i_marimba,
    "glock": i_glock,
    "bell": i_bell,
    "pad": partial(i_pad, fc=1600, att=0.4, rel=0.9, voices=3, detune=9),
    "pad_dark": partial(i_pad, fc=850, att=0.6, rel=1.0, voices=3, detune=11),
    "pad_air": partial(i_pad, fc=1200, att=1.2, rel=1.6, voices=3, detune=12),
    "strings": partial(i_pad, fc=2600, att=0.25, rel=0.6, voices=3, detune=6, trem=0.04),
    "supersaw": partial(i_pad, fc=5200, att=0.008, rel=0.12, voices=5, detune=16),
    "organ": i_organ,
    "pluck": i_pluck_syn,
    "pluck_dark": partial(i_pluck_syn, bright=0.45),
    "square": partial(i_square, fc=3500),
    "square_soft": partial(i_square, fc=1400),
    "whistle": i_whistle,
    "flute": i_flute,
    "sub": i_sub,
    "808": i_808,
    "sawbass": i_sawbass,
    "reese": i_reese,
    "upright": i_upright,
    "pluckbass": i_pluckbass,
}


# ---------------------------------------------------------------------------
# 화성
# ---------------------------------------------------------------------------
QUAL = {
    "maj": [0, 4, 7], "min": [0, 3, 7], "maj7": [0, 4, 7, 11], "min7": [0, 3, 7, 10],
    "dom7": [0, 4, 7, 10], "maj9": [0, 4, 7, 11, 14], "min9": [0, 3, 7, 10, 14],
    "sus2": [0, 2, 7], "sus4": [0, 5, 7], "add9": [0, 4, 7, 14],
}
JAZZY = {"maj": "maj7", "min": "min7", "add9": "maj9"}
PROGS = {
    "pop1": ("maj", [(0, "maj"), (7, "maj"), (9, "min"), (5, "maj")]),
    "pop2": ("maj", [(9, "min"), (5, "maj"), (0, "maj"), (7, "maj")]),
    "pop3": ("maj", [(0, "maj"), (9, "min"), (5, "maj"), (7, "maj")]),
    "royal": ("maj", [(5, "maj7"), (7, "dom7"), (4, "min7"), (9, "min7")]),
    "jazz251": ("maj", [(2, "min7"), (7, "dom7"), (0, "maj7"), (9, "min7")]),
    "lofi1": ("maj", [(5, "maj7"), (4, "min7"), (2, "min7"), (0, "maj7")]),
    "lofi2": ("min", [(0, "min9"), (5, "min7"), (10, "dom7"), (3, "maj7")]),
    "bright": ("maj", [(0, "maj"), (4, "min"), (5, "maj"), (7, "maj")]),
    "axis_sus": ("maj", [(0, "add9"), (7, "sus4"), (9, "min7"), (5, "maj7")]),
    "min1": ("min", [(0, "min"), (8, "maj"), (3, "maj"), (10, "maj")]),
    "min2": ("min", [(0, "min"), (10, "maj"), (8, "maj"), (7, "maj")]),
    "min3": ("min", [(0, "min"), (8, "maj"), (5, "min"), (7, "min")]),
    "dark": ("min", [(0, "min"), (0, "min"), (8, "maj"), (7, "maj")]),
    "epic": ("min", [(0, "min"), (8, "maj"), (10, "maj"), (0, "min")]),
    "dorian": ("min", [(0, "min7"), (5, "dom7"), (0, "min7"), (5, "dom7")]),
    "funk": ("min", [(0, "min7"), (0, "min7"), (5, "dom7"), (5, "dom7")]),
    "house": ("min", [(0, "min9"), (8, "maj7"), (3, "maj7"), (10, "add9")]),
    "cute": ("maj", [(0, "maj"), (5, "maj"), (7, "maj"), (0, "maj")]),
    "cute2": ("maj", [(0, "maj"), (9, "min"), (2, "min"), (7, "dom7")]),
}
SCALES = {"maj": [0, 2, 4, 5, 7, 9, 11], "min": [0, 2, 3, 5, 7, 8, 10],
          "majp": [0, 2, 4, 7, 9], "minp": [0, 3, 5, 7, 10]}


def fold(n, lo, hi):
    while n < lo:
        n += 12
    while n > hi:
        n -= 12
    return n


def voicing(root, qual, center):
    out = sorted(set(fold(root + iv, center - 7, center + 8) for iv in QUAL[qual]))
    return out


def deg_to_midi(tonic, scale, deg):
    o, i = divmod(deg, len(scale))
    return tonic + 12 * o + scale[i]


def nearest_deg(scale, pc):
    best, bd = 0, 99
    for i, s in enumerate(scale):
        d = min((pc - s) % 12, (s - pc) % 12)
        if d < bd:
            best, bd = i, d
    return best


# ---------------------------------------------------------------------------
# 장르 정의 (16장르 × 7곡)
#   패턴 문자열: 16칸 = 한 마디(16분음표). x=강하게 o=약하게 .=쉼
# ---------------------------------------------------------------------------
GENRES = {
    "lofi": dict(
        label="로파이 칠", desc="느긋한 로파이 비트", energy=2,
        moods=["잔잔", "감성", "힙"], tags=["공부", "브이로그", "일상", "정보", "카페", "밤", "리뷰"],
        bpm=(72, 86), swing=(0.56, 0.62), progs=["lofi1", "lofi2", "jazz251", "royal", "dorian"], jazz=True,
        kick=dict(tau=0.14, click=0.1, f0=110), snare=dict(tau=0.09, bright=5000, tone=180),
        drums=[dict(K="x.....x...x.....", S="....x.......x...", H="xoxoxoxoxoxoxoxo"),
               dict(K="x......xx.......", S="....x.......x...", H="xoxoxoxoxoxoxoxo", R=".......o......o.")],
        bass=dict(inst="sub", pattern="kick", center=40),
        chords=dict(inst=["epiano", "piano"], rhythm="x...............", center=62),
        lead=dict(insts=["epiano", "glock", "flute"], center=74, density=0.35),
        fx=["vinyl"], master_lp=6500, sat=1.3, reverb=(1.6, 0.2),
        names=["새벽 세 시 커피", "비 오는 창가", "느린 일요일", "레코드 가게", "골목 카페", "책상 위 스탠드", "밤 산책"]),
    "jazzhop": dict(
        label="재즈 칠합", desc="그루브 있는 재즈 힙합", energy=3,
        moods=["힙", "감성", "여유"], tags=["카페", "요리", "리뷰", "패션", "브이로그", "인터뷰"],
        bpm=(84, 96), swing=(0.55, 0.6), progs=["jazz251", "royal", "lofi1", "dorian"], jazz=True,
        kick=dict(tau=0.16, click=0.2), snare=dict(tau=0.1, bright=6500),
        drums=[dict(K="x.....x.x.......", S="....x.......x...", H="x.xox.xox.xox.xo", R=".......o......o."),
               dict(K="x..x......x.....", S="....x.......x..o", H="xoxoxoxoxoxoxoxo")],
        bass=dict(inst="upright", pattern="x.....x.x.....x.", center=40),
        chords=dict(inst=["epiano"], rhythm="x.....x.......x.", center=62),
        lead=dict(insts=["epiano", "flute", "square_soft"], center=74, density=0.45),
        fx=["vinyl"], master_lp=8000, sat=1.2, reverb=(1.4, 0.16),
        names=["재즈 바 창가", "브런치 타임", "오후 네 시", "그루브 노트", "바닐라 라떼", "주말 레시피", "도시 산책"]),
    "trap": dict(
        label="트랩 텐션", desc="묵직한 808 트랩", energy=4,
        moods=["텐션", "강렬", "힙"], tags=["스포츠", "자동차", "반전", "패션", "게임", "동기부여", "운동"],
        bpm=(136, 150), progs=["dark", "min1", "min2", "epic"], lead_scale="minp",
        kick=dict(tau=0.2, click=0.35), snare=dict(tau=0.13, bright=9000),
        drums=[dict(K="x.......x.x.....", S="........x.......", CL="........x.......", H="x.x.x.x.x.x.x.x."),
               dict(K="x..x....x.....x.", S="........x.......", CL="........x.......", H="x.x.x.x.x.x.x.x.")],
        roll=True,
        bass=dict(inst="808", pattern="kick", center=38),
        chords=dict(inst=["pad_dark"], rhythm="x...............", center=58),
        lead=dict(insts=["bell", "pluck_dark", "bell"], center=72, density=0.45),
        fx=["crash", "riser"], sat=1.4, reverb=(1.8, 0.15),
        names=["미드나잇 드라이브", "네온 거리", "언더그라운드", "블랙 스니커즈", "하이 텐션", "다크 모드", "보스 등장"]),
    "house": dict(
        label="하우스 그루브", desc="세련된 포온더플로어", energy=4,
        moods=["신나는", "세련된", "그루브"], tags=["뷰티", "패션", "쇼핑", "언박싱", "파티", "여행", "댄스"],
        bpm=(120, 126), progs=["house", "pop2", "dorian", "royal"],
        kick=dict(tau=0.2, click=0.3), snare=dict(),
        drums=[dict(K="x...x...x...x...", CL="....x.......x...", OH="..x...x...x...x.", SH="oxoxoxoxoxoxoxox"),
               dict(K="x...x...x...x...", CL="....x.......x...", OH="..x...x...x...x.", H="x.x.x.x.x.x.x.x.")],
        bass=dict(inst="sawbass", pattern="..x...x...x...x.", center=40),
        chords=dict(inst=["piano", "organ"], rhythm="x..x..x...x..x..", stab=2, center=62),
        pad=dict(inst="strings", center=64),
        lead=dict(insts=["pluck", "organ"], center=76, density=0.4),
        fx=["crash", "riser"], sidechain=0.5, sat=1.2, reverb=(1.5, 0.15),
        names=["루프탑 파티", "쇼윈도", "선셋 클럽", "데일리 룩", "시티 나이트", "핑크 칵테일", "바이브 체크"]),
    "futurebass": dict(
        label="퓨처베이스 업", desc="청량한 신스 코드", energy=5,
        moods=["청량", "신나는", "희망"], tags=["하이라이트", "여행", "여름", "브이로그", "언박싱", "뷰티", "운동"],
        bpm=(140, 152), progs=["axis_sus", "pop2", "royal", "pop1"],
        kick=dict(tau=0.2, click=0.3), snare=dict(tau=0.14),
        drums=[dict(K="x.........x.....", S="........x.......", CL="........x.......", H="x.x.x.x.x.x.x.x."),
               dict(K="x.......x.x.....", S="........x.......", CL="........x.......", H="..x...x...x...x.")],
        roll=True,
        bass=dict(inst="sub", pattern="chords", center=38),
        chords=dict(inst=["supersaw"], rhythm="x..x..x...x.x...", center=62),
        lead=dict(insts=["square", "pluck"], center=79, density=0.5),
        fx=["crash", "riser"], sidechain=0.6, sat=1.25, reverb=(1.6, 0.18),
        names=["구름 위로", "여름 하늘", "블루 소다", "반짝이는 순간", "첫 비행", "하이라이트 릴", "레몬 에이드"]),
    "acoustic": dict(
        label="어쿠스틱 브이로그", desc="기타 스트럼 브이로그", energy=3,
        moods=["따뜻", "감성", "밝은"], tags=["브이로그", "일상", "여행", "요리", "후기", "가족", "캠핑"],
        bpm=(88, 108), progs=["pop1", "pop3", "bright", "axis_sus"], lead_scale="majp",
        kick=dict(tau=0.15, click=0.15), snare=dict(),
        drums=[dict(K="x.......x.x.....", CL="....x.......x...", SH="oxoxoxoxoxoxoxox"),
               dict(K="x.....x...x.....", R="....x.......x...", SH="oxoxoxoxoxoxoxox")],
        bass=dict(inst="upright", pattern="x.......x...x...", center=40),
        strum=dict(inst=["guitar", "uke"], pattern=["D.D.UDU.D.D.UDU.", "D..UD.UDD..UD.U.", "D.DUD.DUD.DUD.DU"], center=57),
        lead=dict(insts=["glock", "whistle"], center=79, density=0.35),
        fx=[], sat=1.1, reverb=(1.3, 0.14),
        names=["햇살 드는 오후", "피크닉", "시골 기차", "소풍 가는 길", "작은 정원", "캠핑 노트", "따뜻한 아침"]),
    "piano": dict(
        label="감성 피아노", desc="잔잔한 피아노와 스트링", energy=1, calm=True,
        moods=["감동", "잔잔", "감성"], tags=["감동", "사연", "비포애프터", "회고", "가족", "졸업", "반려동물"],
        bpm=(66, 80), progs=["pop2", "pop1", "royal", "min1"],
        kick=dict(tau=0.16, click=0.05), snare=dict(),
        drums=[dict(K="x.......x.......", R="........x.......")],
        bass=dict(inst="sub", pattern="x.......x.......", center=38),
        arp=dict(inst="piano", rate=2, pattern="broken", center=60),
        pad=dict(inst="strings", center=62),
        lead=dict(insts=["piano"], center=76, density=0.35),
        fx=[], sat=1.05, reverb=(2.4, 0.28),
        names=["편지", "다시 봄", "오래된 사진", "기억의 조각", "너에게", "새벽 빛", "고마운 사람"]),
    "news": dict(
        label="뉴스·정보 비트", desc="깔끔한 정보 전달 비트", energy=3,
        moods=["정보", "깔끔", "집중"], tags=["정보", "뉴스", "분석", "이슈", "경제", "비교", "테크", "꿀팁"],
        bpm=(100, 114), progs=["pop1", "bright", "min3", "axis_sus"],
        kick=dict(tau=0.16, click=0.25), snare=dict(tau=0.1),
        drums=[dict(K="x.....x...x.....", CL="....x.......x...", H="xoxoxoxoxoxoxoxo", R="..x.....x.....x."),
               dict(K="x.......x.x.....", S="....x.......x...", H="xoxoxoxoxoxoxoxo")],
        bass=dict(inst="sub", pattern="x.....x...x.....", center=40),
        pad=dict(inst="pad", center=62),
        arp=dict(inst="pluck", rate=1, pattern="updown", center=72),
        lead=dict(insts=["bell", "glock"], center=79, density=0.3),
        fx=["crash", "riser"], sidechain=0.25, sat=1.15, reverb=(1.4, 0.16),
        names=["오늘의 브리핑", "데이터 포인트", "핵심 정리", "팩트 체크", "마켓 오픈", "인사이트", "체크리스트"]),
    "funk": dict(
        label="펑키 디스코", desc="통통 튀는 펑크·디스코", energy=4,
        moods=["신나는", "그루브", "펑키"], tags=["먹방", "댄스", "쇼핑", "파티", "웃긴", "패션", "요리"],
        bpm=(108, 120), progs=["funk", "dorian", "house", "pop2"],
        kick=dict(tau=0.18, click=0.25), snare=dict(tau=0.11),
        drums=[dict(K="x...x...x...x...", S="....x..o.o..x...", H="xoxoxoxoxoxoxoxo", OH="..x...x...x...x."),
               dict(K="x...x...x...x...", CL="....x.......x...", SH="oxoxoxoxoxoxoxox", OH="..x...x...x...x.")],
        bass=dict(inst="pluckbass", pattern="x..x.xx.x..x.x..", center=40, oct=True),
        chords=dict(inst=["muted"], rhythm="..x...x...x...x.", stab=1, center=64),
        pad=dict(inst="strings", center=66),
        lead=dict(insts=["square", "organ"], center=76, density=0.45),
        fx=["crash"], sat=1.2, reverb=(1.2, 0.14),
        names=["디스코 볼", "먹방 타임", "그루브 키친", "토요일 밤", "레트로 롤러장", "펑키 스텝", "미러볼"]),
    "synthwave": dict(
        label="레트로 신스웨이브", desc="80년대 네온 신스", energy=4,
        moods=["레트로", "몽환", "도시"], tags=["게임", "테크", "자동차", "레트로", "야경", "언박싱"],
        bpm=(96, 112), progs=["min1", "epic", "min3", "pop2"],
        kick=dict(tau=0.18, click=0.25), snare=dict(tau=0.16, bright=7000),
        drums=[dict(K="x.......x.......", S="....x.......x...", H="x.x.x.x.x.x.x.x."),
               dict(K="x...x...x...x...", S="....x.......x...", H="..x...x...x...x.")],
        bass=dict(inst="sawbass", pattern="x.x.x.x.x.x.x.x.", center=40),
        pad=dict(inst="pad", center=62),
        arp=dict(inst="pluck", rate=1, pattern="up", center=64),
        lead=dict(insts=["square", "square_soft"], center=76, density=0.45),
        fx=["crash", "riser"], sidechain=0.3, sat=1.2, reverb=(2.0, 0.25),
        names=["1987 네온", "레이저 그리드", "아케이드", "크롬 하트", "고속도로 노을", "VHS 메모리", "신스 시티"]),
    "cinematic": dict(
        label="시네마틱 긴장감", desc="두근두근 긴장감", energy=3,
        moods=["긴장감", "미스터리", "웅장"], tags=["미스터리", "반전", "공포", "실험", "리뷰", "챌린지", "스포츠"],
        bpm=(84, 100), progs=["dark", "epic", "min2"],
        kick=dict(tau=0.3, click=0.1, f0=90, f1=40), snare=dict(),
        drums=[dict(T="x..x..x.x.......", R="x.x.x.x.x.x.x.x."),
               dict(K="x.......x.......", T="......x.x..x..x.", R="x.x.x.x.x.x.x.x.")],
        bass=dict(inst="sawbass", pattern="xxxxxxxxxxxxxxxx", center=40, oct=True, short=True),
        pad=dict(inst="strings", center=60),
        lead=dict(insts=["bell"], center=72, density=0.22),
        fx=["riser", "crash"], sat=1.2, reverb=(2.6, 0.26),
        names=["카운트다운", "숨겨진 단서", "마지막 1분", "그림자 추적", "결정적 순간", "진실의 방", "폭풍 전야"]),
    "cute": dict(
        label="귀여운 예능", desc="통통 튀는 예능 BGM", energy=3,
        moods=["귀여운", "유쾌", "밝은"], tags=["웃긴", "반려동물", "아이", "예능", "요리", "먹방", "일상"],
        bpm=(104, 124), progs=["cute", "cute2", "pop3", "bright"], lead_scale="majp",
        kick=dict(tau=0.12, click=0.15), snare=dict(),
        drums=[dict(K="x.......x.......", CL="....x.......x...", R="..x...x...x.x..."),
               dict(K="x...x...x...x...", R="..x...x...x...x.", SH="oxoxoxoxoxoxoxox")],
        bass=dict(inst="pluckbass", pattern="x...x.x.x...x.x.", center=40, oct=True),
        chords=dict(inst=["pizz"], rhythm="x...x...x...x...", stab=1, center=62),
        arp=dict(inst="marimba", rate=2, pattern="updown", center=72),
        lead=dict(insts=["glock", "whistle", "marimba"], center=79, density=0.5),
        fx=[], sat=1.1, reverb=(1.1, 0.12),
        names=["말랑 젤리", "강아지 산책", "장난꾸러기", "통통 마시멜로", "고양이 낮잠", "깜짝 상자", "폴짝폴짝"]),
    "ambient": dict(
        label="잔잔 앰비언트", desc="공간감 있는 힐링 사운드", energy=1, calm=True,
        moods=["힐링", "몽환", "잔잔"], tags=["ASMR", "힐링", "자연", "명상", "수면", "여행", "풍경"],
        bpm=(60, 72), progs=["axis_sus", "lofi1", "royal", "min1"],
        kick=dict(), snare=dict(), drums=[],
        bass=dict(inst="sub", pattern="x...............", center=36),
        pad=dict(inst="pad_air", center=60),
        lead=dict(insts=["bell", "glock"], center=79, density=0.2),
        fx=[], sat=1.0, reverb=(3.2, 0.4),
        names=["숲속 아침", "물결", "구름 산책", "별 헤는 밤", "바람의 노래", "고요한 호수", "눈 내리는 마을"]),
    "boombap": dict(
        label="붐뱁 힙합", desc="올드스쿨 힙합 비트", energy=3,
        moods=["힙", "동기부여", "스트릿"], tags=["동기부여", "인터뷰", "스트릿", "패션", "농구", "자기계발", "성공"],
        bpm=(86, 94), swing=(0.54, 0.58), progs=["min1", "dorian", "lofi2", "jazz251"],
        kick=dict(tau=0.2, click=0.35), snare=dict(tau=0.13, bright=7000),
        drums=[dict(K="x.......x.x.....", S="....x.......x...", H="x.x.x.x.x.x.x.x."),
               dict(K="x..x......x.....", S="....x.......x...", H="x.x.x.x.x.x.x.x.")],
        bass=dict(inst="sub", pattern="kick", center=40),
        chords=dict(inst=["piano"], rhythm="x.....x...x.....", stab=3, center=60),
        lead=dict(insts=["flute", "epiano"], center=74, density=0.3),
        fx=["vinyl"], master_lp=9000, sat=1.3, reverb=(1.2, 0.12),
        names=["브루클린 계단", "올드 스쿨", "마이크 체크", "콘크리트 정글", "언더독", "90s 테이프", "새벽 연습실"]),
    "dnb": dict(
        label="스포츠 하이퍼", desc="질주하는 드럼앤베이스", energy=5,
        moods=["폭발", "속도", "텐션"], tags=["운동", "스포츠", "익스트림", "레이싱", "게임", "하이라이트", "동기부여"],
        bpm=(168, 174), progs=["min1", "epic", "min3"],
        kick=dict(tau=0.15, click=0.35), snare=dict(tau=0.12, bright=9000),
        drums=[dict(K="x.........x.....", S="....x..o....x..o", H="x.x.x.x.x.x.x.x."),
               dict(K="x.........xx....", S="....x.......x...", H="xoxoxoxoxoxoxoxo")],
        bass=dict(inst="reese", pattern="x.........x.....", center=38),
        pad=dict(inst="pad", center=62),
        lead=dict(insts=["square", "pluck"], center=76, density=0.35),
        fx=["crash", "riser"], sidechain=0.3, sat=1.3, reverb=(1.5, 0.15),
        names=["풀 스로틀", "스프린트", "레드 존", "에너지 드링크", "하이퍼 모드", "파이널 라운드", "질주 본능"]),
    "latin": dict(
        label="라틴 댄스", desc="여름 느낌 레게톤", energy=4,
        moods=["여름", "신나는", "이국적"], tags=["여행", "여름", "댄스", "휴가", "바다", "먹방", "파티"],
        bpm=(90, 100), progs=["min1", "min2", "pop2", "dorian"],
        kick=dict(tau=0.18, click=0.25), snare=dict(tau=0.08),
        drums=[dict(K="x...x...x...x...", S="...x..x....x..x.", H="x.x.x.x.x.x.x.x."),
               dict(K="x...x...x...x...", S="...x..x....x..x.", SH="oxoxoxoxoxoxoxox")],
        bass=dict(inst="sub", pattern="kick", center=40),
        chords=dict(inst=["pluck", "uke"], rhythm="x..x..x...x..x..", stab=2, center=62),
        lead=dict(insts=["flute", "pluck"], center=76, density=0.45),
        fx=["crash"], sidechain=0.2, sat=1.2, reverb=(1.3, 0.15),
        names=["칸쿤 선셋", "트로피컬 바", "여름 휴가", "코코넛 비치", "라틴 스텝", "망고 스무디", "파라다이스"]),
}

# 섹션별 (드럼, 베이스, 코드, 패드, 아르페지오, 멜로디)
LV = {
    "intro": (0, 0, 1, 1, 1, 0),
    "A": (2, 1, 1, 1, 0, 0),
    "B": (2, 1, 1, 1, 1, 1),
    "brk": (1, 0, 1, 1, 1, 0),
    "C": (2, 1, 1, 1, 1, 1),
    "out": (1, 1, 1, 1, 0, 0),
}
LV_CALM = {
    "intro": (0, 0, 1, 1, 1, 0),
    "A": (0, 1, 1, 1, 1, 0),
    "B": (1, 1, 1, 1, 1, 1),
    "brk": (0, 0, 1, 1, 0, 1),
    "C": (2, 1, 1, 1, 1, 1),
    "out": (0, 1, 1, 1, 0, 0),
}
DGAIN = {"K": 0.85, "S": 0.72, "CL": 0.62, "H": 0.26, "OH": 0.22, "SH": 0.2, "R": 0.32, "T": 0.6}
DPAN = {"K": 0.0, "S": 0.0, "CL": 0.05, "H": 0.22, "OH": -0.18, "SH": -0.35, "R": 0.28, "T": -0.1}
BUSGAIN = {"drums": 0.85, "bass": 0.48, "chords": 0.85, "pad": 0.42, "arp": 0.45, "lead": 0.52, "fx": 0.22}
SEND = {"drums": 0.06, "bass": 0.0, "chords": 0.3, "pad": 0.45, "arp": 0.35, "lead": 0.32, "fx": 0.35}


def plan(bars):
    if bars <= 20:
        seq = ["intro"] * 2 + ["A"] * 4 + ["B"] * 4 + ["brk"] * 2 + ["C"] * 4 + ["B"] * 4 + ["C"] * 4
    else:
        seq = ["intro"] * 4 + ["A"] * 8 + ["B"] * 8 + ["brk"] * 4 + ["C"] * 8 + ["B"] * 8 + ["C"] * 8
    lab = seq[:bars]
    lab[-2:] = ["out", "out"]
    return lab


def grid_hits(s):
    return [(i, 1.0 if c in "xDU" else 0.55, c) for i, c in enumerate(s) if c in "xoDU"]


def make_motif(rng, density):
    steps = []
    for p in range(0, 32, 2):
        w = 0.95 if p % 8 == 0 else 0.6 if p % 4 == 0 else 0.4
        if p == 0 or (p < 28 and rng.random() < w * density * 1.25):
            steps.append(p)
    if density > 0.45:
        extra = [p + 1 for p in steps if p % 4 == 2 and rng.random() < 0.3]
        steps = sorted(set(steps + extra))
    notes = []
    deg = int(rng.choice([0, 2, 4]))
    for i, p in enumerate(steps):
        nxt = steps[i + 1] if i + 1 < len(steps) else 32
        ln = min(nxt - p, 8)
        if i:
            deg = int(np.clip(deg + rng.choice([-2, -1, -1, 0, 1, 1, 2, -3, 3]), -2, 7))
        notes.append((p, ln, deg))
    return notes


def vary(rng, motif):
    out = list(motif)
    for k in range(max(1, len(out) - 2), len(out)):
        p, ln, d = out[k]
        out[k] = (p, ln, int(np.clip(d + rng.choice([-2, -1, 1, 2]), -2, 7)))
    return out


# ---------------------------------------------------------------------------
# 곡 만들기
# ---------------------------------------------------------------------------
def render_track(gk, idx, seed):
    g = GENRES[gk]
    rng = np.random.default_rng(seed)
    bpm = int(round(rng.uniform(*g["bpm"])))
    step = 60.0 / bpm / 4.0
    bar = step * 16
    prog_key = g["progs"][idx % len(g["progs"])]
    mode, prog = PROGS[prog_key]
    tonic = 55 + int(rng.integers(0, 8))
    swing = rng.uniform(*g["swing"]) if g.get("swing") else 0.5
    bars = max(16, int(round(TARGET_SEC / bar / 4.0)) * 4)
    N = secs(bars * bar)
    labels = plan(bars)
    lv = LV_CALM if g.get("calm") else LV
    buses = {k: np.zeros((2, N)) for k in BUSGAIN}
    cache = {}

    def note(inst, m, dur, vel):
        key = (inst, m, round(dur, 2), round(vel * 20) / 20.0)
        if key not in cache:
            cache[key] = INST[inst](rng, m, dur, max(0.05, key[3]))
        return cache[key]

    def tstep(b, s, human=0.004):
        t = b * bar + s * step
        if s % 2 == 1:
            t += (swing - 0.5) * 2 * step
        return t + rng.normal(0, human)

    # 섹션 경계
    starts = [b for b in range(bars) if b == 0 or labels[b] != labels[b - 1]]
    sec_start = []
    cur = 0
    for b in range(bars):
        if b in starts:
            cur = b
        sec_start.append(cur)
    sec_end = set(b - 1 for b in starts if b > 0) | {bars - 1}

    # 드럼 키트
    dp = g["drums"][int(rng.integers(len(g["drums"])))] if g["drums"] else {}
    kit = {}
    if dp:
        kit = {"K": d_kick(rng, **g.get("kick", {})), "S": d_snare(rng, **g.get("snare", {})), "CL": d_clap(rng),
               "H": d_hat(rng), "OH": d_hat(rng, True), "SH": d_shaker(rng), "R": d_rim(rng), "T": d_tom(rng)}
    kick_times = []

    for b, lab in enumerate(labels):
        dl = lv[lab][0]
        if not dp or dl == 0:
            continue
        for inst, grid in dp.items():
            if dl == 1 and inst in ("K", "S", "CL", "T"):
                continue
            hits = grid_hits(grid)
            if b in sec_end and dl == 2 and inst in ("S", "CL", "T") and b < bars - 2 and (b % 4 == 3) and rng.random() < 0.7:
                hits = [h for h in hits if h[0] < 12] + [(12, 0.5, "x"), (13, 0.6, "x"), (14, 0.75, "x"), (15, 0.9, "x")]
            for s, v, _ in hits:
                t = tstep(b, s, 0.002 if inst == "K" else 0.005)
                vv = v * rng.uniform(0.88, 1.0)
                place(buses["drums"], kit[inst] * vv, t, DGAIN[inst], DPAN[inst] + (rng.uniform(-0.1, 0.1) if inst == "T" else 0))
                if inst == "K":
                    kick_times.append((b, s, t))
        if g.get("roll") and dl == 2 and "H" in dp:
            for beat in ([3] if rng.random() < 0.6 else [1, 3]):
                for k in range(1, 6):
                    t = tstep(b, beat * 4, 0) + k * step / 2.0 * (0.66 if rng.random() < 0.3 else 1.0)
                    place(buses["drums"], kit["H"] * (0.5 + 0.08 * k), t, DGAIN["H"], DPAN["H"])

    # 크래시·라이저
    for b in starts:
        lab = labels[b]
        if lab in ("A", "C") and "crash" in g["fx"] and lv[lab][0] == 2:
            place(buses["fx"], d_crash(rng), b * bar, 0.55, -0.2)
        if lab in ("A", "C") and "riser" in g["fx"] and b > 0:
            rl = min(bar, 4.0)
            place(buses["fx"], d_riser(rng, rl), b * bar - rl, 0.5, 0.15)

    # 화성
    def chord_at(b):
        off, q = prog[b % len(prog)]
        if g.get("jazz") and q in JAZZY:
            q = JAZZY[q]
        return off, q

    # 베이스
    bs = g["bass"]
    for b, lab in enumerate(labels):
        if not lv[lab][1]:
            continue
        off, q = chord_at(b)
        root = fold(tonic + off, bs["center"] - 6, bs["center"] + 5)
        pat = bs["pattern"]
        if pat == "kick":
            pat = dp.get("K", "x.......x.......") if dp else "x.......x......."
        elif pat == "chords":
            pat = (g.get("chords") or {}).get("rhythm", "x.......x.......")
        hits = grid_hits(pat)
        for j, (s, v, _) in enumerate(hits):
            nxt = hits[j + 1][0] if j + 1 < len(hits) else 16
            dur = (nxt - s) * step * (0.45 if bs.get("short") else 0.92)
            m = root + (12 if bs.get("oct") and j % 2 == 1 else 0)
            place(buses["bass"], note(bs["inst"], m, dur, v * 0.95), tstep(b, s, 0.002), 1.0, 0.0)

    # 코드 (컴핑)
    ch = g.get("chords")
    if ch:
        cinst = ch["inst"][idx % len(ch["inst"])]
        for b, lab in enumerate(labels):
            if not lv[lab][2]:
                continue
            off, q = chord_at(b)
            notes = voicing(tonic + off, q, ch["center"])
            hits = grid_hits(ch["rhythm"])
            for j, (s, v, _) in enumerate(hits):
                nxt = hits[j + 1][0] if j + 1 < len(hits) else 16
                dur = (ch["stab"] if ch.get("stab") else (nxt - s)) * step * 0.95
                for i, n in enumerate(notes):
                    pan = (i / max(1, len(notes) - 1) - 0.5) * 0.5
                    place(buses["chords"], note(cinst, n, dur, v * 0.85), tstep(b, s, 0.003) + i * 0.004,
                          1.0 / len(notes) ** 0.6, pan)

    # 기타 스트럼
    st = g.get("strum")
    if st:
        sinst = st["inst"][idx % len(st["inst"])]
        spat = st["pattern"][int(rng.integers(len(st["pattern"])))]
        for b, lab in enumerate(labels):
            if not lv[lab][2]:
                continue
            off, q = chord_at(b)
            notes = voicing(tonic + off, q, st["center"])
            notes = sorted(set([fold(tonic + off, st["center"] - 12, st["center"] - 1)] + notes + [notes[0] + 12]))
            hits = grid_hits(spat)
            for j, (s, v, c) in enumerate(hits):
                nxt = hits[j + 1][0] if j + 1 < len(hits) else 16
                dur = (nxt - s) * step + 0.05
                seq = notes[::-1][:4] if c == "U" else notes
                gap = 0.009 if c == "U" else 0.013
                for i, n in enumerate(seq):
                    place(buses["chords"], note(sinst, n, dur, (0.7 if c == "U" else 0.95) * v),
                          tstep(b, s, 0.004) + i * gap, 0.55 / len(notes) ** 0.5, (i / len(seq) - 0.5) * 0.4)

    # 패드
    pd = g.get("pad")
    if pd:
        for b, lab in enumerate(labels):
            if not lv[lab][3]:
                continue
            off, q = chord_at(b)
            for i, n in enumerate(voicing(tonic + off, q, pd["center"])):
                place(buses["pad"], note(pd["inst"], n, bar + 0.02, 0.8), b * bar, 0.5, (i % 2 - 0.5) * 0.6)

    # 아르페지오
    ap = g.get("arp")
    if ap:
        for b, lab in enumerate(labels):
            if not lv[lab][4]:
                continue
            off, q = chord_at(b)
            base = voicing(tonic + off, q, ap["center"])
            tones = base + [n + 12 for n in base]
            if ap["pattern"] == "updown":
                seq = tones + tones[-2:0:-1]
            elif ap["pattern"] == "broken":
                seq = [base[0] - 12, base[-1], base[1 % len(base)], base[-1]] if len(base) > 1 else base
                seq = [fold(tonic + off, ap["center"] - 14, ap["center"] - 3)] + seq[1:]
            else:
                seq = tones
            r = ap["rate"]
            for k, s in enumerate(range(0, 16, r)):
                n = seq[k % len(seq)]
                v = 0.85 if s % 4 == 0 else 0.65
                place(buses["arp"], note(ap["inst"], n, r * step * 0.9, v), tstep(b, s, 0.003), 1.0,
                      0.3 if k % 2 else -0.3)

    # 멜로디
    ld = g.get("lead")
    lead_inst = None
    if ld:
        lead_inst = ld["insts"][idx % len(ld["insts"])]
        scale = SCALES[g.get("lead_scale") or mode]
        motif_a = make_motif(rng, ld["density"])
        motif_a2 = vary(rng, motif_a)
        motif_b = make_motif(rng, ld["density"])
        ltonic = fold(tonic, ld["center"] - 12, ld["center"] - 1)
        for b, lab in enumerate(labels):
            if not lv[lab][5]:
                continue
            pb = (b - sec_start[b]) % 8
            motif = motif_b if pb in (4, 5) else (motif_a2 if pb in (2, 3) else motif_a)
            half = pb % 2
            off, q = chord_at(b)
            rd = nearest_deg(scale, off % 12)
            chord_pcs = set((tonic + off + iv) % 12 for iv in QUAL[q])
            for p, ln, d in motif:
                if p // 16 != half:
                    continue
                s = p % 16
                deg = rd + d
                m = deg_to_midi(ltonic, scale, deg)
                if s % 8 == 0 and m % 12 not in chord_pcs:
                    for dd in (1, -1, 2, -2):
                        mm = deg_to_midi(ltonic, scale, deg + dd)
                        if mm % 12 in chord_pcs:
                            m = mm
                            break
                m = fold(m, ld["center"] - 8, ld["center"] + 9)
                v = 0.9 if s % 4 == 0 else 0.72
                place(buses["lead"], note(lead_inst, m, ln * step * 0.92, v), tstep(b, s, 0.006), 1.0, 0.05)

    # 비닐
    if "vinyl" in g["fx"]:
        vn = vinyl(rng, N)
        buses["fx"][0] += vn * 0.18
        buses["fx"][1] += np.roll(vn, 331) * 0.18

    # 사이드체인
    depth = g.get("sidechain", 0)
    if depth and kick_times:
        env = np.ones(N)
        L = secs(0.35)
        shape = 1.0 - depth * np.exp(-np.arange(L) / SR / 0.09)
        for _, _, t in kick_times:
            i = int(round(t * SR)) % N
            m = min(L, N - i)
            env[i:i + m] = np.minimum(env[i:i + m], shape[:m])
        for k, amt in (("chords", 1.0), ("pad", 1.0), ("arp", 0.8), ("bass", 0.6)):
            buses[k] *= 1.0 - (1.0 - env) * amt

    # 믹스 + 리버브(원형 컨볼루션 → 루프 이음새 없음)
    mix = np.zeros((2, N))
    send = np.zeros((2, N))
    for k, x in buses.items():
        mix += x * BUSGAIN[k]
        send += x * BUSGAIN[k] * SEND[k]
    rt, wet = g.get("reverb", (1.5, 0.15))
    ir_n = secs(rt * 1.2)
    ir = rng.standard_normal((2, ir_n)) * np.exp(-6.9 * tax(ir_n) / rt)
    ir = fft_filter(ir, lo=200, hi=7000, order=1)
    ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
    pre = secs(0.018)
    H = np.zeros((2, N))
    H[:, pre:pre + ir_n] = ir[:, :max(0, min(ir_n, N - pre))]
    rev = np.fft.irfft(np.fft.rfft(send, axis=1) * np.fft.rfft(H, axis=1), N, axis=1)
    mix += rev * wet * 3.0

    mix = fft_filter(mix, lo=32, hi=g.get("master_lp"), order=2)
    # 마스터: RMS 정규화 → 부드러운 클립
    rms = np.sqrt(np.mean(mix ** 2)) + 1e-9
    mix *= 0.16 / rms
    sat = g.get("sat", 1.2)
    mix = np.tanh(mix * sat) / np.tanh(sat)
    peak = np.max(np.abs(mix))
    if peak > 0.89:
        mix *= 0.89 / peak

    meta = dict(bpm=bpm, bars=bars, dur=round(N / SR, 1), prog=prog_key, mode=mode,
                key=["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"][tonic % 12] + ("m" if mode == "min" else ""),
                lead=lead_inst)
    return mix.astype(np.float32), meta


def write_wav(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").T.copy()
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def job(args):
    gk, idx, seed, ffmpeg = args
    t0 = time.time()
    x, meta = render_track(gk, idx, seed)
    key = "%s-%d" % (gk, idx + 1)
    tmp = os.path.join(tempfile.gettempdir(), "sd_bgm_%s_%d.wav" % (key, os.getpid()))
    write_wav(tmp, x)
    out = os.path.join(OUT_DIR, key + ".m4a")
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", tmp,
           "-af", "loudnorm=I=-17:TP=-2:LRA=9", "-ar", "44100", "-c:a", "aac", "-b:a", "64k",
           "-movflags", "+faststart", out]
    subprocess.run(cmd, check=True)
    os.remove(tmp)
    g = GENRES[gk]
    energy = g["energy"]
    lo, hi = g["bpm"]
    if hi > lo and meta["bpm"] >= lo + (hi - lo) * 0.75 and energy < 5:
        energy_adj = energy + 0.5
    else:
        energy_adj = energy
    return dict(key=key, name=g["names"][idx % len(g["names"])], genre=gk, bpm=meta["bpm"],
                musicKey=meta["key"], energy=energy_adj, moods=g["moods"], tags=g["tags"],
                dur=meta["dur"], file="assets/audio/lib/%s.m4a" % key, size=os.path.getsize(out),
                sec=round(time.time() - t0, 1))


def find_ffmpeg(arg):
    if arg:
        return arg
    p = shutil.which("ffmpeg")
    if p:
        return p
    hits = glob.glob(os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "WinGet", "Packages", "*FFmpeg*", "**", "ffmpeg.exe"), recursive=True)
    if hits:
        return hits[0]
    sys.exit("ffmpeg 를 찾지 못했습니다. --ffmpeg 로 경로를 지정해 주세요.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--per", type=int, default=7)
    ap.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 4) - 2))
    ap.add_argument("--ffmpeg", default="")
    ap.add_argument("--no-catalog", action="store_true")
    a = ap.parse_args()
    ffmpeg = find_ffmpeg(a.ffmpeg)
    os.makedirs(OUT_DIR, exist_ok=True)
    keys = [k for k in GENRES if not a.only or k in a.only.split(",")]
    jobs = []
    for gi, gk in enumerate(keys):
        for i in range(a.per):
            seed = 10007 * (list(GENRES).index(gk) + 1) + 131 * i + 7
            jobs.append((gk, i, seed, ffmpeg))
    t0 = time.time()
    results = []
    with ProcessPoolExecutor(max_workers=a.workers) as ex:
        for r in ex.map(job, jobs):
            results.append(r)
            print("  %-14s %-12s %3d BPM  %4.1fs  %4dKB  (%.1fs)" % (r["key"], r["name"], r["bpm"], r["dur"], r["size"] // 1024, r["sec"]), flush=True)
    print("완료: %d곡, %.0f초" % (len(results), time.time() - t0))
    if a.no_catalog or a.only or a.per != 7:
        return
    genres = [dict(key=k, label=GENRES[k]["label"], desc=GENRES[k]["desc"], energy=GENRES[k]["energy"], moods=GENRES[k]["moods"]) for k in GENRES]
    for r in results:
        r.pop("sec", None)
        r.pop("size", None)
    body = json.dumps(dict(version=1, genres=genres, tracks=results), ensure_ascii=False, separators=(",", ":"))
    with open(CATALOG, "w", encoding="utf-8", newline="\n") as f:
        f.write("/* 자동 생성 파일 — tools/make_bgm.py 가 만듭니다. 직접 고치지 마세요.\n"
                "   모든 곡은 쇼츠닥터가 직접 합성한 CC0 음원입니다(출처 표기 불필요·상업적 사용 가능). */\n")
        f.write("window.SD_BGM_LIB = " + body + ";\n")
    print("카탈로그:", CATALOG)


if __name__ == "__main__":
    main()
