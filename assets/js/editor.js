/* =====================================================================
   쇼츠닥터 v5 · 브라우저 쇼츠 편집 스튜디오 (9:16 렌더)
   ---------------------------------------------------------------------
   * 서버 업로드 없음 · 서버비 0원: 파일은 브라우저 메모리 안에서만 처리됩니다.
   * 비선형 멀티컷 타임라인: 조각을 임의 순서로 이어 붙여(concat) 한 편으로 렌더.
     (후킹을 맨 앞에 꽂는 리믹스 · 추천 편집안 그대로 적용)
   * 한글 자막: FFmpeg drawtext 대신 Canvas(폰트 선택)로 투명 PNG 를 그린 뒤
     FFmpeg overlay 로 합성합니다. → 폰트·한글 깨짐 0%.
   * BGM: assets/audio 의 CC0 합성 트랙을 FFmpeg amix 로 목소리와 섞습니다.
   * 렌더 엔진: @ffmpeg/core 0.12 단일스레드 (SharedArrayBuffer 미사용)
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var ECFG = CFG.EDIT || {};
  var JC = ECFG.jumpCut || {};
  var ZM = ECFG.zoom || {};
  var PB = ECFG.progressBar || {};
  var SUB = ECFG.subtitle || {};
  var FONTS = ECFG.fonts || {};
  var BGM_TRACKS = ECFG.bgmTracks || [];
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
    /* 맛있는 편집 */
    jumpCut: true,
    dynZoom: true,
    tempo: (ECFG.tempo || 1.1),
    progressBar: true,
    analysis: null,
    outDur: 0,
    progBase: 0,
    /* v5 비선형 타임라인 */
    timeline: [],
    dragIdx: -1,
    /* v5 자막 */
    subOn: SUB.on !== false,
    font: SUB.font || 'pretendard',
    titlePx: Number(SUB.titlePx) || 92,
    subStyle: SUB.style || 'outline',
    /* v5 BGM */
    bgm: '',
    bgmVol: Number(ECFG.bgmVolume) || 0.25,
    bgmPlaying: '',
    bgmAudio: null,
    /* v6 자동 자막 (음성 인식 + 단어 강조) */
    subs: null,          // { key, pieces:[{s,e}] (원본 초), words:[{w,s,e}] (원본 초), segs:[...] }
    autoSub: true,
    /* v7 하단 자막 방식: auto(말하는 대로) | manual(직접 쓴 한 줄) | off */
    subMode: 'auto',
    /* v7 자동 자막 디자인 */
    as: { preset: '', scale: 1, color: '#FFFFFF', hiMode: 'color', outline: 2, pos: 'mid' },
    /* v7 완성 길이 목표(초) · 0 = 구간 그대로 */
    targetSec: (ECFG.targetSec === 0 ? 0 : (Number(ECFG.targetSec) || 50)),
    /* v7 BGM 라이브러리 */
    bgmShuffle: 0, bgmLibOpen: false, bgmGenre: '', bgmQuery: '', bgmLimit: 24, bgmRec: [], bgmRecSig: '',
    sttBusy: false,
    sttQuota: null,
    /* 레퍼런스 스타일 */
    styleNo: 0,
    tune: {
      minSilence: Number(JC.minSilence) || 0.35,
      threshold: Number(JC.threshold) || 0,
      zoomEvery: Number(ZM.everySec) || 3.5,
      zoomLevel: Number(ZM.level) || 1.07
    }
  };

  var el = {};
  var ctx = null;
  var PREVIEW_W = 540;
  var PREVIEW_H = 960;
  var rafTimer = null;
  var playIdx = 0;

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
  function fx(v) {
    var n = Number(v);
    if (!isFinite(n)) return '0';
    return String(Math.round(n * 1000) / 1000);
  }
  function evenN(v) { return Math.max(2, Math.round(v / 2) * 2); }
  function fmtTempo(t) { return (Math.round((Number(t) || 1) * 100) / 100).toFixed(1) + 'x'; }
  /* 통째로 복사하는 예전 방식은 이 크기를 넘으면 메모리 부족이 나므로 막는다 */
  var BIG_COPY_LIMIT = 1100 * 1024 * 1024;

  function readFileBuffer(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(new Error('파일을 읽지 못했습니다.')); };
      fr.readAsArrayBuffer(file);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 타임라인                                                            */
  /* ------------------------------------------------------------------ */
  var ROLES = {
    single: '한 컷', hook: '후킹', intro: '인트로', body: '전개', end: '마무리'
  };

  function ready() { return !!state.duration; }
  function piecesNow() {
    var t = state.timeline;
    if (t && t.length) {
      return t.map(function (p) { return { s: p.s, e: p.e, role: p.role || 'body', label: p.label || '' }; });
    }
    return [{ s: state.start, e: state.end, role: 'single', label: '' }];
  }
  function totalDur() {
    var sum = 0;
    piecesNow().forEach(function (p) { sum += Math.max(0, p.e - p.s); });
    return sum;
  }
  function timelineCount() { return state.timeline.length; }
  function clampPieces() {
    var dur = state.duration || 0;
    state.timeline.forEach(function (p) {
      if (dur) { p.s = clamp(p.s, 0, dur); p.e = clamp(p.e, 0, dur); }
      if (p.e - p.s < 0.2) p.e = Math.min(dur || p.s + 0.2, p.s + 0.2);
    });
  }
  function addPiece(s, e, role, label) {
    if (state.timeline.length >= 14) {
      toast('조각은 최대 14개까지입니다. 두 조각을 합치거나 하나를 지워 주세요.', 'error');
      return;
    }
    if (e - s < 0.2) { toast('0.2초 이상 구간만 조각으로 넣을 수 있습니다.', 'error'); return; }
    state.timeline.push({ s: Math.round(s * 10) / 10, e: Math.round(e * 10) / 10, role: role || 'body', label: label || '' });
    renderTimeline();
    scheduleDraw();
  }
  function removePiece(i) {
    state.timeline.splice(i, 1);
    renderTimeline();
    scheduleDraw();
  }
  function movePiece(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= state.timeline.length) return;
    var a = state.timeline[i];
    state.timeline[i] = state.timeline[j];
    state.timeline[j] = a;
    renderTimeline();
    scheduleDraw();
  }
  function reorder(from, to) {
    if (from === to || from < 0 || to < 0 || from >= state.timeline.length) return;
    var moved = state.timeline.splice(from, 1)[0];
    state.timeline.splice(to, 0, moved);
    renderTimeline();
    scheduleDraw();
  }
  function sortTimeline() {
    state.timeline.sort(function (a, b) { return a.s - b.s; });
    renderTimeline();
    scheduleDraw();
  }

  function renderTimeline() {
    var box = $('edTimeline');
    var empty = $('edTlEmpty');
    var summary = $('edTlSummary');
    var strip = $('edTlPreview');
    if (!box) return;
    var pieces = state.timeline;

    if (empty) empty.style.display = pieces.length ? 'none' : '';
    box.innerHTML = pieces.map(function (p, i) {
      var role = p.role || 'body';
      var opts = Object.keys(ROLES).filter(function (k) { return k !== 'single'; }).map(function (k) {
        return '<option value="' + k + '"' + (k === role ? ' selected' : '') + '>' + ROLES[k] + '</option>';
      }).join('');
      return '<div class="ed-tl-row role-' + role + '" draggable="true" data-tl-row="' + i + '">' +
        '<span class="ed-tl-grip" title="드래그해서 순서 바꾸기">⋮⋮</span>' +
        '<span class="ed-tl-idx">' + (i + 1) + '</span>' +
        '<div class="ed-tl-main">' +
          '<div class="ed-tl-top">' +
            '<select class="ed-tl-role" data-tl-role="' + i + '" aria-label="조각 역할">' + opts + '</select>' +
            '<span class="ed-tl-times">' +
              '<input type="text" value="' + fmtTimeLong(p.s) + '" data-tl-start="' + i + '" inputmode="decimal" aria-label="시작 초">' +
              '<span>~</span>' +
              '<input type="text" value="' + fmtTimeLong(p.e) + '" data-tl-end="' + i + '" inputmode="decimal" aria-label="끝 초">' +
              '<span>' + (Math.round((p.e - p.s) * 10) / 10) + '초</span>' +
            '</span>' +
          '</div>' +
          '<input class="ed-tl-label" type="text" value="' + esc(p.label) + '" data-tl-label="' + i + '" placeholder="이 조각 메모 (선택)">' +
        '</div>' +
        '<div class="ed-tl-btns">' +
          '<button type="button" data-tl-up="' + i + '" title="위로" aria-label="위로"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" data-tl-down="' + i + '" title="아래로" aria-label="아래로"' + (i === pieces.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="del" data-tl-del="' + i + '" title="삭제" aria-label="삭제">✕</button>' +
        '</div>' +
      '</div>';
    }).join('');

    if (summary) {
      if (!pieces.length) {
        summary.innerHTML = '조각 0개 · 기본 <b>' + fmtTimeLong(state.start) + '~' + fmtTimeLong(state.end) +
          '</b> 한 컷(' + fmtTimeLong(Math.max(0, state.end - state.start)) + ')으로 렌더합니다.';
      } else {
        var roles = {};
        pieces.forEach(function (p) { roles[p.role] = (roles[p.role] || 0) + 1; });
        var roleTxt = Object.keys(roles).map(function (k) { return (ROLES[k] || k) + ' ' + roles[k]; }).join(' · ');
        summary.innerHTML = '조각 <b>' + pieces.length + '개</b> · 합계 <b>' + fmtTimeLong(totalDur()) + '</b>' +
          ' · ' + roleTxt + ' · ' + fmtTempo(state.tempo) + ' 적용 시 <b>' + fmtTimeLong(totalDur() / (state.tempo || 1)) + '</b>';
      }
    }

    if (strip) {
      var tot = totalDur() || 1;
      strip.innerHTML = pieces.length
        ? pieces.map(function (p) {
            var w = Math.max(2, (p.e - p.s) / tot * 100);
            return '<i class="' + (p.role || 'body') + '" style="width:' + w.toFixed(2) + '%"></i>';
          }).join('')
        : '';
    }
    bindTimelineRows();
  }

  function bindTimelineRows() {
    var box = $('edTimeline');
    if (!box) return;
    box.querySelectorAll('[data-tl-role]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var i = Number(sel.getAttribute('data-tl-role'));
        if (state.timeline[i]) { state.timeline[i].role = sel.value; renderTimeline(); scheduleDraw(); }
      });
    });
    box.querySelectorAll('[data-tl-start]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var i = Number(inp.getAttribute('data-tl-start'));
        var v = parseTime(inp.value);
        if (state.timeline[i] && !isNaN(v)) {
          var p = state.timeline[i];
          p.s = clamp(Math.round(v * 10) / 10, 0, Math.max(0, (state.duration || p.e) - 0.2));
          if (p.e <= p.s + 0.2) p.e = Math.min(state.duration || p.s + 0.2, p.s + 0.2);
          renderTimeline(); scheduleDraw();
        } else renderTimeline();
      });
    });
    box.querySelectorAll('[data-tl-end]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var i = Number(inp.getAttribute('data-tl-end'));
        var v = parseTime(inp.value);
        if (state.timeline[i] && !isNaN(v)) {
          var p = state.timeline[i];
          p.e = clamp(Math.round(v * 10) / 10, p.s + 0.2, state.duration || v);
          renderTimeline(); scheduleDraw();
        } else renderTimeline();
      });
    });
    box.querySelectorAll('[data-tl-label]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var i = Number(inp.getAttribute('data-tl-label'));
        if (state.timeline[i]) state.timeline[i].label = inp.value;
      });
    });
    box.querySelectorAll('[data-tl-up]').forEach(function (b) {
      b.addEventListener('click', function () { movePiece(Number(b.getAttribute('data-tl-up')), -1); });
    });
    box.querySelectorAll('[data-tl-down]').forEach(function (b) {
      b.addEventListener('click', function () { movePiece(Number(b.getAttribute('data-tl-down')), 1); });
    });
    box.querySelectorAll('[data-tl-del]').forEach(function (b) {
      b.addEventListener('click', function () { removePiece(Number(b.getAttribute('data-tl-del'))); });
    });

    /* 드래그 순서 변경 */
    box.querySelectorAll('[data-tl-row]').forEach(function (row) {
      row.addEventListener('dragstart', function (e) {
        state.dragIdx = Number(row.getAttribute('data-tl-row'));
        row.classList.add('dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(state.dragIdx)); } catch (er) {}
      });
      row.addEventListener('dragend', function () {
        row.classList.remove('dragging');
        box.querySelectorAll('.drop-target').forEach(function (x) { x.classList.remove('drop-target'); });
      });
      row.addEventListener('dragover', function (e) {
        e.preventDefault();
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', function () { row.classList.remove('drop-target'); });
      row.addEventListener('drop', function (e) {
        e.preventDefault();
        row.classList.remove('drop-target');
        reorder(state.dragIdx, Number(row.getAttribute('data-tl-row')));
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 텍스트 레이어                                                       */
  /* ------------------------------------------------------------------ */
  function fontCss() {
    var f = FONTS[state.font] || FONTS.pretendard || {};
    return f.family || '"Pretendard", sans-serif';
  }
  function fontWeight() {
    var f = FONTS[state.font] || FONTS.pretendard || {};
    return f.weight || '800';
  }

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
      c.font = weight + ' ' + sizes[i] + 'px ' + fontCss();
      var lines = wrapText(c, text, maxW);
      if (lines.length <= maxLines) return { fs: sizes[i], lines: lines };
    }
    var fs = sizes[sizes.length - 1];
    c.font = weight + ' ' + fs + 'px ' + fontCss();
    var all = wrapText(c, text, maxW);
    return { fs: fs, lines: all.slice(0, maxLines) };
  }

  function hexToRgb(hex) {
    var h = String(hex || '#FF2E5B').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16) || 0;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function inkOn(bg) {
    var c = hexToRgb(bg);
    var lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    return lum > 0.62 ? '#101826' : '#FFFFFF';
  }

  function drawTextLayer(c, W, H, o) {
    if (o.on === false) return;
    var s = W / 1080;
    var margin = Math.round(64 * s);
    var weight = o.weight || '800';
    var style = o.style || 'outline';
    var accent = o.accent || '#FF2E5B';
    var basePx = Number(o.titlePx) || 92;

    var title = String(o.title || '').trim();
    var caption = String(o.caption || '').trim();

    /* ---------------- 상단 후킹 제목 ---------------- */
    if (title) {
      var tSizes = [basePx, basePx * 0.92, basePx * 0.84, basePx * 0.74, basePx * 0.64]
        .map(function (v) { return Math.round(v * s); });
      var maxW = W - margin * 2 - (style === 'outline' ? 0 : Math.round(90 * s));
      var fit = fitText(c, title, maxW, 3, tSizes, weight);
      var lh = Math.round(fit.fs * 1.2);
      var topY = Math.round(196 * s);
      var textW = 0;
      fit.lines.forEach(function (l) { textW = Math.max(textW, c.measureText(l).width); });
      c.save();
      c.textBaseline = 'top';

      if (style === 'outline') {
        /* 외곽선: 배경 없이 두꺼운 스트로크 */
        var x0 = Math.round((W - textW) / 2);
        c.font = weight + ' ' + fit.fs + 'px ' + fontCss();
        c.lineWidth = Math.round(fit.fs * 0.16);
        c.strokeStyle = 'rgba(6,10,18,0.92)';
        c.lineJoin = 'round';
        fit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.strokeText(l, (W - lw) / 2, topY + i * lh);
        });
        c.fillStyle = '#FFFFFF';
        fit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, (W - lw) / 2, topY + i * lh);
        });
        c.fillStyle = accent;
        roundRect(c, Math.round((W - Math.round(textW * 0.42)) / 2), topY - Math.round(26 * s), Math.round(textW * 0.42), Math.round(8 * s), Math.round(4 * s));
        c.fill();

      } else if (style === 'highlighter') {
        /* 형광 강조: 줄마다 강조색 박스 + 진한 글자 */
        var padX = Math.round(24 * s), padY = Math.round(12 * s);
        var boxW = Math.min(textW + padX * 2, W - margin * 2);
        var boxH = fit.lines.length * lh + padY * 2;
        var bx = Math.round((W - boxW) / 2), by = topY - padY;
        c.fillStyle = accent;
        roundRect(c, bx, by, boxW, boxH, Math.round(14 * s));
        c.fill();
        c.fillStyle = inkOn(accent);
        fit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, bx + (boxW - lw) / 2, topY + i * lh);
        });

      } else if (style === 'twoline') {
        /* 2줄 하이라이트: 반투명 박스 + 아래쪽 강조 라인 */
        var padX2 = Math.round(26 * s), padY2 = Math.round(20 * s);
        var boxW2 = Math.min(textW + padX2 * 2, W - margin * 2);
        var boxH2 = fit.lines.length * lh + padY2 * 2;
        var bx2 = Math.round((W - boxW2) / 2), by2 = topY - padY2;
        c.fillStyle = 'rgba(9,14,25,0.66)';
        roundRect(c, bx2, by2, boxW2, boxH2, Math.round(18 * s));
        c.fill();
        c.fillStyle = '#FFFFFF';
        fit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, bx2 + (boxW2 - lw) / 2, topY + i * lh);
        });
        if (fit.lines.length > 1) {
          var last = fit.lines[fit.lines.length - 1];
          var lw2 = c.measureText(last).width;
          var underlineY = topY + (fit.lines.length - 1) * lh + fit.fs * 1.06;
          c.fillStyle = accent;
          roundRect(c, (W - lw2) / 2 - Math.round(8 * s), underlineY, lw2 + Math.round(16 * s), Math.round(10 * s), Math.round(5 * s));
          c.fill();
        }

      } else {
        /* 반투명 검정 박스 (기본) */
        var padX3 = Math.round(30 * s), padY3 = Math.round(26 * s);
        var barW = Math.round(12 * s), gap = Math.round(22 * s);
        var boxW3 = Math.min(textW + padX3 * 2 + barW + gap, W - margin * 2);
        var boxH3 = fit.lines.length * lh + padY3 * 2 - Math.round(8 * s);
        var bx3 = margin, by3 = topY;
        c.fillStyle = 'rgba(9,14,25,0.74)';
        roundRect(c, bx3, by3, boxW3, boxH3, Math.round(20 * s));
        c.fill();
        c.fillStyle = accent;
        roundRect(c, bx3, by3, barW, boxH3, Math.round(6 * s));
        c.fill();
        c.fillStyle = '#FFFFFF';
        fit.lines.forEach(function (l, i) {
          c.fillText(l, bx3 + padX3 + barW + gap, by3 + padY3 + i * lh);
        });
      }
      c.restore();
    }

    /* ---------------- 하단 핵심 자막 ---------------- */
    if (caption) {
      var cBase = Math.round(basePx * 0.76);
      var cSizes = [cBase, cBase * 0.9, cBase * 0.8, cBase * 0.7].map(function (v) { return Math.round(v * s); });
      var cMaxW = W - margin * 2 - Math.round(40 * s);
      var cfit = fitText(c, caption, cMaxW, 2, cSizes, '700');
      var clh = Math.round(cfit.fs * 1.2);
      var cpX = Math.round(28 * s), cpY = Math.round(20 * s);
      var cTextW = 0;
      cfit.lines.forEach(function (l) { cTextW = Math.max(cTextW, c.measureText(l).width); });
      var cBoxW = Math.min(cTextW + cpX * 2, W - margin * 2);
      var cBoxH = cfit.lines.length * clh + cpY * 2 - Math.round(4 * s);
      var cBoxX = Math.round((W - cBoxW) / 2);
      var cBoxY = Math.round(H - 300 * s - cBoxH);
      c.save();
      c.textBaseline = 'top';

      if (style === 'outline') {
        c.lineWidth = Math.round(cfit.fs * 0.17);
        c.strokeStyle = 'rgba(6,10,18,0.92)';
        c.lineJoin = 'round';
        cfit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.strokeText(l, (W - lw) / 2, cBoxY + i * clh);
        });
        c.fillStyle = '#FFFFFF';
        cfit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, (W - lw) / 2, cBoxY + i * clh);
        });

      } else if (style === 'highlighter') {
        /* 문장 전체에 형광 밑칠 + 어두운 글자 */
        c.fillStyle = 'rgba(9,14,25,0.72)';
        roundRect(c, cBoxX, cBoxY, cBoxW, cBoxH, Math.round(16 * s));
        c.fill();
        c.fillStyle = '#FFFFFF';
        cfit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, cBoxX + (cBoxW - lw) / 2, cBoxY + cpY + i * clh);
        });
        c.fillStyle = accent;
        roundRect(c, cBoxX + Math.round(cBoxW * 0.3), cBoxY + cBoxH - Math.round(9 * s), Math.round(cBoxW * 0.4), Math.round(5 * s), Math.round(3 * s));
        c.fill();;

      } else if (style === 'twoline') {
        /* 2줄: 첫 줄 어두운 박스, 마지막 줄 강조 박스 */
        cfit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          var boxW = Math.min(lw + cpX * 2, W - margin * 2);
          var boxX = Math.round((W - boxW) / 2);
          var isLast = i === cfit.lines.length - 1;
          c.fillStyle = isLast ? accent : 'rgba(9,14,25,0.74)';
          roundRect(c, boxX, cBoxY + i * clh, boxW, clh + Math.round(6 * s), Math.round(10 * s));
          c.fill();
          c.fillStyle = isLast ? inkOn(accent) : '#FFFFFF';
          c.fillText(l, boxX + (boxW - lw) / 2, cBoxY + i * clh + Math.round(4 * s));
        });

      } else {
        var bg = accent;
        c.fillStyle = 'rgba(9,14,25,0.38)';
        roundRect(c, cBoxX + 4 * s, cBoxY + 5 * s, cBoxW, cBoxH, Math.round(16 * s));
        c.fill();
        c.fillStyle = bg;
        roundRect(c, cBoxX, cBoxY, cBoxW, cBoxH, Math.round(16 * s));
        c.fill();
        c.fillStyle = inkOn(bg);
        cfit.lines.forEach(function (l, i) {
          var lw = c.measureText(l).width;
          c.fillText(l, cBoxX + (cBoxW - lw) / 2, cBoxY + cpY + i * clh);
        });;
      }
      c.restore();
    }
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

  function locate(srcTime) {
    var ps = piecesNow();
    var acc = 0;
    for (var i = 0; i < ps.length; i++) {
      var d = Math.max(0, ps[i].e - ps[i].s);
      if (srcTime >= ps[i].s - 0.001 && srcTime <= ps[i].e + 0.001) {
        return { i: i, offset: clamp(srcTime - ps[i].s, 0, d), global: acc + clamp(srcTime - ps[i].s, 0, d), piece: ps[i] };
      }
      acc += d;
    }
    /* 범위 밖이면 가장 가까운 조각으로 */
    var first = ps[0], last = ps[ps.length - 1];
    if (!first || !last) return { i: 0, offset: 0, global: 0, piece: { s: 0, e: 0 } };
    if (srcTime < first.s) return { i: 0, offset: 0, global: 0, piece: first };
    return { i: ps.length - 1, offset: Math.max(0, last.e - last.s), global: Math.max(0, totalDur()), piece: last };
  }

  function drawPreview() {
    var vid = $('edVideo');
    var canvas = $('edCanvas');
    if (!canvas) return;
    var c = ctx;
    var W = PREVIEW_W, H = PREVIEW_H;
    c.clearRect(0, 0, W, H);

    var isReady = vid && vid.readyState >= 2 && vid.videoWidth > 0;
    if (isReady) {
      var loc = locate(vid.currentTime);
      var z = previewZoom(loc.i, loc.offset);
      c.save();
      if (z !== 1) {
        c.translate(W / 2, H / 2); c.scale(z, z); c.translate(-W / 2, -H / 2);
      }
      if (state.mode === 'blur') {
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

    var auto = hasAutoSubs();
    drawTextLayer(c, W, H, {
      on: state.subOn,
      title: state.title,
      caption: (auto || state.subMode !== 'manual') ? '' : state.caption,
      accent: state.accent,
      font: state.font,
      weight: fontWeight(),
      titlePx: state.titlePx,
      style: state.subStyle
    });

    if (auto && isReady) {
      var cur = previewSubAt(vid.currentTime);
      if (cur) drawAutoSub(c, W, H, cur.seg, cur.active, 1, 0);
      markSubRow(cur ? cur.idx : -1);
    } else if (!auto && state.subMode === 'auto') {
      /* 아직 자동 자막을 안 만들었으면 예시 문장으로 디자인을 보여 준다 */
      drawAutoSub(c, W, H, SAMPLE_SEG, 2, 1, 0);
      c.save();
      c.font = '700 ' + Math.round(W * 0.026) + 'px Pretendard, sans-serif';
      c.textAlign = 'center';
      c.fillStyle = 'rgba(255,255,255,0.75)';
      var by = subBand(H).y + subBand(H).h - Math.round(H * 0.02);
      c.fillText('자동 자막 예시 · 실제 자막은 ‘자동 자막 만들기’ 후 표시', W / 2, by);
      c.restore();
    }

    if (isReady && piecesNow().length) {
      var l2 = locate(vid.currentTime);
      drawBarPreview(c, W, H, l2.global, totalDur());
    }
  }

  /** 미리보기 펀치 줌 (렌더와 같은 규칙: 조각마다 교차) */
  function previewZoom(pieceIdx, offset) {
    if (!state.dynZoom) return 1;
    var lvl = Number(state.tune.zoomLevel) || 1.07;
    var every = Number(state.tune.zoomEvery) || 3.5;
    if (pieceIdx % 2 === 0) return 1;
    return offset >= 0 ? lvl : 1;
  }

  function barHeight(H) { return Math.max(3, Math.round(H * (PB.height || 12) / 1080)); }

  function drawBarPreview(c, W, H, globalPos, span) {
    if (!state.progressBar) return;
    var h = barHeight(H);
    var y = H - h;
    c.save();
    c.fillStyle = 'rgba(255,255,255,' + (PB.track || 0.2) + ')';
    c.fillRect(0, y, W, h);
    var p = span > 0 ? clamp(globalPos / span, 0, 1) : 0;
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
  /* 파일                                                               */
  /* ------------------------------------------------------------------ */
  var OK_EXT = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;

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
    if (state.outUrl) { try { root.URL.revokeObjectURL(state.outUrl); } catch (e) {} }
    state.outUrl = ''; state.outBlob = null;
    $('edResult').classList.remove('on');
    state.subs = null;
    renderSubList(); sttInfo('');
    if ($('edSttRun')) $('edSttRun').textContent = '자동 자막 만들기';

    var vid = $('edVideo');
    vid.src = state.fileUrl;
    try { vid.load(); } catch (e) {}

    $('edDrop').style.display = 'none';
    $('edFile').style.display = 'flex';
    $('edFileName').textContent = name;
    $('edFileMeta').textContent = mb(file.size) + ' · ' + (file.type || 'video');

    state.noPreview = false;
    var applyDuration = function (dur) {
        state.duration = dur;
        if (!state.duration) {
          showError('영상 정보를 읽지 못했습니다', '이 브라우저가 지원하지 않는 형식일 수 있습니다. MP4(H.264)로 변환해 다시 올려 주세요.', '');
          return;
        }
        var pre = state.prefill;
        if (state.timeline.length) {
          clampPieces();
          if (state.timeline.length) {
            state.start = state.timeline[0].s;
            state.end = state.timeline[0].e;
          }
          renderTimeline();
        } else if (pre && pre.end > 0) {
          state.start = clamp(pre.start || 0, 0, state.duration);
          state.end = clamp(pre.end, 0, state.duration);
        } else {
          state.start = 0;
          state.end = Math.min(state.duration, state.targetSec ? windowFor(state.targetSec) : (ECFG.defaultSeconds || 30));
        }
        if (state.end - state.start < 1) state.end = Math.min(state.duration, state.start + 5);
        syncTimeInputs();
        try { vid.currentTime = state.start + 0.05; } catch (e) {}
        updateMeta();
        renderBgm();
        $('edGen').disabled = false;
        renderSttLeft();
        scheduleDraw();
        if (root.SD_WORKER) root.SD_WORKER.onFile(file);
    };
    var done = function () { resolveDuration(vid, applyDuration); };

    if (vid.readyState >= 1) done();
    else {
      vid.addEventListener('loadedmetadata', done, { once: true });
      vid.addEventListener('error', function () {
        if (state.file !== file) return;
        /* 카메라 원본(소니 XAVC 등 PCM 오디오 MP4)은 크롬이 재생하지 못한다.
           변환 엔진으로 길이만 읽어 편집·렌더는 그대로 진행한다. */
        probeDuration(file).then(function (d) {
          if (state.file !== file) return;
          if (d > 0) {
            state.noPreview = true;
            toast('이 영상은 브라우저 미리보기가 안 되는 카메라 원본입니다. 구간을 숫자로 정하면 렌더는 됩니다.', 'info');
            applyDuration(d);
          } else {
            showError('영상을 열지 못했습니다', 'MP4(H.264) 또는 WebM 으로 다시 시도해 주세요. 아이폰 촬영본(HEVC .mov)은 사파리에서 열어 주세요.', '');
          }
        });
      }, { once: true });
    }
  }

  /** 브라우저가 재생 못 하는 원본의 길이를 ffmpeg 로그(Duration:)에서 읽는다. 실패하면 0. */
  async function probeDuration(file) {
    try {
      var ff = state.ff;
      if (!ff) { ff = state.ff = new root.SD_FF.Client(workerURL()); ff.onLog = onFFLog; }
      if (!ff.loaded) await ff.load(function () {});
      var prev = state.file; state.file = file;
      var path = await writeInput(ff);
      state.file = prev;
      state.ffLogs = [];
      try { await ff.exec(['-hide_banner', '-i', path]); } catch (e) { /* 출력이 없어 항상 실패 — 로그만 쓴다 */ }
      var txt = (state.ffLogs || []).join('\n');
      var m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(txt);
      if (!m) return 0;
      return (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
    } catch (e) {
      return 0;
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
    state.subs = null;
    renderSubList(); sttInfo(''); renderSttLeft();
    updateMeta();
    drawPreview();
  }

  /* ---------------- 완성 길이 목표 (40/50/60초) ---------------- */
  /** 목표 길이를 만들려면 원본을 얼마나 잡아야 하나 (무음 컷·배속을 감안한 첫 추정) */
  function windowFor(target) {
    return Math.round(target * (Number(state.tempo) || 1.1) * 1.45);
  }
  /** 지금 설정으로 예상되는 완성 길이(초) */
  function estimateOut() {
    var tempo = Number(state.tempo) || 1;
    if (state.timeline.length) return totalDur() / tempo;
    var d = Math.max(0, state.end - state.start);
    var an = state.analysis;
    if (state.jumpCut && an && an.keeps && an.span && Math.abs(an.span - d) < 0.5) {
      var k = 0;
      an.keeps.forEach(function (x) { k += x.e - x.s; });
      return k / tempo;
    }
    return d * (state.jumpCut ? 0.78 : 1) / tempo;
  }
  function paintTarget() {
    Array.prototype.forEach.call(doc.querySelectorAll('#edTargetSeg button'), function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-target')) === Number(state.targetSec || 0));
    });
    var note = $('edTargetNote');
    if (note) {
      note.innerHTML = state.timeline.length
        ? '타임라인 조각을 직접 만들었으면 그 길이를 그대로 씁니다. 목표 길이는 조각이 없을 때 적용됩니다.'
        : state.targetSec
          ? '말 없는 부분을 자른 뒤 완성 영상이 <b>약 ' + state.targetSec + '초</b>가 되도록 <b>끝 시간을 자동으로 늘리거나 줄입니다.</b> 문장 중간에서 끊기지 않게 말이 멈춘 지점에서 자릅니다.'
          : '시작~끝 구간을 그대로 씁니다. 완성 길이는 무음 컷·배속에 따라 짧아질 수 있습니다.';
    }
  }

  /**
   * 무음 분석 + 목표 길이 맞추기. state.start 기준 상대 초의 keeps 를 돌려준다.
   * 목표가 있으면 결과가 목표보다 짧을 때 끝을 늘려 다시 분석하고(최대 4번), 길면 말이 끊긴 지점에서 자른다.
   */
  async function fitAndAnalyze(ff, inName, onStage) {
    var target = Number(state.targetSec) || 0;
    var tempo = Number(state.tempo) || 1;
    var an = null, kept = 0, dur = 0, out = 0;
    var useTarget = target > 0 && !state.timeline.length;
    for (var round = 0; round < 4; round++) {
      dur = state.end - state.start;
      if (onStage) onStage(round);
      if (state.jumpCut) {
        an = await analyzeSegment(ff, inName, state.start, dur);
      } else {
        an = { keeps: [{ s: 0, e: dur }], removed: 0, cuts: 1, hasAudio: true, thr: 0 };
      }
      kept = 0;
      an.keeps.forEach(function (k) { kept += k.e - k.s; });
      out = kept / tempo;
      if (!useTarget || out >= target * 0.93 || state.end >= state.duration - 0.2) break;
      var ratio = Math.max(0.35, kept / Math.max(0.5, dur));
      var need = (target - out) * tempo / ratio;
      state.end = Math.min(state.duration, Math.round((state.end + need * 1.08 + 1.5) * 10) / 10);
    }
    if (useTarget && out > target * 1.07) {
      /* 목표를 넘치면 말이 멈춘 지점(조각 끝)에서 자른다 */
      var limit = target * tempo, acc = 0, cut = [];
      for (var i = 0; i < an.keeps.length; i++) {
        var k = an.keeps[i], len = k.e - k.s;
        if (acc + len <= limit + 1.2 || !cut.length) { cut.push(k); acc += len; }
        else break;
      }
      if (!state.jumpCut) cut = [{ s: 0, e: Math.min(dur, limit) }];
      an.keeps = cut;
      an.cuts = cut.length;
      state.end = Math.round((state.start + cut[cut.length - 1].e) * 10) / 10;
      dur = state.end - state.start;
      var k2 = 0;
      cut.forEach(function (x) { k2 += x.e - x.s; });
      an.removed = Math.max(0, Math.round((dur - k2) * 10) / 10);
    }
    an.span = state.end - state.start;
    state.analysis = an;
    syncTimeInputs();
    return an;
  }

  function updateMeta() {
    var t = $('edCutLen');
    var d = state.timeline.length ? totalDur() : (state.end - state.start);
    if (t) {
      var est = estimateOut();
      t.innerHTML = d > 0
        ? '원본 <b>' + fmtTimeLong(d) + '</b> 사용 → 완성 예상 <b class="ed-est">약 ' + Math.round(est) + '초</b>' +
          (state.targetSec && !state.timeline.length ? ' <span class="ed-est-tag">목표 ' + state.targetSec + '초</span>' : '') +
          ' · 전체 ' + fmtTimeLong(state.duration) +
          (state.timeline.length ? ' · 조각 ' + state.timeline.length + '개' : '')
        : '영상을 올리면 컷 길이가 계산됩니다.';
    }
    paintTarget();
    var total = $('edTotal');
    if (total) total.textContent = fmtTimeLong(state.duration);
  }

  function syncTimeInputs() {
    $('edStart').value = fmtTime(state.start);
    $('edEnd').value = fmtTime(state.end);
    var r = $('edScrub');
    if (r) {
      r.max = String(Math.max(1, totalDur() || state.duration));
      r.value = String(clamp(locate($('edVideo') ? $('edVideo').currentTime : 0).global, 0, totalDur() || state.duration));
    }
    updateMeta();
  }

  function applyTimeInputs() {
    var s = parseTime($('edStart').value);
    var e = parseTime($('edEnd').value);
    var dur = state.duration || 0;
    if (isNaN(s)) s = state.start;
    if (isNaN(e)) e = state.end;
    /* 끝 시간을 직접 고치면 '구간 그대로', 시작만 바꾸면 목표 길이에 맞춰 끝을 다시 잡는다 */
    if (Math.abs(e - state.end) > 0.15 && state.targetSec) {
      state.targetSec = 0;
      paintTarget();
    } else if (Math.abs(s - state.start) > 0.15 && state.targetSec && dur) {
      e = Math.min(dur, s + windowFor(state.targetSec));
    }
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
  function makeOverlayBlob(W, H, opts) {
    opts = opts || {};
    var c = doc.createElement('canvas');
    c.width = W; c.height = H;
    var cc = c.getContext('2d');
    cc.clearRect(0, 0, W, H);
    drawTextLayer(cc, W, H, {
      on: state.subOn,
      title: state.title,
      caption: (state.subMode !== 'manual' || hasAutoSubs() || opts.noCaption) ? '' : state.caption,
      accent: state.accent,
      font: state.font,
      weight: fontWeight(),
      titlePx: state.titlePx,
      style: state.subStyle
    });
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
    var fam = (FONTS[state.font] || FONTS.pretendard || {}).family || 'Pretendard';
    var first = fam.split(',')[0].replace(/["']/g, '').trim();
    var jobs = [
      doc.fonts.load('800 92px Pretendard'),
      doc.fonts.load('700 70px Pretendard'),
      doc.fonts.load('600 40px Pretendard')
    ];
    if (first && first !== 'Pretendard' && first !== 'Malgun Gothic' && first !== 'Apple SD Gothic Neo') {
      jobs.push(Promise.race([
        doc.fonts.load('900 92px "' + first + '"'),
        new Promise(function (r) { root.setTimeout(r, 2200); })
      ]));
    }
    try { await Promise.all(jobs); } catch (e) { /* 폰트가 없으면 다음 폰트로 */ }
    if (state.font !== 'pretendard' && doc.fonts.check) {
      try {
        if (!doc.fonts.check('900 40px "' + first + '"')) {
          if (root.SD_UI) root.SD_UI.toast(first + ' 폰트를 불러오지 못해 Pretendard로 그립니다.', 'error');
        }
      } catch (e) {}
    }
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
  /* 무음 분석 (AudioContext.decodeAudioData)                           */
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

  function detectKeeps(pcm, dur) {
    var minSil = Number(state.tune.minSilence) || 0.35;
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
    var thr = Number(state.tune.threshold) || 0;
    if (!thr) thr = Math.max(0.006, Math.min(0.03, noise * 3 + 0.002));
    if (loud > 0 && thr > loud * 0.6) thr = loud * 0.45;

    var step = BLK / rate;
    var runs = [], st = -1;
    for (i = 0; i < n; i++) {
      var on = rms[i] >= thr;
      if (on && st < 0) st = i;
      else if (!on && st >= 0) { runs.push([st * step, i * step]); st = -1; }
    }
    if (st >= 0) runs.push([st * step, n * step]);
    if (!runs.length) return { keeps: [], thr: thr, noise: noise };

    var keeps = [], last = null;
    runs.forEach(function (rr) {
      var a = Math.max(0, rr[0] - pad), b = Math.min(dur, rr[1] + pad);
      last = keeps[keeps.length - 1];
      if (last && a <= last.e + 0.001) { last.e = Math.max(last.e, b); }
      else keeps.push({ s: a, e: b });
    });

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

    var merged = [];
    keeps.forEach(function (k) {
      var prev = merged[merged.length - 1];
      if (prev && k.e - k.s < 0.12) prev.e = k.e;
      else merged.push({ s: k.s, e: k.e });
    });
    return { keeps: merged, thr: thr, noise: noise, minSil: minSil };
  }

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
    if (!r || !r.keeps || !r.keeps.length) return res;
    var kept = 0;
    r.keeps.forEach(function (k) { kept += (k.e - k.s); });
    var removed = Math.max(0, dur - kept);
    res.thr = Math.round((r.thr || 0) * 10000) / 10000;
    if (removed < 0.15) return res;
    res.keeps = r.keeps;
    res.removed = Math.round(removed * 10) / 10;
    res.cuts = r.keeps.length;
    return res;
  }

  /** 조각 목록 → 렌더 조각 (긴 조각을 줌 주기로 쪼개고, 교차 줌 배율 부여) */
  function expandPieces(pieces) {
    var lvl = state.dynZoom ? (Number(state.tune.zoomLevel) || 1.07) : 1;
    var every = Number(state.tune.zoomEvery) || 3.5;
    var out = [];
    pieces.forEach(function (p) {
      var a = Math.max(0, p.s), b = Math.max(a, p.e);
      if (b - a < 0.08) return;
      if (lvl > 1 && every > 0 && (b - a) > every + 0.15) {
        var t = a;
        while (t < b - 0.02) {
          var e = Math.min(b, t + every);
          out.push({ s: t, e: e, z: 1, role: p.role, label: p.label });
          t = e;
        }
      } else {
        out.push({ s: a, e: b, z: 1, role: p.role, label: p.label });
      }
    });
    if (!out.length) out.push({ s: pieces[0] ? pieces[0].s : 0, e: pieces[0] ? Math.max(pieces[0].s + 0.5, pieces[0].e) : 1, z: 1 });
    if (lvl > 1) {
      while (out.length > 40) {
        var bi = 0, bd = Infinity;
        for (var i = 1; i < out.length; i++) {
          var d = out[i].e - out[i].s;
          if (d < bd) { bd = d; bi = i; }
        }
        out[bi - 1].e = out[bi].e;
        out.splice(bi, 1);
      }
      out.forEach(function (p, i) { p.z = (i % 2) ? lvl : 1; });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 필터 그래프                                                        */
  /* ------------------------------------------------------------------ */
  function buildGraph(opt, hasAudio) {
    var W = opt.W, H = opt.H, mode = opt.mode, pieces = opt.pieces;
    var n = pieces.length, tempo = opt.tempo;
    /* 입력 번호는 buildArgs 의 순서에서 계산 (재시도로 bgm 을 빼도 어긋나지 않게) */
    opt.barIdx = 2;
    opt.bgmIdx = 2 + (opt.prog ? 1 : 0);
    opt.subIdx = opt.bgmIdx + (opt.bgm ? 1 : 0);
    var q = Math.max(2, Math.round(W / 4)), r = Math.max(2, Math.round(H / 4));
    var lines = [], i;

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
      /* fps 필터는 wasm 빌드에서 구간 길이를 늘리는 사례가 있어 쓰지 않는다.
         (출력 단계의 -r 30 이 CFR 을 맞춘다) */
      var head = src + 'trim=start=' + fx(p.s) + ':end=' + fx(p.e) +
        ',setpts=PTS-STARTPTS';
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

    var vcur, acur = null;
    if (Math.abs(tempo - 1) > 0.001) {
      lines.push('[vc]setpts=PTS/' + fx(tempo) + '[vt]');
      if (hasAudio) lines.push('[ac]atempo=' + fx(tempo) + '[at]');
      vcur = '[vt]';
      acur = hasAudio ? '[at]' : null;
    } else {
      vcur = '[vc]';
      acur = hasAudio ? '[ac]' : null;
    }

    lines.push(vcur + '[1:v]overlay=0:0:eof_action=repeat[vov]');
    vcur = '[vov]';
    if (opt.subs) {
      /* 단어 강조 자막: 투명 PNG 시퀀스(ffconcat) 를 자막 밴드 위치에 합성 */
      lines.push(vcur + '[' + opt.subIdx + ':v]overlay=0:' + opt.subY + ':eof_action=pass[vsub]');
      vcur = '[vsub]';
    }
    if (opt.prog) {
      var D = Math.max(0.1, opt.outDur);
      lines.push(vcur + '[' + opt.barIdx + ':v]overlay=x=\'-W+W*t/' + fx(D) + '\':y=H-h:eof_action=repeat:shortest=0[vbar]');
      vcur = '[vbar]';
    }
    lines.push(vcur + 'format=yuv420p[v]');

    /* BGM 믹스 */
    if (opt.bgm) {
      var D2 = Math.max(0.1, opt.outDur);
      var fadeOut = Math.min(0.7, D2 / 4);
      lines.push('[' + opt.bgmIdx + ':a]atrim=0:' + fx(D2) + ',asetpts=PTS-STARTPTS,' +
        'volume=' + fx(opt.bgmVol) + ',afade=t=in:st=0:d=0.25,' +
        'afade=t=out:st=' + fx(Math.max(0, D2 - fadeOut)) + ':d=' + fx(fadeOut) + '[bgm]');
      if (acur) {
        lines.push(acur + '[bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]');
        acur = '[amix]';
      } else {
        acur = '[bgm]';
      }
    }
    return { graph: lines.join(';'), audio: acur };
  }

  function buildArgs(opt, graph, audioLabel) {
    /* 입력 순서: 0 원본 · 1 ov.png · (bar.png) · (bgm.m4a) · (자막 시퀀스) — 번호는 opt.*Idx 와 일치해야 함 */
    var args = ['-ss', fx(opt.seek), '-i', opt.inName, '-i', 'ov.png'];
    if (opt.prog) args = args.concat(['-i', 'bar.png']);
    /* BGM 은 약 60초 루프 곡 → 영상이 더 길면 반복해서 깐다 */
    if (opt.bgm) args = args.concat(['-stream_loop', '-1', '-i', 'bgm.m4a']);
    if (opt.subs) args = args.concat(['-f', 'concat', '-safe', '0', '-i', 'subs.txt']);
    args = args.concat(['-filter_complex', graph, '-map', '[v]']);
    if (audioLabel) args = args.concat(['-map', audioLabel, '-c:a', 'aac', '-b:a', '128k']);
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
      var dur = Math.max(0.1, state.outDur || totalDur());
      var base = state.progBase || 10;
      var pct = base + clamp(t / dur, 0, 1) * (99 - base);
      if (pct > state.lastRatio) {
        state.lastRatio = pct;
        setProgress(pct, '9:16 변환 중… ' + fmtTimeLong(Math.min(t, dur)) + ' / ' + fmtTimeLong(dur));
      }
    }
  }

  function bgmTrack() {
    if (!state.bgm) return null;
    return findTrack(state.bgm);
  }

  async function generate() {
    if (state.busy) return;
    clearError();
    if (!state.file) { showError('영상이 없습니다', '먼저 편집할 영상 파일을 올려 주세요.', ''); return; }

    var fitTarget = !!(state.targetSec && !state.timeline.length);
    if (fitTarget && !state.jumpCut) {
      /* 무음 컷을 끄면 목표 길이 × 배속만큼 원본을 잡는다 */
      state.end = Math.min(state.duration, Math.round((state.start + state.targetSec * (Number(state.tempo) || 1)) * 10) / 10);
      syncTimeInputs();
    }
    var basePieces = piecesNow().map(function (p) { return { s: p.s, e: p.e, role: p.role, label: p.label }; });
    var dur = 0;
    basePieces.forEach(function (p) { dur += Math.max(0, p.e - p.s); });
    if (!(dur > 0.4)) { showError('구간을 확인해 주세요', '끝 시간이 시작 시간보다 뒤여야 합니다.', ''); return; }
    if (!fitTarget && dur > (ECFG.maxSeconds || 90)) {
      showError('구간이 너무 깁니다', '쇼츠는 ' + (ECFG.maxSeconds || 90) + '초 이내를 권장합니다. 조각 길이를 줄여 주세요.', '현재 ' + fmtTimeLong(dur));
      return;
    }

    var W = state.preset === 'sd' ? 720 : 1080;
    var H = state.preset === 'sd' ? 1280 : 1920;

    state.busy = true;
    state.lastRatio = 0;
    if (state.ffLogs) state.ffLogs = [];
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
        await Promise.race([
          ff.load(function (stage) {
            setProgress(6, stage, '엔진 파일(약 32MB)은 처음 한 번만 내려받습니다.');
          }),
          new Promise(function (_, reject) { root.setTimeout(function () { reject(new Error('FFMPEG_LOAD_TIMEOUT')); }, 120000); })
        ]);
      }

      setProgress(11, '영상 파일 준비 중…', '');
      var inName = await writeInput(ff);

      var seek = Math.max(0, Math.floor(Math.min.apply(null, basePieces.map(function (p) { return p.s; })) * 10) / 10);

      /* 무음 자동 점프컷: 타임라인이 비었을 때만 (조각을 먼저 만들면 그 순서를 존중) */
      var an;
      var pieces;
      var subsMatch = !!(state.subs && state.subs.key === subsKey());
      if (!state.timeline.length && state.jumpCut) {
        var keeps;
        if (subsMatch && state.subs.pieces && state.subs.pieces.length) {
          /* 자동 자막을 만들 때 쓴 구간을 그대로 써서 자막과 영상이 정확히 맞게 한다 */
          keeps = state.subs.pieces.map(function (p) { return { s: p.s - state.start, e: p.e - state.start }; });
          var keptSum = 0;
          keeps.forEach(function (k) { keptSum += k.e - k.s; });
          an = state.analysis || { keeps: keeps, removed: Math.max(0, Math.round((dur - keptSum) * 10) / 10), cuts: keeps.length, hasAudio: true, thr: 0 };
        } else {
          setProgress(13, '무음 구간 분석 중…', '선택 구간의 오디오 파형을 브라우저에서 직접 계산합니다.');
          an = await fitAndAnalyze(ff, inName, function (r) {
            if (r) setProgress(13, '목표 ' + state.targetSec + '초에 맞춰 구간을 늘리는 중… (' + (r + 1) + '차)', '말이 끊기지 않는 지점을 찾고 있습니다.');
          });
          dur = state.end - state.start;
          keeps = (an.keeps && an.keeps.length) ? an.keeps : [{ s: 0, e: dur }];
        }
        pieces = expandPieces(keeps.map(function (k) { return { s: k.s + state.start, e: k.e + state.start, role: 'body' }; }));
        pieces = pieces.map(function (p) { return { s: p.s - seek, e: p.e - seek, z: p.z, role: p.role }; });
      } else {
        an = { keeps: basePieces.map(function (p) { return { s: p.s, e: p.e }; }), removed: 0, cuts: basePieces.length, hasAudio: true, thr: 0 };
        if (state.timeline.length) {
          var tsum = 0;
          pieces = expandPieces(basePieces);
          pieces = pieces.map(function (p) { return { s: p.s - seek, e: p.e - seek, z: p.z, role: p.role }; });
          pieces.forEach(function (p) { tsum += p.e - p.s; });
        } else {
          pieces = expandPieces([{ s: state.start, e: state.end, role: 'single' }])
            .map(function (p) { return { s: p.s - seek, e: p.e - seek, z: p.z, role: p.role }; });
        }
      }

      var outDurBase = 0;
      pieces.forEach(function (p) { outDurBase += p.e - p.s; });
      var tempo = Number(state.tempo) || 1;
      var outDur = outDurBase / tempo;
      state.outDur = outDur;
      state.lastPieces = pieces;

      var track = bgmTrack();
      if (track) {
        setProgress(16, 'BGM 준비 중…', track.name + ' · ' + Math.round(state.bgmVol * 100) + '%');
        try {
          var ab = await fetch(track.file, { cache: 'force-cache' }).then(function (r) { return r.arrayBuffer(); });
          await ff.writeFile('bgm.m4a', new Uint8Array(ab));
        } catch (e) {
          state.bgm = '';
          if (root.SD_UI) root.SD_UI.toast('BGM 파일을 불러오지 못해 목소리만 렌더합니다.', 'error');
        }
      }

      setProgress(18, '자막 · 진행 바 레이어 그리는 중…', '');
      var ov = await makeOverlayBlob(W, H);
      await ff.writeFile('ov.png', new Uint8Array(await ov.arrayBuffer()));
      if (state.progressBar) {
        var bar = await makeBarBlob(W, H);
        await ff.writeFile('bar.png', new Uint8Array(await bar.arrayBuffer()));
      }

      var subCount = 0;
      if (hasAutoSubs()) {
        if (!subsMatch) {
          toast('구간이 바뀌어 자동 자막 위치를 새 구간에 맞춰 넣습니다. 어긋나면 자동 자막을 다시 만들어 주세요.', 'error');
        }
        setProgress(19, '단어 강조 자막 그리는 중…', '');
        var absPieces = pieces.map(function (p) { return { s: p.s + seek, e: p.e + seek }; });
        subCount = await writeSubFrames(ff, W, H, absPieces, tempo, outDur);
      }

      setProgress(22, '9:16 변환 시작…', '인코딩 중에는 브라우저 탭을 닫지 마세요.');
      var opt = {
        W: W, H: H, mode: state.mode, pieces: pieces, tempo: tempo,
        prog: !!state.progressBar, outDur: outDur, seek: seek, inName: inName,
        bgm: !!track, bgmVol: state.bgmVol,
        subs: subCount > 0, subY: subBand(H).y
      };
      state.progBase = 22;
      state.lastRatio = 22;

      /* 1차: 영상+목소리(+BGM) */
      var g1 = buildGraph(opt, true);
      state.lastGraph = g1.graph;
      var args1 = buildArgs(opt, g1.graph, g1.audio);
      var used = 'voice';
      try {
        await ff.exec(args1);
      } catch (e1) {
        try { ff.unlink('out.mp4'); } catch (e2) {}
        state.lastRatio = 22;
        setProgress(22, '오디오 없이 다시 시도 중…', '');
        if (opt.bgm) {
          /* 2차: 영상 + BGM만 (원본 오디오 트랙이 없는 영상) */
          var g2 = buildGraph(opt, false);
          var args2 = buildArgs(opt, g2.graph, g2.audio);
          try {
            await ff.exec(args2);
            used = 'bgm';
          } catch (e3) {
            try { ff.unlink('out.mp4'); } catch (e4) {}
            state.lastRatio = 22;
            var optNoBgm = Object.assign({}, opt, { bgm: false });
            var g3 = buildGraph(optNoBgm, false);
            await ff.exec(buildArgs(optNoBgm, g3.graph, g3.audio));
            used = 'muted';
          }
        } else {
          var g4 = buildGraph(opt, false);
          await ff.exec(buildArgs(opt, g4.graph, g4.audio));
          used = 'muted';
        }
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
      if (state.timeline.length) bits.push('멀티컷 ' + state.timeline.length + '조각');
      else if (an.removed > 0.15) bits.push('무음 ' + an.removed.toFixed(1) + '초 컷');
      if (track) bits.push('BGM ' + track.name);
      if (subCount) bits.push('자동 자막 ' + ((state.subs && state.subs.segs.length) || 0) + '줄');
      else if (state.subOn && (state.title || state.caption)) bits.push('자막 ' + (FONTS[state.font] || {}).label);
      if (used !== 'voice') bits.push(used === 'bgm' ? 'BGM만' : '오디오 없이');
      bits.push(mb(u8.length));
      bits.push(((Date.now() - t0) / 1000).toFixed(1) + '초 소요');
      state.lastMeta = bits.join(' · ');
      $('edResultMeta').textContent = state.lastMeta;
      $('edDownload').setAttribute('download', state.outName);
      $('edDownload').setAttribute('href', state.outUrl);
      $('edResult').classList.add('on');
      setProgress(100, '완료! 아래에서 미리보고 저장하세요.', '영상은 서버로 전송되지 않았습니다. 이 브라우저 안에서만 만들어졌습니다.');
      if (subCount) await cleanupSubFrames(ff, subCount);
      try { ff.unlink(inName); } catch (e) {}
      try { ff.unlink('ov.png'); } catch (e) {}
      try { ff.unlink('bar.png'); } catch (e) {}
      try { ff.unlink('bgm.m4a'); } catch (e) {}
    } catch (e) {
      var msg = String((e && e.message) || e);
      setProgress(0, '변환 실패', '');
      var box = $('edProgress');
      if (box) box.classList.remove('on');
      if (/FFMPEG_LOAD_FAILED|FFMPEG_LOAD_TIMEOUT|worker|Failed to fetch|NetworkError/i.test(msg)) {
        showError('변환 엔진을 불러오지 못했습니다',
          '네트워크(CDN) 문제입니다. 잠시 후 다시 시도하거나, 광고 차단 확장을 끄고 새로고침해 주세요. 크롬·엣지·사파리 최신 버전을 권장합니다.',
          msg.slice(0, 180));
      } else if (/EMPTY_OUTPUT|FFMPEG_EXIT|Aborted/i.test(msg)) {
        var tail = (state.ffLogs || []).filter(function (l) { return /error|Error|Invalid|failed|No such/i.test(String(l)); }).slice(-3).join(' | ');
        showError('변환에 실패했습니다',
          '조각을 줄이거나 720p(고속)로 다시 시도해 주세요. 아이폰 HEVC 영상은 사파리에서 열어 주세요.',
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
  /* 재생 (타임라인 순서대로)                                            */
  /* ------------------------------------------------------------------ */
  function togglePlay() {
    var vid = $('edVideo');
    if (!vid || !state.duration) return;
    if (state.playing) {
      vid.pause(); state.playing = false; $('edPlay').textContent = '▶';
      return;
    }
    var ps = piecesNow();
    if (!ps.length) return;
    var loc = locate(vid.currentTime);
    var startIdx = 0, startOffset = 0;
    if (totalDur() > 0 && state.playing === false) {
      /* 현재 위치가 마지막 조각 끝이면 처음부터 */
      if (loc.i >= ps.length - 1 && loc.offset >= Math.max(0, ps[ps.length - 1].e - ps[ps.length - 1].s) - 0.15) {
        startIdx = 0; startOffset = 0;
      } else {
        startIdx = loc.i; startOffset = loc.offset;
      }
    }
    playIdx = startIdx;
    try { vid.currentTime = ps[startIdx].s + startOffset; } catch (e) {}
    state.playing = true;
    $('edPlay').textContent = '❚❚';
    var loop = function () {
      if (!state.playing) return;
      var arr = piecesNow();
      if (playIdx >= arr.length) {
        vid.pause(); state.playing = false; $('edPlay').textContent = '▶';
        return;
      }
      var cur = arr[playIdx];
      if (vid.currentTime >= cur.e - 0.03) {
        playIdx++;
        if (playIdx >= arr.length) {
          vid.pause(); state.playing = false; $('edPlay').textContent = '▶';
          return;
        }
        try { vid.currentTime = arr[playIdx].s; } catch (e) {}
      }
      drawPreview();
      var r = $('edScrub');
      if (r) {
        var l = locate(vid.currentTime);
        r.value = String(clamp(l.global, 0, totalDur() || state.duration));
      }
      root.requestAnimationFrame(loop);
    };
    vid.play().then(function () { root.requestAnimationFrame(loop); }).catch(function () {
      state.playing = false; $('edPlay').textContent = '▶';
    });
  }

  /* ------------------------------------------------------------------ */
  /* 외부에서 채우기                                                     */
  /* ------------------------------------------------------------------ */
  function prefill(data) {
    data = data || {};
    state.prefill = data;
    if (data.start != null) state.start = Number(data.start) || 0;
    if (data.end != null) state.end = Number(data.end) || 0;
    if (data.title) { state.title = data.title; }
    if (data.hook) { state.caption = data.hook; }
    if (data.pieces && data.pieces.length) {
      state.timeline = data.pieces.map(function (p) {
        return {
          s: Math.round(Number(p.s) * 10) / 10,
          e: Math.round(Number(p.e) * 10) / 10,
          role: p.role || 'body',
          label: p.label || ''
        };
      }).filter(function (p) { return p.e - p.s >= 0.2; }).slice(0, 14);
      if (state.timeline.length) {
        state.start = state.timeline[0].s;
        state.end = state.timeline[0].e;
      }
    }
    if (state.duration > 0) {
      clampPieces();
      state.start = clamp(state.start, 0, state.duration);
      state.end = clamp(state.end || state.duration, 0, state.duration);
    }
    syncTimeInputs();
    paintInputs();
    renderTimeline();
    updateMeta();

    var box = $('edPrefill');
    if (box) {
      var src = data.videoUrl
        ? '<br><a href="' + esc(data.videoUrl) + '" target="_blank" rel="noopener" style="color:#0B5FBF;font-weight:700">원본 롱폼 열기 →</a>'
        : '';
      box.innerHTML = '<button type="button" class="ed-prefill-close" id="edPrefillClose" aria-label="닫기">✕</button>' +
        '<b>' + esc(data.label || ('추천 편집안' + (data.planNo ? ' ' + data.planNo : ''))) + '</b> ' +
        (data.pieces && data.pieces.length
          ? '조각 ' + state.timeline.length + '개 · ' + fmtTimeLong(totalDur()) + ' 타임라인을 채웠습니다'
          : fmtTime(data.start) + ' ~ ' + fmtTime(data.end)) +
        (data.videoTitle ? '<br>원본: ' + esc(String(data.videoTitle).slice(0, 60)) : '') +
        src +
        '<br>영상 파일(원본 롱폼)을 올리면 이 타임라인 그대로 9:16으로 만듭니다.';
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
    var so = $('edSubOn'); if (so) so.checked = !!state.subOn;
    Array.prototype.forEach.call(doc.querySelectorAll('#edFont button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-font') === state.font);
    });
    Array.prototype.forEach.call(doc.querySelectorAll('#edStyle button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-style') === state.subStyle);
    });
    var px = $('edSizePx');
    if (px) px.value = String(Math.round(state.titlePx));
    Array.prototype.forEach.call(doc.querySelectorAll('#edSize button'), function (b) {
      b.classList.toggle('on', Math.abs(Number(b.getAttribute('data-size')) * 92 - state.titlePx) < 2);
    });
    var vol = $('edBgmVol');
    if (vol) vol.value = String(Math.round(state.bgmVol * 100));
    var vt = $('edBgmVal');
    if (vt) vt.textContent = Math.round(state.bgmVol * 100) + '%';
    renderBgm();
    paintSubDesign();
    $('edCaption').style.height = 'auto';
    $('edCaption').style.height = Math.min(120, $('edCaption').scrollHeight + 4) + 'px';
  }

  /* ------------------------------------------------------------------ */
  /* BGM UI                                                             */
  /* ------------------------------------------------------------------ */
  var BGMLIB = root.SD_BGM || null;
  var bgmTimer = null;
  function findTrack(key) {
    if (!key) return null;
    if (BGMLIB) return BGMLIB.byKey(key);
    return BGM_TRACKS.filter(function (t) { return t.key === key; })[0] || null;
  }
  function bgmSoon() {
    if (bgmTimer) root.clearTimeout(bgmTimer);
    bgmTimer = root.setTimeout(function () { bgmTimer = null; renderBgm(); }, 500);
  }
  /** 추천 에너지(1~5): 스타일 학습 결과 → 편집 배속 순으로 본다 */
  function bgmEnergy() {
    var p = root.SD_STYLE && root.SD_STYLE.state && root.SD_STYLE.state.profile;
    if (state.styleNo && p && p.estCutsPerMin) {
      return p.estCutsPerMin >= 22 ? 4.5 : p.estCutsPerMin >= 13 ? 3.5 : 2.2;
    }
    var tp = Number(state.tempo) || 1.1;
    return tp >= 1.2 ? 4.2 : tp <= 1.0 ? 2.5 : 3.2;
  }
  function bgmText() {
    var bits = [state.title, state.caption];
    if (state.file && state.file.name) bits.push(state.file.name.replace(/\.[^.]+$/, ''));
    if (state.prefill) bits.push(state.prefill.videoTitle || '', state.prefill.label || '');
    if (state.subs && state.subs.words) bits.push(state.subs.words.slice(0, 80).map(function (w) { return w.w; }).join(' '));
    return bits.filter(Boolean).join(' ');
  }
  function meter(e) {
    var n = Math.round(clamp(Number(e) || 3, 1, 5));
    var s = '';
    for (var i = 1; i <= 5; i++) s += '<i' + (i <= n ? ' class="on"' : '') + '></i>';
    return '<span class="bg-meter" title="에너지 ' + n + '/5" aria-label="에너지 ' + n + '/5">' + s + '</span>';
  }
  function playBtn(key) {
    var on = state.bgmPlaying === key;
    return '<button type="button" class="bg-play' + (on ? ' playing' : '') + '" data-bgm-play="' + esc(key) + '" aria-label="' +
      (on ? '미리듣기 멈춤' : '미리듣기') + '">' + (on ? '❚❚' : '▶') + '</button>';
  }
  function genreOf(t) { return BGMLIB ? BGMLIB.genreLabel(t.genre) : (t.desc || ''); }

  function buildBgmShell(box) {
    var total = BGMLIB ? BGMLIB.count() : BGM_TRACKS.length;
    box.innerHTML =
      '<div class="bg-rec-head"><b>🎧 이 영상에 어울리는 추천 4곡</b>' +
        '<button type="button" class="ed-mini" data-bgm-more>다른 추천 ↻</button></div>' +
      '<p class="bg-rec-basis" id="edBgmBasis"></p>' +
      '<div class="bg-rec" id="edBgmRec"></div>' +
      '<div class="bg-tools">' +
        '<button type="button" class="bg-none" data-bgm-pick="">🔇 BGM 없이</button>' +
        '<button type="button" class="bg-libbtn" data-bgm-lib>전체 라이브러리 <b>' + total + '곡</b> 둘러보기 <span>▾</span></button>' +
      '</div>' +
      '<div class="bg-picked" id="edBgmPicked"></div>' +
      '<div class="bg-lib" id="edBgmLib">' +
        '<div class="bg-search"><input type="search" id="edBgmQ" placeholder="곡 이름·분위기로 찾기 (예: 여름, 잔잔, 운동)" aria-label="BGM 검색"></div>' +
        '<div class="bg-genres" id="edBgmGenres"></div>' +
        '<div class="bg-list" id="edBgmList"></div>' +
      '</div>';
    box.setAttribute('data-built', '1');

    box.addEventListener('click', function (ev) {
      var t = ev.target;
      var play = t.closest('[data-bgm-play]');
      if (play) { ev.stopPropagation(); toggleBgmPreview(play.getAttribute('data-bgm-play')); return; }
      if (t.closest('[data-bgm-more]')) { state.bgmShuffle = (state.bgmShuffle || 0) + 1; renderBgm(); return; }
      if (t.closest('[data-bgm-lib]')) { state.bgmLibOpen = !state.bgmLibOpen; renderBgm(); return; }
      var gb = t.closest('[data-bgm-genre]');
      if (gb) { state.bgmGenre = gb.getAttribute('data-bgm-genre'); state.bgmLimit = 24; renderBgmList(); return; }
      if (t.closest('[data-bgm-limit]')) { state.bgmLimit = (state.bgmLimit || 24) + 24; renderBgmList(); return; }
      var pick = t.closest('[data-bgm-pick]');
      if (pick) {
        state.bgm = pick.getAttribute('data-bgm-pick') || '';
        renderBgm();
        var note = $('edBgmNote');
        var tr = bgmTrack();
        if (note) note.textContent = tr ? '‘' + tr.name + '’ 선택됨 · 원본 목소리와 섞여 렌더되고, 영상이 길면 자연스럽게 반복됩니다.' : 'BGM 없이 원본 소리만 씁니다.';
      }
    });
    box.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var pick = ev.target.closest && ev.target.closest('[data-bgm-pick]');
      if (pick && pick.tagName !== 'BUTTON') { ev.preventDefault(); pick.click(); }
    });
    var q = $('edBgmQ');
    if (q) q.addEventListener('input', function () { state.bgmQuery = q.value; state.bgmLimit = 24; renderBgmList(); });
  }

  function renderBgm() {
    var box = $('edBgm');
    if (!box) return;
    if (!box.getAttribute('data-built')) buildBgmShell(box);

    /* 추천 4곡 (입력이 바뀔 때만 다시 계산) */
    var ctx = { text: bgmText(), energy: bgmEnergy(), shuffle: state.bgmShuffle || 0 };
    var sig = JSON.stringify(ctx);
    if (BGMLIB && sig !== state.bgmRecSig) {
      state.bgmRec = BGMLIB.recommend(ctx, 4);
      state.bgmRecSig = sig;
      var tt = BGMLIB.textTags(ctx.text);
      var basis = $('edBgmBasis');
      if (basis) {
        basis.innerHTML = '추천 근거 · ' + (tt.hits.length
          ? '키워드 <b>' + esc(tt.hits.slice(0, 3).join(', ')) + '</b>'
          : '제목·자막을 쓰면 내용에 맞춰 더 정확해집니다') +
          ' · 편집 에너지 <b>' + ctx.energy.toFixed(1) + '/5</b>' + (state.styleNo ? ' (스타일 학습 반영)' : ' (배속 ' + fmtTempo(state.tempo) + ')');
      }
    }
    var recBox = $('edBgmRec');
    if (recBox) {
      var recs = BGMLIB ? (state.bgmRec || []) : BGM_TRACKS.map(function (t) { return { track: t, reason: t.desc }; });
      recBox.innerHTML = recs.map(function (r, i) {
        var t = r.track;
        var on = state.bgm === t.key;
        return '<div class="bg-card' + (on ? ' on' : '') + '" data-bgm-pick="' + esc(t.key) + '" role="button" tabindex="0" aria-pressed="' + on + '">' +
          '<span class="bg-rank">' + (i + 1) + '</span>' +
          playBtn(t.key) +
          '<div class="bg-tx"><b>' + esc(t.name) + '</b>' +
            '<span>' + esc(genreOf(t)) + ' · ' + t.bpm + ' BPM</span>' +
            '<em>' + esc(r.reason || '') + '</em></div>' +
          '<div class="bg-side">' + meter(t.energy) + '<span class="bg-check">' + (on ? '✓ 선택됨' : '선택') + '</span></div>' +
        '</div>';
      }).join('');
    }
    var none = box.querySelector('.bg-none');
    if (none) none.classList.toggle('on', !state.bgm);
    var libBtn = box.querySelector('[data-bgm-lib]');
    if (libBtn) libBtn.classList.toggle('open', !!state.bgmLibOpen);
    var lib = $('edBgmLib');
    if (lib) lib.classList.toggle('on', !!state.bgmLibOpen);

    /* 추천 밖에서 고른 곡은 따로 보여 준다 */
    var picked = $('edBgmPicked');
    if (picked) {
      var cur = bgmTrack();
      var inRec = cur && (state.bgmRec || []).some(function (r) { return r.track.key === cur.key; });
      picked.innerHTML = cur && !inRec
        ? playBtn(cur.key) + '<span>선택한 곡 <b>' + esc(cur.name) + '</b> · ' + esc(genreOf(cur)) + ' · ' + cur.bpm + ' BPM</span>'
        : '';
      picked.classList.toggle('on', !!(cur && !inRec));
    }
    if (state.bgmLibOpen) renderBgmList();
  }

  function renderBgmList() {
    var list = $('edBgmList');
    var gbox = $('edBgmGenres');
    if (!list || !BGMLIB) return;
    var g = state.bgmGenre || '';
    if (gbox) {
      gbox.innerHTML = '<button type="button" data-bgm-genre=""' + (!g ? ' class="on"' : '') + '>전체 ' + BGMLIB.count() + '</button>' +
        BGMLIB.genres().map(function (x) {
          return '<button type="button" data-bgm-genre="' + esc(x.key) + '"' + (g === x.key ? ' class="on"' : '') + '>' +
            esc(x.label) + ' <i>' + x.count + '</i></button>';
        }).join('');
    }
    var rows = BGMLIB.search(state.bgmQuery || '', g);
    var lim = state.bgmLimit || 24;
    list.innerHTML = (rows.length ? rows.slice(0, lim).map(function (t) {
      var on = state.bgm === t.key;
      return '<div class="bg-row' + (on ? ' on' : '') + '" data-bgm-pick="' + esc(t.key) + '" role="button" tabindex="0" aria-pressed="' + on + '">' +
        playBtn(t.key) +
        '<div class="bg-row-tx"><b>' + esc(t.name) + '</b><span>' + esc(genreOf(t)) + ' · ' + esc((t.moods || []).slice(0, 2).join('·')) + '</span></div>' +
        '<span class="bg-bpm">' + t.bpm + '</span>' + meter(t.energy) +
        '<span class="bg-check">' + (on ? '✓' : '') + '</span>' +
      '</div>';
    }).join('') : '<p class="bg-empty">찾는 곡이 없습니다. 다른 분위기 단어로 검색해 보세요.</p>') +
      (rows.length > lim ? '<button type="button" class="ed-mini bg-morebtn" data-bgm-limit>더 보기 (' + (rows.length - lim) + '곡 남음)</button>' : '');
  }

  function toggleBgmPreview(key) {
    var tr = findTrack(key);
    var au = $('edBgmAudio');
    if (!tr || !au) return;
    if (state.bgmPlaying === key) { stopBgm(); return; }
    try { au.pause(); } catch (e) {}
    state.bgmPlaying = key;
    au.src = tr.file;
    au.loop = true;
    au.volume = Math.max(0.05, Math.min(1, state.bgmVol * 2.2));
    au.currentTime = 0;
    au.play().catch(function () {});
    renderBgm();
  }

  function stopBgm() {
    var au = $('edBgmAudio');
    state.bgmPlaying = '';
    if (au) { try { au.pause(); } catch (e) {} }
    renderBgm();
  }

  /* ------------------------------------------------------------------ */
  /* 레퍼런스 스타일 적용                                                */
  /* ------------------------------------------------------------------ */
  function setStyleProfile(p) {
    if (!p) return;
    init();
    state.styleNo = p.no || 0;
    state.tempo = clamp(Number(p.tempo) || 1.1, 1.0, 1.2);
    state.tune.zoomEvery = clamp(Number(p.zoomEvery) || 3.5, 1.5, 6);
    state.tune.zoomLevel = clamp(Number(p.zoomLevel) || 1.07, 1.0, 1.15);
    state.tune.minSilence = clamp(Number(p.jumpSilence) || 0.35, 0.2, 0.6);
    state.tune.threshold = 0;
    state.subStyle = p.subtitleStyle || 'outline';
    state.font = p.subtitleFont || 'pretendard';
    state.titlePx = Math.round(92 * (Number(p.subtitleSize) || 1));
    state.as.scale = clamp(Number(p.subtitleSize) || 1, 0.6, 1.5);
    state.as.preset = '';
    /* BGM: 프로파일이 고른 무드에 맞춰 라이브러리 추천 1순위를 쓴다 */
    state.bgm = p.bgmKey || p.bgm || '';
    state.bgmVol = clamp(Number(p.bgmVolume) || 0.25, 0, 0.8);
    state.subOn = true;
    state.jumpCut = true;
    paintInputs();
    renderTimeline();
    updateMeta();
    scheduleDraw();
    var note = $('edJumpInfo');
    if (note) {
      note.innerHTML = '스타일 프로파일 #' + (p.no || '') + ' 적용 · 점프컷 ' + state.tune.minSilence.toFixed(2) + '초 · 줌 ' +
        state.tune.zoomEvery.toFixed(1) + '초마다 ×' + state.tune.zoomLevel.toFixed(2) + ' · ' + fmtTempo(state.tempo) +
        ' · ' + (((FONTS[state.font] || {}).label) || state.font) + ' ' + state.subStyle +
        (state.bgm ? ' · BGM ' + ((bgmTrack() || {}).name || '') : '');
      note.classList.add('on');
    }
  }

  /* ------------------------------------------------------------------ */
  /* v6 자동 자막 — 음성 인식(서버) + 단어 강조 자막(캔버스 → PNG 시퀀스)  */
  /* ------------------------------------------------------------------ */
  var SUBCFG = ECFG.autoSub || {};

  function clientId() {
    var k = 'sd_cid';
    try {
      var v = root.localStorage.getItem(k);
      if (v && v.length >= 8) return v;
      v = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      root.localStorage.setItem(k, v);
      return v;
    } catch (e) {
      if (!state._cid) state._cid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      return state._cid;
    }
  }

  function apiBase() {
    return (root.SD_STORE && root.SD_STORE.serverUrl && root.SD_STORE.serverUrl()) || CFG.API_BASE || '';
  }

  /** 지금 설정으로 렌더할 '남길 구간'을 식별하는 키 (바뀌면 자막을 다시 맞춰야 함) */
  function subsKey() {
    var f = state.file;
    return JSON.stringify([
      f ? f.name + ':' + f.size : '',
      state.timeline.length ? state.timeline.map(function (p) { return [p.s, p.e]; }) : [state.start, state.end],
      state.timeline.length ? 0 : (state.jumpCut ? 1 : 0),
      state.tune.minSilence, state.tune.threshold
    ]);
  }

  function hasAutoSubs() {
    return !!(state.subMode === 'auto' && state.subs && state.subs.segs && state.subs.segs.length);
  }

  function uint8ToB64(u8) {
    var CH = 0x8000, parts = [];
    for (var i = 0; i < u8.length; i += CH) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    }
    return root.btoa(parts.join(''));
  }

  async function ensureFF(onStage) {
    var ff = state.ff;
    if (!ff || !ff.loaded) {
      ff = state.ff = new root.SD_FF.Client(workerURL());
      ff.onLog = onFFLog;
    }
    if (!ff.loaded) {
      await Promise.race([
        ff.load(onStage || function () {}),
        new Promise(function (_, reject) { root.setTimeout(function () { reject(new Error('FFMPEG_LOAD_TIMEOUT')); }, 120000); })
      ]);
    }
    return ff;
  }

  async function writeInput(ff) {
    var ext = (state.file.name.match(/\.[a-z0-9]+$/i) || ['.mp4'])[0].toLowerCase();
    ext = /^\.(mp4|m4v|mov|webm|mkv|avi)$/.test(ext) ? ext : '.mp4';
    /* 1순위: 복사 없이 연결(WORKERFS) — 카메라 원본 수 GB 도 메모리를 거의 안 쓴다 */
    if (ff.mountFile) {
      try {
        var named = new File([state.file], 'src' + ext, { type: state.file.type || 'video/mp4' });
        return await ff.mountFile(named);
      } catch (e) {
        if (root.console) root.console.warn('[editor] WORKERFS mount 실패, 복사 방식으로 진행', e);
      }
    }
    /* 2순위(예전 방식): 통째로 복사 — 큰 파일은 메모리 부족이 나므로 미리 막는다 */
    if (state.file.size > BIG_COPY_LIMIT) throw new Error('FILE_TOO_BIG_FOR_COPY');
    var buf = await readFileBuffer(state.file);
    var inName = 'in' + ext;
    await ff.writeFile(inName, buf);
    return inName;
  }

  /** 렌더할 구간(원본 초) — generate() 와 같은 규칙 */
  async function keepPieces(ff, inName) {
    var base = piecesNow().map(function (p) { return { s: p.s, e: p.e }; });
    if (state.timeline.length || !state.jumpCut) return { pieces: base, an: null };
    var an = await fitAndAnalyze(ff, inName);
    var dur = state.end - state.start;
    var keeps = (an.keeps && an.keeps.length) ? an.keeps : [{ s: 0, e: dur }];
    return { pieces: keeps.map(function (k) { return { s: k.s + state.start, e: k.e + state.start }; }), an: an };
  }

  /** 인식 서버 결과(이어 붙인 오디오 기준 초) → 원본 초 */
  function tauToSrc(tau, pieces) {
    var acc = 0;
    for (var i = 0; i < pieces.length; i++) {
      var d = pieces[i].e - pieces[i].s;
      if (tau <= acc + d + 1e-6 || i === pieces.length - 1) return pieces[i].s + clamp(tau - acc, 0, d);
      acc += d;
    }
    return pieces.length ? pieces[0].s : 0;
  }

  /** 단어들을 쇼츠용 짧은 자막 덩어리로 묶는다 (원본 초 기준) */
  function buildSegments(words) {
    var maxChars = Number(SUBCFG.maxChars) || 14;
    var maxWords = Number(SUBCFG.maxWords) || 6;
    var maxSpan = Number(SUBCFG.maxSpan) || 3.2;
    var segs = [], cur = null, chars = 0;
    words.forEach(function (w) {
      var len = w.w.replace(/\s/g, '').length;
      var prev = cur && cur.words[cur.words.length - 1];
      var brk = !cur ||
        (w.s - prev.e > 0.45) ||
        (chars + len > maxChars) ||
        (cur.words.length >= maxWords) ||
        /[.?!。…]$/.test(prev.w) ||
        (w.e - cur.words[0].s > maxSpan);
      if (brk) {
        cur = { words: [] };
        segs.push(cur);
        chars = 0;
      }
      cur.words.push({ w: w.w, s: w.s, e: Math.max(w.s + 0.05, w.e) });
      chars += len;
    });
    segs.forEach(function (sg) {
      sg.s = sg.words[0].s;
      sg.e = sg.words[sg.words.length - 1].e;
    });
    return segs;
  }

  function segText(sg) { return sg.words.map(function (w) { return w.w; }).join(' '); }

  /** 사용자가 자막 글자를 고치면 단어를 다시 나누고 시간은 글자 수 비율로 나눈다 */
  function retextSegment(sg, text) {
    var parts = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return false;
    var total = 0;
    parts.forEach(function (p) { total += p.length; });
    var t = sg.s, span = Math.max(0.2, sg.e - sg.s);
    sg.words = parts.map(function (p) {
      var d = span * p.length / Math.max(1, total);
      var w = { w: p, s: t, e: t + d };
      t += d;
      return w;
    });
    return true;
  }

  function hiColor(acc) {
    acc = acc || state.accent || '#FFD400';
    var c = hexToRgb(acc);
    var lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    /* 흰색·검정 같은 강조색은 자막 위에서 안 보이므로 노랑으로 */
    if (lum > 0.92 || lum < 0.25) return '#FFD400';
    return acc;
  }
  function lumOf(hex) {
    var c = hexToRgb(hex || '#FFFFFF');
    return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
  }

  /* ---------------- v7 자동 자막 디자인 ---------------- */
  var SUB_POS = { center: 0.5, mid: 0.71, low: 0.8 };
  var OUTLINE_W = [0, 0.11, 0.2, 0.3];
  var SAMPLE_SEG = { words: [{ w: '지금' }, { w: '말하는' }, { w: '단어가' }, { w: '이렇게' }, { w: '강조돼요' }] };
  /* 디자인 프리셋: 폰트·강조색까지 한 번에 바꾼다 */
  var SUB_PRESETS = [
    { key: 'basic', name: '기본 강조', desc: '흰 글자 + 노랑 강조', font: 'pretendard', accent: '#FFD400', as: { scale: 1, color: '#FFFFFF', hiMode: 'color', outline: 2 } },
    { key: 'variety', name: '예능 노랑', desc: '굵은 노랑 글자', font: 'black', accent: '#FF2E5B', as: { scale: 1.1, color: '#FFE14D', hiMode: 'color', outline: 3 } },
    { key: 'box', name: '형광 박스', desc: '말하는 단어에 형광펜', font: 'pretendard', accent: '#FFD400', as: { scale: 1, color: '#FFFFFF', hiMode: 'box', outline: 2 } },
    { key: 'neon', name: '네온 시안', desc: '시원한 하늘색 강조', font: 'pretendard', accent: '#22D3EE', as: { scale: 1, color: '#FFFFFF', hiMode: 'color', outline: 3 } },
    { key: 'minimal', name: '깔끔 미니멀', desc: '작고 담백하게', font: 'noto', accent: '#FFD400', as: { scale: 0.85, color: '#FFFFFF', hiMode: 'none', outline: 1 } },
    { key: 'pink', name: '핑크 팝', desc: '분홍 박스로 귀엽게', font: 'black', accent: '#FF5FA2', as: { scale: 1.05, color: '#FFFFFF', hiMode: 'box', outline: 2 } }
  ];

  /** 지금 자동 자막 스타일(덮어쓰기 가능) */
  function subStyleNow(over) {
    over = over || {};
    var a = {};
    var k;
    for (k in state.as) a[k] = state.as[k];
    for (k in (over.as || {})) a[k] = over.as[k];
    var fk = over.font || state.font;
    var f = FONTS[fk] || FONTS.pretendard || {};
    return {
      fontKey: fk,
      fam: f.family || '"Pretendard", sans-serif',
      weight: f.weight || '800',
      scale: clamp(Number(a.scale) || 1, 0.5, 1.6),
      color: a.color || '#FFFFFF',
      hi: hiColor(over.accent || state.accent),
      hiMode: a.hiMode || 'color',
      outline: a.outline == null ? 2 : Number(a.outline),
      pos: a.pos || 'mid',
      cy: over.cy
    };
  }

  function subBand(H, pos) {
    var h = Math.round(H * 0.30);
    var c = SUB_POS[pos || (state.as && state.as.pos) || 'mid'] || 0.71;
    return { y: clamp(Math.round(H * c - h / 2), 0, H - h), h: h };
  }

  /** 단어 강조 자막 한 장면을 그린다. yShift 로 밴드 캔버스에도 그릴 수 있다. st: subStyleNow() */
  function drawAutoSub(c, W, H, sg, active, pop, yShift, st) {
    if (!sg || !sg.words || !sg.words.length) return;
    st = st || subStyleNow();
    var s = W / 1080;
    var fs = Math.round((Number(SUBCFG.fontPx) || 90) * s * st.scale);
    var weight = st.weight;
    var maxW = W - Math.round(110 * s);
    var gap;
    var lines;
    for (var tries = 0; tries < 6; tries++) {
      c.font = weight + ' ' + fs + 'px ' + st.fam;
      gap = c.measureText(' ').width * 1.05;
      lines = [];
      var line = [], lw = 0;
      sg.words.forEach(function (w, i) {
        var ww = c.measureText(w.w).width;
        if (line.length && lw + gap + ww > maxW) { lines.push({ items: line, w: lw }); line = []; lw = 0; }
        line.push({ i: i, t: w.w, w: ww });
        lw += (line.length > 1 ? gap : 0) + ww;
      });
      if (line.length) lines.push({ items: line, w: lw });
      /* 두 줄이면 위아래 길이가 비슷하도록 다시 나눈다 (한 단어만 아래로 떨어지는 것 방지) */
      if (lines.length === 2) {
        var all = lines[0].items.concat(lines[1].items);
        var bestK = -1, bestMax = Infinity;
        for (var k = 1; k < all.length; k++) {
          var w1 = 0, w2 = 0, q;
          for (q = 0; q < k; q++) w1 += all[q].w + (q ? gap : 0);
          for (q = k; q < all.length; q++) w2 += all[q].w + (q > k ? gap : 0);
          var mx = Math.max(w1, w2);
          if (mx < bestMax) { bestMax = mx; bestK = k; }
        }
        if (bestK > 0 && bestMax <= maxW) {
          var a1 = all.slice(0, bestK), a2 = all.slice(bestK);
          var sw = function (arr) { var t = 0; arr.forEach(function (it, ii) { t += it.w + (ii ? gap : 0); }); return t; };
          lines = [{ items: a1, w: sw(a1) }, { items: a2, w: sw(a2) }];
        }
      }
      var widest = 0;
      lines.forEach(function (l) { widest = Math.max(widest, l.w); });
      if (lines.length <= 2 && widest <= maxW) break;
      fs = Math.round(fs * 0.9);
    }
    var band = subBand(H, st.pos);
    var lh = Math.round(fs * 1.22);
    var blockH = lines.length * lh;
    var cy = (st.cy != null ? st.cy : band.y + band.h / 2) + (yShift || 0);
    var top = cy - blockH / 2;
    var hi = st.hi;
    var mode = st.hiMode;
    var activeScale = mode === 'none' ? 1 : (mode === 'box' ? 1.04 : (Number(SUBCFG.activeScale) || 1.1));
    var olw = Math.round(fs * (OUTLINE_W[st.outline] || 0));
    /* 어두운 글자색이면 흰 외곽선, 밝으면 검정 외곽선 */
    var olc = lumOf(st.color) < 0.45 ? 'rgba(255,255,255,0.96)' : 'rgba(6,8,14,0.96)';

    c.save();
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.miterLimit = 2;
    if (pop && pop !== 1) {
      c.translate(W / 2, cy); c.scale(pop, pop); c.translate(-W / 2, -cy);
    }
    lines.forEach(function (l, li) {
      var x = (W - l.w) / 2;
      var y = top + li * lh + lh / 2;
      l.items.forEach(function (it) {
        var isOn = it.i === active && mode !== 'none';
        var cx = x + it.w / 2;
        c.save();
        if (isOn && activeScale !== 1) {
          c.translate(cx, y); c.scale(activeScale, activeScale); c.translate(-cx, -y);
        }
        if (isOn && mode === 'box') {
          /* 형광 박스: 말하는 단어 뒤에 강조색 박스 + 대비 글자 */
          var px = Math.round(fs * 0.16), ph = Math.round(fs * 1.16);
          c.shadowColor = 'rgba(0,0,0,0.35)';
          c.shadowBlur = Math.round(fs * 0.14);
          c.shadowOffsetY = Math.round(fs * 0.05);
          c.fillStyle = hi;
          roundRect(c, x - px, y - ph / 2, it.w + px * 2, ph, Math.round(fs * 0.2));
          c.fill();
          c.shadowColor = 'transparent';
          c.fillStyle = inkOn(hi);
          c.fillText(it.t, x, y);
          c.restore();
          x += it.w + gap;
          return;
        }
        /* 그림자 → 외곽선 → 채우기 */
        c.shadowColor = 'rgba(0,0,0,' + (olw ? 0.45 : 0.7) + ')';
        c.shadowBlur = Math.round(fs * (olw ? 0.18 : 0.12));
        c.shadowOffsetY = Math.round(fs * 0.06);
        if (olw) {
          c.lineWidth = olw;
          c.strokeStyle = olc;
          c.strokeText(it.t, x, y);
          c.shadowColor = 'transparent';
        }
        c.fillStyle = isOn ? hi : st.color;
        c.fillText(it.t, x, y);
        c.restore();
        x += it.w + gap;
      });
    });
    c.restore();
  }

  /** 디자인 프리셋 카드의 작은 미리보기 */
  function renderSubPresets() {
    var box = $('edSubPreset');
    if (!box) return;
    if (!box.getAttribute('data-built')) {
      box.innerHTML = SUB_PRESETS.map(function (p) {
        return '<button type="button" class="sx-preset" data-subpreset="' + p.key + '">' +
          '<canvas width="300" height="132" aria-hidden="true"></canvas>' +
          '<b>' + esc(p.name) + '</b><i>' + esc(p.desc) + '</i></button>';
      }).join('');
      box.setAttribute('data-built', '1');
    }
    Array.prototype.forEach.call(box.querySelectorAll('[data-subpreset]'), function (b) {
      var p = SUB_PRESETS.filter(function (x) { return x.key === b.getAttribute('data-subpreset'); })[0];
      b.classList.toggle('on', state.as.preset === p.key);
      var cv = b.querySelector('canvas');
      var cc = cv.getContext('2d');
      var g = cc.createLinearGradient(0, 0, 300, 132);
      g.addColorStop(0, '#3B4A5E'); g.addColorStop(1, '#1B2433');
      cc.fillStyle = g;
      cc.fillRect(0, 0, 300, 132);
      var seg = { words: [{ w: '이렇게' }, { w: '보여요' }] };
      drawAutoSub(cc, 300, 132, seg, 1, 1, 0, subStyleNow({ font: p.font, accent: p.accent, as: { scale: p.as.scale * 1.9, color: p.as.color, hiMode: p.as.hiMode, outline: p.as.outline }, cy: 66 }));
    });
  }

  var SUBSTYLE_KEY = 'sd_substyle_v7';
  function saveSubStyle() {
    try {
      root.localStorage.setItem(SUBSTYLE_KEY, JSON.stringify({ as: state.as, font: state.font, accent: state.accent, subMode: state.subMode, targetSec: state.targetSec }));
    } catch (e) {}
  }
  function loadSubStyle() {
    try {
      var v = JSON.parse(root.localStorage.getItem(SUBSTYLE_KEY) || 'null');
      if (!v) return;
      if (v.as) for (var k in v.as) if (k in state.as) state.as[k] = v.as[k];
      if (v.font && FONTS[v.font]) state.font = v.font;
      if (v.accent && /^#[0-9a-f]{6}$/i.test(v.accent)) state.accent = v.accent;
      if (v.subMode === 'auto' || v.subMode === 'manual' || v.subMode === 'off') state.subMode = v.subMode;
      if (v.targetSec === 0 || [40, 50, 60].indexOf(v.targetSec) >= 0) state.targetSec = v.targetSec;
    } catch (e) {}
  }

  function paintSubDesign() {
    Array.prototype.forEach.call(doc.querySelectorAll('#edSubMode [data-submode]'), function (b) {
      var on = b.getAttribute('data-submode') === state.subMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    Array.prototype.forEach.call(doc.querySelectorAll('.sx-pane'), function (p) {
      p.classList.toggle('on', p.getAttribute('data-pane') === state.subMode);
    });
    var sc = $('edSubScale');
    if (sc) sc.value = String(Math.round(state.as.scale * 100));
    var sv = $('edSubScaleVal');
    if (sv) sv.textContent = Math.round(state.as.scale * 100) + '%';
    Array.prototype.forEach.call(doc.querySelectorAll('#edSubColors [data-tcolor]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-tcolor').toLowerCase() === String(state.as.color).toLowerCase());
    });
    var tc = $('edSubColor'); if (tc) tc.value = state.as.color;
    Array.prototype.forEach.call(doc.querySelectorAll('#edHiMode [data-himode]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-himode') === state.as.hiMode);
    });
    Array.prototype.forEach.call(doc.querySelectorAll('#edOutline [data-outline]'), function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-outline')) === Number(state.as.outline));
    });
    Array.prototype.forEach.call(doc.querySelectorAll('#edSubPos [data-pos]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-pos') === state.as.pos);
    });
    renderSubPresets();
  }

  /** 세부 조절을 바꾸면 프리셋 선택 표시는 '직접 조절'로 */
  function subDesignChanged(keepPreset) {
    if (!keepPreset) state.as.preset = '';
    paintSubDesign();
    saveSubStyle();
    scheduleDraw();
  }

  function bindSubDesign() {
    var modeBox = $('edSubMode');
    if (modeBox) modeBox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-submode]');
      if (!b) return;
      state.subMode = b.getAttribute('data-submode');
      state.autoSub = state.subMode === 'auto';
      paintSubDesign(); saveSubStyle(); scheduleDraw();
    });
    var pre = $('edSubPreset');
    if (pre) pre.addEventListener('click', function (e) {
      var b = e.target.closest('[data-subpreset]');
      if (!b) return;
      var p = SUB_PRESETS.filter(function (x) { return x.key === b.getAttribute('data-subpreset'); })[0];
      if (!p) return;
      state.as.preset = p.key;
      for (var k in p.as) state.as[k] = p.as[k];
      state.font = p.font;
      state.accent = p.accent;
      paintInputs();
      ensureFonts().then(function () { renderSubPresets(); scheduleDraw(); });
      subDesignChanged(true);
    });
    var sc = $('edSubScale');
    if (sc) sc.addEventListener('input', function () {
      state.as.scale = clamp(Number(sc.value) / 100, 0.6, 1.5);
      subDesignChanged();
    });
    var cols = $('edSubColors');
    if (cols) cols.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tcolor]');
      if (!b) return;
      state.as.color = b.getAttribute('data-tcolor');
      subDesignChanged();
    });
    var tc = $('edSubColor');
    if (tc) tc.addEventListener('input', function () { state.as.color = tc.value; subDesignChanged(); });
    var seg = function (id, attr, key, num) {
      var box = $(id);
      if (box) box.addEventListener('click', function (e) {
        var b = e.target.closest('[' + attr + ']');
        if (!b) return;
        var v = b.getAttribute(attr);
        state.as[key] = num ? Number(v) : v;
        subDesignChanged();
      });
    };
    seg('edHiMode', 'data-himode', 'hiMode');
    seg('edOutline', 'data-outline', 'outline', true);
    seg('edSubPos', 'data-pos', 'pos');
  }

  /** 원본 초 → 결과 영상 초 (렌더 조각 기준). 잘린 구간이면 다음 조각 시작으로 붙인다. */
  function srcToOut(t, pieces, tempo) {
    var acc = 0, i, d;
    for (i = 0; i < pieces.length; i++) {
      d = pieces[i].e - pieces[i].s;
      if (t >= pieces[i].s - 1e-4 && t <= pieces[i].e + 1e-4) return (acc + clamp(t - pieces[i].s, 0, d)) / tempo;
      acc += d;
    }
    acc = 0;
    var best = null, bestGap = Infinity, bestAcc = 0;
    for (i = 0; i < pieces.length; i++) {
      d = pieces[i].e - pieces[i].s;
      var g = pieces[i].s - t;
      if (g > 0 && g < bestGap && g < 0.6) { bestGap = g; best = i; bestAcc = acc; }
      acc += d;
    }
    return best === null ? null : bestAcc / tempo;
  }

  /** 결과 영상 시간축의 자막 장면 목록 [{a,b,seg,active,pop}] */
  function subTimeline(pieces, tempo, outDur) {
    var segs = (state.subs && state.subs.segs) || [];
    var shows = [];
    segs.forEach(function (sg) {
      var ws = [];
      sg.words.forEach(function (w) {
        var a = srcToOut(w.s, pieces, tempo);
        var b = srcToOut(w.e, pieces, tempo);
        if (a === null) return;
        if (b === null || b < a) b = a + (w.e - w.s) / tempo;
        ws.push({ w: w.w, a: a, b: b });
      });
      if (!ws.length) return;
      /* 비선형 순서로 단어가 뒤로 튀면 그 자리에서 자막을 나눈다 */
      var cur = [ws[0]];
      for (var i = 1; i < ws.length; i++) {
        if (ws[i].a < cur[cur.length - 1].a - 0.01 || ws[i].a - cur[cur.length - 1].b > 0.8) {
          shows.push(cur); cur = [];
        }
        cur.push(ws[i]);
      }
      shows.push(cur);
    });
    shows.sort(function (x, y) { return x[0].a - y[0].a; });
    var out = [];
    var POP = 1 / 30;
    shows.forEach(function (ws, k) {
      var seg = { words: ws.map(function (w) { return { w: w.w }; }) };
      var a = Math.max(0, ws[0].a);
      var b = ws[ws.length - 1].b;
      var next = shows[k + 1] ? shows[k + 1][0].a : outDur;
      b = (next - b < 0.7) ? next : b + 0.25;
      b = Math.min(b, outDur);
      if (b - a < 0.05) return;
      var t = a;
      var activeAt = function (tt) {
        var idx = 0;
        for (var j = 0; j < ws.length; j++) if (ws[j].a <= tt + 1e-3) idx = j;
        return idx;
      };
      if (SUBCFG.pop !== false) {
        [0.84, 1.06].forEach(function (pp) {
          if (t + POP < b) { out.push({ a: t, b: t + POP, seg: seg, active: activeAt(t), pop: pp }); t += POP; }
        });
      }
      for (var j = 0; j < ws.length; j++) {
        var wa = Math.max(t, ws[j].a);
        var wb = j + 1 < ws.length ? Math.max(wa, ws[j + 1].a) : b;
        if (j === 0) wa = t;
        if (wb - wa > 0.004) out.push({ a: wa, b: Math.min(wb, b), seg: seg, active: j, pop: 1 });
        t = Math.max(t, wb);
      }
    });
    return out.filter(function (x) { return x.b - x.a > 0.004; });
  }

  function canvasPng(cv) {
    return new Promise(function (resolve, reject) {
      cv.toBlob(function (b) { b ? resolve(b) : reject(new Error('자막 이미지 생성 실패')); }, 'image/png');
    });
  }

  /** 자막 장면을 투명 PNG 시퀀스로 만들고 ffconcat 목록을 쓴다. 반환: 장면 수 */
  async function writeSubFrames(ff, W, H, pieces, tempo, outDur) {
    var scenes = subTimeline(pieces, tempo, outDur);
    if (!scenes.length) return 0;
    var band = subBand(H);
    var cv = doc.createElement('canvas');
    cv.width = W; cv.height = band.h;
    var cc = cv.getContext('2d');
    cc.clearRect(0, 0, W, band.h);
    var blank = await canvasPng(cv);
    await ff.writeFile('sb_blank.png', new Uint8Array(await blank.arrayBuffer()));
    var list = ['ffconcat version 1.0'];
    var t = 0;
    var push = function (name, d) {
      if (d <= 0.004) return;
      list.push("file '" + name + "'");
      list.push('duration ' + d.toFixed(4));
    };
    for (var i = 0; i < scenes.length; i++) {
      var sc = scenes[i];
      if (sc.a > t + 0.004) push('sb_blank.png', sc.a - t);
      cc.clearRect(0, 0, W, band.h);
      drawAutoSub(cc, W, H, sc.seg, sc.active, sc.pop, -band.y);
      var blob = await canvasPng(cv);
      var name = 'sb' + i + '.png';
      await ff.writeFile(name, new Uint8Array(await blob.arrayBuffer()));
      push(name, sc.b - Math.max(t, sc.a));
      t = Math.max(t, sc.b);
      if (i % 12 === 0) setProgress(19 + 3 * (i / scenes.length), '단어 강조 자막 그리는 중… ' + (i + 1) + '/' + scenes.length, '');
    }
    push('sb_blank.png', Math.max(0.1, outDur + 1 - t));
    list.push("file 'sb_blank.png'");
    await ff.writeFile('subs.txt', new TextEncoder().encode(list.join('\n') + '\n'));
    state.subFrameCount = scenes.length;
    return scenes.length;
  }

  async function cleanupSubFrames(ff, n) {
    for (var i = 0; i < n; i++) { try { await ff.unlink('sb' + i + '.png'); } catch (e) {} }
    try { await ff.unlink('sb_blank.png'); } catch (e) {}
    try { await ff.unlink('subs.txt'); } catch (e) {}
  }

  /** 미리보기용: 원본 재생 위치(초)에서 보이는 자막 */
  function previewSubAt(t) {
    var segs = (state.subs && state.subs.segs) || [];
    for (var i = 0; i < segs.length; i++) {
      var sg = segs[i];
      var nextS = segs[i + 1] ? segs[i + 1].s : Infinity;
      var end = (nextS - sg.e < 0.7) ? nextS : sg.e + 0.25;
      if (t >= sg.s - 0.02 && t < end) {
        var act = 0;
        for (var j = 0; j < sg.words.length; j++) if (sg.words[j].s <= t + 0.01) act = j;
        return { seg: sg, active: act, idx: i };
      }
    }
    return null;
  }

  /* ---------------- 인식 실행 ---------------- */
  async function runAutoSub() {
    if (state.busy || state.sttBusy) return;
    clearError();
    if (!state.file) { toast('먼저 영상 파일을 올려 주세요.', 'error'); return; }
    var base = apiBase();
    if (!base) { showError('서버가 연결되지 않았습니다', 'config.js 의 API_BASE 를 확인해 주세요.', ''); return; }
    var maxSec = (state.sttQuota && state.sttQuota.maxSec) || 100;
    var rough = totalDur();
    if (rough > maxSec + 0.5) {
      showError('구간이 너무 깁니다', '자동 자막은 한 번에 ' + maxSec + '초까지 만들 수 있습니다. 구간을 줄여 주세요.', '현재 ' + fmtTimeLong(rough));
      return;
    }
    state.sttBusy = true;
    state.busy = true;
    var btn = $('edSttRun');
    if (btn) { btn.disabled = true; btn.textContent = '자막 만드는 중…'; }
    $('edGen').disabled = true;
    setProgress(3, '자동 자막 준비 중…', '변환 엔진(약 32MB)은 처음 한 번만 내려받습니다.');
    var ff;
    var inName = '';
    try {
      ff = await ensureFF(function (stage) { setProgress(6, stage, '변환 엔진은 처음 한 번만 내려받습니다.'); });
      setProgress(12, '영상에서 음성만 꺼내는 중…', '');
      inName = await writeInput(ff);
      var kp = await keepPieces(ff, inName);
      var pieces = kp.pieces.filter(function (p) { return p.e - p.s > 0.05; });
      if (!pieces.length) throw new Error('NO_PIECES');
      if (kp.an) { state.analysis = kp.an; }
      var seek = Math.max(0, Math.floor(Math.min.apply(null, pieces.map(function (p) { return p.s; })) * 10) / 10);
      var n = pieces.length;
      var g = [];
      var lbl = '';
      if (n > 1) {
        var sp = '';
        for (var i = 0; i < n; i++) sp += '[sa' + i + ']';
        g.push('[0:a]asplit=' + n + sp);
      }
      for (var k = 0; k < n; k++) {
        g.push((n > 1 ? '[sa' + k + ']' : '[0:a]') + 'atrim=start=' + fx(pieces[k].s - seek) + ':end=' + fx(pieces[k].e - seek) + ',asetpts=PTS-STARTPTS[b' + k + ']');
        lbl += '[b' + k + ']';
      }
      g.push(lbl + 'concat=n=' + n + ':v=0:a=1,aresample=16000[sa]');
      var audioSec = 0;
      pieces.forEach(function (p) { audioSec += p.e - p.s; });
      try {
        await ff.exec(['-ss', fx(seek), '-i', inName, '-filter_complex', g.join(';'), '-map', '[sa]',
          '-ac', '1', '-c:a', 'flac', 'stt.flac']);
      } catch (e) {
        throw new Error('NO_AUDIO');
      }
      var au = await ff.readFile('stt.flac');
      try { ff.unlink('stt.flac'); } catch (e) {}
      var u8 = au instanceof Uint8Array ? au : new Uint8Array(au);
      if (!u8 || u8.length < 1000) throw new Error('NO_AUDIO');

      setProgress(40, '음성을 글자로 바꾸는 중…', fmtTimeLong(audioSec) + ' 분량 · 보통 몇 초면 끝납니다.');
      var res = await root.SD_API.fetchJson(base, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ type: 'transcribe', cid: clientId(), sec: Math.round(audioSec * 100) / 100, mime: 'audio/flac', audio: uint8ToB64(u8) }),
        timeout: 120000
      });
      if (!res || res.ok !== true) {
        var er = (res && res.error) || {};
        var ex = new Error(er.message || '자동 자막을 만들지 못했습니다.');
        ex.code = er.code; ex.hint = er.hint;
        throw ex;
      }
      var words = (res.words || []).map(function (w) {
        return { w: String(w.w || '').trim(), s: tauToSrc(Number(w.s) || 0, pieces), e: tauToSrc(Number(w.e) || 0, pieces) };
      }).filter(function (w) { return w.w; });
      if (!words.length) throw new Error('NO_WORDS');
      state.subs = { key: subsKey(), pieces: pieces, words: words, segs: buildSegments(words) };
      state.autoSub = true;
      state.subMode = 'auto';
      paintSubDesign();
      renderBgm();
      if (typeof res.left === 'number') state.sttQuota = Object.assign({}, state.sttQuota || {}, { left: res.left, perDay: res.perDay, enabled: true });
      renderSttLeft();
      renderSubList();
      sttInfo('자막 <b>' + state.subs.segs.length + '줄</b> · 단어 ' + words.length + '개를 만들었습니다. 틀린 글자는 아래에서 고치고 <b>쇼츠 MP4 생성</b>을 누르세요.');
      setProgress(100, '자동 자막 완성!', '미리보기에서 재생해 확인해 보세요.');
      var box = $('edProgress');
      if (box) root.setTimeout(function () { box.classList.remove('on'); }, 1600);
      scheduleDraw();
      toast('자동 자막을 만들었습니다.', 'ok');
    } catch (e) {
      var msg = String((e && e.message) || e);
      setProgress(0, '자동 자막 실패', '');
      var b2 = $('edProgress'); if (b2) b2.classList.remove('on');
      if (e && /^QUOTA/.test(e.code || '')) {
        if (state.sttQuota) state.sttQuota.left = 0;
        renderSttLeft();
        showError(msg, e.hint || '내일 다시 이용해 주세요.', '');
      } else if (e && e.code === 'STT_OFF') {
        showError('자동 자막이 아직 준비 중입니다', e.hint || '관리자 설정 후 사용할 수 있습니다.', '');
      } else if (/NO_AUDIO/.test(msg)) {
        showError('음성을 찾지 못했습니다', '이 영상에는 오디오 트랙이 없거나 선택 구간이 무음입니다.', '');
      } else if (/NO_WORDS/.test(msg)) {
        showError('인식된 말이 없습니다', '말소리가 너무 작거나 배경음이 큰 구간일 수 있습니다. 다른 구간으로 시도해 주세요.', '');
      } else if (/FFMPEG_LOAD|worker|Failed to fetch/i.test(msg)) {
        showError('변환 엔진을 불러오지 못했습니다', '네트워크 문제입니다. 잠시 후 다시 시도해 주세요.', msg.slice(0, 160));
      } else {
        showError('자동 자막을 만들지 못했습니다', (e && e.hint) || '잠시 후 다시 시도해 주세요.', msg.slice(0, 180));
      }
    } finally {
      if (ff && inName) { try { ff.unlink(inName); } catch (e) {} }
      state.sttBusy = false;
      state.busy = false;
      if (btn) { btn.textContent = state.subs ? '자동 자막 다시 만들기' : '자동 자막 만들기'; }
      $('edGen').disabled = !state.file;
      renderSttLeft();
    }
  }

  function sttInfo(html) {
    var box = $('edSttInfo');
    if (!box) return;
    if (!html) { box.classList.remove('on'); box.innerHTML = ''; return; }
    box.innerHTML = html;
    box.classList.add('on');
  }

  function renderSttLeft() {
    var tag = $('edSttLeft');
    var btn = $('edSttRun');
    var q = state.sttQuota;
    var canRun = !!state.file && !state.busy;
    if (tag) {
      if (!q) { tag.textContent = ''; tag.className = 'ed-autosub-left off'; }
      else if (q.enabled === false) { tag.textContent = '준비 중'; tag.className = 'ed-autosub-left off'; }
      else { tag.textContent = '오늘 무료 ' + q.left + '/' + q.perDay + '회 남음'; tag.className = 'ed-autosub-left' + (q.left > 0 ? '' : ' off'); }
    }
    if (btn) btn.disabled = !canRun || (q && (q.enabled === false || q.left <= 0));
  }

  function loadSttQuota() {
    var base = apiBase();
    if (!base || !root.SD_API) return;
    root.SD_API.fetchJson(base + '?action=sttquota&cid=' + encodeURIComponent(clientId()), { timeout: 15000 })
      .then(function (r) {
        /* 서버가 아직 자동 자막을 모르면(구버전) 버튼을 '준비 중'으로 둔다 */
        state.sttQuota = (r && r.ok) ? r : { enabled: false, left: 0, perDay: 0 };
        renderSttLeft();
      })
      .catch(function () { renderSttLeft(); });
  }

  function renderSubList() {
    var box = $('edSubList');
    if (!box) return;
    var segs = (state.subs && state.subs.segs) || [];
    if (!segs.length) { box.classList.remove('on'); box.innerHTML = ''; return; }
    box.innerHTML = segs.map(function (sg, i) {
      return '<div class="ed-sub-row" data-sub-row="' + i + '">' +
        '<button type="button" class="ed-sub-time" data-sub-seek="' + i + '" title="이 자막 위치로 이동">' + fmtTimeLong(sg.s) + '</button>' +
        '<input type="text" value="' + esc(segText(sg)) + '" data-sub-text="' + i + '" aria-label="자막 ' + (i + 1) + '">' +
        '<button type="button" class="ed-sub-del" data-sub-del="' + i + '" title="이 자막 지우기" aria-label="자막 지우기">✕</button>' +
      '</div>';
    }).join('') +
    '<div class="ed-sub-tools"><button type="button" class="ed-mini" id="edSubClear">자동 자막 모두 지우기</button></div>';
    box.classList.add('on');

    box.querySelectorAll('[data-sub-text]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var i = Number(inp.getAttribute('data-sub-text'));
        var sg = state.subs && state.subs.segs[i];
        if (!sg) return;
        if (!retextSegment(sg, inp.value)) { state.subs.segs.splice(i, 1); renderSubList(); }
        scheduleDraw();
      });
    });
    box.querySelectorAll('[data-sub-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-sub-del'));
        if (state.subs) state.subs.segs.splice(i, 1);
        renderSubList(); scheduleDraw();
      });
    });
    box.querySelectorAll('[data-sub-seek]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = Number(b.getAttribute('data-sub-seek'));
        var sg = state.subs && state.subs.segs[i];
        var vid = $('edVideo');
        if (sg && vid) { try { vid.currentTime = sg.s + 0.02; } catch (e) {} }
      });
    });
    var clr = $('edSubClear');
    if (clr) clr.addEventListener('click', function () {
      state.subs = null;
      renderSubList(); sttInfo(''); scheduleDraw();
      var btn = $('edSttRun'); if (btn) btn.textContent = '자동 자막 만들기';
    });
  }

  function markSubRow(idx) {
    if (state._subNow === idx) return;
    state._subNow = idx;
    var box = $('edSubList');
    if (!box) return;
    box.querySelectorAll('.ed-sub-row.now').forEach(function (r) { r.classList.remove('now'); });
    if (idx >= 0) {
      var row = box.querySelector('[data-sub-row="' + idx + '"]');
      if (row) row.classList.add('now');
    }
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
      if (state.targetSec) state.end = Math.min(state.duration, state.start + windowFor(state.targetSec));
      else if (state.end <= state.start) state.end = Math.min(state.duration, state.start + 30);
      syncTimeInputs(); scheduleDraw();
    });
    var useEnd = $('edUseEnd');
    if (useEnd) useEnd.addEventListener('click', function () {
      var vid = $('edVideo');
      if (!vid) return;
      if (state.targetSec) { state.targetSec = 0; paintTarget(); }
      state.end = Math.round(vid.currentTime * 10) / 10;
      if (state.end <= state.start + 0.5) state.start = Math.max(0, state.end - 5);
      syncTimeInputs(); scheduleDraw();
    });

    /* 완성 길이 목표 */
    var tgt = $('edTargetSeg');
    if (tgt) tgt.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-target]');
      if (!b) return;
      state.targetSec = Number(b.getAttribute('data-target')) || 0;
      if (state.targetSec && state.duration && !state.timeline.length) {
        state.end = Math.min(state.duration, Math.round((state.start + windowFor(state.targetSec)) * 10) / 10);
        state.analysis = null;
        syncTimeInputs();
        scheduleDraw();
      }
      paintTarget();
      updateMeta();
    });

    /* 타임라인 도구 */
    var add = $('edTlAdd');
    if (add) add.addEventListener('click', function () {
      applyTimeInputs();
      addPiece(state.start, state.end, state.timeline.length ? 'body' : 'hook', '');
      if (state.timeline.length) toast('조각 ' + state.timeline.length + '개 · 순서를 바꾸려면 드래그하거나 ↑↓를 누르세요.', 'ok');
    });
    var auto = $('edTlAuto');
    if (auto) auto.addEventListener('click', function () {
      if (!state.file) { toast('먼저 영상 파일을 올려 주세요.', 'error'); return; }
      autoCut();
    });
    var sortBtn = $('edTlSort');
    if (sortBtn) sortBtn.addEventListener('click', sortTimeline);
    var clr = $('edTlClear');
    if (clr) clr.addEventListener('click', function () {
      state.timeline = [];
      renderTimeline(); updateMeta(); scheduleDraw();
    });

    var scrub = $('edScrub');
    if (scrub) scrub.addEventListener('input', function () {
      var vid = $('edVideo');
      if (!vid || !state.duration) return;
      var global = Number(scrub.value) || 0;
      var ps = piecesNow();
      var acc = 0;
      for (var i = 0; i < ps.length; i++) {
        var d = Math.max(0, ps[i].e - ps[i].s);
        if (global <= acc + d || i === ps.length - 1) {
          try { vid.currentTime = ps[i].s + clamp(global - acc, 0, d); } catch (e) {}
          break;
        }
        acc += d;
      }
    });
    var vid2 = $('edVideo');
    if (vid2) {
      vid2.addEventListener('seeked', scheduleDraw);
      vid2.addEventListener('loadeddata', scheduleDraw);
      vid2.addEventListener('ended', function () { state.playing = false; if ($('edPlay')) $('edPlay').textContent = '▶'; });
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
    if (ti) ti.addEventListener('input', function () { state.title = ti.value; scheduleDraw(); bgmSoon(); });
    var cap = $('edCaption');
    if (cap) cap.addEventListener('input', function () {
      state.caption = cap.value;
      bgmSoon();
      cap.style.height = 'auto';
      cap.style.height = Math.min(120, cap.scrollHeight + 4) + 'px';
      scheduleDraw();
    });

    var colors = $('edColors');
    if (colors) colors.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-color]');
      if (!b) return;
      state.accent = b.getAttribute('data-color');
      state.as.preset = '';
      saveSubStyle();
      paintInputs(); scheduleDraw();
    });
    var col = $('edColor');
    if (col) col.addEventListener('input', function () {
      state.accent = col.value; state.as.preset = ''; saveSubStyle(); paintInputs(); scheduleDraw();
    });

    /* 자막 폰트·크기·모양 */
    var subOn = $('edSubOn');
    if (subOn) subOn.addEventListener('change', function () { state.subOn = !!subOn.checked; scheduleDraw(); });
    var fontBox = $('edFont');
    if (fontBox) fontBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-font]');
      if (!b) return;
      state.font = b.getAttribute('data-font');
      state.as.preset = '';
      saveSubStyle();
      paintInputs();
      ensureFonts().then(scheduleDraw);
      scheduleDraw();
    });
    var sizeBox = $('edSize');
    if (sizeBox) sizeBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-size]');
      if (!b) return;
      state.titlePx = Math.round(92 * Number(b.getAttribute('data-size')));
      paintInputs(); scheduleDraw();
    });
    var px = $('edSizePx');
    if (px) px.addEventListener('input', function () {
      var v = clamp(Number(px.value) || 92, 40, 140);
      state.titlePx = v;
      Array.prototype.forEach.call(doc.querySelectorAll('#edSize button'), function (b) { b.classList.remove('on'); });
      scheduleDraw();
    });
    var styleBox = $('edStyle');
    if (styleBox) styleBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-style]');
      if (!b) return;
      state.subStyle = b.getAttribute('data-style');
      paintInputs(); scheduleDraw();
    });

    /* BGM */
    var vol = $('edBgmVol');
    if (vol) vol.addEventListener('input', function () {
      state.bgmVol = clamp(Number(vol.value) / 100, 0, 1);
      var vt = $('edBgmVal');
      if (vt) vt.textContent = Math.round(state.bgmVol * 100) + '%';
      var au = $('edBgmAudio');
      if (au) au.volume = Math.max(0.05, state.bgmVol);
    });

    /* 토글 · 배속 */
    var jc = $('edJumpCut');
    if (jc) jc.addEventListener('change', function () {
      state.jumpCut = !!jc.checked;
      if (!state.jumpCut) { state.analysis = null; showJumpInfo(null); }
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
      updateMeta();
      if (state.analysis) {
        var kept = 0;
        state.analysis.keeps.forEach(function (k) { kept += (k.e - k.s); });
        showJumpInfo(state.analysis, state.end - state.start, state.tempo, kept / state.tempo);
      }
    });

    var gen = $('edGen');
    if (gen) gen.addEventListener('click', generate);

    /* v6 자동 자막 */
    var sttRun = $('edSttRun');
    if (sttRun) sttRun.addEventListener('click', runAutoSub);
    var autoOn = $('edAutoSubOn');
    if (autoOn) autoOn.addEventListener('change', function () { state.autoSub = !!autoOn.checked; scheduleDraw(); });

    var again = $('edResultAgain');
    if (again) again.addEventListener('click', function () {
      $('edResult').classList.remove('on');
      generate();
    });

    if (root.SD_STYLE) root.SD_STYLE.bind();
  }

  /** 무음 기준 자동 조각: ffmpeg 로 오디오만 뽑아 분석 → 타임라인 채우기 */
  async function autoCut() {
    if (state.busy) return;
    clearError();
    var dur = state.end - state.start;
    if (!(dur > 0.5)) { toast('시작~끝 구간을 먼저 정해 주세요.', 'error'); return; }
    state.busy = true;
    setProgress(4, '무음 기준 자동 조각 준비 중…', '');
    try {
      var ff = state.ff;
      if (!ff || !ff.loaded) {
        ff = state.ff = new root.SD_FF.Client(workerURL());
        ff.onLog = onFFLog;
      }
      if (!ff.loaded) await ff.load(function (stage) { setProgress(6, stage, ''); });
      var inName = await writeInput(ff);
      setProgress(30, '무음 구간 분석 중…', '');
      var an = await fitAndAnalyze(ff, inName, function (r) {
        if (r) setProgress(30 + r * 10, '목표 ' + state.targetSec + '초에 맞춰 구간을 늘리는 중…', '');
      });
      dur = state.end - state.start;
      var keeps = (an.keeps && an.keeps.length) ? an.keeps : [{ s: 0, e: dur }];
      state.timeline = keeps.map(function (k, i) {
        return {
          s: Math.round((state.start + k.s) * 10) / 10,
          e: Math.round((state.start + k.e) * 10) / 10,
          role: i === 0 ? 'hook' : 'body',
          label: ''
        };
      }).slice(0, 30);
      renderTimeline();
      updateMeta();
      scheduleDraw();
      showJumpInfo(an, dur, state.tempo, dur / state.tempo);
      setProgress(100, '자동 조각 완성', '필요하면 순서를 바꾸고 초를 다듬으세요.');
      var box = $('edProgress');
      if (box) root.setTimeout(function () { box.classList.remove('on'); }, 1400);
      toast('무음 기준으로 조각 ' + state.timeline.length + '개를 만들었습니다.', 'ok');
      try { ff.unlink(inName); } catch (e) {}
    } catch (e) {
      setProgress(0, '자동 조각 실패', '');
      var b2 = $('edProgress'); if (b2) b2.classList.remove('on');
      showError('자동 조각을 만들지 못했습니다', '720p로 다시 시도하거나 구간을 짧게 잡아 주세요.', String((e && e.message) || e).slice(0, 160));
    } finally {
      state.busy = false;
    }
  }

  function toast(msg, kind) {
    if (root.SD_UI && root.SD_UI.toast) root.SD_UI.toast(msg, kind);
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
    loadSubStyle();
    state.autoSub = state.subMode === 'auto';
    bind();
    bindSubDesign();
    paintInputs();
    renderTimeline();
    updateMeta();
    ensureFonts().then(scheduleDraw);
    /* 프리셋 미리보기에 쓰는 다른 폰트도 받아 두고 다시 그린다 */
    if (doc.fonts && doc.fonts.load) {
      Promise.all(['900 40px "Noto Sans KR"', '400 40px "Black Han Sans"', '800 40px Pretendard'].map(function (f) {
        return doc.fonts.load(f).catch(function () {});
      })).then(function () { renderSubPresets(); scheduleDraw(); });
    }
    drawPreview();
  }

  function onShow() {
    init();
    if (!state._quotaLoaded) { state._quotaLoaded = true; loadSttQuota(); }
    scheduleDraw();
  }

  root.SD_EDITOR = {
    init: init,
    onShow: onShow,
    prefill: function (data) { init(); prefill(data); },
    setPlan: function (data) { init(); prefill(data); },
    setStyleProfile: setStyleProfile,
    state: state,
    _draw: drawPreview,
    _makeOverlay: makeOverlayBlob,
    /* PC 워커(assets/js/pcworker.js)가 쓰는 공개 도우미 */
    makeOverlay: makeOverlayBlob,
    makeBar: makeBarBlob,
    bgmTrack: bgmTrack,
    pieces: piecesNow,
    hasAutoSubs: hasAutoSubs,
    subStyle: function () { return subStyleNow(); },
    subMode: function () { return state.subMode; },
    targetSec: function () { return state.timeline.length ? 0 : (Number(state.targetSec) || 0); },
    _generate: generate,
    _timeline: function () { return piecesNow(); },
    _total: totalDur,
    /* 검수용: 인식 결과(원본 초 단어 목록)를 직접 넣어 렌더를 확인 */
    _setWords: function (words) {
      state.subs = { key: subsKey(), pieces: null, words: words, segs: buildSegments(words) };
      state.autoSub = true;
      state.subMode = 'auto';
      paintSubDesign();
      renderSubList(); scheduleDraw();
      return state.subs.segs.length;
    },
    _subTimeline: subTimeline
  };
})(typeof window !== 'undefined' ? window : globalThis);
