/* =====================================================================
   쇼츠닥터 v8 · 광고 렌더 엔진 2종 + 얼굴 자동 조준
   ---------------------------------------------------------------------
   SD_ENGINE.browser : 설치 없이 이 브라우저 안에서 자르고 합친다(WebCodecs · mediabunny).
                       영상은 어디에도 올라가지 않고, 말소리만 글자 변환 서버로 간다.
   SD_ENGINE.worker  : PC 워커(worker/)에 맡긴다. 4K 카메라 원본·긴 영상용.
   두 엔진은 같은 함수(analyze / frame / voice / render)를 가진다.
   화면 계산은 worker/admode.py 와 같은 값을 쓴다.
   ===================================================================== */
(function (root) {
  'use strict';
  var doc = root.document, B = root.SD_BRAIN;
  var MB_URL = 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs';
  var MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
  var MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
  var W = 1080, H = 1920;
  var mbP = null;
  function lib() { return mbP || (mbP = import(MB_URL).catch(function (e) { mbP = null; throw new Error('영상 처리 부품을 내려받지 못했습니다. 인터넷 연결을 확인해 주세요.'); })); }
  function clamp(v, a, b) { return Math.min(Math.max(v, a), b); }
  function sleep(ms) { return new Promise(function (r) { root.setTimeout(r, ms); }); }
  /* 화면에 숨 돌릴 틈을 준다. setTimeout 은 다른 탭을 보면 1초씩 늦어져서 쓰지 않는다. */
  function breathe() { return new Promise(function (r) { var c = new MessageChannel(); c.port1.onmessage = function () { c.port1.close(); r(); }; c.port2.postMessage(0); }); }
  function canvas(w, h) { var c = doc.createElement('canvas'); c.width = w; c.height = h; return c; }

  /* ================= 얼굴 찾기 → 컷마다 초점 ================= */
  var fdP = null;
  function detector() {
    return fdP || (fdP = (async function () {
      var v = await import(MP + '/vision_bundle.mjs');
      return v.FaceDetector.createFromOptions(await v.FilesetResolver.forVisionTasks(MP + '/wasm'), { baseOptions: { modelAssetPath: MODEL }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
    })().catch(function (e) { if (root.console) console.warn('[ad] 얼굴 찾기를 쓸 수 없어 가운데로 맞춥니다', e); return null; }));
  }
  /* 그림 한 장 → [{x,y,h,score}] (0~1) */
  async function faces(img) {
    var d = await detector(); if (!d) return [];
    var iw = img.width, ih = img.height, side = Math.min(iw, ih), out = [];
    function look(x, y, w, h) {
      var c = canvas(384, Math.round(384 * h / w)); c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
      (d.detect(c).detections || []).forEach(function (r) {
        var b = r.boundingBox, s = r.categories[0] ? r.categories[0].score : 0.5;
        out.push({ x: (x + (b.originX + b.width / 2) / c.width * w) / iw, y: (y + (b.originY + b.height / 2) / c.height * h) / ih, h: b.height / c.height * h / ih, score: s });
      });
    }
    look(0, 0, iw, ih);
    // 멀리 있어 작게 나온 얼굴은 정사각형으로 나눠 다시 본다
    if (!out.length) for (var i = 0; i < 3; i++) look((iw - side) * i / 2, (ih - side) * i / 2, side, side);
    // 가로로 넓게 찍어 사람이 더 작으면 한 번 더 잘게 본다. 말하는 사람 얼굴은 위쪽 3분의 2에 있다
    if (!out.length && iw > ih * 1.3) { var t = side * 0.55, nx = Math.ceil((iw - t) / (t * 0.6)); for (var b2 = 0; b2 < 2; b2++) for (var a2 = 0; a2 <= nx; a2++) look((iw - t) * a2 / nx, side * 0.22 * b2, t, t); }
    return out.filter(function (f) { return f.h > 0.03; });
  }
  function toFocus(f, asp) {
    var bh = asp < 0.5625 ? asp / 0.5625 : 1;          // 확대 1배일 때 화면 높이가 원본에서 차지하는 비율
    if (asp > 0.8 && f.h > 0.36) return [0.5, 0.5, 0];      // 가로 영상에서 얼굴이 이미 크면 잘라 내지 말고 전체를 보여 준다
    var z = Math.round(clamp(0.21 / (f.h / bh), 1, 1.6) * 100) / 100, hh = f.h / bh * z;
    return [clamp(f.x, 0, 1), clamp(f.y + Math.max(0, hh / 2 - 0.13) * bh / z, 0, 1), z];      // 큰 얼굴은 조금 올려 자막이 입을 가리지 않게
  }
  /* 대사들의 자막 컷마다 c.f 를 채운다. 사람이 손댄 컷(c.fu)은 그대로 둔다. */
  async function aim(lines, engine, onProg, stopped) {
    var todo = [], byFile = new Map();
    lines.forEach(function (l) { l.cues.forEach(function (c) { if (!c.f) todo.push({ l: l, c: c }); }); });
    var done = 0, next = 0;
    async function one() {
      while (next < todo.length && !(stopped && stopped())) {
        var q = todo[next++], x = q.l.file;
        try {
          var im = await engine.frame(x, (q.c.s + q.c.e) / 2, x.asp > 1.2 ? 1120 : 640, x.look), bm = await root.createImageBitmap(im);
          x.asp = bm.width / bm.height;
          var fs = await faces(bm), last = byFile.get(x);
          // 여러 명이면 크고 또렷한 얼굴, 그중 바로 전 컷과 가까운 얼굴을 우선한다
          fs.sort(function (a, b) { function v(f) { return f.h * (f.score - 0.5 * f.y - (last ? Math.hypot(f.x - last.x, f.y - last.y) : 0)); } return v(b) - v(a); });
          if (fs[0]) { byFile.set(x, fs[0]); q.f = fs[0]; q.two = fs.length > 1; }
          bm.close();
        } catch (e) { if (root.console) console.warn('[ad] 초점', e); }
        if (onProg) onProg(++done / todo.length);
      }
    }
    await Promise.all([one(), one()]);
    // 말하는 사람의 얼굴은 위쪽에 모인다. 거기서 크게 벗어난 얼굴은 소품(마네킹·포스터)일 때가 많다 → 못 찾은 것으로 보고 앞뒤 초점을 쓴다
    byFile.forEach(function (_, x) {
      var a = todo.filter(function (q) { return q.l.file === x && q.f; }), two = a.filter(function (q) { return q.two; }), ys = (two.length > 1 ? two : a).map(function (q) { return q.f.y; }).sort(function (m, n) { return m - n; }), md = ys[ys.length >> 2];
      if (a.length >= 4) a.forEach(function (q) { if (q.f.y > md + 0.15 || q.f.y < md - 0.2) q.f = null; });
    });
    lines.forEach(function (l) {
      var mine = todo.filter(function (q) { return q.l === l; }); if (!mine.length) return;
      var asp = l.file.asp || 0.5625, hit = mine.filter(function (q) { return q.f; });
      mine.forEach(function (q) {
        var f = q.f;
        // 잠깐 놓친 얼굴은 바로 앞뒤 초점을 이어 쓰고, 오래 안 보이면 화면 전체를 보여 준다
        if (!f && hit.length) { var nb = hit.slice().sort(function (a, b) { return Math.abs(a.c.s - q.c.s) - Math.abs(b.c.s - q.c.s); })[0]; if (Math.abs(nb.c.s - q.c.s) < 1.6) f = nb.f; }
        q.c.f = f ? toFocus(f, asp) : asp > 0.8 ? [0.5, 0.5, 0] : [0.5, 0.45, 1.05];
      });
      // 가로 영상: 잘라 보기와 전체 보기가 한 문장 안에서 왔다 갔다 하지 않게 한다
      if (asp > 0.8 && mine.some(function (q) { return !q.c.f[2]; })) mine.forEach(function (q) { q.c.f = [0.5, 0.5, 0]; });
    });
    // 가로 영상에서 전체 보기가 절반을 넘으면 끝까지 전체 보기로 통일한다 (갑자기 한 문장만 확 잘리면 어색하다)
    new Set(todo.map(function (q) { return q.l.file; })).forEach(function (x) {
      var a = todo.filter(function (q) { return q.l.file === x; });
      if ((x.asp || 0.5625) > 0.8 && a.filter(function (q) { return !q.c.f[2]; }).length > a.length / 2) a.forEach(function (q) { q.c.f = [0.5, 0.5, 0]; });
    });
    lines.forEach(function (l) {
      var mine = todo.filter(function (q) { return q.l === l; }); if (!mine.length) return;
      // 같은 대사 안에서 얼굴이 거의 제자리면 초점을 하나로 맞춰 덜 흔들리게 한다
      var a0 = mine[0].c.f;
      mine.forEach(function (q) { var f = q.c.f; if (f[2] && a0[2] && Math.hypot(f[0] - a0[0], f[1] - a0[1]) < 0.06) q.c.f = a0.slice(); });
    });
  }

  /* ================= 컷 계획 (admode.plan / window 와 같은 규칙) ================= */
  var ZOOM = { w: [1, 1.16], y: [1.22, 1.34], r: [1.22, 1.22], Y: [1.45, 1.45], R: [1.7, 1.7] };
  function plan(clips, fps) {
    var shots = [], sounds = [], T = 0, k = 0;
    clips.forEach(function (c) {
      var cues = c.cues.slice().sort(function (a, b) { return a.s - b.s; });
      c.parts.forEach(function (p) {
        var s = p[0], e = p[1], n = Math.max(1, Math.round((e - s) * fps));
        sounds.push({ x: c.x, s: s, n: n, at: T });
        var ins = cues.filter(function (q) { var m = (q.s + q.e) / 2; return m >= s - 0.05 && m < e + 0.05; }), cut = [0];
        ins.slice(1).forEach(function (q) { cut.push(Math.max(cut[cut.length - 1] + 1, Math.min(n, Math.round((q.s - s) * fps)))); });
        cut.push(n);
        for (var i = 0; i < cut.length - 1; i++) {
          if (cut[i + 1] <= cut[i]) continue;
          var q = ins[i], st = q && ZOOM[q.st] ? q.st : 'w';
          shots.push({ x: c.x, s: s + cut[i] / fps, n: cut[i + 1] - cut[i], at: T + cut[i], st: st, t: q ? q.t : '', f: q && q.f, z: ZOOM[st][k % 2], punch: st !== 'w' || k % 4 === 3 || !shots.length,
            end: q ? T + Math.min(cut[i + 1], Math.max(cut[i] + 4, Math.round((q.e - s + 0.12) * fps))) : 0 });
          k++;
        }
        T += n;
      });
    });
    return { shots: shots, sounds: sounds, T: T };
  }
  function win(z, fx, fy, asp) {
    var bw = asp < 0.5625 ? 1 : 0.5625 / asp, bh = asp < 0.5625 ? asp / 0.5625 : 1, w = bw / z, h = bh / z;
    return [clamp(fx - w / 2, 0, 1 - w), clamp(fy - 0.4 * h, 0, 1 - h), w, h];
  }

  /* ================= 자막 그리기 ================= */
  var COL = { w: '#fff', y: '#FFF500', r: '#FF2A12', Y: '#FFF500', R: '#FF2A12' };
  function face(st, heavy) {
    if (heavy === 'bold') return { w: ['700', 'Pretendard', 80, 5], y: ['700', 'Pretendard', 98, 6], r: ['700', 'Pretendard', 104, 6], Y: ['400', 'Black Han Sans', 128, 9], R: ['400', 'Black Han Sans', 124, 10] }[st];      // 대본 방식: 실제 완성 광고에서 쓴 크기
    if (st === 'Y' || st === 'R') return ['400', 'Black Han Sans', 118, 9];
    if (heavy) return ['400', 'Black Han Sans', st === 'w' ? 78 : 88, 7];
    return st === 'w' ? ['500', 'Pretendard', 58, 2] : ['800', 'Pretendard', 76, 4];
  }
  /* 가로 영상을 통째로 보여 줄 때는 자막을 그림 아래 여백에 둔다 */
  function capY(st, f, asp) { return f && !f[2] && asp > 1.1 ? Math.min(0.8, 0.5 + 0.343 / asp + 0.045) : st === 'R' ? 0.565 : 0.548; }
  function capLayer(t, st, heavy) {
    var f = face(st, heavy), c = canvas(W, 300), g = c.getContext('2d'), size = f[2];
    function set() { g.font = f[0] + ' ' + size + "px '" + f[1] + "', Pretendard, 'Noto Sans KR', sans-serif"; }
    if ('letterSpacing' in g && f[1] === 'Pretendard') g.letterSpacing = '-2px';
    set(); while (g.measureText(t).width > 970 && size > 26) { size -= 2; set(); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = 9; g.shadowOffsetY = 3;
    g.lineWidth = f[3] * 2; g.strokeStyle = '#000'; g.strokeText(t, 540, 150);
    g.shadowColor = 'transparent'; g.fillStyle = COL[st]; g.fillText(t, 540, 150);
    return c;
  }
  function drawCap(g, layer, sh, k, fps) {
    var y = (sh.y || capY(sh.st, sh.f, sh.x && sh.x.media.w / sh.x.media.h)) * H, ms = k / fps * 1000;
    if (sh.st === 'r' && /\?$/.test(sh.t) && ms < 200) {      // 걱정하는 질문은 흐릿하게 밀려 들어온다
      var u = 1 - Math.pow(1 - ms / 200, 2); g.save(); g.globalAlpha = 0.35 + 0.65 * u; if ('filter' in g) g.filter = 'blur(' + ((1 - u) * 14).toFixed(1) + 'px)'; g.drawImage(layer, (1 - u) * 260, y - 150); g.restore(); return;
    }
    var z = 1;
    if (sh.st !== 'w') z = ms < 110 ? 0.78 + 0.29 * ms / 110 : ms < 190 ? 1.07 - 0.07 * (ms - 110) / 80 : 1;
    g.drawImage(layer, 540 - 540 * z, y - 150 * z, W * z, 300 * z);
  }

  /* 작은 설명 글 [{t, x, y, c}] : 가운데 기준 0~1 자리 */
  function drawTags(g, tags) {
    (tags || []).forEach(function (q) {
      if (!q.t) return; g.save(); if ('letterSpacing' in g) g.letterSpacing = '-1px'; g.font = "700 " + (q.z || 46) + "px Pretendard, 'Noto Sans KR', sans-serif"; var w = Math.min(1000, g.measureText(q.t).width) + 36, h = (q.z || 46) * 1.45, x = clamp((q.x == null ? 0.5 : q.x) * W, w / 2 + 20, W - w / 2 - 20), y = (q.y == null ? 0.156 : q.y) * H;
      g.fillStyle = 'rgba(0,0,0,.82)'; g.fillRect(x - w / 2, y - h / 2, w, h); g.fillStyle = COL[q.c || 'y']; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(q.t, x, y + 2, 1000); g.restore();
    });
  }

  /* ================= 소리 ================= */
  /* 방송 기준 음량(LUFS) — K 가중 필터 + 게이트 */
  function lufs(buf) {
    var sr = buf.sampleRate, hop = Math.round(sr * 0.1), n = Math.floor(buf.length / hop), pow = new Float64Array(n);
    for (var ch = 0; ch < buf.numberOfChannels; ch++) {
      var d = buf.getChannelData(ch), x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0;
      for (var i = 0; i < n; i++) {
        var s = 0;
        for (var k = i * hop, e = k + hop; k < e; k++) {      // 48kHz 계수
          var x = d[k], y = 1.53512485958697 * x - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - 0.73248077421585 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y;
          var v = y - 2 * u1 + u2 + 1.99004745483398 * v1 - 0.99007225036621 * v2; u2 = u1; u1 = y; v2 = v1; v1 = v; s += v * v;
        }
        pow[i] += s / hop;
      }
    }
    var bl = []; for (var j = 0; j + 4 <= n; j++) bl.push((pow[j] + pow[j + 1] + pow[j + 2] + pow[j + 3]) / 4);
    function L(a) { return a.length ? -0.691 + 10 * Math.log10(a.reduce(function (p, q) { return p + q; }, 0) / a.length + 1e-12) : -120; }
    var g1 = bl.filter(function (p) { return -0.691 + 10 * Math.log10(p + 1e-12) > -70; }), t = L(g1) - 10;
    return L(g1.filter(function (p) { return -0.691 + 10 * Math.log10(p + 1e-12) > t; }));
  }
  function db(x) { return Math.pow(10, x / 20); }
  async function buffer(url) { var r = await fetch(url); if (!r.ok) throw new Error('소리 파일을 불러오지 못했습니다.'); return new OfflineAudioContext(2, 48000, 48000).decodeAudioData(await r.arrayBuffer()); }

  async function voiceTrack(sounds, fps, D, mb) {
    var ctx = new OfflineAudioContext(2, Math.ceil(D * 48000), 48000);
    var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80;
    var cp = ctx.createDynamicsCompressor(); cp.threshold.value = -26; cp.ratio.value = 3.5; cp.attack.value = 0.006; cp.release.value = 0.14; cp.knee.value = 8;
    hp.connect(cp); cp.connect(ctx.destination);
    var any = false;
    for (var i = 0; i < sounds.length; i++) {
      var a = sounds[i], o = a.x.media; if (!o.at) continue;
      var len = a.n / fps, t0 = a.at / fps, g = ctx.createGain(); g.connect(hp);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + 0.015); g.gain.setValueAtTime(1, Math.max(t0 + 0.016, t0 + len - 0.015)); g.gain.linearRampToValueAtTime(0, t0 + len);
      var it = new mb.AudioBufferSink(o.at).buffers(a.s + o.t0, a.s + len + o.t0);
      for await (var w of it) {
        var at = w.timestamp - o.t0 - a.s, src = ctx.createBufferSource(); src.buffer = w.buffer; src.connect(g); any = true;
        if (at >= 0) src.start(t0 + at); else if (w.buffer.duration + at > 0) src.start(t0, -at);
      }
    }
    var out = await ctx.startRendering(); out.any = any; return out;
  }
  async function mixAudio(spec, pl, fps, T, en, mb) {
    var D = (T + en) / fps, V = T / fps, ctx = new OfflineAudioContext(2, Math.ceil(D * 48000), 48000);
    var lim = ctx.createDynamicsCompressor(); lim.threshold.value = -3; lim.ratio.value = 20; lim.knee.value = 0; lim.attack.value = 0.001; lim.release.value = 0.06; lim.connect(ctx.destination);
    var voiced = false;
    function lay(b, target, top, real) {
      var L = lufs(b); if (L <= -60) return false;
      var vs = ctx.createBufferSource(), vg = ctx.createGain(); vs.buffer = b; vg.gain.value = db(clamp(target - L, -30, top)); if (real) {      // 현장에서 찍힌 말: 웅웅거림을 줄이고 또렷하게
        var e1 = ctx.createBiquadFilter(), e2 = ctx.createBiquadFilter(), e3 = ctx.createBiquadFilter(), e4 = ctx.createDynamicsCompressor(); e1.type = 'highpass'; e1.frequency.value = 140; e2.type = 'peaking'; e2.frequency.value = 250; e2.gain.value = -4; e3.type = 'peaking'; e3.frequency.value = 3000; e3.gain.value = 5; e4.threshold.value = -22; e4.ratio.value = 5; e4.attack.value = 0.004; e4.release.value = 0.15;
        vs.connect(vg); vg.connect(e1); e1.connect(e2); e2.connect(e3); e3.connect(e4); e4.connect(lim);
      } else { vs.connect(vg); vg.connect(lim); }
      vs.start(); return true;
    }
    if (!spec.mute && pl.sounds.length) { var vo = await voiceTrack(pl.sounds, fps, D, mb); if (vo.any) voiced = lay(vo, spec.pl ? -13 : -16, spec.pl ? 34 : 26, !!spec.pl); }
    if (spec.vo) voiced = lay(spec.vo, -16, 26) || voiced;      // 나레이션
    if (pl.amb && pl.amb.length) { var am = await voiceTrack(pl.amb, fps, D, mb); if (am.any) lay(am, voiced ? -29 : -22, 20); }      // 현장 소리
    var duck = voiced && spec.pl && !spec.vo;      // 나레이션 없이 실제 말만 있으면, 말하는 동안만 음악을 줄인다
    if (spec.bgm) {
      var bb = await buffer(spec.bgm), bl = lufs(bb), bs = ctx.createBufferSource(), bg = ctx.createGain(), lv = db((!voiced || duck ? -16 : spec.vo ? -27 : -30) - bl);
      bs.buffer = bb; bs.loop = true; bs.connect(bg); bg.connect(lim);
      bg.gain.setValueAtTime(lv, 0);
      if (duck) pl.sounds.forEach(function (q) { var a = q.at / fps, b = a + q.n / fps, lo = lv * db(-13); bg.gain.setValueAtTime(lv, Math.max(0, a - 0.15)); bg.gain.linearRampToValueAtTime(lo, a + 0.02); bg.gain.setValueAtTime(lo, Math.max(a + 0.03, b - 0.05)); bg.gain.linearRampToValueAtTime(lv, b + 0.2); });
      if (en && voiced) { bg.gain.setValueAtTime(lv, V); bg.gain.linearRampToValueAtTime(lv * 2.2, V + 0.3); }
      var top = en && voiced ? lv * 2.2 : lv; bg.gain.setValueAtTime(top, Math.max(0, D - 0.85)); bg.gain.linearRampToValueAtTime(0, D);
      bs.start();
    }
    if (spec.sfx) {
      var hits = [];
      pl.shots.forEach(function (s) {
        if (s.punch) hits.push(['whoosh', s.at / fps - 0.12, 0.17]);
      });
      (pl.caps || pl.shots).forEach(function (s) {
        var t = s.at / fps, m = { R: ['boom', t, 0.5], r: ['boom', t, 0.3], Y: ['ding', t, 0.16], y: ['pop', t, 0.2] }[s.st]; if (m) hits.push(m);
      });
      if (en) hits.push(['whoosh', V - 0.15, 0.22], ['ding', V + 0.1, 0.16]);
      var bank = {};
      for (var i = 0; i < hits.length; i++) {
        var h = hits[i]; if (!bank[h[0]]) bank[h[0]] = await buffer('worker/sfx/' + h[0] + '.wav');
        var s = ctx.createBufferSource(), sg = ctx.createGain(); s.buffer = bank[h[0]]; sg.gain.value = h[2]; s.connect(sg); sg.connect(lim); s.start(Math.max(0, h[1]));
      }
    }
    var out = await ctx.startRendering(), pk = 0;
    for (var c = 0; c < 2; c++) { var d = out.getChannelData(c); for (var q = 0; q < d.length; q++) { var v = Math.abs(d[q]); if (v > pk) pk = v; } }
    if (pk > 0.87) for (c = 0; c < 2; c++) { d = out.getChannelData(c); for (q = 0; q < d.length; q++) d[q] *= 0.87 / pk; }
    return out;
  }

  /* 뿌옇게(로그로) 찍힌 화면이면 검정·흰색을 펴 주는 필터를 돌려준다. 멀쩡한 화면이면 '' */
  function gradeOf(img) {
    var c = canvas(80, 80), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 80, 80);
    var d = g.getImageData(0, 0, 80, 80).data, v = []; for (var i = 0; i < d.length; i += 4) v.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    v.sort(function (a, b) { return a - b; }); var lo = v[v.length * 0.02 | 0], hi = v[v.length * 0.98 | 0];
    if (lo <= 34 || hi >= 205 || hi - lo < 30) return '';
    var gain = Math.min(2, 215 / (hi - lo)), ct = 1 - (12 - lo * gain) / 127.5;
    return 'brightness(' + (gain / ct).toFixed(3) + ') contrast(' + ct.toFixed(3) + ') saturate(1.3)';
  }

  /* ================= 장면 한 장 그리기 (렌더와 미리보기가 함께 쓴다) ================= */
  var small = canvas(54, 96), sg = small.getContext('2d'), vig = null;
  function vignette() {
    if (vig) return vig; vig = canvas(W, H); var vg = vig.getContext('2d');
    var gr = vg.createRadialGradient(0, 0, 0.42, 0, 0, 1.12); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.72)');
    vg.translate(W / 2, H / 2); vg.scale(W * 0.72, H * 0.6); vg.fillStyle = gr; vg.fillRect(-1, -1, 2, 2); return vig;
  }
  function picture(g, img, iw, ih, sh, k, spec) {
    var gf = spec.look && sh.x.grade && 'filter' in g ? sh.x.grade : 'none'; if ('filter' in g) g.filter = gf;
    var asp = iw / ih, f = spec.plain ? [0.5, 0.4, asp < 0.62 ? 1 : 0] : sh.f || [0.5, 0.4, 1.1];
    if (!f[2]) {
      var z0 = Math.max(54 / iw, 96 / ih); sg.drawImage(img, (54 - iw * z0) / 2, (96 - ih * z0) / 2, iw * z0, ih * z0);
      g.drawImage(small, 0, 0, W, H); if (gf !== 'none') g.filter = 'none'; g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(0, 0, W, H); if (gf !== 'none') g.filter = gf;
      var m = Math.min(W / iw, H / ih) * (spec.plain ? 1 : Math.min(1.22, sh.z)); g.drawImage(img, (W - iw * m) / 2, (H - ih * m) / 2, iw * m, ih * m);
    } else {
      var z = spec.plain ? 1 : Math.max(1, clamp(f[2], 1, sh.free ? 5 : 2.6) * sh.z), sw = Math.min(sh.x.media.w, sh.x.media.h * 0.5625); if (!sh.free) z = Math.min(z, Math.max(1.35, sw / W * 1.45));
      var pre = sh.punch && !spec.plain && z * 0.87 >= 1 ? 0.87 : 1, e = 1 - Math.pow(1 - Math.min(k / 5, 1), 3);
      var q = z * (pre + (1 - pre) * e) * (spec.plain ? 1 : 1 + 0.04 * k / sh.n), b = win(Math.max(1, q), f[0], f[1], asp);
      g.drawImage(img, b[0] * iw, b[1] * ih, b[2] * iw, b[3] * ih, 0, 0, W, H);
    }
    if (gf !== 'none') g.filter = 'none';
    if (!spec.plain && /r/i.test(sh.st)) { g.globalAlpha = sh.st === 'R' ? 1 : 0.7; g.drawImage(vignette(), 0, 0); g.globalAlpha = 1; }
  }

  /* ================= 엔진 1: 브라우저 ================= */
  var stop = false;
  function halt() { if (stop) throw new Error('취소했습니다.'); }
  function codecError() { return Object.assign(new Error('이 영상은 브라우저가 열지 못하는 카메라 형식입니다. 휴대폰으로 옮긴 파일이나 일반 MP4 로 넣거나, "PC 워커" 방식으로 바꿔 주세요.'), { code: 'CODEC' }); }
  async function openFile(file) {
    var mb = await lib(), inp = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS }), vt, at;
    try { vt = await inp.getPrimaryVideoTrack(); at = await inp.getPrimaryAudioTrack(); } catch (e) { throw new Error('읽을 수 없는 영상 파일입니다. MP4 나 MOV 파일을 넣어 주세요.'); }
    if (!vt) throw new Error('영상이 들어 있는 파일이 필요합니다.');
    if (!(await vt.canDecode())) throw codecError();
    if (at && !(await at.canDecode())) at = null;
    var t0 = Math.max(0, await vt.getFirstTimestamp());
    return { inp: inp, vt: vt, at: at, t0: t0, w: await vt.getDisplayWidth(), h: await vt.getDisplayHeight(), dur: (await vt.computeDuration()) - t0, sinks: {} };
  }
  async function media(x) { return x.media || (x.media = await openFile(x.f)); }

  /* 소리 전체 → 16kHz 한 채널 */
  async function pcm16k(o, on) {
    var mb = await lib(), n = Math.ceil(o.dur * 16000), out = new Float32Array(n), CH = 30, chunk = [], base = 0;
    async function flush(end) {
      if (!chunk.length) return;
      var ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil((end - base) * 16000)), 16000);
      chunk.forEach(function (w) { var s = ctx.createBufferSource(); s.buffer = w.buffer; s.connect(ctx.destination); var t = w.timestamp - o.t0 - base; if (t >= 0) s.start(t); else if (w.buffer.duration + t > 0) s.start(0, -t); });
      var r = (await ctx.startRendering()).getChannelData(0), p = Math.round(base * 16000);
      out.set(r.subarray(0, Math.max(0, Math.min(r.length, n - p))), p); chunk = []; base = end;
    }
    for await (var w of new mb.AudioBufferSink(o.at).buffers()) {
      halt(); var end = w.timestamp - o.t0 + w.buffer.duration; if (end < 0) continue;
      chunk.push(w);
      if (end - base >= CH) { await flush(end); if (on) on(Math.min(1, end / o.dur)); }
    }
    await flush(o.dur); return out;
  }
  function wav(a) {
    var b = new DataView(new ArrayBuffer(44 + a.length * 2)), i;
    function str(o, s) { for (var k = 0; k < s.length; k++) b.setUint8(o + k, s.charCodeAt(k)); }
    str(0, 'RIFF'); b.setUint32(4, 36 + a.length * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, 16000, true); b.setUint32(28, 32000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, a.length * 2, true);
    for (i = 0; i < a.length; i++) b.setInt16(44 + i * 2, clamp(a[i], -1, 1) * 32767, true);
    return new Uint8Array(b.buffer);
  }
  function b64(u) { var p = []; for (var i = 0; i < u.length; i += 0x8000) p.push(String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))); return root.btoa(p.join('')); }
  function cid() { try { var v = root.localStorage.getItem('sd_cid'); if (v && v.length >= 8) return v; v = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); root.localStorage.setItem('sd_cid', v); return v; } catch (e) { return 'c' + Date.now().toString(36) + 'nostorage'; } }
  function api() { return (root.SD_STORE && root.SD_STORE.serverUrl && root.SD_STORE.serverUrl()) || (root.SD_CONFIG || {}).API_BASE || ''; }

  /* 말하는 부분만 모아 95초 묶음으로 만든다 → 무료 횟수를 아낀다 */
  function packs(a) {
    var MAX = 95, sil = B.silences(B.frameDb(a), 0.6), end = a.length / 16000, seg = [], t = 0, out = [], cur = [], len = 0;
    sil.forEach(function (q) { if (q[0] + 0.2 - t > 0.25) seg.push([t, Math.min(end, q[0] + 0.2)]); t = Math.max(t, q[1] - 0.2); });
    if (end - t > 0.25) seg.push([t, end]);
    seg.forEach(function (s) {
      for (var p = s[0]; p < s[1] - 0.05;) {
        var room = MAX - len, d = Math.min(s[1] - p, MAX);
        if (d > room) { if (s[1] - p <= MAX || room < 10) { out.push(cur); cur = []; len = 0; continue; } d = room; }
        cur.push([p, p + d]); len += d + 0.1; p += d;
      }
    });
    if (cur.length) out.push(cur);
    return out;
  }
  async function quota() { try { var q = await root.SD_API.fetchJson(api() + '?action=sttquota&cid=' + encodeURIComponent(cid()), { timeout: 15000 }); return q && q.ok && q.enabled !== false ? q.left : null; } catch (e) { return null; } }
  /* → { sents, upto } : upto 는 횟수가 모자라 앞부분만 썼을 때 그 끝(초), 다 썼으면 0
     묶음마다 결과를 남겨 두어, 중간에 끊겨도 이미 쓴 횟수를 버리지 않는다 */
  async function transcribe(a, on, key) {
    var base = api(); if (!base) throw new Error('받아쓰기 서버가 연결되지 않았습니다.');
    var ps = packs(a), sents = [], left = null, done = 0, keep = null, pk = 'sd_tp_' + key;
    if (!ps.length) return { sents: [], upto: 0 };
    try { keep = JSON.parse(root.sessionStorage.getItem(pk)); } catch (e) {}
    if (keep && keep.n === ps.length && keep.done <= ps.length) { sents = keep.sents; done = keep.done; }
    try { var q = await root.SD_API.fetchJson(base + '?action=sttquota&cid=' + encodeURIComponent(cid()), { timeout: 15000 }); if (q && q.ok) { if (q.enabled === false) throw new Error('OFF'); left = q.left; } } catch (e) { if (e.message === 'OFF') throw new Error('받아쓰기 서버가 아직 준비 중입니다.'); }
    var last = left === null ? ps.length : Math.min(ps.length, done + left);
    if (!last) throw new Error('이 영상은 무료 받아쓰기 ' + ps.length + '번이 필요한데 오늘 ' + left + '번 남았습니다. 더 짧은 영상을 넣거나, 횟수 제한이 없는 "PC 워커" 방식을 써 주세요.');
    for (var i = done; i < last; i++) {
      halt(); on(i / last, last);
      var n = ps[i].reduce(function (s, p) { return s + Math.round((p[1] - p[0]) * 16000) + 1600; }, 0), buf = new Float32Array(n), o = 0, map = [];
      ps[i].forEach(function (p) { var s = a.subarray(Math.round(p[0] * 16000), Math.round(p[1] * 16000)); buf.set(s.subarray(0, n - o), o); map.push([o / 16000, p[0], s.length / 16000]); o += s.length + 1600; });
      var body = JSON.stringify({ type: 'transcribe', cid: cid(), sec: Math.round(n / 160) / 100, mime: 'audio/wav', audio: b64(wav(buf)) }), r = null;
      for (var tr = 0; tr < 3; tr++) {
        try { r = await root.SD_API.fetchJson(base, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body, timeout: 120000 }); } catch (e) { r = { error: { code: 'NET', message: '받아쓰기 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' } }; }
        if (r && r.ok) break;
        if (!/STT_BUSY|NET/.test((r && r.error && r.error.code) || '')) break;
        await sleep(6000 * (tr + 1)); halt();
      }
      if (!r || !r.ok) throw new Error(((r && r.error && r.error.message) || '받아쓰지 못했습니다.') + ' ' + ((r && r.error && r.error.hint) || ''));
      var cur = -1;
      (r.words || []).forEach(function (w) {
        var s = Number(w.s) || 0, e = Math.max(Number(w.e) || 0, s + 0.05), k = 0; while (k + 1 < map.length && map[k + 1][0] <= (s + e) / 2) k++;
        var m = map[k], word = { w: String(w.w).trim(), s: m[1] + clamp(s - m[0], 0, m[2]), e: m[1] + clamp(e - m[0], 0.05, m[2]) };
        if (!word.w) return;
        if (cur !== k) { sents.push({ words: [] }); cur = k; }
        sents[sents.length - 1].words.push(word);
      });
      try { root.sessionStorage.setItem(pk, JSON.stringify({ n: ps.length, done: i + 1, sents: sents })); } catch (e) {}
    }
    var tail = ps[last - 1];
    return { sents: sents, upto: last < ps.length ? tail[tail.length - 1][1] : 0 };
  }

  /* 서버가 준 낱말에는 문장 구분이 없다 → '~요, ~죠, ~니다' 뒤에서 나눈다 */
  function sentences(sents) {
    var out = [];
    sents.forEach(function (s) {
      var cur = [];
      s.words.forEach(function (w) { cur.push(w); if (cur.length > 1 && /(요|죠|니다|까)[.?!,]*$/.test(w.w) && !/(중요|필요|주요|니까)[.!,]*$/.test(w.w)) { out.push({ words: cur }); cur = []; } });
      if (cur.length) out.push({ words: cur });
    });
    return out;
  }

  var browser = {
    name: 'browser',
    supported: function () { return !!(root.VideoDecoder && root.VideoEncoder && root.OfflineAudioContext); },
    cancel: function () { stop = true; },
    analyze: async function (x, on, skip) {
      stop = false; on(1, '영상 여는 중…');
      var o = await media(x); x.asp = o.w / o.h; x.duration = o.dur; x.hasAudio = !!o.at;
      if (x.grade == null) {      // 열린다고 답하고도 실제로는 못 푸는 형식이 있어, 받아쓰기 전에 장면을 진짜로 꺼내 본다
        var gs = [];
        try { for (var q of [0.2, 0.5, 0.8]) { var fb = await root.createImageBitmap(await browser.frame(x, o.dur * q, 320)); gs.push(gradeOf(fb)); fb.close(); } } catch (e) { x.media = null; throw codecError(); }
        x.grade = gs.every(Boolean) ? gs[1] : '';
      }
      if (!o.at || skip) return [];
      if (o.dur > 60 * 40) throw new Error('브라우저 방식은 40분까지 됩니다. 더 긴 영상은 "PC 워커" 방식을 써 주세요.');
      var a = x.pcm = await pcm16k(o, function (r) { on(3 + 27 * r, '소리 꺼내는 중…'); });
      var pk = 0; for (var i = 0; i < a.length; i += 7) pk = Math.max(pk, Math.abs(a[i])); if (pk < 0.004) return [];
      var key = 'sd_tr_' + x.key, sents = null;
      try { sents = JSON.parse(root.sessionStorage.getItem(key)); } catch (e) {}
      x.upto = 0;
      if (!sents) { var tr = await transcribe(a, function (r, n) { on(32 + 60 * r, '받아쓰는 중…' + (n > 1 ? ' (' + (Math.round(r * n) + 1) + '/' + n + ')' : '')); }, x.key); sents = tr.sents; x.upto = tr.upto; if (!tr.upto) try { root.sessionStorage.removeItem('sd_tp_' + x.key); root.sessionStorage.setItem(key, JSON.stringify(sents)); } catch (e) {} }
      on(96, '대사 고르는 중…');
      return B.analyze(a, sentences(sents));
    },
    frame: async function (x, t, w) {
      var mb = await lib(), o = await media(x), k = 'f' + w;
      if (!o.sinks[k]) o.sinks[k] = new mb.CanvasSink(o.vt, { width: Math.min(o.w, w || 720) });
      var c = await o.sinks[k].getCanvas(clamp(t, 0, Math.max(0, o.dur - 0.05)) + o.t0); if (!c) throw new Error('장면을 읽지 못했습니다.');
      return new Promise(function (r, j) { c.canvas.toBlob(function (b) { b ? r(b) : j(new Error('장면을 읽지 못했습니다.')); }, 'image/jpeg', 0.86); });
    },
    voice: async function (l) {
      if (!l.file.pcm) return null;
      var a = l.file.pcm.subarray(Math.round(l.parts[0][0] * 16000), Math.round(l.parts[l.parts.length - 1][1] * 16000));
      return URL.createObjectURL(new Blob([wav(a)], { type: 'audio/wav' }));
    },
    render: async function (spec, on) {
      stop = false; var t00 = performance.now(), mb = await lib(), fps = 30; on(1, '준비하는 중…');
      for (var i = 0; i < spec.clips.length; i++) await media(spec.clips[i].x);
      var pl = spec.pl || plan(spec.clips, fps), shots = pl.shots, T = pl.T; if (!T) throw new Error('쓸 대사를 하나 이상 골라 주세요.');
      var heavy = spec.style === 'bold' ? 'bold' : spec.style === 'hook', caps = pl.caps, ci = 0, all = (caps || shots).map(function (s) { return s.t; }).join('') + spec.ending.line1 + spec.ending.line2;
      await Promise.all([["500 60px Pretendard"], ["700 60px Pretendard"], ["800 60px Pretendard"], ["400 60px 'Black Han Sans'"]].map(function (f) { return doc.fonts.load(f[0], all || '가').catch(function () {}); }));
      var endM = spec.ending.file ? await openFile(spec.ending.file) : null, en = endM ? Math.round(Math.min(6, endM.dur) * fps) : spec.ending.line1 || spec.ending.line2 ? Math.round(3.2 * fps) : 0;
      on(3, '소리 다듬는 중…');
      var audio = await mixAudio(spec, pl, fps, T, en, mb); halt();

      var cv = canvas(W, H), g = cv.getContext('2d', { alpha: false });
      g.imageSmoothingQuality = 'high';
      var br = 12e6, vc = null;
      for (var cd of ['avc', 'hevc', 'vp9']) if (await mb.canEncodeVideo(cd, { width: W, height: H, bitrate: br, frameRate: fps })) { vc = cd; break; }
      if (!vc) throw new Error('이 브라우저는 영상 저장을 지원하지 않습니다. 크롬이나 엣지 최신 버전에서 열어 주세요.');
      var ac = (await mb.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 })) ? 'aac' : 'opus';
      if (ac === 'opus' && !(await mb.canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 }))) throw new Error('이 브라우저는 소리 저장을 지원하지 않습니다. 컴퓨터의 크롬이나 엣지에서 열어 주세요.');
      var out = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() });
      var vs = new mb.CanvasSource(cv, { codec: vc, bitrate: br, keyFrameInterval: 2 }), as = new mb.AudioBufferSource({ codec: ac, bitrate: 192000 });
      out.addVideoTrack(vs, { frameRate: fps }); out.addAudioTrack(as);
      try {
        await out.start(); var addA = as.add(audio).then(function () { as.close(); });
        var last = null;
        function sinkOf(o) {
          if (!o.sinks.r) { var up = o.w / o.h < 0.8 ? 1.7 : 2.2; o.sinks.r = new mb.CanvasSink(o.vt, { height: Math.min(o.h, Math.round(H * (o.w / o.h < 0.8 ? up : 1.2))), poolSize: 3 }); }
          return o.sinks.r;
        }
        function paint(img, iw, ih, sh, k) { picture(g, img, iw, ih, sh, k, spec); }
        var fr = 0, tick = performance.now();
        for (var si = 0; si < shots.length; si++) {
          var sh = shots[si], o = sh.x.media, ts = [], layer = sh.t && !spec.plain ? capLayer(sh.t, sh.st, heavy) : null;
          for (var k = 0; k < sh.n; k++) ts.push(clamp(sh.s + (k + 0.4) / fps, 0, Math.max(0, o.dur - 0.01)) + o.t0);
          k = 0;
          for await (var w of sinkOf(o).canvasesAtTimestamps(ts)) {
            halt(); if (w) last = w.canvas; if (!last) { k++; continue; }
            paint(last, last.width, last.height, sh, k);
            if (layer && sh.at + k < sh.end) drawCap(g, layer, sh, k, fps);
            if (caps) {      // 대본 방식: 자막과 컷이 따로 움직인다
              while (ci < caps.length && caps[ci].end <= fr) ci++;
              var cp = caps[ci]; if (cp && cp.at <= fr && cp.t) drawCap(g, cp.layer || (cp.layer = capLayer(cp.t, cp.st, heavy)), cp, fr - cp.at, fps);
              if (cp && cp.at <= fr) drawTags(g, cp.tags);
            }
            if (spec.title) g.drawImage(spec.title, 0, 0);
            await vs.add(fr / fps, 1 / fps); fr++; k++;
            if (performance.now() - tick > 250) { tick = performance.now(); on(6 + 90 * fr / (T + en), '영상 만드는 중… ' + Math.round(100 * fr / (T + en)) + '%'); await breathe(); }
          }
          if (caps && !shots.slice(si + 1).some(function (q) { return q.x === sh.x; })) o.sinks.r = null;      // 영상이 30개여도 메모리가 쌓이지 않게
          while (fr < sh.at + sh.n) { await vs.add(fr / fps, 1 / fps); fr++; }
        }
        if (en) {
          var l1 = spec.ending.line1 ? capLayer(spec.ending.line1, 'w', heavy) : null, l2 = spec.ending.line2 ? capLayer(spec.ending.line2, 'y', heavy) : null, still = null, gen = null;
          if (endM) { var et = []; for (k = 0; k < en; k++) et.push(clamp((k + 0.4) / fps, 0, endM.dur - 0.01) + endM.t0); gen = new mb.CanvasSink(endM.vt, { width: W, height: H, fit: 'cover', poolSize: 2 }).canvasesAtTimestamps(et); }
          else { still = canvas(W, H); var s2 = still.getContext('2d'); sg.drawImage(last, 0, 0, 54, 96); if ('filter' in s2) s2.filter = 'blur(18px)'; s2.drawImage(cvNoText(last, shots[shots.length - 1]), -40, -70, W + 80, H + 140); s2.filter = 'none'; s2.fillStyle = 'rgba(0,0,0,.22)'; s2.fillRect(0, 0, W, H); }
          for (k = 0; k < en; k++) {
            halt(); if (gen) { var nx = (await gen.next()).value; if (nx) still = nx.canvas; }
            if (still) g.drawImage(still, 0, 0);
            if (l1) drawCap(g, l1, { st: 'w', t: '', y: 0.5 }, k, fps);
            if (l2) drawCap(g, l2, { st: 'y', t: '', y: 0.555 }, k, fps);
            await vs.add(fr / fps, 1 / fps); fr++;
          }
        }
        function cvNoText(img, sh) { paint(img, img.width, img.height, sh, sh.n - 1); return cv; }
        vs.close(); on(97, '파일로 묶는 중…'); await addA; await out.finalize();
      } catch (e) { try { if (out.state !== 'finalized') await out.cancel(); } catch (e2) {} throw e; }
      finally { if (endM) endM.inp.dispose(); }
      var blob = new Blob([out.target.buffer], { type: 'video/mp4' }), u = URL.createObjectURL(blob);
      return { url: u, down: u, file: spec.name.replace(/[^\w가-힣-]+/g, '_').slice(0, 40) + '.mp4', duration: (T + en) / fps, size: blob.size, pieces: shots.length, seconds: (performance.now() - t00) / 1000, blob: blob, codec: vc + '/' + ac };
    }
  };

  /* ================= 엔진 2: PC 워커 ================= */
  function K() { return root.SD_WORKER; }
  function post(p, b) { return K().api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); }
  var wjob = '', wstop = false;
  async function waitJob(id, on) {
    var miss = 0; wjob = id;
    while (true) {
      await sleep(900); var j;
      try { j = await K().api('/jobs/' + id); miss = 0; } catch (e) { if (++miss > 4) throw e; continue; }
      on(j.progress, (j.message || '') + (j.status === 'queued' ? ' (앞 작업이 끝나면 시작)' : ''));
      if (j.status === 'done') return j;
      if (j.status === 'cancelled') throw new Error('취소했습니다.');
      if (j.status === 'error') throw new Error(j.message || '실패했습니다.');
    }
  }
  function frameUrl(x, t, w, look) { return K().base + '/frame/' + encodeURIComponent(x.key) + '?t=' + t.toFixed(2) + '&w=' + (w || 720) + (look ? '&look=1' : ''); }
  var worker = {
    name: 'worker',
    supported: function () { return true; },
    cancel: function () { wstop = true; if (wjob) K().api('/jobs/' + wjob + '/cancel', { method: 'POST' }).catch(function () {}); },
    analyze: async function (x, on) {
      wstop = false;
      await K().upload(x.key, x.f, function (r) { on(20 * r, 'PC 워커로 보내는 중…'); });
      var j = await waitJob((await post('/analyze', { key: x.key })).id, function (p, m) { on(20 + 0.8 * p, m || '분석 중…'); });
      x.duration = j.duration; x.hasAudio = j.hasAudio !== false; return j.takes || [];
    },
    frame: async function (x, t, w, look) { var r = await fetch(frameUrl(x, t, w, look)); if (!r.ok) throw new Error('장면을 읽지 못했습니다.'); return r.blob(); },
    voice: async function (l) { return K().base + '/voice/' + encodeURIComponent(l.file.key) + '?s=' + l.parts[0][0] + '&e=' + l.parts[l.parts.length - 1][1]; },
    render: async function (spec, on) {
      wstop = false; var tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 5), seen = {};
      for (var i = 0; i < spec.clips.length; i++) { var x = spec.clips[i].x; if (!seen[x.key]) { seen[x.key] = 1; await K().upload(x.key, x.f, function () { on(1, '원본 확인 중…'); }); } }
      var s = { kind: 'ad', name: spec.name, style: spec.style, look: !!spec.look, sfx: spec.sfx, plain: !!spec.plain, mute: !!spec.mute, ending: { line1: spec.ending.line1, line2: spec.ending.line2 },
        clips: spec.clips.map(function (c) { return { key: c.x.key, parts: c.parts, cues: c.cues.map(function (q) { return { s: q.s, e: q.e, t: q.t, st: q.st, f: q.f }; }) }; }) };
      if (spec.title) { s.titleKey = 'adt-' + tag + '.png'; await K().upload(s.titleKey, await new Promise(function (r) { spec.title.toBlob(r, 'image/png'); })); }
      if (spec.ending.file) { s.ending.key = K()._fileKey(spec.ending.file); await K().upload(s.ending.key, spec.ending.file); }
      if (spec.bgm) { var r = await fetch(spec.bgm); if (!r.ok) throw new Error('배경음악을 불러오지 못했습니다.'); var bb = await r.blob(); s.bgm = { key: spec.bgm.replace(/^.*\/|\.m4a.*$/g, '') + '-' + bb.size + '.m4a' }; await K().upload(s.bgm.key, bb); }
      if (wstop) throw new Error('취소했습니다.');
      var id = (await post('/jobs', s)).id, j = await waitJob(id, function (p, m) { on(3 + p * 0.97, m); }), u = K().base + '/jobs/' + id + '/result';
      return { url: u, down: u + '?download=1', file: spec.name + '.mp4', duration: j.result.duration, size: j.result.size, pieces: j.result.pieces, seconds: j.seconds, path: j.outputPath };
    }
  };

  root.SD_ENGINE = { browser: browser, worker: worker, quota: quota, aim: aim, faces: faces, plan: plan, win: win, lufs: lufs, gradeOf: gradeOf, packs: packs, ZOOM: ZOOM, capY: capY,
    kit: { lib: lib, media: media, openFile: openFile, canvas: canvas, clamp: clamp, breathe: breathe, buffer: buffer, pcm16k: function (o) { stop = false; return pcm16k(o); }, wav: wav, picture: picture, capLayer: capLayer, drawCap: drawCap, drawTags: drawTags } };
})(window);
