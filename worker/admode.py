"""광고/릴스 쇼츠만들기 — 실제 메타광고 7편을 재서 뽑은 편집 규칙으로 9:16 광고를 만든다.

대사 한 토막 = 한 컷. 컷마다 확대 비율을 바꾸고(하드컷 + 5프레임 줌), 강조 대사는 빨강/노랑으로 튀어나오게 한다.
  spec.clips = [{key, parts:[[s,e]], cues:[{s,e,t,st,f}]}]   st: w 기본 | y 노랑 | r 빨강 | Y 큰 노랑 | R 큰 빨강
     f = [가로 0~1, 세로 0~1, 확대] 그 컷의 초점. 확대가 0 이면 자르지 않고 전체를 보여 준다(뒤는 흐린 배경)
  spec.plain = 이미 자막이 박힌 영상: 확대·자막 없이 그대로   spec.mute = 현장음 끄기(말 없는 제품 영상)
"""
import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor

import ffutil
from render import Cancelled, _f, _filter_path

# ---------------------------------------------------------------- 대사 → 짧은 자막 + 색
GOOD = re.compile(r"볼륨|살아나|빵빵|힘이|에어리|부피감|쉽|간편|가볍|뭉치지\s*않|떡지지\s*않|굳지\s*않|묻지\s*않|안\s*(씻|묻|떡|뭉|굳)|"
                  r"느낌\s*없이|사라져|(굳는|떡지는|뭉치는)\s*(게|거|건)\s*아니|편해|"
                  r"할인|무료|추천|가능|해결|끝이|한\s*번만|주목|10초|15초")
BAD = re.compile(r"떡\s*(져|지|진|질)|끈적|귀찮|망가|불편|뭉치|굳는|무너|처지|축축|짜증|씻어야|감아야|가라앉|실패|손상|따가|비싸|어떡|개빡")


def style_of(text):
    if text.endswith("?") and BAD.search(text):   # "이대로 굳는 거 아니에요?" 같은 걱정
        return "r"
    if GOOD.search(text):
        return "y"
    return "r" if BAD.search(text) else "w"


def make_cues(words, max_chars=14):
    """단어 [(s, e, 글자)] → 읽기 쉬운 짧은 자막. 길이가 고르면서 쉬는 곳·말끝에서 끊기는 조합을 고른다."""
    words = [w for w in words if not re.search(r"^(음+|으음|어+|엄)[.,…~]*$", w[2])] or words      # '음', '어' 는 자막에서 뺀다
    n = len(words)
    best = [(0.0, 0)] + [(1e9, 0)] * n
    for j in range(1, n + 1):
        w = words[j - 1]
        gap = words[j][0] - w[1] if j < n else 9
        join = 0.0
        if j < n:
            join = 5.0 - 14 * min(0.5, max(0.0, gap))
            if re.search(r"[.?!]$", w[2]):
                join -= 9
            elif re.search(r"^(한|두|세|네|몇|열|백|천|만|한두|두세)$", w[2]):      # '한 번', '두 개' 는 떼지 않는다
                join += 6
            elif re.search(r"((쓰|하|있|없|되|가|오|보|먹|사|주|드|지|르|나|키|리|내|라)는|같은|그런|이런|저런|어떤|모든|다른)$", w[2]):      # '쓰는 사람' 처럼 뒤를 꾸미는 말
                join += 3
            elif re.search(r"(요|죠|들|면|고|서|데|도|게|은|는|럼)[,]?$", w[2]):
                join -= 3
            elif re.search(r"(이|한|할|을|를|의|인|많이|좀|더|안|못|잘)$", w[2]):
                join += 2
            link = r"^(결국|근데|그런데|그래서|그리고|하지만|그러면|그럼|왜냐하면|특히|아니면|그러니까)"
            if re.search(link, words[j][2]):
                join -= 7
            if re.search(link + "$", w[2]):
                join += 5
            if re.search(r"^(줄|거|건|것|게|수|때|필요|정도|만큼|뿐|적|중|곳|동안|만한)(은|는|이|가|를|을|도|만|에|의|라|라서|라고|거든요|예요|에요|죠|야|데|인데|지|요|까지|부터|없이)*[.,?!]?$", words[j][2]) and not re.search(r"(요|죠|다|[.?!])$", w[2]):      # '바를 / 줄도', '할 / 필요' 처럼 앞말에 붙는 말
                join += 6
            if re.search(r"^(아니|않|없이|없는|없어|없고)", words[j][2]) and not re.search(r"[.?!]$", w[2]):      # '굳는 게 / 아니라' 처럼 뜻이 뒤집혀 보이지 않게
                join += 7
            if len(re.sub(r"[^0-9A-Za-z가-힣]+", "", words[j][2])) == 1 and gap < 0.3 and not re.search(r"[.?!]$", w[2]):
                join += 3
        for i in range(max(0, j - 7), j):
            ln = sum(len(x[2]) for x in words[i:j]) + (j - i - 1)
            c = best[i][0] + join + 0.12 * (ln - 10) ** 2 + (6 * (ln - max_chars) if ln > max_chars else 0)
            if any(re.search(r"[.?!]$", x[2]) for x in words[i:j - 1]):
                c += 12
            if c < best[j][0]:
                best[j] = (c, i)
    out, j = [], n
    while j > 0:
        i = best[j][1]
        t = re.sub(r"[.,]+$", "", " ".join(x[2] for x in words[i:j])).strip()
        out.append({"s": round(words[i][0], 3), "e": round(words[j - 1][1], 3), "t": t, "st": style_of(t)})
        j = i
    return out[::-1]


# ---------------------------------------------------------------- 원본 정보
def probe_fps(ffprobe, path):
    out = subprocess.run([ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,color_range,color_transfer:stream_side_data=rotation:stream_tags=rotate",
                          "-of", "json", path], capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    st = (json.loads(out.stdout.decode("utf-8", "replace") or "{}").get("streams") or [{}])[0]
    a, _, b = str(st.get("avg_frame_rate") or "30/1").partition("/")
    try:
        v = float(a) / float(b or 1)
    except (ValueError, ZeroDivisionError):
        v = 30.0
    rot = [d.get("rotation") for d in st.get("side_data_list") or [] if d.get("rotation") is not None] or [(st.get("tags") or {}).get("rotate") or 0]
    probe_fps.hdr = st.get("color_transfer") in ("arib-std-b67", "smpte2084")
    return v, st.get("color_range") == "pc", abs(int(float(rot[0]))) % 180 == 90


# 아이폰 HDR 영상을 그냥 저장하면 색이 뜬다 → 일반 화면용(bt709)으로 바꾼다
HDR = ("zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius:param=0.5:desat=0,"
       "zscale=t=bt709:m=bt709:r=tv,format=yuv420p")


def lut_filter(root, full):
    """로그로 찍은 뿌연 원본 → 레퍼런스 광고와 같은 색. 색상표는 원본과 완성 광고의 같은 장면을 짝지어 만들었다."""
    p = _filter_path(os.path.join(root, "luts", "ad_slog3.cube"))
    r = "full" if full else "limited"
    return "scale=in_range=%s:out_range=full:in_color_matrix=bt709,format=gbrp10le,lut3d=file='%s'" % (r, p)


def cap_y(sh):
    """자막 높이. 가로 영상을 통째로 보여 줄 때는 그림 아래 여백에 둔다."""
    f, asp = sh.get("f"), sh.get("asp") or 0.5625
    if f and not f[2] and asp > 1.1:
        return min(0.8, 0.5 + 0.343 / asp + 0.045)
    return 0.565 if sh["st"] == "R" else 0.548


def window(z, fx, fy, asp):
    """확대 z 일 때 잘라낼 창 (x, y, w, h; 0~1). 초점은 화면의 가로 가운데·세로 40% 에 온다. asp=원본 가로/세로."""
    bw, bh = (1.0, asp / 0.5625) if asp < 0.5625 else (0.5625 / asp, 1.0)
    w, h = bw / z, bh / z
    return min(max(fx - w / 2, 0), 1 - w), min(max(fy - 0.40 * h, 0), 1 - h), w, h


# ---------------------------------------------------------------- 자막 (ASS)
COL = {"w": "&H00FFFFFF", "y": "&H0000F5FF", "r": "&H00122AFF", "Y": "&H0000F5FF", "R": "&H00122AFF"}


def _units(t):
    return sum(0.30 if c == " " else 0.58 if ord(c) < 128 else 0.92 for c in t)


def write_ass(path, cues, heavy):
    """cues: [(시작초, 끝초, 글, 스타일, 세로 위치 0~1)]"""
    head = ["[Script Info]", "ScriptType: v4.00+", "PlayResX: 1080", "PlayResY: 1920", "WrapStyle: 2",
            "ScaledBorderAndShadow: yes", "YCbCr Matrix: TV.709", "", "[V4+ Styles]",
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, "
            "StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding"]
    big = ("Black Han Sans", 142, 9)
    fonts = {"w": ("Pretendard Medium", 70, 2), "y": ("Pretendard", 90, 4), "r": ("Pretendard", 92, 4), "Y": big, "R": big}
    if heavy:
        fonts.update({"w": ("Black Han Sans", 92, 6), "y": ("Black Han Sans", 104, 7), "r": ("Black Han Sans", 104, 7)})
    for k, (fn, sz, ol) in fonts.items():
        head.append("Style: %s,%s,%d,%s,&H00FFFFFF,&H00000000,&H60000000,%d,0,0,0,100,100,%s,0,1,%d,3,5,20,20,0,1"
                    % ({"Y": "BigY", "R": "BigR"}.get(k, k), fn, sz, COL[k], -1 if fn == "Pretendard" else 0,
                       "-2" if fn != "Black Han Sans" else "0", ol))
    head += ["", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]

    def tm(t):
        cs = max(0, int(round(t * 100)))
        return "%d:%02d:%02d.%02d" % (cs // 360000, cs // 6000 % 60, cs // 100 % 60, cs % 100)

    for s, e, t, st, y in cues:
        t = re.sub(r"[{}\\\r\n]+", " ", t).strip()
        if not t:
            continue
        size = min(fonts[st][1], int(970 / max(0.5, _units(t))))
        tag = "\\an5\\fs%d" % size
        if st == "r" and t.endswith("?"):      # 의문형 빨강은 흐릿하게 밀려 들어온다
            tag += "\\move(800,%d,540,%d,0,200)\\blur14\\t(0,200,\\blur0.6)" % (y * 1920, y * 1920)
        else:
            tag += "\\pos(540,%d)\\blur0.6" % (y * 1920)
            if st != "w":
                tag += "\\fscx78\\fscy78\\t(0,110,\\fscx107\\fscy107)\\t(110,190,\\fscx100\\fscy100)"
        head.append("Dialogue: 0,%s,%s,%s,,0,0,0,,{%s}%s" % (tm(s), tm(e), {"Y": "BigY", "R": "BigR"}.get(st, st), tag, t))
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(head) + "\n")


# ---------------------------------------------------------------- 컷 나누기
ZOOM = {"w": (1.0, 1.16), "y": (1.22, 1.34), "r": (1.22, 1.22), "Y": (1.45, 1.45), "R": (1.7, 1.7)}


def plan(clips, fps):
    """→ (컷 목록, 소리 토막 목록, 총 프레임). 화면은 자막 단위, 소리는 이어진 구간 단위로 자른다."""
    shots, sounds, T, k = [], [], 0, 0
    for c in clips:
        cues = sorted(c.get("cues") or [], key=lambda q: q["s"])
        for s, e in c["parts"]:
            n = max(1, int(round((e - s) * fps)))
            sounds.append({"key": c["key"], "s": s, "n": n, "at": T})
            inside = [q for q in cues if s - 0.05 <= (q["s"] + q["e"]) / 2 < e + 0.05]
            cut = [0]
            for q in inside[1:]:
                f = int(round((q["s"] - s) * fps))
                cut.append(max(cut[-1] + 1, min(n, f)))
            cut.append(n)
            for i in range(len(cut) - 1):
                if cut[i + 1] <= cut[i]:
                    continue
                q = inside[i] if i < len(inside) else None
                st = q["st"] if q and q.get("st") in COL else "w"
                shots.append({"key": c["key"], "s": s + cut[i] / fps, "n": cut[i + 1] - cut[i], "at": T + cut[i], "st": st,
                              "t": q["t"] if q else "", "f": q.get("f") if q else None, "z": ZOOM[st][k % 2], "punch": st != "w" or k % 4 == 3 or not shots,
                              "end": T + min(cut[i + 1], max(cut[i] + 4, int(round((q["e"] - s + 0.12) * fps)))) if q else 0})
                k += 1
            T += n
    return shots, sounds, T


def shot_filter(sh, info, focus, look, root, fps, W=1080, H=1920):
    fx, fy, base = focus
    n = max(1, sh["n"])
    if base == 0:       # 전체 보이기: 흐린 배경 위에 원본을 얹는다
        pre = ("%s," % HDR if info.get("hdr") and not look else "") + (lut_filter(root, info["full"]) + "," if look else "")
        k = min(1.22, sh["z"])
        return ("%ssplit[a][b];[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=12,eq=brightness=-0.10,"
                "scale=%d:%d[bg];[b]scale=w='trunc(min(%d/iw\\,%d/ih)*%.3f*iw/2)*2':h=-2:flags=bicubic,crop=w='min(iw\\,%d)':h='min(ih\\,%d)'[fg];"
                "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" % (pre, W, H, W, H, k, W, H))
    z = max(1.0, base * sh["z"])
    # 원본이 작으면 너무 확대해 뭉개지지 않게 제한한다
    asp = info["width"] / float(info["height"])
    srcw = min(info["width"], info["height"] * 0.5625)
    z = min(z, max(1.35, srcw / W * 1.45))
    pre = 0.87 if sh["punch"] and z * 0.87 >= 1 else 1.0
    x, y, w, h = window(z * pre, fx, fy, asp)
    # 확대 도중에도 초점이 제자리에 있도록 창 안에서 초점 위치를 구해 zoompan 의 중심으로 쓴다
    px, py = min(max((fx - x) / w, 0), 1), min(max((fy - y) / h, 0), 1)
    zexp = "(1+%.4f*(1-pow(1-min(on/5,1),3)))*(1+0.04*on/%d)" % (1 / pre - 1, n)
    f = "crop=w='floor(iw*%.5f/2)*2':h='floor(ih*%.5f/2)*2':x='iw*%.5f':y='ih*%.5f'" % (w, h, x, y)
    if look:
        f += "," + lut_filter(root, info["full"])
    elif info.get("hdr"):
        f += "," + HDR
    f += ",scale=%d:%d:flags=bicubic,setsar=1,zoompan=z='%s':x='(iw-iw/zoom)*%.4f':y='(ih-ih/zoom)*%.4f':d=1:s=%dx%d:fps=%s" % (
        W * 2, H * 2, zexp, px, py, W, H, fps)
    if sh["st"] in "rR":
        f += ",setsar=1,format=rgb24,vignette=angle=%s" % ("PI/4" if sh["st"] == "R" else "PI/5")
    return f + ",setsar=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"


# ---------------------------------------------------------------- 전체
def run_job(job, cfg, root, uploads_dir, set_progress, log, is_cancelled):
    spec, jdir = job["spec"], job["dir"]
    ff, fp = ffutil.find_tool("ffmpeg", cfg.get("ffmpeg")), ffutil.find_tool("ffprobe", cfg.get("ffprobe"))
    if not ff or not fp:
        raise RuntimeError("FFmpeg 를 찾지 못했습니다. start.bat 을 다시 실행해 주세요.")

    def check():
        if is_cancelled():
            raise Cancelled()

    def upath(key):
        p = os.path.join(uploads_dir, re.sub(r"[^A-Za-z0-9_.-]", "", str(key or "")))
        if not key or not os.path.isfile(p):
            raise RuntimeError("올린 파일을 찾지 못했습니다. 원본을 다시 올려 주세요.")
        return p

    set_progress(2, "원본 확인 중…")
    clips, infos, rate = [], {}, 0
    for c in spec.get("clips") or []:
        key = c.get("key")
        if key not in infos:
            infos[key] = ffutil.probe(fp, upath(key))
            v, infos[key]["full"], turned = probe_fps(fp, upath(key))
            infos[key]["hdr"] = probe_fps.hdr
            if turned:      # 카메라를 세워 찍은 원본: FFmpeg 가 돌려서 풀기 때문에 가로·세로를 바꿔 계산한다
                infos[key]["width"], infos[key]["height"] = infos[key]["height"], infos[key]["width"]
            rate = rate or v
            if not infos[key]["width"]:
                raise RuntimeError("영상이 들어 있는 파일이 필요합니다.")
        parts = [[max(0.0, float(a)), min(float(b), infos[key]["duration"] or 1e9)] for a, b in c.get("parts") or []]
        parts = [p for p in parts if p[1] - p[0] > 0.1]
        if parts:
            clips.append({"key": key, "parts": parts, "cues": [
                {"s": float(q["s"]), "e": float(q["e"]), "t": "" if spec.get("plain") else str(q.get("t") or "")[:60],
                 "st": "w" if spec.get("plain") else q.get("st") or "w", "f": q.get("f")} for q in c.get("cues") or []]})
    if not clips:
        raise RuntimeError("쓸 대사를 하나 이상 골라 주세요.")
    fps, rstr = (24000 / 1001.0, "24000/1001") if rate and rate < 24.5 else (25.0, "25") if rate and rate < 25.5 else (30.0, "30")
    shots, sounds, T = plan(clips, fps)
    foc = spec.get("focus") or {}
    for s in shots:
        s["asp"] = infos[s["key"]]["width"] / float(infos[s["key"]]["height"] or 1)
    if spec.get("plain"):
        for s in shots:
            s.update(z=1.0, punch=False)

    def focus(sh):
        if spec.get("plain"):
            a = infos[sh["key"]]
            return 0.5, 0.4, 1.0 if a["width"] / float(a["height"]) < 0.62 else 0.0
        v = sh.get("f") or foc.get(sh["key"]) or [0.5, 0.4, 1.2]
        z = float(v[2])
        return min(max(float(v[0]), 0), 1), min(max(float(v[1]), 0), 1), 0.0 if z == 0 else min(max(z, 1), 2.6)

    # 1) 컷 렌더 (5~70%)
    look, files, done = bool(spec.get("look")), ["s%03d.mkv" % i for i in range(len(shots))], [0]

    def one(i):
        check()
        sh = shots[i]
        ffutil.run([ff, "-ss", "%.4f" % sh["s"], "-t", "%.4f" % (sh["n"] / fps + 0.3), "-i", upath(sh["key"]), "-map", "0:v:0", "-an",
                    "-vf", "fps=%s,tpad=stop_mode=clone:stop_duration=1,%s" % (rstr, shot_filter(sh, infos[sh["key"]], focus(sh), look, root, rstr)),
                    "-frames:v", str(sh["n"]), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", files[i]], cwd=jdir, log=log)
        done[0] += sh["n"]
        set_progress(5 + 65.0 * done[0] / T, "컷 만드는 중… (%d개)" % len(shots))

    with ThreadPoolExecutor(max_workers=3) as pool:
        for fu in [pool.submit(one, i) for i in range(len(shots))]:
            fu.result()

    # 2) 마무리 화면: 올린 영상이 있으면 그것, 없으면 마지막 장면을 흐리게 깔고 글자만
    end = spec.get("ending") or {}
    e1, e2 = str(end.get("line1") or "").strip()[:40], str(end.get("line2") or "").strip()[:40]
    en = 0
    if end.get("key") or e1 or e2:
        check()
        set_progress(71, "마무리 화면 만드는 중…")
        if end.get("key"):
            d = min(6.0, ffutil.probe(fp, upath(end["key"]))["duration"] or 3.0)
            src, vf = ["-t", _f(d), "-i", upath(end["key"])], "fps=%s,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920" % rstr
        else:
            d = 3.2
            src, vf = ["-sseof", "-0.2", "-i", files[-1]], ("fps=%s,select='eq(n,0)',loop=loop=-1:size=1,setpts=N/(%s)/TB,"
                                                           "gblur=sigma=22,eq=brightness=-0.09" % (rstr, rstr))
        en = int(round(d * fps))
        ffutil.run([ff, *src, "-map", "0:v:0", "-an", "-vf", vf + ",tpad=stop_mode=clone:stop_duration=1,setsar=1,format=yuv420p",
                    "-frames:v", str(en), "-r", rstr, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "end.mkv"], cwd=jdir, log=log)
        files.append("end.mkv")
    D, V = (T + en) / fps, T / fps

    # 3) 자막
    cues = [(s["at"] / fps, s["end"] / fps, s["t"], s["st"], cap_y(s)) for s in shots if s["t"]]
    if en:
        cues += [(V + 0.05, D, e1, "w", 0.500), (V + 0.05, D, e2, "y", 0.555)]
    write_ass(os.path.join(jdir, "ad.ass"), cues, spec.get("style") == "hook")
    job["subLines"] = len([c for c in cues if c[2]])

    # 4) 소리 + 최종 인코딩 (75~100%)
    check()
    set_progress(74, "소리 다듬는 중…")
    with open(os.path.join(jdir, "list.txt"), "w", encoding="utf-8") as f:
        f.write("".join("file '%s'\n" % x for x in files))
    args, L, idx = [ff], [], 0
    for i, a in enumerate(sounds):
        d = a["n"] / fps
        if infos[a["key"]]["hasAudio"] and not spec.get("mute"):
            args += ["-ss", "%.4f" % a["s"], "-t", "%.4f" % d, "-i", upath(a["key"])]
        else:
            args += ["-f", "lavfi", "-t", "%.4f" % d, "-i", "anullsrc=r=48000:cl=stereo"]
        L.append("[%d:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=0:%.5f,"
                 "afade=t=in:d=0.015,afade=t=out:st=%.5f:d=0.015[a%d]" % (i, d, max(0, d - 0.015), i))
    idx = len(sounds)
    voiced = any(infos[a["key"]]["hasAudio"] for a in sounds) and not spec.get("mute")
    L.append("%sconcat=n=%d:v=0:a=1,highpass=f=80,speechnorm=p=0.8:e=5:r=0.001,"
             "acompressor=threshold=-20dB:ratio=3:attack=8:release=120,loudnorm=I=-15:TP=-2:LRA=7,aresample=48000,"
             "apad=whole_dur=%.4f,atrim=0:%.4f,asplit=2[vo][vk]" % ("".join("[a%d]" % i for i in range(idx)), idx, D, D))
    mix = ["[vo]"]
    if spec.get("bgm") and spec["bgm"].get("key"):
        args += ["-stream_loop", "-1", "-i", upath(spec["bgm"]["key"])]
        L.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:%.4f,loudnorm=I=%d,aresample=48000[b0];"
                 "[b0][vk]sidechaincompress=threshold=0.05:ratio=2:attack=20:release=300,afade=t=out:st=%.3f:d=0.8[bg]" % (idx, D, -29 if voiced else -16, max(0, D - 0.85)))
        mix.append("[bg]")
        idx += 1
    else:
        L.append("[vk]anullsink")
    if spec.get("sfx", True):
        hits = []
        for s in shots:
            t = s["at"] / fps
            if s["punch"]:
                hits.append(("whoosh", t - 0.12, 0.17))
            hits += {"R": [("boom", t, 0.5)], "r": [("boom", t, 0.3)], "Y": [("ding", t, 0.16)], "y": [("pop", t, 0.2)]}.get(s["st"], [])
        if en:
            hits += [("whoosh", V - 0.15, 0.22), ("ding", V + 0.1, 0.16)]
        for name in sorted({h[0] for h in hits}):
            hs = [h for h in hits if h[0] == name]
            args += ["-i", os.path.join(root, "sfx", name + ".wav")]
            L.append("[%d:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=%d%s" % (idx, len(hs), "".join("[%s%d]" % (name, j) for j in range(len(hs)))))
            for j, (_, t, g) in enumerate(hs):
                L.append("[%s%d]volume=%s,adelay=%d:all=1[%so%d]" % (name, j, g, max(0, int(t * 1000)), name, j))
                mix.append("[%so%d]" % (name, j))
            idx += 1
    L.append("%samix=inputs=%d:normalize=0:duration=longest,atrim=0:%.4f,alimiter=limit=0.87:level=false,aresample=48000[a]" % ("".join(mix), len(mix), D))
    graph = os.path.join(jdir, "audio.txt")
    with open(graph, "w", encoding="utf-8") as f:
        f.write(";\n".join(L))
    ffutil.run(args + ["-/filter_complex", graph, "-map", "[a]", "-c:a", "pcm_s16le", "mix.wav"], cwd=jdir, log=log)
    check()

    args = [ff, "-f", "concat", "-safe", "0", "-i", "list.txt", "-i", "mix.wav"]
    vf = "[0:v]setpts=N/(%s)/TB[v0]" % rstr
    cur = "[v0]"
    if spec.get("titleKey"):
        args += ["-i", upath(spec["titleKey"])]
        vf += ";%s[2:v]overlay=0:0:enable='lt(t,%.4f)'[v1]" % (cur, V - 0.001)
        cur = "[v1]"
    vf += ";%ssubtitles=filename='%s':fontsdir='%s',format=yuv420p[v]" % (
        cur, _filter_path(os.path.join(jdir, "ad.ass")), _filter_path(os.path.join(root, "fonts")))
    rc = cfg.get("render", {})
    ffutil.run(args + ["-filter_complex", vf, "-map", "[v]", "-map", "1:a", "-r", rstr, "-frames:v", str(T + en),
                       "-c:v", "libx264", "-preset", "medium", "-crf", str(rc.get("crf", 18)), "-profile:v", "high", "-pix_fmt", "yuv420p",
                       "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
                       "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "out.mp4"], cwd=jdir, duration=D,
               on_progress=lambda r: set_progress(78 + 21 * r, "고화질로 저장하는 중…"), log=log)
    for x in files + ["mix.wav"]:
        try:
            os.remove(os.path.join(jdir, x))
        except OSError:
            pass
    out = os.path.join(jdir, "out.mp4")
    job["result"] = {"duration": round(D, 2), "width": 1080, "height": 1920, "fps": round(fps, 2), "size": os.path.getsize(out), "pieces": len(shots)}
    return out
