/* =====================================================================
   쇼츠닥터 v6.1 · PC 워커 연결 (worker/server.py, http://127.0.0.1:8787)
   ---------------------------------------------------------------------
   - 이 PC 에서 worker/start.bat 이 켜져 있으면 '연결됨' 표시
   - 'PC 워커로 고화질 렌더링' → 원본을 PC 워커로 넘기고(같은 원본은 한 번만),
     편집 설정(구간·순서·제목 오버레이·BGM·배속·자막 색)을 보내 1080×1920 MP4 를 받는다
   - 연결이 안 되면 기존 브라우저 렌더링(쇼츠 MP4 생성)을 그대로 쓴다
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = ((root.SD_CONFIG || {}).EDIT || {}).pcWorker || {};
  var BASE = (CFG.url || 'http://127.0.0.1:8787').replace(/\/+$/, '');

  var st = { online: false, info: null, busy: false, jobId: '', timer: 0, cancel: false };

  function $(id) { return doc.getElementById(id); }
  function toast(msg, kind) { if (root.SD_UI && root.SD_UI.toast) root.SD_UI.toast(msg, kind || 'info'); }
  function sleep(ms) { return new Promise(function (r) { root.setTimeout(r, ms); }); }

  function timeoutSignal(ms) {
    if (root.AbortSignal && AbortSignal.timeout) return AbortSignal.timeout(ms);
    var c = new AbortController(); root.setTimeout(function () { c.abort(); }, ms); return c.signal;
  }

  async function api(path, opts) {
    opts = opts || {};
    var r = await fetch(BASE + path, Object.assign({ cache: 'no-store' }, opts));
    var j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok) throw new Error((j && (j.detail || j.error)) || ('HTTP ' + r.status));
    return j;
  }

  /* ---------------- 연결 상태 ---------------- */
  async function ping() {
    var was = st.online;
    try {
      st.info = await api('/health', { signal: timeoutSignal(1500) });
      st.online = !!(st.info && st.info.ok);
    } catch (e) {
      st.online = false; st.info = null;
    }
    if (was !== st.online || !st.painted) paint();
    return st.online;
  }

  function paint() {
    st.painted = true;
    var box = $('edPcw'); if (!box) return;
    box.classList.toggle('on', st.online);
    var s = $('edPcwState');
    if (s) {
      if (st.online) {
        var enc = (st.info.encoders || []).filter(function (e) { return e !== 'libx264'; });
        s.textContent = '연결됨 · FFmpeg' + (enc.length ? ' · 하드웨어 ' + enc.join('/').replace(/h264_/g, '') : '') +
          (st.info.queue ? ' · 대기 ' + st.info.queue : '');
      } else {
        s.textContent = '연결 안 됨';
      }
    }
    var help = $('edPcwHelp'); if (help) help.style.display = st.online ? 'none' : '';
    var opts = $('edPcwOpts'); if (opts) opts.style.display = st.online ? '' : 'none';
    syncBtn();
  }

  function syncBtn() {
    var b = $('edPcwRun'); if (!b) return;
    var E = root.SD_EDITOR;
    var hasFile = !!(E && E.state && E.state.file && E.state.duration);
    b.disabled = !st.online || st.busy || !hasFile;
    b.textContent = st.busy ? 'PC 워커 렌더링 중…' : 'PC 워커로 고화질 렌더링';
    var c = $('edPcwCancel'); if (c) c.style.display = st.busy ? '' : 'none';
  }

  function loop() {
    root.clearTimeout(st.timer);
    var visible = !doc.hidden && $('edPcw') && $('edPcw').offsetParent !== null;
    var p = visible ? ping() : Promise.resolve();
    p.then(function () {
      st.timer = root.setTimeout(loop, st.online ? 20000 : 6000);
    });
  }

  /* ---------------- 업로드 (같은 원본은 한 번만) ---------------- */
  function fileKey(file) {
    var base = String(file.name || 'video').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'video';
    var ext = (String(file.name || '').match(/\.[A-Za-z0-9]{2,4}$/) || ['.mp4'])[0];
    return base + '-' + file.size + '-' + (file.lastModified || 0) + ext.toLowerCase();
  }

  async function uploadIfNeeded(key, blob, onProg) {
    var h = await fetch(BASE + '/upload/' + encodeURIComponent(key), { method: 'HEAD', cache: 'no-store' });
    if (h.ok) { if (onProg) onProg(1); return; }
    await new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('PUT', BASE + '/upload/' + encodeURIComponent(key));
      x.setRequestHeader('X-File-Size', String(blob.size));
      x.upload.onprogress = function (e) { if (onProg && e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = function () { (x.status >= 200 && x.status < 300) ? resolve() : reject(new Error('업로드 실패 HTTP ' + x.status)); };
      x.onerror = function () { reject(new Error('PC 워커로 파일을 보내지 못했습니다.')); };
      x.send(blob);
    });
  }

  /* ---------------- 진행 표시 ---------------- */
  function prog(pct, msg) {
    var box = $('edPcwProg'); if (box) box.classList.add('on');
    var f = $('edPcwFill'); if (f) f.style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + '%';
    var p = $('edPcwPct'); if (p) p.textContent = Math.round(pct) + '%';
    var m = $('edPcwMsg'); if (m && msg) m.textContent = msg;
  }

  function seg(id) {
    var on = doc.querySelector('#' + id + ' button.on');
    return on ? on.getAttribute('data-v') : '';
  }

  /* ---------------- 렌더 ---------------- */
  async function run() {
    var E = root.SD_EDITOR;
    if (!E || !E.state || !E.state.file) { toast('먼저 영상 파일을 올려 주세요.', 'error'); return; }
    if (st.busy) return;
    var s = E.state;
    st.busy = true; st.cancel = false; syncBtn();
    var res = $('edPcwResult'); if (res) res.classList.remove('on');
    var err = $('edPcwErr'); if (err) err.textContent = '';
    var W = 1080, H = 1920;
    var fps = Number(seg('edPcwFps')) || 30;
    var trans = seg('edPcwTrans') || 'none';
    /* 자동 자막은 '말하는 대로 자동' 방식일 때만 PC 에서 다시 받아써서 입힌다 */
    var subsOn = !!($('edPcwSubs') && $('edPcwSubs').checked) && (!E.subMode || E.subMode() === 'auto');
    var sty = E.subStyle ? E.subStyle() : null;
    var dedupeOn = !$('edPcwDedupe') || !!$('edPcwDedupe').checked;
    try {
      var t0 = Date.now();
      var key = fileKey(s.file);
      prog(1, '원본을 PC 워커로 보내는 중…');
      await uploadIfNeeded(key, s.file, function (r) {
        prog(1 + 24 * r, '원본을 PC 워커로 보내는 중… ' + Math.round(r * 100) + '% (같은 원본은 다음부터 건너뜁니다)');
      });
      if (st.cancel) throw new Error('취소했습니다.');

      prog(26, '제목·진행 바·BGM 준비 중…');
      var tag = Date.now().toString(36);
      var ov = await E.makeOverlay(W, H, { noCaption: subsOn });
      await uploadIfNeeded('ov-' + tag + '.png', ov);
      var barKey = null;
      if (s.progressBar) {
        var bar = await E.makeBar(W, H);
        barKey = 'bar-' + tag + '.png';
        await uploadIfNeeded(barKey, bar);
      }
      var tr = E.bgmTrack ? E.bgmTrack() : null, bgm = null;
      if (tr) {
        var bb = await (await fetch(tr.file)).blob();
        var bk = 'bgm-' + tr.key + '-' + bb.size + '.m4a';
        await uploadIfNeeded(bk, bb);
        bgm = { key: bk, volume: s.bgmVol, duck: true };
      }

      var pieces = E.pieces();
      var spec = {
        name: s.title || String(s.file.name || 'shorts').replace(/\.[^.]+$/, ''),
        clips: pieces.map(function (p) { return { key: key, type: 'video', s: p.s, e: p.e }; }),
        jumpCut: !s.timeline.length && !!s.jumpCut,
        dedupe: dedupeOn,
        silence: { minSilence: s.tune && s.tune.minSilence },
        layout: s.mode === 'crop' ? 'crop' : 'blur',
        tempo: s.tempo,
        kenBurns: { on: !!s.dynZoom, level: (s.tune && s.tune.zoomLevel) || 1.06, every: (s.tune && s.tune.zoomEvery) || 4 },
        transition: { type: trans, dur: 0.25 },
        subtitles: sty ? {
          on: subsOn, accent: sty.hi, scale: sty.scale, pop: true,
          font: sty.fontKey, color: sty.color, hiMode: sty.hiMode, outline: sty.outline, pos: sty.pos
        } : { on: subsOn, accent: s.accent, scale: 1, pop: true },
        targetSec: E.targetSec ? E.targetSec() : 0,
        bgm: bgm,
        overlayKey: 'ov-' + tag + '.png',
        barKey: barKey,
        output: { width: W, height: H, fps: fps }
      };
      var job = await api('/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec) });
      st.jobId = job.id;

      var j;
      while (true) {
        await sleep(1200);
        j = await api('/jobs/' + st.jobId);
        prog(28 + 0.72 * (j.progress || 0), (j.message || '') + (j.status === 'queued' ? ' (앞 작업이 끝나면 시작)' : ''));
        if (j.status === 'done' || j.status === 'error' || j.status === 'cancelled') break;
      }
      if (j.status !== 'done') throw new Error(j.status === 'cancelled' ? '취소했습니다.' : (j.message || '렌더 실패'));

      prog(100, '완료!');
      var url = BASE + '/jobs/' + st.jobId + '/result';
      var v = $('edPcwVideo'); if (v) { v.src = url + '?t=' + Date.now(); }
      var a = $('edPcwDownload'); if (a) a.href = url + '?download=1';
      var r = j.result || {};
      var meta = [r.width + '×' + r.height, r.fps + 'fps', (r.duration || 0).toFixed(1) + '초'];
      if (r.removedSilence) meta.push('무음 ' + r.removedSilence + '초 컷');
      if (r.removedRepeats) meta.push('반복 문장 ' + r.removedRepeats + '개(' + r.removedRepeatSec + '초) 삭제');
      if (j.subLines) meta.push('자막 ' + j.subLines + '줄');
      meta.push((r.size / 1048576).toFixed(1) + 'MB');
      meta.push(((Date.now() - t0) / 1000).toFixed(0) + '초 소요');
      var m = $('edPcwMeta'); if (m) m.textContent = meta.join(' · ');
      var pth = $('edPcwPath'); if (pth) pth.textContent = j.outputPath ? 'PC에도 저장됨: ' + j.outputPath : '';
      if (res) res.classList.add('on');
      toast('PC 워커 렌더링 완료!', 'ok');
    } catch (e) {
      prog(0, '실패');
      if (err) err.textContent = 'PC 워커 렌더링 실패: ' + String((e && e.message) || e).slice(0, 300);
      ping();
    } finally {
      st.busy = false; st.jobId = ''; syncBtn();
    }
  }

  async function cancel() {
    st.cancel = true;
    if (st.jobId) { try { await api('/jobs/' + st.jobId + '/cancel', { method: 'POST' }); } catch (e) {} }
  }

  function bindSeg(id) {
    var g = $(id); if (!g) return;
    g.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]'); if (!b) return;
      Array.prototype.forEach.call(g.querySelectorAll('button'), function (x) { x.classList.toggle('on', x === b); });
    });
  }

  function init() {
    if (!$('edPcw') || st.inited) return;
    st.inited = true;
    bindSeg('edPcwFps'); bindSeg('edPcwTrans');
    $('edPcwRun').addEventListener('click', run);
    var c = $('edPcwCancel'); if (c) c.addEventListener('click', cancel);
    var re = $('edPcwRetry'); if (re) re.addEventListener('click', function () { ping(); });
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) loop(); });
    root.setInterval(syncBtn, 1500);
    loop();
  }

  root.SD_WORKER = {
    init: init,
    ping: ping,
    onFile: function () { syncBtn(); var r = $('edPcwResult'); if (r) r.classList.remove('on'); },
    state: st,
    _fileKey: fileKey
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
