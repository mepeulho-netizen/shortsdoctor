"""잘 나온 대사 고르기 — 받아쓴 말에서 촬영 지시·NG·반복 테이크를 가려내고 쓸 대사를 골라 준다.

AI 호출 없이 규칙만 쓴다(무료). 최종 선택은 웹의 체크 목록에서 사람이 한다.
  1) 무음을 기준으로 단어 시각을 바로잡고, 쉬는 곳에서 대사를 나눈다
  2) "잠시만 다시", "편집해주세요" 같은 촬영 중 대화를 뺀다
  3) 같은 말을 여러 번 했으면 끝까지 매끄럽게 말한 테이크 하나만 고른다
"""
import re
from difflib import SequenceMatcher

import numpy as np

import admode

SR = 16000
HOP = 320  # 20ms

# 촬영 중 대화로 보는 말 (광고 대사에는 거의 나오지 않는 표현만)
TALK = re.compile(
    r"잠시만|잠깐만요|다시\s*(갈게|할게|가겠|하겠|한\s*번\s*갈|찍)|죄송(해요|합니다)|편집\s*(해|부탁)|"
    r"(한\s*)?번만\s*(더\s*)?(가져|갈게|할게|해\s*볼)|가져오겠|담아\s*주시|(쉬고|하고)\s*(가시|살짝)|"
    r"대본|이거\s*바로\s*가|바로\s*가도|이대로\s*가도|(가도|봐도|해도|써도)\s*될\s*(것|거)\s*같은데|부탁(해서|해요|드려)|방금\s*(거|꺼|그거)|다시\s*해\s*(볼|보)|원장님|보여\s*줘야|뿌려야겠|해야겠|그것도\s*한\s*번|터는\s*시간|컷\s*(할게|하겠)|(바람|조명|카메라|마이크|화면|소리|각도|초점)\s*(은|는|이|가)?\s*괜찮|(라고|이라고)\s*하면\s*안")


def norm(t):
    return re.sub(r"[^0-9A-Za-z가-힣]+", "", t or "")


def frame_db(audio):
    n = len(audio) // HOP
    if n == 0:
        return np.zeros(0)
    x = audio[: n * HOP].reshape(n, HOP).astype(np.float64)
    return 20 * np.log10(np.sqrt((x * x).mean(axis=1)) + 1e-6)


def silences(db, min_len=0.3):
    """(무음 구간 [(s, e)], 기준 dB). 녹음마다 다른 바닥 소음에 맞춘다."""
    if not len(db):
        return [], -50.0
    floor, loud = np.percentile(db, 10), np.percentile(db, 95)
    thr = float(min(max(floor + 0.35 * (loud - floor), -55.0), loud - 10))
    out, st = [], None
    for i, q in enumerate(list(db < thr) + [False]):
        if q and st is None:
            st = i
        elif not q and st is not None:
            if (i - st) * HOP / SR >= min_len:
                out.append((st * HOP / SR, i * HOP / SR))
            st = None
    return out, thr


def fix_words(sents, sil):
    """음성 인식은 단어 시작을 앞쪽 무음까지 늘려 잡는 일이 많다 → 무음을 단어에서 덜어낸다."""
    words = []
    for si, s in enumerate(sents):
        for w in s["words"]:
            a, b = float(w["s"]), float(w["e"])
            for x, y in sil:
                if y <= a or x >= b:
                    continue
                if b - y >= 0.08:        # 무음 뒤에 소리가 남아 있으면 그쪽이 진짜 단어
                    a = max(a, y)
                elif x - a >= 0.08:      # 무음이 단어 뒤에 붙었으면 뒤를 자른다
                    b = min(b, x)
            words.append({"w": w["w"], "s": a, "e": max(b, a + 0.05), "p": float(w.get("p", 1.0)), "seg": si})
    return words


def split_phrases(words, gap=0.55, soft_gap=0.12, max_chars=34):
    """쉬는 곳에서 나눈다. 너무 길면 인식기가 나눈 문장 경계에서 한 번 더 나눈다."""
    out, cur = [], []
    for w in words:
        if cur:
            g = w["s"] - cur[-1]["e"]
            n = sum(len(norm(x["w"])) for x in cur)
            new_seg = w["seg"] != cur[-1]["seg"]
            end = re.search(r"[.?!]$", cur[-1]["w"]) or re.search(r"(요|죠|다|까)$", norm(cur[-1]["w"]))
            if g > gap or (new_seg and (g > soft_gap or n >= max_chars or end)) or (end and re.search(r"[.?!]$", cur[-1]["w"])):
                out.append(cur)
                cur = []
        cur.append(w)
    if cur:
        out.append(cur)
    return out


def covered(a, b, least=3):
    """a 의 글자 중 b 에도 이어서 나오는 비율."""
    if not a or not b:
        return 0.0
    if len(a) < 8:      # 짧은 말은 '잖아요' 같은 말끝만 같아도 비슷해 보이므로 더 엄격하게
        least = 4
    m = SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks()
    return sum(x.size for x in m if x.size >= least) / len(a)


def stutter(ws):
    """같은 단어를 바로 다시 말한 횟수(말 더듬음)."""
    t = [norm(w["w"]) for w in ws]
    return sum(1 for i, x in enumerate(t) if len(x) >= 2 and x[:2] in [y[:2] for y in t[max(0, i - 2):i] if len(y) >= 2])


# 말을 잇다가 멈춘 자리에 혼자 남는 단어 (뒤 대사의 첫머리)
DANGLING = {"이", "그", "이렇게", "그리고", "근데", "만약에", "그럼", "그러면", "그래서"}


# 말이 자연스럽게 끊어지는 끝 글자 (이걸로 안 끝나면 말하다 만 것일 수 있다)
NATURAL = re.compile(r"(요|죠|다|까|네|고|서|면|면은|데|도|지만|며|면서|자|야|돼|게|에|가|나|은|는|로)$")


def cut_off(ws, others):
    """마지막 단어를 말하다 끊었는가: 다른 테이크에는 같은 단어가 더 길게 나온다(떡져버리 → 떡져버리고)."""
    last = norm(ws[-1]["w"])
    if len(last) < 2 or re.search(r"(요|죠|다|까)$", last):
        return False
    return any(len(norm(w["w"])) > len(last) and norm(w["w"]).startswith(last) for o in others for w in o)


def after_fix(ws):
    """처음부터 고쳐 말한 줄: '빗질을 좀 해주면은 아 빗질을 좀 여러 번 …' → 고친 뒤부터 쓴다."""
    t, start = [norm(w["w"]) for w in ws], 0
    for i, x in enumerate(t):
        if i > 1 and x in ("아", "어", "아니", "아니다") and len(t[0]) >= 2 and len(t) - i - 1 >= 3 and t[i + 1] == t[0]:
            start = i + 1
    return ws[start:]


def restart(x, y):
    """말하다 만 줄: '그리고 이거는 손에' → 곧 '그리고 이건 손에 묻지가 않아서 …' 로 다시 말한다."""
    return (len(x["ws"]) >= 2 and len(x["n"]) < 14 and not re.search(r"(요|죠|다|까|네)$", x["n"])
            and y["s"] > x["s"] and y["s"] - x["e"] < 25 and len(y["n"]) >= len(x["n"]) + 5 and len(y["ws"]) >= len(x["ws"])
            and all(norm(a["w"])[:1] == norm(b["w"])[:1] for a, b in zip(x["ws"], y["ws"])))


def analyze(audio, sents, window=150.0):
    """→ [{id, s, e, text, parts, pick, kind, same, reason}] (시간 순)."""
    db = frame_db(audio)
    sil, _ = silences(db)
    items = []
    for ws in split_phrases(fix_words(sents, sil)):
        ws = after_fix(ws)
        while len(ws) > 3 and norm(ws[-1]["w"]) in DANGLING:
            ws = ws[:-1]
        s, e = ws[0]["s"], ws[-1]["e"]
        seg = db[int(s * SR / HOP): max(int(s * SR / HOP) + 1, int(e * SR / HOP))]
        items.append({
            "id": len(items), "s": s, "e": e, "text": " ".join(w["w"] for w in ws), "ws": ws,
            "n": norm("".join(w["w"] for w in ws)), "db": float(np.percentile(seg, 80)) if len(seg) else -60.0,
        })
    if not items:
        return []
    main_db = float(np.median([x["db"] for x in items if len(x["n"]) >= 6] or [x["db"] for x in items]))

    pool = []
    for x in items:
        x["same"], x["pick"], x["reason"] = None, False, ""
        if TALK.search(x["text"]):
            x["kind"], x["reason"] = "talk", "촬영 중 대화"
        elif x["db"] < main_db - 9:
            x["kind"], x["reason"] = "quiet", "멀리서 작게 들리는 말"
        elif len(x["n"]) < 5 or (len(x["n"]) < 8 and not re.search(r"(요|죠|다|까|네)$", x["n"])):
            x["kind"], x["reason"] = "short", "너무 짧은 말"
        else:
            pause = sum(max(0.0, b["s"] - a["e"] - 0.25) for a, b in zip(x["ws"], x["ws"][1:]))
            prob = sum(w["p"] for w in x["ws"]) / len(x["ws"])
            x["score"] = min(len(x["n"]), 40) + 12 * prob - 7 * pause - 6 * stutter(x["ws"])
            if cut_off(x["ws"], [y["ws"] for y in items if y is not x and abs(y["s"] - x["s"]) < window]):
                x["score"] -= 15
            if not NATURAL.search(x["n"]):
                x["score"] -= 8
            pool.append(x)
    keep, redone = [], []
    for x in pool:
        nx = items[x["id"] + 1] if x["id"] + 1 < len(items) else None
        y = next((k for k in pool if restart(x, k)), None)
        # 스태프와 나누는 말에 바로 붙은 짧은 말도 촬영 중 대화다
        if nx and nx.get("kind") == "talk" and nx["s"] - x["e"] < 0.4 and x["e"] - x["s"] < 2.5:
            x["kind"], x["reason"] = "talk", "촬영 중 대화"
        elif y:
            x["kind"], x["reason"] = "alt", "말하다 다시 한 테이크"
            redone.append((x, y))
        else:
            keep.append(x)
    pool = keep
    # 같은 말이면 나중에 찍은 쪽을 조금 더 믿는다(보통 마음에 들 때까지 다시 찍으므로)
    picked = []
    for x in sorted(pool, key=lambda k: -(k["score"] + 0.03 * k["s"])):
        near = [p for p in picked if abs(p["s"] - x["s"]) < window]
        cov = [(covered(x["n"], p["n"]), p) for p in near]
        best = max(cov, key=lambda k: k[0], default=(0.0, None))
        union = covered(x["n"], "|".join(p["n"] for p in near)) if near else 0.0
        part = not NATURAL.search(x["n"]) and best[0] >= 0.3
        if part or best[0] >= 0.55 or (union >= 0.7 and best[0] >= 0.3):
            x["kind"], x["same"], x["reason"] = "alt", best[1]["id"], "같은 말을 다시 한 테이크"
        else:
            x["kind"], x["pick"] = "ok", True
            picked.append(x)

    # 바로 앞뒤 대사가 이미 골라졌으면 이어서 찍은 테이크가 더 자연스럽다
    def linked(i):
        return sum(1 for k in (i - 1, i + 1) if 0 <= k < len(items) and items[k]["pick"])

    for x in sorted(picked, key=lambda k: k["s"]):
        alts = [y for y in pool if y["same"] == x["id"] and len(y["n"]) >= 0.6 * len(x["n"])
                and covered(y["n"], x["n"]) >= 0.7 and y["score"] > x["score"] - 12]
        y = max(alts, key=lambda k: (linked(k["id"]), k["s"]), default=None)
        if y and linked(y["id"]) == 2 and linked(x["id"]) == 0:
            for z in pool:
                if z["same"] == x["id"]:
                    z["same"] = y["id"]
            x.update(pick=False, kind="alt", same=y["id"], reason=y["reason"])
            y.update(pick=True, kind="ok", same=None, reason="")

    for x, y in redone:
        x["same"] = y["id"] if y["pick"] else y["same"]

    out = []
    for i, x in enumerate(items):
        lo = items[i - 1]["e"] if i else 0.0
        hi = items[i + 1]["s"] if i + 1 < len(items) else len(audio) / SR
        a = max(x["s"] - 0.08, min(x["s"], lo + 0.01))
        b = min(x["e"] + 0.12, max(x["e"], hi - 0.01))
        # 대사 안의 긴 쉼은 덜어낸다
        parts, t = [], a
        for p, q in sil:
            if q - p >= 0.45 and p > a + 0.15 and q < b - 0.15:
                parts.append([round(t, 3), round(p + 0.1, 3)])
                t = q - 0.08
        parts.append([round(t, 3), round(b, 3)])
        out.append({"id": x["id"], "s": round(a, 3), "e": round(b, 3), "text": x["text"], "parts": parts,
                    "dur": round(sum(q - p for p, q in parts), 2),
                    "cues": admode.make_cues([(round(w["s"], 3), round(w["e"], 3), w["w"].strip()) for w in x["ws"]]),
                    "pick": x["pick"], "kind": x["kind"], "same": x["same"], "reason": x["reason"]})
    return out
