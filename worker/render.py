"""9:16 쇼츠 렌더 파이프라인 (네이티브 FFmpeg).

1) 조각 단위 렌더  : 원본 구간을 빠르게 찾아(-ss) 9:16 으로 맞추고(블러 배경/크롭) 부드러운 줌인(Ken Burns)
2) 이어 붙이기     : 컷(또는 페이드/슬라이드 전환) + 배속
3) 음성 인식       : 붙인 결과의 음성을 faster-whisper 로 → 출력 시간 그대로 단어 자막(.ass)
4) 최종 인코딩     : 상단 훅 오버레이 · 단어 자막 · 진행 바 · BGM 자동 덕킹 · 음량 정규화 · 고화질 H.264
"""
import os
import re
import shutil

import ffutil
import subtitles


class Cancelled(Exception):
    pass


def _f(x):
    return ("%.3f" % float(x)).rstrip("0").rstrip(".") or "0"


def _even(n):
    n = int(round(n))
    return n - (n % 2)


# ---------------------------------------------------------------- 무음 점프컷
def detect_keeps(ffmpeg, src, s, e, min_sil=0.35, pad=0.08, log=None):
    """구간 [s,e] 안에서 말하는 부분만 남긴 조각 목록(원본 초)."""
    d = max(0.1, e - s)
    # 평균 음량을 보고 무음 기준을 정한다 (녹음마다 바닥 소음이 다르므로)
    txt = ffutil.run([ffmpeg, "-ss", _f(s), "-t", _f(d), "-i", src, "-vn", "-af", "volumedetect", "-f", "null", "-"])
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", txt)
    mean = float(m.group(1)) if m else -30.0
    thr = max(-55.0, min(-28.0, mean - 14.0))
    txt = ffutil.run([ffmpeg, "-ss", _f(s), "-t", _f(d), "-i", src, "-vn",
                      "-af", "silencedetect=n=%sdB:d=%s" % (_f(thr), _f(min_sil)), "-f", "null", "-"])
    sil = []
    st = None
    for line in txt.splitlines():
        a = re.search(r"silence_start:\s*(-?[\d.]+)", line)
        b = re.search(r"silence_end:\s*(-?[\d.]+)", line)
        if a:
            st = max(0.0, float(a.group(1)))
        if b and st is not None:
            sil.append((st, float(b.group(1))))
            st = None
    if st is not None:
        sil.append((st, d))
    keeps, t = [], 0.0
    for a, b in sil:
        if a - t > 0.12:
            keeps.append((max(0.0, t - pad), min(d, a + pad)))
        t = b
    if d - t > 0.12:
        keeps.append((max(0.0, t - pad), d))
    # 너무 가까운 조각은 합친다
    merged = []
    for a, b in keeps:
        if merged and a - merged[-1][1] < 0.05:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    if not merged:
        merged = [(0.0, d)]
    removed = d - sum(b - a for a, b in merged)
    if log:
        log("무음 컷: 기준 %.1fdB, 조각 %d개, %.1f초 제거" % (thr, len(merged), removed))
    return [{"s": s + a, "e": s + b} for a, b in merged], removed


# ---------------------------------------------------------------- 1) 조각 렌더
def _frame_chain(layout, W, H):
    """[in] → 9:16 W×H 프레임 필터 문자열 (입력 라벨 [src], 출력 [fr])."""
    if layout == "crop":
        return ("[src]scale=%d:%d:force_original_aspect_ratio=increase:flags=bicubic,crop=%d:%d,setsar=1[fr]"
                % (W, H, W, H))
    q, r = _even(W / 4), _even(H / 4)
    return (
        "[src]split=2[ba][bb];"
        "[ba]scale=%d:%d:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=%d:%d,"
        "gblur=sigma=9,eq=brightness=-0.06:saturation=1.1,scale=%d:%d:flags=bicubic,setsar=1[bg];"
        "[bb]scale=%d:%d:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[fg];"
        "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[fr]"
        % (q, r, q, r, W, H, W, H)
    )


def render_piece(ctx, idx, piece, out_path):
    ff, W, H, fps = ctx["ffmpeg"], ctx["W"], ctx["H"], ctx["fps"]
    src = piece["path"]
    is_img = piece.get("type") == "image"
    d = max(0.1, piece["e"] - piece["s"]) if not is_img else max(0.5, float(piece.get("dur") or 3))
    n = max(1, int(round(d * fps)))
    args = [ff]
    if is_img:
        args += ["-loop", "1", "-framerate", str(fps), "-t", _f(d), "-i", src]
    else:
        args += ["-ss", _f(piece["s"]), "-t", _f(d), "-i", src]
    has_audio = (not is_img) and piece.get("hasAudio", True)
    if not has_audio:
        args += ["-f", "lavfi", "-t", _f(d), "-i", "anullsrc=r=48000:cl=stereo"]
    chain = "[0:v]fps=%d,format=yuv420p[src];" % fps + _frame_chain(ctx["layout"], W, H)
    # Ken Burns: 2배로 키운 뒤 zoompan → 정수 좌표 떨림을 줄인 부드러운 줌
    kb = ctx.get("kenBurns", True)
    z0, z1 = 1.0, (piece.get("zoom") or (1.12 if is_img else ctx.get("zoomLevel", 1.06)))
    if piece.get("zoomOut"):
        z0, z1 = z1, z0
    if kb and abs(z1 - z0) > 0.001:
        chain += (";[fr]scale=%d:%d:flags=bicubic,zoompan=z='%s+(%s)*on/%d':"
                  "x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=%dx%d:fps=%d,setsar=1[vout]"
                  % (W * 2, H * 2, _f(z0), _f(z1 - z0), max(1, n - 1), W, H, fps))
    else:
        chain += ";[fr]null[vout]"
    aidx = "1:a" if not has_audio else "0:a:0"
    chain += ";[%s]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:%s,asetpts=PTS-STARTPTS[aout]" % (aidx, _f(d))
    args += ["-filter_complex", chain, "-map", "[vout]", "-map", "[aout]",
             "-frames:v", str(n), "-r", str(fps),
             "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
             "-c:a", "pcm_s16le", out_path]
    ffutil.run(args, cwd=ctx["dir"], duration=d, on_progress=ctx.get("piece_progress"), log=ctx["log"])
    return n / float(fps)


# ---------------------------------------------------------------- 2) 이어 붙이기
def join_pieces(ctx, files, durs, out_path):
    ff, fps = ctx["ffmpeg"], ctx["fps"]
    tempo = float(ctx.get("tempo") or 1.0)
    tr = ctx.get("transition", {}) or {}
    ttype = tr.get("type", "none")
    td = float(tr.get("dur") or 0.25)
    args = [ff]
    for f in files:
        args += ["-i", f]
    n = len(files)
    lines = []
    if n == 1:
        lines.append("[0:v]null[vj];[0:a]anull[aj]")
        total = durs[0]
    elif ttype in ("fade", "slide", "zoom") and min(durs) > td * 2.2:
        name = {"fade": "fade", "slide": "slideleft", "zoom": "zoomin"}[ttype]
        cur_v, cur_a = "[0:v]", "[0:a]"
        acc = durs[0]
        for i in range(1, n):
            off = acc - td
            lines.append("%s[%d:v]xfade=transition=%s:duration=%s:offset=%s[xv%d]" % (cur_v, i, name, _f(td), _f(off), i))
            lines.append("%s[%d:a]acrossfade=d=%s:c1=tri:c2=tri[xa%d]" % (cur_a, i, _f(td), i))
            cur_v, cur_a = "[xv%d]" % i, "[xa%d]" % i
            acc = acc + durs[i] - td
        lines.append("%snull[vj];%sanull[aj]" % (cur_v, cur_a))
        total = acc
    else:
        cat = "".join("[%d:v][%d:a]" % (i, i) for i in range(n))
        lines.append("%sconcat=n=%d:v=1:a=1[vj][aj]" % (cat, n))
        total = sum(durs)
    if abs(tempo - 1.0) > 0.001:
        lines.append("[vj]setpts=PTS/%s[vt];[aj]atempo=%s[at]" % (_f(tempo), _f(tempo)))
        vl, al = "[vt]", "[at]"
        total = total / tempo
    else:
        vl, al = "[vj]", "[aj]"
    args += ["-filter_complex", ";".join(lines), "-map", vl, "-map", al, "-r", str(fps),
             "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
             "-c:a", "pcm_s16le", out_path]
    ffutil.run(args, cwd=ctx["dir"], duration=total, on_progress=ctx.get("join_progress"), log=ctx["log"])
    return total


def cut_ranges(ctx, src, D, cuts, out_path):
    """이어 붙인 영상에서 cuts [(s,e)] 구간을 빼고 다시 붙인다. 새 길이를 돌려준다."""
    keeps, t = [], 0.0
    for s, e in sorted(cuts):
        if s - t > 0.05:
            keeps.append((t, s))
        t = max(t, e)
    if D - t > 0.05:
        keeps.append((t, D))
    if not keeps:
        return D
    L = []
    for i, (a, b) in enumerate(keeps):
        L.append("[0:v]trim=start=%s:end=%s,setpts=PTS-STARTPTS[v%d]" % (_f(a), _f(b), i))
        # 이음새 '딱' 소리 방지용 아주 짧은 페이드
        fd = min(0.012, (b - a) / 4)
        L.append("[0:a]atrim=start=%s:end=%s,asetpts=PTS-STARTPTS,afade=t=in:d=%s,afade=t=out:st=%s:d=%s[a%d]"
                 % (_f(a), _f(b), _f(fd), _f(max(0, b - a - fd)), _f(fd), i))
    L.append("%sconcat=n=%d:v=1:a=1[v][a]" % ("".join("[v%d][a%d]" % (i, i) for i in range(len(keeps))), len(keeps)))
    total = sum(b - a for a, b in keeps)
    ffutil.run([ctx["ffmpeg"], "-i", src, "-filter_complex", ";".join(L), "-map", "[v]", "-map", "[a]",
                "-r", str(ctx["fps"]), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
                "-c:a", "pcm_s16le", out_path], cwd=ctx["dir"], log=ctx["log"])
    return total


# ---------------------------------------------------------------- 4) 최종 인코딩
def _filter_path(p):
    """subtitles 필터 인자용 경로 (윈도우 드라이브 콜론 이스케이프)."""
    p = p.replace("\\", "/")
    return p.replace(":", "\\:")


def final_encode(ctx, base, D, out_path, ass=None, overlay=None, bar=None, bgm=None):
    ff, W, H, fps = ctx["ffmpeg"], ctx["W"], ctx["H"], ctx["fps"]
    rc = ctx["render"]
    args = [ff, "-i", base]
    idx = 1
    ov_i = bar_i = bgm_i = None
    if overlay:
        args += ["-loop", "1", "-framerate", str(fps), "-t", _f(D), "-i", overlay]
        ov_i, idx = idx, idx + 1
    if bar:
        args += ["-loop", "1", "-framerate", str(fps), "-t", _f(D), "-i", bar]
        bar_i, idx = idx, idx + 1
    if bgm:
        args += ["-stream_loop", "-1", "-i", bgm["path"]]
        bgm_i, idx = idx, idx + 1
    L = []
    cur = "[0:v]"
    if ov_i is not None:
        L.append("%s[%d:v]overlay=0:0:format=auto:eof_action=repeat[v1]" % (cur, ov_i))
        cur = "[v1]"
    if ass:
        L.append("%ssubtitles=filename='%s':fontsdir='%s'[v2]" % (cur, _filter_path(ass), _filter_path(ctx["fontsDir"])))
        cur = "[v2]"
    if bar_i is not None:
        L.append("%s[%d:v]overlay=x='-W+W*t/%s':y=H-h:eof_action=repeat[v3]" % (cur, bar_i, _f(max(0.1, D))))
        cur = "[v3]"
    L.append("%sformat=yuv420p[v]" % cur)

    voice = "[0:a]"
    if rc.get("loudnorm", True):
        L.append("[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[vn]")
        voice = "[vn]"
    if bgm_i is not None:
        vol = max(0.0, min(1.0, float(bgm.get("volume", 0.25))))
        fade = min(0.8, D / 4)
        L.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:%s,asetpts=PTS-STARTPTS,"
                 "volume=%s,afade=t=in:st=0:d=0.3,afade=t=out:st=%s:d=%s[bg]"
                 % (bgm_i, _f(D), _f(vol * 1.6), _f(max(0, D - fade)), _f(fade)))
        if bgm.get("duck", True):
            # 목소리가 나오면 BGM 을 자동으로 줄인다 (사이드체인 컴프레서)
            L.append("%sasplit=2[vo][vsc]" % voice)
            L.append("[bg][vsc]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=400:makeup=1[bgd]")
            L.append("[vo][bgd]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]")
        else:
            L.append("%s[bg]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[a]" % voice)
    else:
        L.append("%sanull[a]" % voice)

    enc = rc.get("encoder", "libx264")
    if enc == "h264_qsv":
        venc = ["-c:v", "h264_qsv", "-preset", "veryslow", "-global_quality", str(int(rc.get("crf", 18)) + 2)]
    elif enc == "h264_nvenc":
        venc = ["-c:v", "h264_nvenc", "-preset", "p6", "-rc", "vbr", "-cq", str(int(rc.get("crf", 18)) + 1), "-b:v", "0"]
    else:
        venc = ["-c:v", "libx264", "-preset", rc.get("preset", "slow"), "-crf", str(rc.get("crf", 18)),
                "-profile:v", "high", "-level", "4.2"]
    args += ["-filter_complex", ";".join(L), "-map", "[v]", "-map", "[a]", "-t", _f(D), "-r", str(fps)]
    args += venc + ["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", rc.get("audioBitrate", "192k"), "-ar", "48000",
                    "-movflags", "+faststart", out_path]
    ffutil.run(args, cwd=ctx["dir"], duration=D, on_progress=ctx.get("final_progress"), log=ctx["log"])


# ---------------------------------------------------------------- 전체
def run_job(job, cfg, root, uploads_dir, set_progress, log, is_cancelled):
    spec = job["spec"]
    ff = ffutil.find_tool("ffmpeg", cfg.get("ffmpeg"))
    fp = ffutil.find_tool("ffprobe", cfg.get("ffprobe"))
    if not ff or not fp:
        raise RuntimeError("FFmpeg 를 찾지 못했습니다. start.bat 을 다시 실행하거나 config.json 의 ffmpeg 경로를 지정하세요.")
    rc = dict(cfg.get("render", {}))
    out = spec.get("output") or {}
    W = _even(out.get("width") or rc.get("width", 1080))
    H = _even(out.get("height") or rc.get("height", 1920))
    fps = int(out.get("fps") or rc.get("fps", 30))
    if fps not in (24, 25, 30, 50, 60):
        fps = 30
    jdir = job["dir"]

    def check():
        if is_cancelled():
            raise Cancelled()

    def upath(key):
        if not key:
            return None
        safe = re.sub(r"[^A-Za-z0-9_.-]", "", key)
        p = os.path.join(uploads_dir, safe)
        if not os.path.isfile(p):
            raise RuntimeError("올린 파일을 찾지 못했습니다: " + safe)
        return p

    ctx = {
        "ffmpeg": ff, "W": W, "H": H, "fps": fps, "dir": jdir, "log": log, "render": rc,
        "layout": "crop" if spec.get("layout") == "crop" else "blur",
        "tempo": float(spec.get("tempo") or 1.0),
        "kenBurns": (spec.get("kenBurns") or {}).get("on", True),
        "zoomLevel": float((spec.get("kenBurns") or {}).get("level") or 1.06),
        "transition": spec.get("transition") or {"type": "none"},
        "fontsDir": os.path.join(root, "fonts"),
    }

    # 조각 목록 (출력 순서)
    set_progress(2, "원본 확인 중…")
    pieces = []
    info_cache = {}
    for c in spec.get("clips") or []:
        path = upath(c.get("key"))
        if path not in info_cache:
            info_cache[path] = ffutil.probe(fp, path) if c.get("type") != "image" else {"hasAudio": False, "duration": 0}
        info = info_cache[path]
        if c.get("type") == "image":
            pieces.append({"type": "image", "path": path, "s": 0, "e": float(c.get("dur") or 3), "dur": float(c.get("dur") or 3)})
            continue
        s = max(0.0, float(c.get("s") or 0))
        e = float(c.get("e") or info["duration"])
        if info["duration"]:
            e = min(e, info["duration"])
        if e - s < 0.1:
            continue
        pieces.append({"type": "video", "path": path, "s": s, "e": e, "hasAudio": info["hasAudio"]})
    if not pieces:
        raise RuntimeError("렌더할 구간이 없습니다.")
    first = info_cache.get(pieces[0]["path"]) or {}
    log("원본: %sx%s %s %s, 오디오 %s" % (first.get("width"), first.get("height"), first.get("vcodec"),
                                     first.get("pix_fmt"), first.get("acodec") or "없음"))

    # 무음 점프컷 (조각이 하나뿐인 영상일 때)
    removed = 0.0
    if spec.get("jumpCut") and len(pieces) == 1 and pieces[0]["type"] == "video" and pieces[0]["hasAudio"]:
        set_progress(4, "무음 구간 분석 중…")
        p0 = pieces[0]
        min_sil = float((spec.get("silence") or {}).get("minSilence") or 0.35)
        keeps, removed = detect_keeps(ff, p0["path"], p0["s"], p0["e"], min_sil=min_sil, log=log)
        # 완성 길이 목표: 짧으면 끝을 늘려 다시 분석, 길면 말이 멈춘 지점에서 자른다.
        # (반복·NG 삭제로 조금 더 짧아질 수 있어 목표의 10% 여유를 더 잡는다)
        target = float(spec.get("targetSec") or 0)
        src_dur = float((info_cache.get(p0["path"]) or {}).get("duration") or 0)
        tempo = float(spec.get("tempo") or 1.0)
        if target > 0:
            want = target * 1.1 if spec.get("dedupe", True) else target
            end = p0["e"]
            for _ in range(3):
                kept = sum(k["e"] - k["s"] for k in keeps)
                if kept / tempo >= want * 0.95 or not src_dur or end >= src_dur - 0.2:
                    break
                ratio = max(0.35, kept / max(0.5, end - p0["s"]))
                end = min(src_dur, end + (want - kept / tempo) * tempo / ratio * 1.08 + 1.5)
                set_progress(4, "목표 %d초에 맞춰 구간 늘리는 중…" % int(target))
                keeps, removed = detect_keeps(ff, p0["path"], p0["s"], end, min_sil=min_sil, log=log)
            limit = want * tempo
            acc, cut = 0.0, []
            for k in keeps:
                ln = k["e"] - k["s"]
                if cut and acc + ln > limit + 1.2:
                    break
                cut.append(k)
                acc += ln
            if cut:
                keeps = cut
                removed = max(0.0, (keeps[-1]["e"] - p0["s"]) - acc)
            log("목표 %d초 → 원본 %.1f~%.1f초, 남길 말 %.1f초" % (int(target), p0["s"], keeps[-1]["e"], acc))
        pieces = [dict(p0, s=k["s"], e=k["e"]) for k in keeps]
    check()

    # 긴 조각은 몇 초마다 나눠 줌을 번갈아(줌인/줌아웃) 준다 → 화면이 계속 살아 있게
    every = float((spec.get("kenBurns") or {}).get("every") or 4.0)
    split = []
    for p in pieces:
        if p["type"] == "video" and every > 0 and p["e"] - p["s"] > every * 1.5:
            t = p["s"]
            while t < p["e"] - 0.05:
                e = min(p["e"], t + every)
                if p["e"] - e < every * 0.4:
                    e = p["e"]
                split.append(dict(p, s=t, e=e))
                t = e
        else:
            split.append(p)
    for i, p in enumerate(split):
        p["zoomOut"] = (i % 2 == 1)
    pieces = split

    # 1) 조각 렌더 (전체 진행률 5~55%)
    total_src = sum((p["e"] - p["s"]) for p in pieces) or 1
    done_src = [0.0]
    files, durs = [], []
    for i, p in enumerate(pieces):
        check()
        span = p["e"] - p["s"]

        def pp(r, span=span):
            set_progress(5 + 50 * (done_src[0] + r * span) / total_src,
                         "조각 렌더 %d/%d" % (len(files) + 1, len(pieces)))
        ctx["piece_progress"] = pp
        outp = os.path.join(jdir, "p%03d.mkv" % i)
        durs.append(render_piece(ctx, i, p, outp))
        files.append(outp)
        done_src[0] += span

    # 2) 이어 붙이기 (55~62%)
    check()
    ctx["join_progress"] = lambda r: set_progress(55 + 7 * r, "컷 이어 붙이는 중…")
    base = os.path.join(jdir, "base.mkv")
    D = join_pieces(ctx, files, durs, base)
    for f in files:
        try:
            os.remove(f)
        except OSError:
            pass

    # 3) 음성 인식 → (반복·NG 문장 삭제) → 단어 자막 (62~75%)
    ass = None
    sub = spec.get("subtitles") or {}
    dedupe_on = spec.get("dedupe", True)
    if sub.get("on", True) or dedupe_on:
        check()
        set_progress(63, "음성 인식 중… (처음 한 번은 모델을 불러오느라 오래 걸립니다)")
        wav = os.path.join(jdir, "voice16k.wav")
        ffutil.run([ff, "-i", base, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], cwd=jdir)
        audio = subtitles.read_wav(wav)
        sents = subtitles.transcribe_audio(cfg, root, audio)
        log("음성 인식: 문장 %d개" % len(sents))
        cuts = []
        if dedupe_on and sents:
            check()
            set_progress(69, "반복·NG 문장 찾는 중…")
            sents, cuts = subtitles.dedupe(cfg, root, audio, sents, log=log)
        if cuts:
            set_progress(71, "반복 문장 %d개 잘라내는 중…" % len(cuts))
            base2 = os.path.join(jdir, "base2.mkv")
            D = cut_ranges(ctx, base, D, cuts, base2)
            try:
                os.remove(base)
            except OSError:
                pass
            base = base2
            job["removedRepeats"] = len(cuts)
            job["removedRepeatSec"] = round(sum(e - s for s, e in cuts), 1)
        words = subtitles.remap_after_cut(sents, cuts)
        job["words"] = words
        if words and sub.get("on", True):
            ass = os.path.join(jdir, "subs.ass")
            nseg = subtitles.write_ass(ass, words, W, H, accent=sub.get("accent") or "#FFD400",
                                       font=sub.get("font") or "pretendard",
                                       scale=float(sub.get("scale") or 1.0), pop=sub.get("pop", True),
                                       color=sub.get("color") or "#FFFFFF", hi_mode=sub.get("hiMode") or "color",
                                       outline=sub.get("outline", 2), pos=sub.get("pos") or "mid")
            log("자막 %d줄" % nseg)
            job["subLines"] = nseg
        set_progress(75, "자막 완성")

    # 4) 최종 인코딩 (75~100%)
    check()
    ctx["final_progress"] = lambda r: set_progress(75 + 24.5 * r, "고화질 인코딩 중…")
    bgm = None
    if spec.get("bgm") and spec["bgm"].get("key"):
        bgm = {"path": upath(spec["bgm"]["key"]), "volume": spec["bgm"].get("volume", 0.25),
               "duck": spec["bgm"].get("duck", True)}
    out_path = os.path.join(jdir, "out.mp4")
    final_encode(ctx, base, D, out_path, ass=ass,
                 overlay=upath(spec.get("overlayKey")), bar=upath(spec.get("barKey")), bgm=bgm)
    try:
        os.remove(base)
    except OSError:
        pass
    job["result"] = {"duration": round(D, 2), "width": W, "height": H, "fps": fps,
                     "size": os.path.getsize(out_path), "removedSilence": round(removed, 1),
                     "removedRepeats": job.get("removedRepeats", 0),
                     "removedRepeatSec": job.get("removedRepeatSec", 0),
                     "pieces": len(pieces)}
    return out_path
