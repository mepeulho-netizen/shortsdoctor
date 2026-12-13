"""쇼츠닥터 PC 워커 — 로컬 렌더 서버 (http://127.0.0.1:8787)

쇼츠닥터 웹 '편집 스튜디오'가 이 PC 의 워커에 영상과 편집 설정을 넘기면,
네이티브 FFmpeg + faster-whisper 로 고화질 9:16 쇼츠 MP4 를 만든다.

API
  GET  /health                 상태 (FFmpeg·인코더·Whisper 모델·대기 작업 수)
  HEAD /upload/{key}           이미 올린 파일인지 확인 (같은 원본은 다시 안 올림)
  PUT  /upload/{key}           파일 올리기 (본문 그대로 스트리밍 저장 — 수 GB 가능)
  POST /jobs                   렌더 작업 등록 → {id}
  GET  /jobs/{id}              진행률·상태 (폴링)
  POST /jobs/{id}/cancel       취소
  GET  /jobs/{id}/result       완성 MP4 (?download=1 이면 저장 대화상자)
  GET  /frame/{key}?t=초       원본의 한 장면 JPEG (브라우저가 재생 못 하는 카메라 원본 미리보기용)
"""
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

import uvicorn  # noqa: E402
from fastapi import FastAPI, HTTPException, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, Response  # noqa: E402

import ffutil  # noqa: E402
import render  # noqa: E402

VERSION = "1.0.0"


def load_config():
    with open(os.path.join(ROOT, "config.json"), encoding="utf-8") as f:
        return json.load(f)


CFG = load_config()
DATA = os.path.join(ROOT, CFG.get("dataDir", "data"))
UPLOADS = os.path.join(DATA, "uploads")
JOBS_DIR = os.path.join(DATA, "jobs")
OUTPUT = os.path.join(ROOT, CFG.get("outputDir", "output"))
for d in (UPLOADS, JOBS_DIR, OUTPUT):
    os.makedirs(d, exist_ok=True)

ALLOWED = set(CFG.get("allowedOrigins") or [])
KEY_RX = re.compile(r"^[A-Za-z0-9_.-]{4,120}$")


def cleanup_old():
    """keepDays 보다 오래된 업로드·작업 폴더를 지운다 (완성본 output/ 은 그대로)."""
    limit = time.time() - float(CFG.get("keepDays", 3)) * 86400
    for base in (UPLOADS, JOBS_DIR):
        for name in os.listdir(base):
            p = os.path.join(base, name)
            try:
                if os.path.getmtime(p) < limit:
                    shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
            except OSError:
                pass


# ------------------------------------------------------------------ 작업 큐
JOBS = {}
Q = queue.Queue()


def _worker_loop():
    while True:
        jid = Q.get()
        job = JOBS.get(jid)
        if not job or job["status"] == "cancelled":
            continue
        job["status"] = "running"
        job["startedAt"] = time.time()

        def set_progress(pct, msg):
            job["progress"] = round(max(job["progress"], min(99.5, pct)), 1)
            job["message"] = msg

        def log(line):
            job["log"].append(str(line)[-2000:])
            del job["log"][:-200]
            print("[%s] %s" % (jid[:6], str(line)[:300]), flush=True)

        try:
            out = render.run_job(job, CFG, ROOT, UPLOADS, set_progress, log,
                                 lambda: job["status"] == "cancelled")
            # 완성본은 output/ 에도 사람이 알아볼 이름으로 남긴다
            nice = "%s_%s.mp4" % (time.strftime("%Y%m%d_%H%M%S"), re.sub(r"[^\w가-힣-]+", "_", job.get("name") or "shorts")[:40])
            final = os.path.join(OUTPUT, nice)
            shutil.copyfile(out, final)
            job["outputPath"] = final
            job["status"] = "done"
            job["progress"] = 100
            job["message"] = "완료"
        except render.Cancelled:
            job["status"] = "cancelled"
            job["message"] = "취소됨"
        except Exception as e:  # noqa: BLE001
            job["status"] = "error"
            job["message"] = str(e).splitlines()[0][:200] if str(e) else "렌더 실패"
            job["error"] = str(e)[-1500:]
            log(traceback.format_exc())
        finally:
            job["finishedAt"] = time.time()


threading.Thread(target=_worker_loop, daemon=True).start()


# ------------------------------------------------------------------ 앱
app = FastAPI(title="ShortsDoctor PC Worker", version=VERSION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(ALLOWED),
    allow_methods=["GET", "POST", "PUT", "HEAD", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Length", "Content-Disposition"],
)


@app.middleware("http")
async def guard(request: Request, call_next):
    """허용한 사이트(쇼츠닥터)에서 온 요청만 받는다. 다른 웹사이트가 몰래 이 PC 워커를 쓰지 못하게."""
    origin = request.headers.get("origin")
    if origin and origin not in ALLOWED and request.method != "OPTIONS":
        return JSONResponse({"ok": False, "error": "origin not allowed"}, status_code=403)
    resp = await call_next(request)
    # 크롬 로컬 네트워크 접근(https 사이트 → 127.0.0.1) 허용 헤더
    resp.headers["Access-Control-Allow-Private-Network"] = "true"
    return resp


@app.get("/health")
def health():
    ff = ffutil.find_tool("ffmpeg", CFG.get("ffmpeg"))
    model_dir = os.path.join(ROOT, "models")
    has_model = os.path.isdir(model_dir) and any(
        n.startswith("models--") for n in os.listdir(model_dir))
    running = [j for j in JOBS.values() if j["status"] in ("queued", "running")]
    return {
        "ok": bool(ff),
        "service": "shortsdoctor-worker",
        "version": VERSION,
        "ffmpeg": ffutil.version(ff) if ff else "",
        "encoders": ffutil.encoders(ff) if ff else [],
        "render": CFG.get("render", {}),
        "whisper": {"model": CFG.get("whisper", {}).get("model"), "downloaded": has_model,
                    "device": CFG.get("whisper", {}).get("device")},
        "queue": len(running),
        "outputDir": OUTPUT,
    }


def _upath(key):
    if not KEY_RX.match(key or ""):
        raise HTTPException(400, "bad key")
    return os.path.join(UPLOADS, key)


@app.head("/upload/{key}")
def upload_exists(key: str):
    p = _upath(key)
    if os.path.isfile(p):
        os.utime(p, None)
        return Response(status_code=200, headers={"X-Size": str(os.path.getsize(p))})
    return Response(status_code=404)


@app.put("/upload/{key}")
async def upload(key: str, request: Request):
    p = _upath(key)
    tmp = p + ".part"
    n = 0
    with open(tmp, "wb") as f:
        async for chunk in request.stream():
            f.write(chunk)
            n += len(chunk)
    want = request.headers.get("x-file-size")
    if want and want.isdigit() and int(want) != n:
        os.remove(tmp)
        raise HTTPException(400, "size mismatch (%d != %s)" % (n, want))
    os.replace(tmp, p)
    return {"ok": True, "key": key, "size": n}


@app.post("/jobs")
async def create_job(request: Request):
    spec = await request.json()
    if not isinstance(spec, dict) or not spec.get("clips"):
        raise HTTPException(400, "clips required")
    jid = uuid.uuid4().hex[:12]
    jdir = os.path.join(JOBS_DIR, jid)
    os.makedirs(jdir, exist_ok=True)
    with open(os.path.join(jdir, "spec.json"), "w", encoding="utf-8") as f:
        json.dump(spec, f, ensure_ascii=False, indent=1)
    JOBS[jid] = {
        "id": jid, "dir": jdir, "spec": spec, "name": str(spec.get("name") or "shorts"),
        "status": "queued", "progress": 0, "message": "대기 중", "log": [],
        "createdAt": time.time(),
    }
    Q.put(jid)
    return {"ok": True, "id": jid, "position": Q.qsize()}


def _job(jid):
    job = JOBS.get(jid)
    if not job:
        raise HTTPException(404, "job not found")
    return job


@app.get("/jobs/{jid}")
def job_status(jid: str):
    j = _job(jid)
    took = (j.get("finishedAt") or time.time()) - j["startedAt"] if j.get("startedAt") else 0
    return {
        "ok": True, "id": jid, "status": j["status"], "progress": j["progress"], "message": j["message"],
        "result": j.get("result"), "outputPath": j.get("outputPath"), "error": j.get("error"),
        "subLines": j.get("subLines"), "seconds": round(took, 1), "log": j["log"][-6:],
    }


@app.post("/jobs/{jid}/cancel")
def job_cancel(jid: str):
    j = _job(jid)
    if j["status"] in ("queued", "running"):
        j["status"] = "cancelled"
    return {"ok": True}


@app.get("/jobs/{jid}/result")
def job_result(jid: str, download: int = 0):
    j = _job(jid)
    p = os.path.join(j["dir"], "out.mp4")
    if j["status"] != "done" or not os.path.isfile(p):
        raise HTTPException(409, "not ready")
    name = os.path.basename(j.get("outputPath") or "shorts.mp4")
    return FileResponse(p, media_type="video/mp4",
                        filename=name if download else None,
                        content_disposition_type="attachment" if download else "inline")


@app.get("/frame/{key}")
def frame(key: str, t: float = 0.0, w: int = 540):
    """브라우저가 재생 못 하는 원본(HEVC 10bit 등)의 한 장면 미리보기."""
    p = _upath(key)
    if not os.path.isfile(p):
        raise HTTPException(404, "not uploaded")
    ff = ffutil.find_tool("ffmpeg", CFG.get("ffmpeg"))
    w = max(160, min(1080, int(w)))
    out = subprocess.run(
        [ff, "-hide_banner", "-loglevel", "error", "-ss", "%.3f" % max(0.0, t), "-i", p, "-frames:v", "1",
         "-vf", "scale=%d:-2" % w, "-q:v", "4", "-f", "image2", "-c:v", "mjpeg", "pipe:1"],
        capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if out.returncode != 0 or not out.stdout:
        raise HTTPException(500, "frame failed")
    return Response(out.stdout, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


if __name__ == "__main__":
    cleanup_old()
    ff = ffutil.find_tool("ffmpeg", CFG.get("ffmpeg"))
    print("=" * 60)
    print(" 쇼츠닥터 PC 워커 v%s" % VERSION)
    print(" 주소      : http://%s:%s" % (CFG.get("host", "127.0.0.1"), CFG.get("port", 8787)))
    print(" FFmpeg    : %s" % (ffutil.version(ff) if ff else "없음! start.bat 을 다시 실행하세요"))
    print(" 인코더    : %s" % ", ".join(ffutil.encoders(ff) if ff else []))
    print(" 완성본    : %s" % OUTPUT)
    print(" 이 창을 닫으면 워커가 꺼집니다.")
    print("=" * 60, flush=True)
    uvicorn.run(app, host=CFG.get("host", "127.0.0.1"), port=int(CFG.get("port", 8787)), log_level="warning")
