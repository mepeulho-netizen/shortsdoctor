"""FFmpeg 찾기 · 실행(진행률) · 정보 읽기."""
import glob
import json
import os
import re
import shutil
import subprocess

_CACHE = {}


def _winget_guess(name):
    """winget 으로 설치한 FFmpeg 는 새 터미널을 열기 전까지 PATH 에 없을 수 있다."""
    base = os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Packages")
    hits = glob.glob(os.path.join(base, "Gyan.FFmpeg*", "*", "bin", name + ".exe"))
    hits += glob.glob(os.path.join(base, "BtbN.FFmpeg*", "*", "bin", name + ".exe"))
    return sorted(hits)[-1] if hits else ""


def find_tool(name, configured=""):
    if name in _CACHE:
        return _CACHE[name]
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        configured,
        os.path.join(here, "bin", name + ".exe"),
        shutil.which(name) or "",
        _winget_guess(name),
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            _CACHE[name] = c
            return c
    return ""


def run(args, cwd=None, duration=0.0, on_progress=None, log=None):
    """ffmpeg 실행. duration(초)을 주면 -progress 로 0~1 진행률을 콜백한다.
    실패하면 마지막 로그와 함께 RuntimeError."""
    cmd = [args[0], "-hide_banner", "-nostdin", "-nostats", "-y"]
    if on_progress and duration > 0:
        cmd += ["-progress", "pipe:1", "-stats_period", "0.5"]
    cmd += args[1:]
    if log:
        log("$ " + " ".join(_q(a) for a in cmd))
    p = subprocess.Popen(
        cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    tail = []

    def read_err():
        for raw in iter(p.stderr.readline, b""):
            line = raw.decode("utf-8", "replace").rstrip()
            if line:
                tail.append(line)
                if len(tail) > 20000:
                    del tail[:5000]

    import threading
    t = threading.Thread(target=read_err, daemon=True)
    t.start()
    for raw in iter(p.stdout.readline, b""):
        line = raw.decode("utf-8", "replace").strip()
        if on_progress and line.startswith("out_time_us="):
            try:
                us = int(line.split("=", 1)[1])
                on_progress(max(0.0, min(1.0, us / 1e6 / duration)))
            except ValueError:
                pass
    p.wait()
    t.join(timeout=2)
    if p.returncode != 0:
        msg = "\n".join(tail[-15:])
        if log:
            log(msg)
        raise RuntimeError("FFmpeg 실패 (code %s)\n%s" % (p.returncode, msg))
    return "\n".join(tail)


def _q(a):
    a = str(a)
    return '"%s"' % a if (" " in a or ";" in a) else a


def probe(ffprobe, path):
    out = subprocess.run(
        [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if out.returncode != 0:
        raise RuntimeError("영상 정보를 읽지 못했습니다: " + out.stderr.decode("utf-8", "replace")[-300:])
    data = json.loads(out.stdout.decode("utf-8", "replace") or "{}")
    v = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"
              and not (s.get("disposition") or {}).get("attached_pic")), None)
    a = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    dur = float((data.get("format") or {}).get("duration") or 0)
    return {
        "duration": dur,
        "width": int(v["width"]) if v else 0,
        "height": int(v["height"]) if v else 0,
        "vcodec": v.get("codec_name") if v else "",
        "pix_fmt": v.get("pix_fmt") if v else "",
        "hasAudio": a is not None,
        "acodec": a.get("codec_name") if a else "",
    }


def encoders(ffmpeg):
    try:
        out = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        txt = out.stdout.decode("utf-8", "replace")
        return [e for e in ("libx264", "h264_qsv", "h264_nvenc", "h264_amf") if re.search(r"\b%s\b" % e, txt)]
    except OSError:
        return []


def version(ffmpeg):
    try:
        out = subprocess.run([ffmpeg, "-version"], capture_output=True,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return out.stdout.decode("utf-8", "replace").splitlines()[0]
    except (OSError, IndexError):
        return ""
