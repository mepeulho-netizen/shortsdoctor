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
  var JC = ECFG.jumpCut || {};
  var ZM = ECFG.zoom || {};
  var PB = ECFG.progressBar || {};
  var TEMPOS = ECFG.tempoOptions || [1.0, 1.1, 1.2];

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
    lastRatio: 0,
    /* v4.5 맛있는 편집 4종 */
    jumpCut: true,
    dynZoom: true,
    tempo: (ECFG.tempo || 1.1),
    progressBar: true,
    analysis: null,
    outDur: 0,
    progBase: 0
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
  /** FFmpeg 인자·필터에 넣을 숫자 문자열 (지수 표기·과한 소수 방지) */
  function fx(v) {
    var n = Number(v);
    if (!isFinite(n)) return '0';
    return String(Math.round(n * 1000) / 1000);
  }
  /** 짝수 픽셀 (yuv420p 는 홀수 해상도를 못 쓴다) */
  function evenN(v) { return Math.max(2, Math.round(v / 2) * 2); }
  function fmtTempo(t) { return (Math.round((Number(t) || 1) * 100) / 100).toFixed(1) + 'x'; }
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
      var z = previewZoom(vid.currentTime);
      c.save();
      if (z !== 1) {
        c.translate(W / 2, H / 2); c.scale(z, z); c.translate(-W / 2, -H / 2);
      }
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
      c.restore();
      var empty = $('edStageEmpty');
      if (empty) empty.style.display = 'none';
    }

    drawTextLayer(c, W, H, {
      title: state.title,
      caption: state.caption,
      accent: state.accent
    });
    if (ready) drawBarPreview(c, W, H, vid.currentTime - state.start, state.end - state.start);
  }

  /** 미리보기용 펀치 줌 배율 (렌더와 같은 규칙: 3.5초마다 교차) */
  function previewZoom(t) {
    if (!state.dynZoom) return 1;
    var lvl = Number(ZM.level) || 1.07;
    var every = Number(ZM.everySec) || 3.5;
    var span = state.end - state.start;
    if (!(span > 0)) return 1;
    var rel = clamp((Number(t) || 0) - state.start, 0, span);
    return (Math.floor(rel / every) % 2) ? lvl : 1;
  }

  function barHeight(H) { return Math.max(3, Math.round(H * (PB.height || 12) / 1080)); }

  /** 하단 진행 게이지 (미리보기: 지금 위치까지 참) */
  function drawBarPreview(c, W, H, rel, span) {
    if (!state.progressBar) return;
    var h = barHeight(H);
    var y = H - h;
    c.save();
    c.fillStyle = 'rgba(255,255,255,' + (PB.track || 0.2) + ')';
    c.fillRect(0, y, W, h);
    var p = span > 0 ? clamp(rel / span, 0, 1) : 0;
    if (p > 0) {
      c.fillStyle = state.accent;
      c.fillRect(0, y, W * p, h);
    }
    c.restore();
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
    /* 진행 바 트랙(바탕)은 고정 레이어에 그려 둔다 */
    if (state.progressBar) {
      var h = barHeight(H);
      cc.save();
      cc.fillStyle = 'rgba(255,255,255,' + (PB.track || 0.2) + ')';
      cc.fillRect(0, H - h, W, h);
      cc.restore();
    }
    return new Promise(function (resolve, reject) {
      if (c.toBlob) c.toBlob(function (b) { b ? resolve(b) : reject(new Error('오버레이 생성 실패')); }, 'image/png');
      else reject(new Error('이 브라우저는 캔버스 저장을 지원하지 않습니다.'));
    });
  }

  /**
   * 진행 바 '채워지는 부분' PNG (강조색 한 줄).
   * FFmpeg overlay x = -W + W*t/D 로 밀어 넣어 시간에 따라 차오르게 만든다.
   */
  function makeBarBlob(W, H) {
    var h = barHeight(H);
    var c = doc.createElement('canvas');
    c.width = W; c.height = h;
    var cc = c.getContext('2d');
    cc.fillStyle = state.accent || ECFG.defaultAccent || '#FF2E5B';
    cc.fillRect(0, 0, W, h);
    return new Promise(function (resolve, reject) {
      if (c.toBlob) c.toBlob(function (b) { b ? resolve(b) : reject(new Error('진행 바 생성 실패')); }, 'image/png');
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

  /* ------------------------------------------------------------------ */
  /* v4.5 · 무음 분석 (AudioContext.decodeAudioData)                    */
  /* ------------------------------------------------------------------ */
  var decodeCtx = null;

  function getDecodeCtx() {
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    if (!decodeCtx) {
      try { decodeCtx = new AC(); } catch (e) { decodeCtx = null; }
    }
    return decodeCtx;
  }

  /** PCM WAV 직접 파싱 (decodeAudioData 가 막힌 브라우저용 백업) */
  function parseWav(u8) {
    if (!u8 || u8.length < 44) throw new Error('WAV 없음');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var p = 12, rate = 16000, ch = 1, bits = 16, off = -1, len = 0;
    while (p + 8 <= u8.length) {
      var id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
      var sz = dv.getUint32(p + 4, true);
      if (id === 'fmt ') {
        ch = dv.getUint16(p + 10, true) || 1;
        rate = dv.getUint32(p + 12, true) || 16000;
        bits = dv.getUint16(p + 22, true) || 16;
      } else if (id === 'data') { off = p + 8; len = sz; break; }
      p += 8 + sz + (sz & 1);
    }
    if (off < 0 || bits !== 16) throw new Error('지원하지 않는 WAV');
    var frames = Math.min(len, u8.length - off) / (2 * ch);
    var out = new Float32Array(frames);
    for (var i = 0; i < frames; i++) {
      var s = 0;
      for (var c = 0; c < ch; c++) s += dv.getInt16(off + (i * ch + c) * 2, true);
      out[i] = s / (32768 * ch);
    }
    return { data: out, rate: rate };
  }

  function decodeWav(u8) {
    var ac = getDecodeCtx();
    var fb = function () { try { return parseWav(u8); } catch (e) { return null; } };
    if (!ac || !ac.decodeAudioData) return Promise.resolve(fb());
    var copy = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    return new Promise(function (resolve) {
      var done = false;
      var ok = function (buf) {
        if (done) return; done = true;
        try { resolve({ data: buf.getChannelData(0), rate: buf.sampleRate }); }
        catch (e) { resolve(fb()); }
      };
      var ng = function () { if (!done) { done = true; resolve(fb()); } };
      try {
        var r = ac.decodeAudioData(copy, ok, ng);
        if (r && r.then) r.then(ok, ng);
      } catch (e) { ng(); }
    });
  }

  /**
   * 파형 → 말소리 구간(keep) 목록.
   * 20ms 블록 RMS → 녹음 노이즈 바닥에서 임계값 자동 계산 →
   * minSilence(0.35초) 이상 빈 구간 제거, 앞뒤 pad(0.08초) 여유 유지
   */
  function detectKeeps(pcm, dur) {
    var minSil = Number(JC.minSilence) || 0.35;
    var pad = Number(JC.pad) || 0.08;
    var data = pcm.data, rate = pcm.rate || 16000;
    var BLK = Math.max(1, Math.round(rate * 0.02));
    var n = Math.floor(data.length / BLK);
    if (!n) return null;
    var rms = new Float32Array(n);
    var sorted = new Array(n);
    var i, j;
    for (i = 0; i < n; i++) {
      var s = 0, base = i * BLK;
      for (j = 0; j < BLK; j++) { var v = data[base + j] || 0; s += v * v; }
      var r = Math.sqrt(s / BLK);
      rms[i] = r; sorted[i] = r;
    }
    sorted.sort(function (a, b) { return a - b; });
    var q = function (pc) { return sorted[Math.min(n - 1, Math.max(0, Math.floor(n * pc)))] || 0; };
    var noise = q(0.10), loud = q(0.92);
    var thr = Number(JC.threshold) || 0;
    if (!thr) thr = Math.max(0.006, Math.min(0.03, noise * 3 + 0.002));
    if (loud > 0 && thr > loud * 0.6) thr = loud * 0.45;  // 아주 작게 녹음된 경우

    var step = BLK / rate;
    var runs = [], st = -1;
    for (i = 0; i < n; i++) {
      var on = rms[i] >= thr;
      if (on && st < 0) st = i;
      else if (!on && st >= 0) { runs.push([st * step, i * step]); st = -1; }
    }
    if (st >= 0) runs.push([st * step, n * step]);
    if (!runs.length) return { keeps: [], thr: thr, noise: noise };

    /* pad 만큼 늘리고 겹치는 구간 병합 */
    var keeps = [], last = null;
    runs.forEach(function (rr) {
      var a = Math.max(0, rr[0] - pad), b = Math.min(dur, rr[1] + pad);
      last = keeps[keeps.length - 1];
      if (last && a <= last.e + 0.001) { last.e = Math.max(last.e, b); }
      else keeps.push({ s: a, e: b });
    });

    /* 최대 컷 수 제한 — 가장 짧은 공백부터 메워 합친다 */
    var maxCuts = Math.max(2, Number(JC.maxCuts) || 24);
    while (keeps.length > maxCuts) {
      var bi = 1, bg = Infinity;
      for (i = 1; i < keeps.length; i++) {
        var gap = keeps[i].s - keeps[i - 1].e;
        if (gap < bg) { bg = gap; bi = i; }
      }
      keeps[bi - 1].e = keeps[bi].e;
      keeps.splice(bi, 1);
    }

    /* 0.12초 미만의 자투리는 앞 컷에 붙인다 */
    var merged = [];
    keeps.forEach(function (k) {
      var prev = merged[merged.length - 1];
      if (prev && k.e - k.s < 0.12) prev.e = k.e;
      else merged.push({ s: k.s, e: k.e });
    });
    return { keeps: merged, thr: thr, noise: noise, minSil: minSil };
  }

  /**
   * 선택 구간의 오디오를 16kHz 모노 WAV 로 뽑아 브라우저에서 분석한다.
   * (원본 전체를 메모리에 디코딩하지 않아 긴 롱폼도 안전)
   */
  async function analyzeSegment(ff, inName, start, dur) {
    var res = { keeps: [{ s: 0, e: dur }], removed: 0, cuts: 1, hasAudio: false, thr: 0 };
    try {
      await ff.exec(['-ss', fx(start), '-t', fx(dur + 0.2), '-i', inName,
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', 'sd_snd.wav']);
    } catch (e) {
      return res;
    }
    var u8;
    try { u8 = await ff.readFile('sd_snd.wav'); } catch (e) { return res; }
    try { ff.unlink('sd_snd.wav'); } catch (e) {}
    if (!u8 || !u8.length) return res;
    var pcm = await decodeWav(u8 instanceof Uint8Array ? u8 : new Uint8Array(u8));
    if (!pcm || !pcm.data || pcm.data.length < 1600) return res;

    var r = detectKeeps(pcm, dur);
    res.hasAudio = true;
    if (!r || !r.keeps || !r.keeps.length) return res;   // 전부 무음 → 한 컷 유지
    var kept = 0;
    r.keeps.forEach(function (k) { kept += (k.e - k.s); });
    var removed = Math.max(0, dur - kept);
    res.thr = Math.round((r.thr || 0) * 10000) / 10000;
    if (removed < 0.15) return res;                        // 잘라낼 게 거의 없음
    res.keeps = r.keeps;
    res.removed = Math.round(removed * 10) / 10;
    res.cuts = r.keeps.length;
    return res;
  }

  /** keep 구간 → 렌더 조각(컷) 목록. 펀치 줌은 조각마다 1.00x / 1.07x 교차 */
  function buildPieces(keeps) {
    var lvl = state.dynZoom ? (Number(ZM.level) || 1.07) : 1;
    var every = Number(ZM.everySec) || 3.5;
    var pieces = [];
    keeps.forEach(function (k) {
      var a = Math.max(0, k.s), b = Math.max(a, k.e);
      if (b - a < 0.05) return;
      if (lvl > 1 && every > 0 && (b - a) > every + 0.15) {
        var t = a;
        while (t < b - 0.02) {
          var e = Math.min(b, t + every);
          pieces.push({ s: t, e: e, z: 1 });
          t = e;
        }
      } else {
        pieces.push({ s: a, e: b, z: 1 });
      }
    });
    if (!pieces.length) pieces.push({ s: 0, e: Math.max(0.5, keeps[0] ? keeps[0].e : 1), z: 1 });
    if (lvl > 1) {
      pieces.forEach(function (p, i) { p.z = (i % 2) ? lvl : 1; });
      /* 필터가 너무 길어지지 않게 40조각까지만 (넘치면 줌 간격을 늘려 합친다) */
      while (pieces.length > 40) {
        var bi = 0, bd = Infinity;
        for (var i = 1; i < pieces.length; i++) {
          var d = pieces[i].e - pieces[i].s;
          if (d < bd) { bd = d; bi = i; }
        }
        pieces[bi - 1].e = pieces[bi].e;
        pieces.splice(bi, 1);
      }
      pieces.forEach(function (p, i) { p.z = (i % 2) ? lvl : 1; });
    }
    return pieces;
  }

  /* ------------------------------------------------------------------ */
  /* v4.5 · 필터 그래프 (점프컷 + 펀치줌 + 배속 + 진행바)               */
  /* ------------------------------------------------------------------ */
  function buildGraph(opt, hasAudio) {
    var W = opt.W, H = opt.H, mode = opt.mode, pieces = opt.pieces;
    var n = pieces.length, tempo = opt.tempo;
    var q = Math.max(2, Math.round(W / 4)), r = Math.max(2, Math.round(H / 4));
    var lines = [], i;

    /* 입력을 조각 수만큼 복제 */
    var vs = [], as = [];
    if (n > 1) {
      var vl = '';
      for (i = 0; i < n; i++) vl += '[vs' + i + ']';
      lines.push('[0:v]split=' + n + vl);
      for (i = 0; i < n; i++) vs.push('vs' + i);
      if (hasAudio) {
        var al = '';
        for (i = 0; i < n; i++) al += '[as' + i + ']';
        lines.push('[0:a]asplit=' + n + al);
        for (i = 0; i < n; i++) as.push('as' + i);
      }
    } else {
      vs.push(null); as.push(null);
    }

    var cat = '';
    for (i = 0; i < n; i++) {
      var p = pieces[i];
      var src = vs[i] ? '[' + vs[i] + ']' : '[0:v]';
      var head = src + 'trim=start=' + fx(p.s) + ':end=' + fx(p.e) +
        ',setpts=PTS-STARTPTS,fps=30';
      var zw = evenN(W * p.z), zh = evenN(H * p.z);
      var zoomed = p.z !== 1;
      if (mode === 'crop') {
        lines.push(head +
          (zoomed ? ',scale=' + zw + ':' + zh + ':force_original_aspect_ratio=increase,crop=' + zw + ':' + zh : '') +
          ',scale=' + W + ':' + H + ':force_original_aspect_ratio=increase,crop=' + W + ':' + H +
          ',setsar=1[v' + i + ']');
      } else {
        lines.push(head + ',split=2[ba' + i + '][bb' + i + ']');
        lines.push('[ba' + i + ']scale=' + q + ':' + r + ':force_original_aspect_ratio=increase,' +
          'crop=' + q + ':' + r + ',gblur=sigma=8,scale=' + W + ':' + H + ',setsar=1[bg' + i + ']');
        lines.push('[bb' + i + ']scale=' + W + ':' + H + ':force_original_aspect_ratio=decrease,setsar=1[fg' + i + ']');
        lines.push('[bg' + i + '][fg' + i + ']overlay=(W-w)/2:(H-h)/2' +
          (zoomed ? ',scale=' + zw + ':' + zh + ',crop=' + W + ':' + H : '') +
          ',setsar=1,format=yuv420p[v' + i + ']');
      }
      if (hasAudio) {
        var asrc = as[i] ? '[' + as[i] + ']' : '[0:a]';
        lines.push(asrc + 'atrim=start=' + fx(p.s) + ':end=' + fx(p.e) + ',asetpts=PTS-STARTPTS[a' + i + ']');
      }
      cat += '[v' + i + ']' + (hasAudio ? '[a' + i + ']' : '');
    }
    lines.push(cat + 'concat=n=' + n + ':v=1:a=' + (hasAudio ? 1 : 0) + '[vc]' + (hasAudio ? '[ac]' : ''));

    /* 텐션 배속 */
    var vcur;
    if (Math.abs(tempo - 1) > 0.001) {
      lines.push('[vc]setpts=PTS/' + fx(tempo) + '[vt]');
      if (hasAudio) lines.push('[ac]atempo=' + fx(tempo) + '[at]');
      vcur = '[vt]';
    } else {
      vcur = '[vc]';
    }

    /* 자막 레이어 + 진행 바 */
    lines.push(vcur + '[1:v]overlay=0:0:eof_action=repeat[vov]');
    vcur = '[vov]';
    if (opt.prog) {
      var D = Math.max(0.1, opt.outDur);
      lines.push(vcur + '[2:v]overlay=x=\'-W+W*t/' + fx(D) + '\':y=H-h:eof_action=repeat:shortest=0[vbar]');
      vcur = '[vbar]';
    }
    lines.push(vcur + 'format=yuv420p[v]');
    return lines.join(';');
  }

  function buildArgs(opt, graph, hasAudio) {
    var args = ['-ss', fx(opt.start), '-i', opt.inName, '-i', 'ov.png'];
    if (opt.prog) args = args.concat(['-i', 'bar.png']);
    args = args.concat(['-filter_complex', graph, '-map', '[v]']);
    if (hasAudio) args = args.concat(['-map', (Math.abs(opt.tempo - 1) > 0.001 ? '[at]' : '[ac]'),
      '-c:a', 'aac', '-b:a', '128k']);
    else args = args.concat(['-an']);
    return args.concat(['-c:v', 'libx264', '-preset', ECFG.preset || 'veryfast',
      '-crf', String(ECFG.crf || 23), '-pix_fmt', 'yuv420p', '-r', '30',
      '-movflags', '+faststart', 'out.mp4']);
  }

  var TIME_RX = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/;

  function onFFLog(m) {
    var msg = (m && m.message) || (typeof m === 'string' ? m : '');
    if (!msg) return;
    state.lastLog = msg;
    if (!state.ffLogs) state.ffLogs = [];
    state.ffLogs.push(msg);
    if (state.ffLogs.length > 80) state.ffLogs.shift();
    var mm = TIME_RX.exec(msg);
    if (mm) {
      var t = (+mm[1]) * 3600 + (+mm[2]) * 60 + parseFloat(mm[3]);
      var dur = Math.max(0.1, state.outDur || (state.end - state.start));
      var base = state.progBase || 10;
      var pct = base + clamp(t / dur, 0, 1) * (99 - base);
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

      /* ---------------- v4.5 ① 무음 자동 점프컷 ---------------- */
      var an;
      if (state.jumpCut) {
        setProgress(13, '무음 구간 분석 중…', '선택 구간의 오디오 파형을 브라우저에서 직접 계산합니다.');
        an = await analyzeSegment(ff, inName, state.start, dur);
      } else {
        an = { keeps: [{ s: 0, e: dur }], removed: 0, cuts: 1, hasAudio: true, thr: 0 };
      }
      state.analysis = an;
      var keeps = (an.keeps && an.keeps.length) ? an.keeps : [{ s: 0, e: dur }];
      var keptDur = 0;
      keeps.forEach(function (k) { keptDur += (k.e - k.s); });

      /* ---------------- ③ 텐션 배속 · ② 펀치 줌 조각 ---------------- */
      var tempo = Number(state.tempo) || 1;
      var outDur = keptDur / tempo;
      showJumpInfo(an, dur, tempo, outDur);
      var pieces = buildPieces(keeps);

      setProgress(17, '자막 · 진행 바 레이어 그리는 중…', '');
      var ov = await makeOverlayBlob(W, H);
      await ff.writeFile('ov.png', new Uint8Array(await ov.arrayBuffer()));
      if (state.progressBar) {
        var bar = await makeBarBlob(W, H);
        await ff.writeFile('bar.png', new Uint8Array(await bar.arrayBuffer()));
      }

      setProgress(22, '9:16 변환 시작…', '인코딩 중에는 브라우저 탭을 닫지 마세요.');
      var opt = {
        W: W, H: H, mode: state.mode, pieces: pieces, tempo: tempo,
        prog: !!state.progressBar, outDur: outDur, start: state.start, inName: inName
      };
      state.outDur = outDur;
      state.progBase = 22;
      state.lastRatio = 22;

      var graphV = buildGraph(opt, false);
      var argsV = buildArgs(opt, graphV, false);
      var graphA = null, argsA = null;
      var audioDropped = false;
      if (an.hasAudio) {
        graphA = buildGraph(opt, true);
        argsA = buildArgs(opt, graphA, true);
      }
      /* 진단용: 실제로 실행한 필터 그래프·조각 (검증 스크립트가 읽는다) */
      state.lastGraph = argsA ? graphA : graphV;
      state.lastPieces = pieces;
      state.lastKeeps = keeps;

      try {
        await ff.exec(argsA || argsV);
      } catch (e1) {
        // 오디오 트랙이 없거나 오디오 처리에서 실패하면 비디오만으로 한 번 더 시도
        if (!argsA) throw e1;
        audioDropped = true;
        state.lastRatio = 22;
        try { ff.unlink('out.mp4'); } catch (e2) {}
        setProgress(22, '오디오 없이 다시 시도 중…', '');
        await ff.exec(argsV);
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
      var bits = [W + '×' + H, fmtTimeLong(outDur)];
      if (Math.abs(tempo - 1) > 0.001) bits.push(fmtTempo(tempo) + ' 배속');
      if (an.removed > 0.15) bits.push('무음 ' + an.removed.toFixed(1) + '초 컷');
      if (audioDropped) bits.push('오디오 없이 출력');
      bits.push(mb(u8.length));
      bits.push(((Date.now() - t0) / 1000).toFixed(1) + '초 소요');
      state.lastMeta = bits.join(' · ');
      $('edResultMeta').textContent = state.lastMeta;
      $('edDownload').setAttribute('download', state.outName);
      $('edDownload').setAttribute('href', state.outUrl);
      $('edResult').classList.add('on');
      setProgress(100, '완료! 아래에서 미리보고 저장하세요.', '영상은 서버로 전송되지 않았습니다. 이 브라우저 안에서만 만들어졌습니다.');
      try { ff.unlink(inName); } catch (e) {}
      try { ff.unlink('ov.png'); } catch (e) {}
      try { ff.unlink('bar.png'); } catch (e) {}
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
        var tail = (state.ffLogs || []).filter(function (l) { return /error|Error|Invalid|failed|No such/i.test(String(l)); }).slice(-3).join(' | ');
        showError('변환에 실패했습니다',
          '구간을 조금 줄이거나 720p(고속)로 다시 시도해 주세요. 아이폰 HEVC 영상은 사파리에서 열어 주세요.',
          (msg.slice(0, 120) + (tail ? ' :: ' + tail.slice(0, 380) : '')));
      } else {
        showError('변환 중 문제가 생겼습니다', '다른 파일로 다시 시도해 주세요.', msg.slice(0, 180));
      }
    } finally {
      state.busy = false;
      $('edStage').classList.remove('busy');
      $('edGen').disabled = !state.file;
    }
  }

  /** 렌더 결과/분석 결과를 카드 안에 한 줄로 보여 준다 */
  function showJumpInfo(an, cutDur, tempo, outDur) {
    var box = $('edJumpInfo');
    if (!box) return;
    if (!an) { box.classList.remove('on'); box.innerHTML = ''; return; }
    var parts = [];
    if (!state.jumpCut) {
      parts.push('무음 점프컷 꺼짐 — 선택 구간을 그대로 씁니다');
    } else if (!an.hasAudio) {
      parts.push('오디오 트랙이 없어 <b>점프컷 없이 한 컷</b>으로 만듭니다');
    } else if (an.removed > 0.15) {
      parts.push('<b>무음 ' + an.removed.toFixed(1) + '초 제거</b> · ' + an.cuts + '개 컷 연결');
    } else {
      parts.push('잘라낼 무음이 거의 없습니다 — 한 컷 유지');
    }
    if (Math.abs(tempo - 1) > 0.001) parts.push(fmtTempo(tempo) + ' 배속');
    parts.push('예상 길이 ' + fmtTimeLong(outDur));
    box.innerHTML = parts.join(' · ') +
      (an.thr ? '<br><span style="opacity:.72">무음 판정 임계값 ' + an.thr + ' · 말소리 앞뒤 ' + (Number(JC.pad) || 0.08) + '초 여유</span>' : '');
    box.classList.add('on');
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
    Array.prototype.forEach.call(doc.querySelectorAll('#edTempo button'), function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-tempo')) === Number(state.tempo));
    });
    var jc = $('edJumpCut'); if (jc) jc.checked = !!state.jumpCut;
    var dz = $('edDynZoom'); if (dz) dz.checked = !!state.dynZoom;
    var pb = $('edProgressBar'); if (pb) pb.checked = !!state.progressBar;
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

    /* ---- v4.5 토글 · 배속 ---- */
    var jc = $('edJumpCut');
    if (jc) jc.addEventListener('change', function () {
      state.jumpCut = !!jc.checked;
      if (!state.jumpCut && state.analysis) { state.analysis = null; showJumpInfo(null); }
    });
    var dz = $('edDynZoom');
    if (dz) dz.addEventListener('change', function () { state.dynZoom = !!dz.checked; scheduleDraw(); });
    var pb = $('edProgressBar');
    if (pb) pb.addEventListener('change', function () { state.progressBar = !!pb.checked; scheduleDraw(); });
    var tempoBox = $('edTempo');
    if (tempoBox) tempoBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tempo]');
      if (!b) return;
      var v = Number(b.getAttribute('data-tempo'));
      state.tempo = TEMPOS.indexOf(v) >= 0 ? v : 1.1;
      paintInputs();
      if (state.analysis) {
        var kept = 0;
        state.analysis.keeps.forEach(function (k) { kept += (k.e - k.s); });
        var d = state.end - state.start;
        showJumpInfo(state.analysis, d, state.tempo, kept / state.tempo);
      }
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
    state.tempo = Number(ECFG.tempo) || 1.1;
    state.jumpCut = true;
    state.dynZoom = true;
    state.progressBar = true;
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
