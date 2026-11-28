/* =====================================================================
   쇼츠닥터 v4 · 브라우저 쇼츠 자동 편집기 (9:16 렌더)
   ---------------------------------------------------------------------
   * 서버 업로드 없음 · 서버비 0원: 파일은 브라우저 메모리 안에서만 처리됩니다.
   * 한글 자막: FFmpeg drawtext 대신 Canvas(Pretendard)로 투명 PNG 를 그린 뒤
     FFmpeg overlay 로 합성합니다. → 폰트·한글 깨짐 0%.
   * 렌더 엔진: @ffmpeg/core 0.12 단일스레드 (SharedArrayBuffer 미사용)
     → COOP/COEP 헤더가 없는 GitHub Pages 에서도 그대로 동작합니다.
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var ECFG = CFG.EDIT || {};

  var state = {
    file: null,
    fileUrl: '',
    duration: 0,
    start: 0,
    end: 0,
    mode: 'blur',
    preset: 'hd',
    title: '',
    caption: '',
    accent: (ECFG.defaultAccent || '#FF2E5B'),
    busy: false,
    ff: null,
    outUrl: '',
    outBlob: null,
    outName: '',
    playing: false,
    prefill: null,
    lastRatio: 0
  };

  var el = {};
  var ctx = null;
  var PREVIEW_W = 540;
  var PREVIEW_H = 960;
  var rafTimer = null;
  var renderBusy = false;

  /* ------------------------------------------------------------------ */
  /* 유틸                                                               */
  /* ------------------------------------------------------------------ */
  function $(id) { return doc.getElementById(id); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtTimeLong(sec) {
    sec = Math.max(0, Number(sec) || 0);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    var ss = (s < 10 ? '0' : '') + (Math.round(s * 10) / 10).toFixed(1);
    return (m < 10 ? '0' : '') + m + ':' + ss;
  }
  /** "1:02", "02:14.5", "134", "1:02:03" → 초 */
  function parseTime(str) {
    var s = String(str == null ? '' : str).trim();
    if (!s) return NaN;
    s = s.replace(/[^0-9:.]/g, '');
    if (!s) return NaN;
    var parts = s.split(':');
    if (parts.length === 1) return parseFloat(parts[0]);
    if (parts.length === 2) return (parseFloat(parts[0]) || 0) * 60 + parseFloat(parts[1] || '0');
    if (parts.length === 3) return (parseFloat(parts[0]) || 0) * 3600 + (parseFloat(parts[1]) || 0) * 60 + parseFloat(parts[2] || '0');
    return NaN;
  }
  function mb(bytes) { return (bytes / (1024 * 1024)).toFixed(1) + 'MB'; }
  function readFileBuffer(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(new Error('파일을 읽지 못했습니다.')); };
      fr.readAsArrayBuffer(file);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 텍스트 레이어 (미리보기 + 실제 합성 공용)                          */
  /* ------------------------------------------------------------------ */
  var FONT = '"Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function wrapText(c, text, maxW) {
    var out = [];
    var paras = String(text || '').split(/\n+/);
    paras.forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean);
      if (!words.length) return;
      var line = '';
      words.forEach(function (w) {
        var test = line ? line + ' ' + w : w;
        if (c.measureText(test).width <= maxW) { line = test; return; }
        if (line) { out.push(line); line = ''; }
        // 단어 하나가 한 줄보다 길면 글자 단위로 쪼갠다 (한글 문장 대응)
        if (c.measureText(w).width > maxW) {
          var buf = '';
          for (var i = 0; i < w.length; i++) {
            if (c.measureText(buf + w[i]).width > maxW && buf) { out.push(buf); buf = ''; }
            buf += w[i];
          }
          line = buf;
        } else {
          line = w;
        }
      });
      if (line) out.push(line);
    });
    return out;
  }

  function fitText(c, text, maxW, maxLines, sizes, weight) {
    for (var i = 0; i < sizes.length; i++) {
      c.font = weight + ' ' + sizes[i] + 'px ' + FONT;
      var lines = wrapText(c, text, maxW);
      if (lines.length <= maxLines) return { fs: sizes[i], lines: lines };
    }
    var fs = sizes[sizes.length - 1];
    c.font = weight + ' ' + fs + 'px ' + FONT;
    var all = wrapText(c, text, maxW);
    return { fs: fs, lines: all.slice(0, maxLines) };
  }

  /**
   * 9:16 프레임 위에 얹을 텍스트 레이어를 그린다.
   * @param {CanvasRenderingContext2D} c
   * @param {number} W  캔버스 폭 (1080 기준)
   * @param {number} H  캔버스 높이 (1920 기준)
   * @param {object} o  { title, caption, accent }
   */
  function drawTextLayer(c, W, H, o) {
    var s = W / 1080;
    var margin = Math.round(64 * s);

    /* ---------------- 상단 후킹 제목 ---------------- */
    var title = String(o.title || '').trim();
    if (title) {
      var maxW = W - margin * 2 - Math.round(110 * s);
      var fit = fitText(c, title, maxW, 3, [92, 84, 76, 66, 58].map(function (v) { return Math.round(v * s); }), '800');
      var fs = fit.fs;
      var lh = Math.round(fs * 1.22);
      var padX = Math.round(30 * s);
      var padY = Math.round(26 * s);
      var barW = Math.round(12 * s);
      var gap = Math.round(22 * s);
      var textW = 0;
      fit.lines.forEach(function (l) { textW = Math.max(textW, c.measureText(l).width); });
      var boxW = Math.min(textW + padX * 2 + barW + gap, W - margin * 2);
      var boxH = fit.lines.length * lh + padY * 2 - Math.round(8 * s);
      var boxX = margin;
      var boxY = Math.round(206 * s);

      c.save();
      c.fillStyle = 'rgba(9,14,25,0.72)';
      roundRect(c, boxX, boxY, boxW, boxH, Math.round(22 * s));
      c.fill();
      c.fillStyle = o.accent || '#FF2E5B';
      roundRect(c, boxX, boxY, barW, boxH, Math.round(6 * s));
      c.fill();
      c.fillStyle = '#FFFFFF';
      c.textBaseline = 'top';
      fit.lines.forEach(function (l, i) {
        c.fillText(l, boxX + padX + barW + gap, boxY + padY + i * lh);
      });
      c.restore();
    }

    /* ---------------- 하단 핵심 자막 ---------------- */
    var caption = String(o.caption || '').trim();
    if (caption) {
      var cMaxW = W - margin * 2 - Math.round(80 * s);
      var cfit = fitText(c, caption, cMaxW, 2, [70, 62, 54, 46].map(function (v) { return Math.round(v * s); }), '700');
      var cfs = cfit.fs;
      var clh = Math.round(cfs * 1.2);
      var cpX = Math.round(32 * s);
      var cpY = Math.round(22 * s);
      var cTextW = 0;
      cfit.lines.forEach(function (l) { cTextW = Math.max(cTextW, c.measureText(l).width); });
      var cBoxW = Math.min(cTextW + cpX * 2, W - margin * 2);
      var cBoxH = cfit.lines.length * clh + cpY * 2 - Math.round(6 * s);
      var cBoxX = Math.round((W - cBoxW) / 2);
      var cBoxY = Math.round(H - 286 * s - cBoxH);

      var bg = o.accent || '#FF2E5B';
      var rgb = hexToRgb(bg);
      var lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
      c.save();
      c.fillStyle = 'rgba(9,14,25,0.35)';
      roundRect(c, cBoxX + 4 * s, cBoxY + 5 * s, cBoxW, cBoxH, Math.round(18 * s));
      c.fill();
      c.fillStyle = bg;
      roundRect(c, cBoxX, cBoxY, cBoxW, cBoxH, Math.round(18 * s));
      c.fill();
      c.fillStyle = lum > 0.66 ? '#111827' : '#FFFFFF';
      c.textBaseline = 'top';
      cfit.lines.forEach(function (l, i) {
        var lw = c.measureText(l).width;
        c.fillText(l, cBoxX + (cBoxW - lw) / 2, cBoxY + cpY + i * clh);
      });
      c.restore();
    }
  }

  function hexToRgb(hex) {
    var h = String(hex || '#FF2E5B').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16) || 0;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  /* ------------------------------------------------------------------ */
  /* 미리보기                                                           */
  /* ------------------------------------------------------------------ */
  function drawCover(c, img, W, H) {
    var iw = img.videoWidth || img.naturalWidth || img.width;
    var ih = img.videoHeight || img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var scale = Math.max(W / iw, H / ih);
    var w = iw * scale, h = ih * scale;
    c.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  function drawContain(c, img, W, H) {
    var iw = img.videoWidth || img.naturalWidth || img.width;
    var ih = img.videoHeight || img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var scale = Math.min(W / iw, H / ih);
    var w = iw * scale, h = ih * scale;
    c.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  var blurCanvas = doc.createElement('canvas');
  blurCanvas.width = 90;
  blurCanvas.height = 160;

  function drawPreview() {
    var vid = $('edVideo');
    var canvas = $('edCanvas');
    if (!canvas) return;
    var c = ctx;
    var W = PREVIEW_W, H = PREVIEW_H;
    c.clearRect(0, 0, W, H);

    var ready = vid && vid.readyState >= 2 && vid.videoWidth > 0;
    if (ready) {
      if (state.mode === 'blur') {
        // 저해상도로 그린 뒤 확대 → 어디서나 동작하는 블러 배경
        var bc = blurCanvas.getContext('2d');
        bc.clearRect(0, 0, blurCanvas.width, blurCanvas.height);
        drawCover(bc, vid, blurCanvas.width, blurCanvas.height);
        c.save();
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(blurCanvas, 0, 0, W, H);
        c.restore();
        c.fillStyle = 'rgba(6,10,18,0.34)';
        c.fillRect(0, 0, W, H);
        drawContain(c, vid, W, H);
      } else {
        drawCover(c, vid, W, H);
      }
      var empty = $('edStageEmpty');
      if (empty) empty.style.display = 'none';
    }

    drawTextLayer(c, W, H, {
      title: state.title,
      caption: state.caption,
      accent: state.accent
    });
  }

  function scheduleDraw() {
    if (rafTimer) return;
    rafTimer = root.requestAnimationFrame(function () {
      rafTimer = null;
      drawPreview();
    });
  }

  /* ------------------------------------------------------------------ */
  /* 파일                                                                */
  /* ------------------------------------------------------------------ */
  var OK_EXT = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;

  /**
   * 일부 webm/mov 은 duration 이 Infinity 로 나온다.
   * 아주 뒤로 seek 했다가 돌아오면 브라우저가 실제 길이를 계산한다.
   */
  function resolveDuration(vid, cb) {
    if (isFinite(vid.duration) && vid.duration > 0) { cb(vid.duration); return; }
    var settled = false;
    var onChange = function () {
      if (settled) return;
      if (isFinite(vid.duration) && vid.duration > 0) {
        settled = true;
        vid.removeEventListener('durationchange', onChange);
        try { vid.currentTime = 0; } catch (e) {}
        cb(vid.duration);
      }
    };
    vid.addEventListener('durationchange', onChange);
    try { vid.currentTime = 1e7; } catch (e) {}
    root.setTimeout(function () {
      if (settled) return;
      settled = true;
      vid.removeEventListener('durationchange', onChange);
      try { vid.currentTime = 0; } catch (e) {}
      cb(isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0);
    }, 3000);
  }

  function setFile(file) {
    if (!file) return;
    var name = file.name || 'video';
    if (!OK_EXT.test(name) && !/^video\//.test(file.type || '')) {
      showError('지원하지 않는 파일입니다', 'MP4 · MOV · WebM 파일을 올려 주세요.', '');
      return;
    }
    clearError();
    if (state.fileUrl) { try { root.URL.revokeObjectURL(state.fileUrl); } catch (e) {} }
    state.file = file;
    state.fileUrl = root.URL.createObjectURL(file);
    state.outUrl && root.URL.revokeObjectURL(state.outUrl);
    state.outUrl = ''; state.outBlob = null;

    var vid = $('edVideo');
    vid.src = state.fileUrl;
    try { vid.load(); } catch (e) {}

    $('edDrop').style.display = 'none';
    $('edFile').style.display = 'flex';
    $('edFileName').textContent = name;
    $('edFileMeta').textContent = mb(file.size) + ' · ' + (file.type || 'video');

    var done = function () {
      resolveDuration(vid, function (dur) {
        state.duration = dur;
        if (!state.duration) {
          showError('영상 정보를 읽지 못했습니다', '이 브라우저가 지원하지 않는 형식일 수 있습니다. MP4(H.264)로 변환해 다시 올려 주세요.', '');
          return;
        }
        var pre = state.prefill;
        if (pre && pre.end > 0) {
          state.start = clamp(pre.start || 0, 0, state.duration);
          state.end = clamp(pre.end, 0, state.duration);
        } else {
          state.start = 0;
          state.end = Math.min(state.duration, ECFG.defaultSeconds || 30);
        }
        if (state.end - state.start < 1) state.end = Math.min(state.duration, state.start + 5);
        syncTimeInputs();
        try { vid.currentTime = state.start + 0.05; } catch (e) {}
        updateMeta();
        $('edGen').disabled = false;
        scheduleDraw();
      });
    };

    if (vid.readyState >= 1) done();
    else {
      vid.addEventListener('loadedmetadata', done, { once: true });
      vid.addEventListener('error', function () {
        showError('영상을 열지 못했습니다', 'MP4(H.264) 또는 WebM 으로 다시 시도해 주세요. 아이폰 촬영본(HEVC .mov)은 사파리에서 열어 주세요.', '');
      }, { once: true });
    }
  }

  function clearFile() {
    state.file = null;
    if (state.fileUrl) { try { root.URL.revokeObjectURL(state.fileUrl); } catch (e) {} }
    state.fileUrl = '';
    state.duration = 0; state.start = 0; state.end = 0;
    $('edVideo').removeAttribute('src');
    $('edDrop').style.display = '';
    $('edFile').style.display = 'none';
    $('edGen').disabled = true;
    $('edResult').classList.remove('on');
    updateMeta();
    drawPreview();
  }

  function updateMeta() {
    var d = state.end - state.start;
    var t = $('edCutLen');
    if (t) {
      t.innerHTML = d > 0
        ? '<b>' + fmtTimeLong(d) + '</b> 컷 · 원본 ' + fmtTimeLong(state.duration)
        : '영상을 올리면 컷 길이가 계산됩니다.';
    }
    var total = $('edTotal');
    if (total) total.textContent = fmtTimeLong(state.duration);
  }

  function syncTimeInputs() {
    $('edStart').value = fmtTime(state.start);
    $('edEnd').value = fmtTime(state.end);
    var r = $('edScrub');
    if (r) {
      r.max = String(Math.max(1, state.duration));
      r.value = String(clamp(state.start, 0, state.duration));
    }
    updateMeta();
  }

  function applyTimeInputs() {
    var s = parseTime($('edStart').value);
    var e = parseTime($('edEnd').value);
    var dur = state.duration || 0;
    if (isNaN(s)) s = state.start;
    if (isNaN(e)) e = state.end;
    s = clamp(s, 0, Math.max(0, dur - 0.5));
    e = clamp(e, 0, dur || e);
    if (e - s < 0.5) e = Math.min(dur || (s + 1), s + 1);
    state.start = Math.round(s * 10) / 10;
    state.end = Math.round(e * 10) / 10;
    syncTimeInputs();
    var vid = $('edVideo');
    if (vid && vid.readyState >= 1) { try { vid.currentTime = state.start + 0.02; } catch (err) {} }
    scheduleDraw();
  }

  /* ------------------------------------------------------------------ */
  /* 오버레이 PNG                                                        */
  /* ------------------------------------------------------------------ */
  function makeOverlayBlob(W, H) {
    var c = doc.createElement('canvas');
    c.width = W; c.height = H;
    var cc = c.getContext('2d');
    cc.clearRect(0, 0, W, H);
    drawTextLayer(cc, W, H, {
      title: state.title,
      caption: state.caption,
      accent: state.accent
    });
    return new Promise(function (resolve, reject) {
      if (c.toBlob) c.toBlob(function (b) { b ? resolve(b) : reject(new Error('오버레이 생성 실패')); }, 'image/png');
      else reject(new Error('이 브라우저는 캔버스 저장을 지원하지 않습니다.'));
    });
  }

  async function ensureFonts() {
    if (!doc.fonts || !doc.fonts.load) return;
    try {
      await Promise.all([
        doc.fonts.load('800 92px Pretendard'),
        doc.fonts.load('700 70px Pretendard'),
        doc.fonts.load('600 40px Pretendard')
      ]);
    } catch (e) { /* 폰트가 없으면 시스템 폰트로 그린다 */ }
  }

  /* ------------------------------------------------------------------ */
  /* FFmpeg 렌더                                                         */
  /* ------------------------------------------------------------------ */
  function workerURL() {
    var base = '';
    var scripts = doc.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (/assets\/js\/ffmpeg-client\.js/.test(src)) {
        base = src.replace(/ffmpeg-client\.js.*$/, '');
        break;
      }
    }
    if (!base) base = 'assets/js/';
    return base + 'ffworker.js';
  }

  function setProgress(pct, msg, note) {
    var box = $('edProgress');
    if (box) box.classList.add('on');
    var fill = $('edProgressFill');
    if (fill) fill.style.width = clamp(pct, 0, 100).toFixed(1) + '%';
    var t = $('edProgressPct');
    if (t) t.textContent = Math.round(clamp(pct, 0, 100)) + '%';
    var m = $('edProgressMsg');
    if (m) m.textContent = msg || '';
    var n = $('edProgressNote');
    if (n) n.textContent = note || '';
  }

  function showError(title, body, code) {
    var box = $('edError');
    if (!box) return;
    box.innerHTML = '<b>' + esc(title) + '</b>' + esc(body) + (code ? '<br><code>' + esc(code) + '</code>' : '');
    box.classList.add('on');
  }
  function clearError() {
    var box = $('edError');
    if (box) { box.classList.remove('on'); box.innerHTML = ''; }
  }

  function buildFilter(W, H, mode) {
    var q = Math.round(W / 4);
    var r = Math.round(H / 4);
    var base;
    if (mode === 'crop') {
      base = '[0:v]scale=' + W + ':' + H + ':force_original_aspect_ratio=increase,' +
        'crop=' + W + ':' + H + ',setsar=1[base]';
    } else {
      base = '[0:v]split=2[b1][f1];' +
        '[b1]scale=' + q + ':' + r + ':force_original_aspect_ratio=increase,' +
        'crop=' + q + ':' + r + ',gblur=sigma=8,scale=' + W + ':' + H + ',setsar=1[bg];' +
        '[f1]scale=' + W + ':' + H + ':force_original_aspect_ratio=decrease,setsar=1[fg];' +
        '[bg][fg]overlay=(W-w)/2:(H-h)/2[base]';
    }
    return base + ';[base][1:v]overlay=0:0:eof_action=repeat,format=yuv420p[v]';
  }

  var TIME_RX = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/;

  function onFFLog(m) {
    var msg = (m && m.message) || (typeof m === 'string' ? m : '');
    if (!msg) return;
    state.lastLog = msg;
    var mm = TIME_RX.exec(msg);
    if (mm) {
      var t = (+mm[1]) * 3600 + (+mm[2]) * 60 + parseFloat(mm[3]);
      var dur = Math.max(0.1, state.end - state.start);
      var pct = 10 + clamp(t / dur, 0, 1) * 88;
      if (pct > state.lastRatio) {
        state.lastRatio = pct;
        setProgress(pct, '9:16 변환 중… ' + fmtTimeLong(Math.min(t, dur)) + ' / ' + fmtTimeLong(dur));
      }
    }
  }

  async function generate() {
    if (state.busy) return;
    clearError();
    if (!state.file) { showError('영상이 없습니다', '먼저 편집할 영상 파일을 올려 주세요.', ''); return; }
    var dur = state.end - state.start;
    if (!(dur > 0.4)) { showError('구간을 확인해 주세요', '끝 시간이 시작 시간보다 뒤여야 합니다.', ''); return; }
    if (dur > (ECFG.maxSeconds || 90)) {
      showError('구간이 너무 깁니다', '쇼츠는 ' + (ECFG.maxSeconds || 90) + '초 이내를 권장합니다. 끝 시간을 줄여 주세요.', '현재 ' + fmtTimeLong(dur));
      return;
    }

    var W = state.preset === 'sd' ? 720 : 1080;
    var H = state.preset === 'sd' ? 1280 : 1920;

    state.busy = true;
    state.lastRatio = 0;
    $('edStage').classList.add('busy');
    $('edGen').disabled = true;
    $('edResult').classList.remove('on');
    setProgress(2, '변환 엔진을 준비하고 있습니다…', '엔진 파일(약 32MB)은 처음 한 번만 내려받습니다.');

    var ff = state.ff;
    var t0 = Date.now();
    try {
      await ensureFonts();

      if (!ff || !ff.loaded) {
        ff = state.ff = new root.SD_FF.Client(workerURL());
        ff.onLog = onFFLog;
      }
      if (!ff.loaded) {
        setProgress(5, '변환 엔진 내려받는 중…', '네트워크에 따라 10~40초 걸릴 수 있습니다.');
        await ff.load(function (stage) {
          setProgress(6, stage, '엔진 파일(약 32MB)은 처음 한 번만 내려받습니다.');
        });
      }

      setProgress(11, '영상 파일 준비 중…', '');
      var buf = await readFileBuffer(state.file);
      var ext = (state.file.name.match(/\.[a-z0-9]+$/i) || ['.mp4'])[0].toLowerCase();
      var inName = 'in' + (/^\.(mp4|m4v|mov|webm|mkv|avi)$/.test(ext) ? ext : '.mp4');
      await ff.writeFile(inName, buf);

      setProgress(14, '한글 자막 레이어 그리는 중…', '');
      var ov = await makeOverlayBlob(W, H);
      await ff.writeFile('ov.png', new Uint8Array(await ov.arrayBuffer()));

      setProgress(16, '9:16 변환 시작…', '인코딩 중에는 브라우저 탭을 닫지 마세요.');
      var filter = buildFilter(W, H, state.mode);
      var head = ['-ss', String(state.start), '-t', String(dur), '-i', inName, '-i', 'ov.png',
        '-filter_complex', filter, '-map', '[v]'];
      var tail = ['-c:v', 'libx264', '-preset', ECFG.preset || 'veryfast', '-crf', String(ECFG.crf || 23),
        '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', 'out.mp4'];
      var withAudio = head.concat(['-map', '0:a?', '-c:a', 'aac', '-b:a', '128k'], tail);
      var silent = head.concat(['-an'], tail);

      try {
        await ff.exec(withAudio);
      } catch (e1) {
        // 오디오가 없는 파일이면 무음으로 한 번 더 시도한다
        setProgress(12, '오디오 없이 다시 시도 중…', '');
        await ff.exec(silent);
      }

      setProgress(97, '파일 마무리 중…', '');
      var out = await ff.readFile('out.mp4');
      var u8 = out instanceof Uint8Array ? out : new Uint8Array(out);
      if (!u8 || u8.length < 2000) throw new Error('EMPTY_OUTPUT');

      var blob = new Blob([u8], { type: 'video/mp4' });
      if (state.outUrl) { try { root.URL.revokeObjectURL(state.outUrl); } catch (e) {} }
      state.outBlob = blob;
      state.outUrl = root.URL.createObjectURL(blob);
      state.outName = safeName(state.title) + '_9x16_' + ymd() + '.mp4';

      var v = $('edResultVideo');
      v.src = state.outUrl;
      $('edResultMeta').textContent = W + '×' + H + ' · ' + fmtTimeLong(dur) + ' · ' + mb(u8.length) + ' · ' + ((Date.now() - t0) / 1000).toFixed(1) + '초 소요';
      $('edDownload').setAttribute('download', state.outName);
      $('edDownload').setAttribute('href', state.outUrl);
      $('edResult').classList.add('on');
      setProgress(100, '완료! 아래에서 미리보고 저장하세요.', '영상은 서버로 전송되지 않았습니다. 이 브라우저 안에서만 만들어졌습니다.');
      try { ff.unlink(inName); } catch (e) {}
      try { ff.unlink('ov.png'); } catch (e) {}
    } catch (e) {
      var msg = String((e && e.message) || e);
      setProgress(0, '변환 실패', '');
      var box = $('edProgress');
      if (box) box.classList.remove('on');
      if (/FFMPEG_LOAD_FAILED|worker|Failed to fetch|NetworkError/i.test(msg)) {
        showError('변환 엔진을 불러오지 못했습니다',
          '네트워크(CDN) 문제입니다. 잠시 후 다시 시도하거나, 광고 차단 확장을 끄고 새로고침해 주세요. 크롬·엣지·사파리 최신 버전을 권장합니다.',
          msg.slice(0, 180));
      } else if (/EMPTY_OUTPUT|FFMPEG_EXIT|Aborted/i.test(msg)) {
        showError('변환에 실패했습니다',
          '구간을 조금 줄이거나 720p(고속)로 다시 시도해 주세요. 아이폰 HEVC 영상은 사파리에서 열어 주세요.',
          msg.slice(0, 180));
      } else {
        showError('변환 중 문제가 생겼습니다', '다른 파일로 다시 시도해 주세요.', msg.slice(0, 180));
      }
    } finally {
      state.busy = false;
      $('edStage').classList.remove('busy');
      $('edGen').disabled = !state.file;
    }
  }

  function safeName(s) {
    var t = String(s || '').trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, '_').slice(0, 40);
    return t || 'shortsdoctor';
  }
  function ymd() {
    var d = new Date();
    return String(d.getFullYear()).slice(2) + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
  }

  /* ------------------------------------------------------------------ */
  /* 재생                                                                */
  /* ------------------------------------------------------------------ */
  function togglePlay() {
    var vid = $('edVideo');
    if (!vid || !state.duration) return;
    if (state.playing) {
      vid.pause(); state.playing = false; $('edPlay').textContent = '▶';
      return;
    }
    if (vid.currentTime < state.start || vid.currentTime > state.end - 0.1) vid.currentTime = state.start;
    state.playing = true;
    $('edPlay').textContent = '❚❚';
    var loop = function () {
      if (!state.playing) return;
      if (vid.currentTime >= state.end) {
        vid.pause(); state.playing = false; $('edPlay').textContent = '▶';
        return;
      }
      drawPreview();
      var r = $('edScrub');
      if (r) r.value = String(vid.currentTime);
      root.requestAnimationFrame(loop);
    };
    vid.play().then(function () { root.requestAnimationFrame(loop); }).catch(function () {
      state.playing = false; $('edPlay').textContent = '▶';
    });
  }

  /* ------------------------------------------------------------------ */
  /* 컷 프리필                                                           */
  /* ------------------------------------------------------------------ */
  function prefill(data) {
    data = data || {};
    state.prefill = data;
    if (data.start != null) state.start = Number(data.start) || 0;
    if (data.end != null) state.end = Number(data.end) || 0;
    if (data.title) { state.title = data.title; }
    if (data.hook) { state.caption = data.hook; }
    if (state.duration > 0) {
      state.start = clamp(state.start, 0, state.duration);
      state.end = clamp(state.end || state.duration, 0, state.duration);
    }
    syncTimeInputs();
    paintInputs();
    var box = $('edPrefill');
    if (box) {
      var src = data.videoUrl
        ? '<br><a href="' + esc(data.videoUrl) + '" target="_blank" rel="noopener" style="color:#0B5FBF;font-weight:700">원본 롱폼 열기 →</a>'
        : '';
      box.innerHTML = '<button type="button" class="ed-prefill-close" id="edPrefillClose" aria-label="닫기">✕</button>' +
        '<b>CUT ' + esc(data.cutNo || 1) + ' 정보를 채웠습니다</b> ' +
        fmtTime(data.start) + ' ~ ' + fmtTime(data.end) +
        (data.videoTitle ? '<br>원본: ' + esc(String(data.videoTitle).slice(0, 60)) : '') +
        src +
        '<br>영상 파일(원본 롱폼)을 올리면 이 구간 그대로 잘라 9:16으로 만듭니다.';
      box.classList.add('on');
      var cls = $('edPrefillClose');
      if (cls) cls.addEventListener('click', function () { box.classList.remove('on'); });
    }
    scheduleDraw();
  }

  function paintInputs() {
    $('edTitle').value = state.title || '';
    $('edCaption').value = state.caption || '';
    var c = $('edColor');
    if (c) c.value = state.accent;
    var wrap = $('edColors');
    if (wrap) {
      Array.prototype.forEach.call(wrap.querySelectorAll('button[data-color]'), function (b) {
        b.classList.toggle('on', b.getAttribute('data-color').toLowerCase() === String(state.accent).toLowerCase());
      });
    }
    Array.prototype.forEach.call(doc.querySelectorAll('#edMode button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-mode') === state.mode);
    });
    Array.prototype.forEach.call(doc.querySelectorAll('#edPreset button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-preset') === state.preset);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 초기화                                                              */
  /* ------------------------------------------------------------------ */
  function bind() {
    var drop = $('edDrop');
    var input = $('edFileInput');
    if (drop && input) {
      drop.addEventListener('click', function () { input.click(); });
      input.addEventListener('change', function () { if (input.files && input.files[0]) setFile(input.files[0]); });
      ['dragenter', 'dragover'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('dragover'); });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('dragover'); });
      });
      drop.addEventListener('drop', function (e) {
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) setFile(f);
      });
    }
    var clear = $('edFileClear');
    if (clear) clear.addEventListener('click', clearFile);

    var st = $('edStart'), en = $('edEnd');
    if (st) st.addEventListener('change', applyTimeInputs);
    if (en) en.addEventListener('change', applyTimeInputs);
    if (st) st.addEventListener('blur', applyTimeInputs);
    if (en) en.addEventListener('blur', applyTimeInputs);

    var useStart = $('edUseStart');
    if (useStart) useStart.addEventListener('click', function () {
      var vid = $('edVideo');
      if (!vid) return;
      state.start = Math.round(vid.currentTime * 10) / 10;
      if (state.end <= state.start) state.end = Math.min(state.duration, state.start + 30);
      syncTimeInputs(); scheduleDraw();
    });
    var useEnd = $('edUseEnd');
    if (useEnd) useEnd.addEventListener('click', function () {
      var vid = $('edVideo');
      if (!vid) return;
      state.end = Math.round(vid.currentTime * 10) / 10;
      if (state.end <= state.start + 0.5) state.start = Math.max(0, state.end - 5);
      syncTimeInputs(); scheduleDraw();
    });

    var scrub = $('edScrub');
    if (scrub) scrub.addEventListener('input', function () {
      var vid = $('edVideo');
      if (!vid || !state.duration) return;
      vid.currentTime = Number(scrub.value) || 0;
    });
    var vid2 = $('edVideo');
    if (vid2) {
      vid2.addEventListener('seeked', scheduleDraw);
      vid2.addEventListener('loadeddata', scheduleDraw);
    }
    var play = $('edPlay');
    if (play) play.addEventListener('click', togglePlay);

    var modeBox = $('edMode');
    if (modeBox) modeBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-mode]');
      if (!b) return;
      state.mode = b.getAttribute('data-mode');
      paintInputs(); scheduleDraw();
    });
    var presetBox = $('edPreset');
    if (presetBox) presetBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-preset]');
      if (!b) return;
      state.preset = b.getAttribute('data-preset');
      paintInputs();
    });

    var ti = $('edTitle');
    if (ti) ti.addEventListener('input', function () { state.title = ti.value; scheduleDraw(); });
    var cap = $('edCaption');
    if (cap) cap.addEventListener('input', function () { state.caption = cap.value; scheduleDraw(); });

    var colors = $('edColors');
    if (colors) colors.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-color]');
      if (!b) return;
      state.accent = b.getAttribute('data-color');
      paintInputs(); scheduleDraw();
    });
    var col = $('edColor');
    if (col) col.addEventListener('input', function () {
      state.accent = col.value; paintInputs(); scheduleDraw();
    });

    var gen = $('edGen');
    if (gen) gen.addEventListener('click', generate);

    var again = $('edResultAgain');
    if (again) again.addEventListener('click', function () {
      $('edResult').classList.remove('on');
      generate();
    });
  }

  function init() {
    if (state.inited) return;
    state.inited = true;
    el.canvas = $('edCanvas');
    if (el.canvas) {
      el.canvas.width = PREVIEW_W;
      el.canvas.height = PREVIEW_H;
      ctx = el.canvas.getContext('2d');
    }
    if (!ctx) return;
    if (root.matchMedia && root.matchMedia('(max-width: 640px)').matches) state.preset = 'sd';
    if (ECFG.defaultPreset) state.preset = ECFG.defaultPreset;
    state.title = ECFG.sampleTitle || '';
    state.caption = ECFG.sampleCaption || '';
    bind();
    paintInputs();
    updateMeta();
    ensureFonts().then(scheduleDraw);
    drawPreview();
  }

  function onShow() {
    init();
    scheduleDraw();
  }

  root.SD_EDITOR = {
    init: init,
    onShow: onShow,
    prefill: function (data) { init(); prefill(data); },
    state: state,
    _draw: drawPreview,
    _makeOverlay: makeOverlayBlob,
    _generate: generate
  };
})(typeof window !== 'undefined' ? window : globalThis);
