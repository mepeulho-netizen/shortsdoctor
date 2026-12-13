"""faster-whisper 음성 인식 → 단어 강조(.ass) 자막.

브라우저 편집기(assets/js/editor.js)의 자동 자막과 같은 규칙으로 나눈다:
짧은 덩어리(최대 14자·6단어·3.2초), 지금 말하는 단어를 강조색 + 1.1배, 바뀔 때 pop.
"""
import os
import re
import threading

_MODEL = None
_MODEL_KEY = None
_LOCK = threading.Lock()

PUNCT_END = re.compile(r"[.?!…~,]$")


def load_model(cfg, root):
    global _MODEL, _MODEL_KEY
    w = cfg.get("whisper", {})
    key = (w.get("model", "large-v3-turbo"), w.get("device", "cpu"), w.get("computeType", "int8"))
    with _LOCK:
        if _MODEL is not None and _MODEL_KEY == key:
            return _MODEL
        from faster_whisper import WhisperModel
        _MODEL = WhisperModel(
            key[0], device=key[1], compute_type=key[2],
            cpu_threads=int(w.get("threads") or 0),
            download_root=os.path.join(root, "models"),
        )
        _MODEL_KEY = key
        return _MODEL


def transcribe(cfg, root, wav_path, log=None):
    """16kHz mono wav → [{w, s, e}] (초)."""
    model = load_model(cfg, root)
    w = cfg.get("whisper", {})
    # PyAV 버전에 따라 파일 디코딩이 실패하는 경우가 있어, 16kHz mono wav 를 직접 읽어 넘긴다
    import wave
    import numpy as np
    with wave.open(wav_path, "rb") as wf:
        pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    audio = pcm.astype(np.float32) / 32768.0
    if audio.size < 1600:
        return []
    segments, info = model.transcribe(
        audio,
        language=w.get("language", "ko"),
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        beam_size=5,
        condition_on_previous_text=False,
    )
    words = []
    for seg in segments:
        if seg.words:
            for x in seg.words:
                t = (x.word or "").strip()
                if t:
                    words.append({"w": t, "s": float(x.start), "e": float(max(x.end, x.start + 0.05))})
        elif (seg.text or "").strip():
            # 단어 시각이 없으면 구간을 글자 수 비율로 나눈다
            toks = seg.text.strip().split()
            total = sum(len(k) for k in toks) or 1
            t0 = float(seg.start)
            span = float(seg.end) - t0
            for k in toks:
                d = span * len(k) / total
                words.append({"w": k, "s": t0, "e": t0 + d})
                t0 += d
    if log:
        log("음성 인식: 단어 %d개" % len(words))
    return words


def build_segments(words, max_chars=14, max_words=6, max_span=3.2, gap=0.45):
    segs, cur = [], []

    def chars(ws):
        return sum(len(x["w"]) for x in ws)

    for i, w in enumerate(words):
        if cur:
            prev = cur[-1]
            brk = (
                w["s"] - prev["e"] > gap
                or len(cur) >= max_words
                or chars(cur) + len(w["w"]) > max_chars
                or w["e"] - cur[0]["s"] > max_span
                or PUNCT_END.search(prev["w"])
            )
            if brk:
                segs.append(cur)
                cur = []
        cur.append(w)
    if cur:
        segs.append(cur)
    return segs


def _ass_time(t):
    t = max(0.0, t)
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return "%d:%02d:%02d.%02d" % (h, m, s, cs)


def _ass_color(hex_color):
    h = (hex_color or "#FFD400").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        r, g, b = 255, 212, 0
    # 너무 밝거나 어두운 강조색은 흰 글자와 구분이 안 되므로 노랑으로
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if lum > 215 or lum < 40:
        r, g, b = 255, 212, 0
    return "&H00%02X%02X%02X&" % (b, g, r)


def _esc(t):
    return t.replace("\\", "＼").replace("{", "（").replace("}", "）")


def _split_lines(seg):
    """두 줄이 필요하면 위아래 글자 수가 비슷하게 나눈다. 반환: 줄바꿈이 들어갈 단어 인덱스(없으면 -1)."""
    total = sum(len(x["w"]) for x in seg)
    if total <= 9 or len(seg) < 2:
        return -1
    best, best_k = 10 ** 9, -1
    acc = 0
    for k in range(1, len(seg)):
        acc += len(seg[k - 1]["w"])
        m = max(acc, total - acc)
        if m < best:
            best, best_k = m, k
    return best_k


def write_ass(path, words, W, H, accent="#FF2E5B", font="Pretendard ExtraBold", scale=1.0, pop=True):
    k = W / 1080.0
    fs = int(round(90 * k * scale))
    outline = max(2, int(round(9 * k)))
    shadow = max(1, int(round(3 * k)))
    cy = int(round(H * 0.71))
    hi = _ass_color(accent)
    head = [
        "[Script Info]",
        "ScriptType: v4.00+",
        "PlayResX: %d" % W,
        "PlayResY: %d" % H,
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Word,%s,%d,&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,1,%d,%d,5,40,40,0,1"
        % (font, fs, outline, shadow),
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    events = []
    segs = build_segments(words)
    for si, seg in enumerate(segs):
        nxt = segs[si + 1][0]["s"] if si + 1 < len(segs) else None
        seg_end = seg[-1]["e"]
        hold = nxt if (nxt is not None and nxt - seg_end < 0.7) else seg_end + 0.25
        brk = _split_lines(seg)
        for wi, w in enumerate(seg):
            a = w["s"] if wi else seg[0]["s"]
            b = seg[wi + 1]["s"] if wi + 1 < len(seg) else hold
            if b - a < 0.04:
                continue
            parts = []
            for j, x in enumerate(seg):
                if j == brk:
                    parts.append("\\N")
                elif j:
                    parts.append(" ")
                t = _esc(x["w"])
                if j == wi and pop and wi == 0:
                    # pop 애니메이션이 줄 전체에 걸리도록 첫 단어는 색만 바꾼다
                    parts.append("{\\c%s}%s{\\c&H00FFFFFF&}" % (hi, t))
                elif j == wi:
                    parts.append("{\\c%s\\fscx110\\fscy110}%s{\\c&H00FFFFFF&\\fscx100\\fscy100}" % (hi, t))
                else:
                    parts.append(t)
            lead = "{\\pos(%d,%d)}" % (W // 2, cy)
            if pop and wi == 0:
                lead = ("{\\pos(%d,%d)\\fscx84\\fscy84\\t(0,70,\\fscx106\\fscy106)\\t(70,130,\\fscx100\\fscy100)}"
                        % (W // 2, cy))
            events.append("Dialogue: 0,%s,%s,Word,,0,0,0,,%s%s" % (_ass_time(a), _ass_time(b), lead, "".join(parts)))
    with open(path, "w", encoding="utf-8-sig") as f:
        f.write("\n".join(head + events) + "\n")
    return len(segs)
