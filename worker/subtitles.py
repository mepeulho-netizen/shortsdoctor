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


def read_wav(wav_path):
    # PyAV 버전에 따라 파일 디코딩이 실패하는 경우가 있어, 16kHz mono wav 를 직접 읽는다
    import wave
    import numpy as np
    with wave.open(wav_path, "rb") as wf:
        pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    return pcm.astype(np.float32) / 32768.0


def transcribe_audio(cfg, root, audio, offset=0.0, on_segment=None):
    """float32 16kHz 오디오 → 문장 목록 [{s, e, text, words:[{w,s,e}]}] (offset 을 더한 초)."""
    if audio is None or audio.size < 1600:
        return []
    model = load_model(cfg, root)
    w = cfg.get("whisper", {})
    segments, info = model.transcribe(
        audio,
        language=w.get("language", "ko"),
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
        beam_size=5,
        condition_on_previous_text=False,
    )
    out = []
    for seg in segments:
        if on_segment:
            on_segment(float(seg.end))
        ws = []
        if seg.words:
            for x in seg.words:
                t = (x.word or "").strip()
                if t:
                    ws.append({"w": t, "s": offset + float(x.start), "e": offset + float(max(x.end, x.start + 0.05)),
                               "p": float(getattr(x, "probability", 1.0) or 0.0)})
        elif (seg.text or "").strip():
            # 단어 시각이 없으면 구간을 글자 수 비율로 나눈다
            toks = seg.text.strip().split()
            total = sum(len(k) for k in toks) or 1
            t0 = offset + float(seg.start)
            span = float(seg.end) - float(seg.start)
            for k in toks:
                d = span * len(k) / total
                ws.append({"w": k, "s": t0, "e": t0 + d})
                t0 += d
        if ws:
            out.append({"s": ws[0]["s"], "e": ws[-1]["e"], "text": " ".join(x["w"] for x in ws), "words": ws})
    return out


def transcribe(cfg, root, wav_path, log=None):
    """16kHz mono wav → 문장 목록 (transcribe_audio 참고)."""
    sents = transcribe_audio(cfg, root, read_wav(wav_path))
    if log:
        log("음성 인식: 문장 %d개, 단어 %d개" % (len(sents), sum(len(s["words"]) for s in sents)))
    return sents


# ---------------------------------------------------------------- 반복·NG 문장 정리
def _norm(t):
    return re.sub(r"[\s.,?!…~\"'“”‘’()\[\]-]+", "", t or "")


def _sim(a, b):
    from difflib import SequenceMatcher
    if not a or not b:
        return 0.0
    return SequenceMatcher(None, a, b).ratio()


def find_repeats(sents, window=4, max_gap=30.0, min_chars=4):
    """같은 말을 다시 한 문장(앞 테이크)을 찾는다.
    - 뒤 문장과 거의 같거나(유사도 0.75 이상)
    - 뒤 문장의 앞부분을 말하다 끊긴 경우(말 더듬기·NG 시작)
    반환: [(i, j)] — i 가 지울 후보(앞), j 가 남길 문장(뒤)."""
    out = []
    for i in range(len(sents)):
        a = _norm(sents[i]["text"])
        if len(a) < min_chars:
            continue
        for j in range(i + 1, min(len(sents), i + 1 + window)):
            if sents[j]["s"] - sents[i]["e"] > max_gap:
                break
            b = _norm(sents[j]["text"])
            if len(b) < min_chars:
                continue
            if _sim(a, b) >= 0.75 or (len(a) <= len(b) and b.startswith(a[: max(min_chars, int(len(a) * 0.8))]) and _sim(a, b[: len(a)]) >= 0.8):
                out.append((i, j))
                break
    return out


def dedupe(cfg, root, audio, sents, log=None):
    """반복 문장 처리.
    음성 인식이 앞 문장을 '복사'하는 실수(환각)와 실제로 다시 말한 NG 테이크를 구분하려고,
    후보 구간만 따로 다시 인식한다.
      - 다시 들어도 같은 말 → 실제 반복 → 앞 테이크 구간을 영상에서 잘라낼 목록에 넣는다
      - 다른 말이 들림        → 인식 실수 → 그 문장의 자막만 새로 인식한 글자로 바꾼다
    반환: (정리된 문장 목록, 잘라낼 구간 [(s, e)])"""
    pairs = find_repeats(sents)
    if not pairs:
        return sents, []
    sr = 16000
    cut, fixed = [], 0
    drop = set()
    for i, j in pairs:
        if i in drop:
            continue
        a = sents[i]
        nxt = sents[i + 1]["s"] if i + 1 < len(sents) else a["e"]
        s0 = max(0.0, a["s"] - 0.15)
        e0 = max(a["e"], min(nxt, a["e"] + 0.3))
        clip = audio[int(s0 * sr):int(e0 * sr)]
        again = transcribe_audio(cfg, root, clip, offset=s0)
        text2 = " ".join(x["text"] for x in again)
        same = _sim(_norm(text2), _norm(sents[j]["text"])) >= 0.6 or (
            len(_norm(text2)) >= 4 and _norm(sents[j]["text"]).startswith(_norm(text2)[:4]))
        if same:
            # 앞 테이크: 문장 시작 직전부터 다음 문장 시작 직전까지 잘라낸다
            cs = max(0.0, a["s"] - 0.06)
            ce = max(a["e"], nxt - 0.06)
            cut.append((cs, ce))
            drop.add(i)
            if log:
                log("반복 삭제: '%s' (%.1f~%.1f초) → 뒤 '%s' 남김" % (a["text"], cs, ce, sents[j]["text"]))
        elif again:
            ws = [w for x in again for w in x["words"]]
            sents[i] = {"s": ws[0]["s"], "e": ws[-1]["e"], "text": text2, "words": ws}
            fixed += 1
            if log:
                log("자막 바로잡음: '%s' → '%s'" % (a["text"], text2))
        else:
            # 다시 들어도 아무 말도 없으면 자막만 지운다
            drop.add(i)
            fixed += 1
            if log:
                log("빈 구간 자막 삭제: '%s'" % a["text"])
    kept = [s for k, s in enumerate(sents) if k not in drop]
    # 겹치는 잘라낼 구간 합치기
    cut.sort()
    merged = []
    for s, e in cut:
        if merged and s <= merged[-1][1] + 0.02:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return kept, merged


def remap_after_cut(sents, cuts):
    """잘라낸 구간을 빼고 남은 시간으로 단어 시각을 옮긴다."""
    def shift(t):
        d = 0.0
        for s, e in cuts:
            if t >= e:
                d += e - s
            elif t > s:
                return None
        return t - d
    words = []
    for sent in sents:
        for w in sent["words"]:
            a, b = shift(w["s"]), shift(w["e"])
            if a is None or b is None:
                continue
            words.append({"w": w["w"], "s": a, "e": max(b, a + 0.05)})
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
    # 한두 글자만 혼자 뜨는 자막('이', '오')은 바로 뒤 자막에 붙인다
    merged = []
    k = 0
    while k < len(segs):
        sg = segs[k]
        if (k + 1 < len(segs) and len(sg) == 1 and len(sg[0]["w"]) <= 2
                and segs[k + 1][0]["s"] - sg[-1]["e"] < 4.0
                and chars(sg) + chars(segs[k + 1]) <= max_chars + 4):
            segs[k + 1] = sg + segs[k + 1]
        else:
            merged.append(sg)
        k += 1
    return merged


def _ass_time(t):
    t = max(0.0, t)
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return "%d:%02d:%02d.%02d" % (h, m, s, cs)


def _ass_color(hex_color, keep=False):
    """#RRGGBB → ASS &H00BBGGRR&. keep=False 면 강조색으로 쓰기 어려운 흰색·검정을 노랑으로 바꾼다."""
    h = (hex_color or "#FFD400").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except ValueError:
        r, g, b = 255, 212, 0
    # 너무 밝거나 어두운 강조색은 흰 글자와 구분이 안 되므로 노랑으로
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if not keep and (lum > 215 or lum < 40):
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


# 웹 편집기의 폰트 키 → ASS 폰트 이름, 굵게(-1) 여부 (worker/fonts 또는 윈도우 기본 폰트)
FONT_MAP = {
    "pretendard": ("Pretendard ExtraBold", 0),
    "noto": ("Noto Sans KR Black", 0),
    "black": ("Black Han Sans", 0),
    "system": ("Malgun Gothic", -1),
}
SUB_POS = {"center": 0.5, "mid": 0.71, "low": 0.8}
OUTLINE_W = [0.0, 0.11, 0.2, 0.3]


def _lum(hexcolor):
    h = (hexcolor or "#FFFFFF").lstrip("#")
    if len(h) != 6:
        return 1.0
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255.0


def write_ass(path, words, W, H, accent="#FFD400", font="pretendard", scale=1.0, pop=True,
              color="#FFFFFF", hi_mode="color", outline=2, pos="mid"):
    """단어 강조 자막(.ass). 웹 편집기의 '③ 디자인' 설정과 같은 규칙으로 그린다."""
    k = W / 1080.0
    scale = max(0.5, min(1.6, float(scale or 1.0)))
    fs = int(round(90 * k * scale))
    try:
        lvl = int(outline)
    except (TypeError, ValueError):
        lvl = 2
    lvl = max(0, min(3, lvl))
    # 캔버스의 lineWidth 는 글자 안팎 합계라 ASS 테두리(바깥쪽)는 절반
    border = round(fs * OUTLINE_W[lvl] / 2.0, 1)
    shadow = max(1, int(round(3 * k)))
    cy = int(round(H * SUB_POS.get(pos or "mid", 0.71)))
    font_name, bold = FONT_MAP.get(str(font or "").lower(), (font or "Pretendard ExtraBold", 0))
    base = _ass_color(color or "#FFFFFF", keep=True)
    edge = "&H00FFFFFF&" if _lum(color) < 0.45 else "&H00000000&"
    hi = _ass_color(accent or "#FFD400")
    ink = "&H00261810&" if _lum(accent) > 0.62 else "&H00FFFFFF&"
    mode = hi_mode if hi_mode in ("color", "box", "none") else "color"
    box_bord = round(fs * 0.24, 1)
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
        "Style: Word,%s,%d,%s,%s,%s,&H96000000,%d,0,0,0,100,100,0,0,1,%s,%d,5,40,40,0,1"
        % (font_name, fs, base, base, edge, bold, border, shadow),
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
                if j != wi or mode == "none":
                    parts.append(t)
                elif mode == "box":
                    # 형광 박스: 강조색 두꺼운 테두리로 단어 뒤를 칠하고 글자는 대비색
                    parts.append("{\\3c%s\\bord%s\\shad0\\c%s}%s{\\3c%s\\bord%s\\shad%d\\c%s}"
                                 % (hi, box_bord, ink, t, edge, border, shadow, base))
                elif pop and wi == 0:
                    # pop 애니메이션이 줄 전체에 걸리도록 첫 단어는 색만 바꾼다
                    parts.append("{\\c%s}%s{\\c%s}" % (hi, t, base))
                else:
                    parts.append("{\\c%s\\fscx110\\fscy110}%s{\\c%s\\fscx100\\fscy100}" % (hi, t, base))
            lead = "{\\pos(%d,%d)}" % (W // 2, cy)
            if pop and wi == 0:
                lead = ("{\\pos(%d,%d)\\fscx84\\fscy84\\t(0,70,\\fscx106\\fscy106)\\t(70,130,\\fscx100\\fscy100)}"
                        % (W // 2, cy))
            events.append("Dialogue: 0,%s,%s,Word,,0,0,0,,%s%s" % (_ass_time(a), _ass_time(b), lead, "".join(parts)))
    with open(path, "w", encoding="utf-8-sig") as f:
        f.write("\n".join(head + events) + "\n")
    return len(segs)
