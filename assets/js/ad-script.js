/* =====================================================================
   쇼츠닥터 · 광고/릴스 쇼츠만들기 — 영상 + 대본 방식
   ---------------------------------------------------------------------
   말 없는 영상 여러 개(최대 30개) + 대본 → 말마디마다 짧은 자막·컷·확대·효과음·음악
   목소리: AI 목소리(ad-voice.js, 이 브라우저에서 계산) / 내 녹음 / 안 입히기
   대본 한 줄 = 한 문장. "[원본 22번 35.8~37.9] 자막" 줄은 그 영상의 그 시간 말을 그대로 쓴다.
   영상은 어디에도 올라가지 않는다. 대본 내용은 지어내지 않는다.
   ===================================================================== */
(function (root) {
  'use strict';
  var doc = root.document, B = root.SD_BRAIN, EN = root.SD_ENGINE, X = EN.kit, V = root.SD_VOICE;
  var FPS = 30, MAX = 30, MINCUT = 0.55, KEY = 'sd_script';
  var ST = { w: '흰색', y: '노랑', r: '빨강', Y: '큰 노랑', R: '큰 빨강' };
  var BGMS = [['tension', '빠른 비트'], ['news', '정보·긴장감'], ['acoustic', '어쿠스틱'], ['lofi', '잔잔한 로파이'], ['', '음악 없음']];
  var MODES = [['ai', 'AI 목소리'], ['rec', '내 목소리 녹음'], ['none', '목소리 없이']], SPEEDS = [[1.05, '보통'], [1.2, '빠르게'], [1.35, '아주 빠르게']];
  var FRAME = {
    shop: '○○ 때문에 고민이세요?\n그냥 두면 ○○!\n그래서 ○○에 직접 와 봤습니다!\n먼저 ○○ 하고\n그다음 ○○ 하면\n○○ 달라집니다!\n근데 여기서 끝이 아닙니다!\n마지막은 ○○까지!\n근데 진짜 달라지냐고요?\n○○ 결과를 직접 보세요!\n궁금하시다면 아래 링크에서 확인해 보세요!',
    item: '아직도 ○○ 하세요?\n○○ 진짜 불편하죠!\n그래서 ○○ 써 봤습니다!\n이렇게 ○○ 하고\n○○ 하면 끝!\n○○ 보이시죠?\n근데 진짜 되냐고요?\n○○ 직접 확인해 보세요!\n아래 링크에서 볼 수 있습니다!'
  };
  var st = { clips: [], lines: [], text: '', voice: 'ai', who: 'M1', speed: 1.2, bgm: 'tension', sfx: true, room: false, busy: '', stop: false, cur: null, out: null, seq: 0, shot: 0 };
  var clamp = X.clamp;

  function $(id) { return doc.getElementById(id); }
  function mk(tag, cls, text) { var n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(cls, text, fn) { var b = mk('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function say(id, t, bad) { var n = $(id); n.textContent = t || ''; n.classList.toggle('bad', !!bad); }
  function err(e) { var m = String((e && e.message) || e); return /[가-힣]/.test(m) ? m.slice(0, 260) : '만들지 못했습니다. 다시 시도해 주세요. (' + m.slice(0, 120) + ')'; }
  function halt() { if (st.stop) throw new Error('취소했습니다.'); }
  function good() { return st.clips.filter(function (x) { return x.state === 'ok'; }); }
  function save() { try { root.localStorage.setItem(KEY, JSON.stringify({ text: st.text, voice: st.voice, who: st.who, speed: st.speed, bgm: st.bgm, sfx: st.sfx })); } catch (e) {} }

  /* ================= 영상 살피기: 또렷하고 움직임 있는 곳 찾기 ================= */
  async function read(x) {
    var o = await X.media(x), mb = await X.lib(); x.asp = o.w / o.h; x.duration = o.dur; x.hasAudio = !!o.at; x.grade = '';
    if (o.dur < 0.3) throw new Error('너무 짧은 영상입니다');
    var ts = [], ps = new mb.EncodedPacketSink(o.vt), pk = await ps.getFirstKeyPacket({ metadataOnly: true }), want = Math.min(8, Math.max(3, Math.ceil(o.dur))), i;
    while (pk && ts.length < 1200) { ts.push(pk.timestamp); pk = await ps.getNextKeyPacket(pk, { metadataOnly: true }); }
    if (ts.length < Math.min(5, o.dur)) { ts = []; for (i = 0; i < want; i++) ts.push(o.t0 + o.dur * (i + 0.3) / want); }
    if (ts.length > 30) ts = ts.filter(function (_, k) { return k % Math.ceil(ts.length / 30) === 0; });
    var w = 96, h = clamp(Math.round(96 / x.asp), 8, 170), g = X.canvas(w, h).getContext('2d', { willReadFrequently: true }), prev = null, out = []; i = 0;
    for await (var fr of new mb.CanvasSink(o.vt, { width: Math.min(o.w, 320), poolSize: 2 }).canvasesAtTimestamps(ts)) {
      halt(); var t = ts[i++] - o.t0; if (!fr) continue;
      g.drawImage(fr.canvas, 0, 0, w, h); var d = g.getImageData(0, 0, w, h).data, y = new Float32Array(w * h), lum = 0, sh = 0, mo = 0, k, r;
      for (k = 0; k < y.length; k++) { y[k] = 0.3 * d[k * 4] + 0.59 * d[k * 4 + 1] + 0.11 * d[k * 4 + 2]; lum += y[k]; }
      for (r = 1; r < h - 1; r++) for (k = r * w + 1; k < r * w + w - 1; k++) sh += Math.abs(4 * y[k] - y[k - 1] - y[k + 1] - y[k - w] - y[k + w]);
      if (prev) for (k = 0; k < y.length; k++) mo += Math.abs(y[k] - prev[k]);
      out.push({ t: Math.max(0, t), l: lum / y.length, s: sh / y.length, m: prev ? mo / y.length : 0 }); prev = y;
    }
    if (!out.length) throw Object.assign(new Error(), { code: 'CODEC' });
    if (out.length > 1) out[0].m = out[1].m;
    var top = Math.max.apply(null, out.map(function (a) { return a.s; })) || 1, mm = Math.max(6, Math.max.apply(null, out.map(function (a) { return a.m; })));
    out.forEach(function (a) { a.v = a.s / top + 0.8 * Math.min(1, a.m / mm) - (a.m > 60 ? 0.6 : 0) - (a.l < 22 || a.l > 238 ? 1.5 : a.l < 45 ? 0.4 : 0); });
    x.marks = out; if (x.url) URL.revokeObjectURL(x.url); x.url = URL.createObjectURL(await EN.browser.frame(x, best(x, 0, 1, 1), 200)); o.sinks = {};
  }
  /* 영상 x 를 n 토막으로 나눠 k 번째 토막에서 len 초짜리 가장 좋은 시작점 */
  function best(x, k, n, len) {
    var d = x.duration, a = d > 3 ? 0.4 : d > 1.6 ? 0.15 : 0, b = d > 3 ? d - 0.5 : d - 0.05, w = (b - a) / n; a += w * k; b = a + w;      // 처음과 끝은 버튼 누르느라 흔들린다
    if (b - a <= len + 0.05) return Math.max(0, Math.min(a, d - len - 0.05));
    var top = [a, -9], step = Math.max(0.1, (b - a - len) / 24);
    for (var s = a; s <= b - len + 1e-6; s += step) { var m = x.marks.filter(function (q) { return q.t >= s - 0.25 && q.t <= s + len + 0.25; }); if (!m.length) m = [x.marks.slice().sort(function (p, q) { return Math.abs(p.t - s) - Math.abs(q.t - s); })[0]]; var v = m.reduce(function (t, q) { return t + q.v; }, 0) / m.length; if (v > top[1] + 1e-6) top = [s, v]; }
    return Math.round(top[0] * 100) / 100;
  }

  /* ================= 대본 → 말마디 ================= */
  function len(t) { return B.norm(t).length + (t.match(/\d/g) || []).length * 0.8; }
  var SORE = /각질|피지|비듬|기름지|기름져|탈모|주름|잡티|여드름|얼룩|곰팡|먼지|모르고|놓치|놓쳐|그냥 두면|관리 전|사용 전|시공 전/;
  function paint1(cues, i, n) {
    var used = false, doubt = /(진짜|정말|왜|설마|과연)[^?]*\?$/.test(cues.map(function (c) { return c.t; }).join(' '));
    cues.forEach(function (c, k) {
      var s = SORE.test(c.t) ? 'r' : B.styleOf(c.t), last = k === cues.length - 1, bang = /!$/.test(c.t), q = /\?$/.test(c.t);
      if (i === 0) s = last ? 'Y' : cues.length > 2 && !k ? 'w' : 'Y';                              // 첫 문장은 크게
      else if (q) s = doubt ? 'R' : s === 'r' ? 'r' : 'y';                // 의심하는 질문은 빨강
      else if (bang && last) s = s === 'r' ? 'R' : i % 2 || i === n - 1 ? 'Y' : 'y';
      if (s === 'R' && used) s = 'r'; if (s === 'R') used = true; c.st = s;
    });
  }
  function cut(t) {
    var w = t.split(/\s+/).filter(Boolean).map(function (s, i) { return [i, i + 1, s]; }); if (!w.length) return [];
    return B.makeCues(w, 11).map(function (c) { return { t: c.t, st: 'w', sc: [] }; });
  }
  var REAL = /^\[원본(?:\s+(\d+)번)?(?:\s+([\d.]+)\s*[~\-]\s*([\d.]+)초?)?\]\s*/;
  /* 영상 순서나 시간을 바꾸면 대본 줄의 번호·시간도 같이 바꾼다 */
  function stamp() {
    var ta = $('scText'), pos = ta.selectionStart, k = 0, L = st.text.split('\n'), grow = 0, at = 0;
    var out = L.map(function (row) {
      var t = row.trim(), b = at; at += row.length + 1; if (!t || k >= st.lines.length) return row; var l = st.lines[k++]; if (l.raw !== t || !l.real || !l.real.x) return row;
      l.raw = '[원본 ' + clipNo(l.real.x) + '번 ' + l.real.s.toFixed(1) + '~' + l.real.e.toFixed(1) + '] ' + l.t; if (b < pos) grow += l.raw.length - row.length; return l.raw;
    }).join('\n');
    if (out === st.text) return; st.text = out; ta.value = out; if (doc.activeElement === ta) ta.setSelectionRange(pos + grow, pos + grow);
  }
  function parse(text) {
    var raw = text.split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 60), old = st.lines.slice(), out = [];
    raw.forEach(function (s, i) {      // 안 바뀐 줄은 고른 장면·녹음을 그대로 둔다
      var k = old.findIndex(function (l) { return l && l.raw === s; }), l = k >= 0 ? old[k] : null; if (l) old[k] = null; out[i] = l;
    });
    raw.forEach(function (s, i) {
      if (out[i]) return; var real = REAL.exec(s), t = s.replace(REAL, ''), prev = st.lines[i], was = prev && old.indexOf(prev) >= 0 ? prev : null, l = { id: ++st.seq, raw: s, t: t, cues: cut(t), real: null, rec: null };
      if (!l.cues.length) l.cues = [{ t: '', st: 'w', sc: [] }];
      if (real) { l.real = { x: was && was.real ? was.real.x : null, s: 0, e: 3 }; if (was && was.real) { l.real.s = was.real.s; l.real.e = was.real.e; } if (real[1]) { l.real.x = st.clips[real[1] - 1] || null; l.real.no = Number(real[1]); } if (real[3]) { l.real.s = Number(real[2]); l.real.e = Math.max(Number(real[3]), l.real.s + 0.3); } }
      if (was) { old[old.indexOf(was)] = null; l.cues.forEach(function (c, j) { var q = was.cues[j]; if (!q) return; if (q.own) { c.sc = q.sc; c.own = true; c.hold = q.hold; } if (q.t === c.t) ['st', 'su', 'y', 'tags', 'at'].forEach(function (p) { if (q[p] != null) c[p] = q[p]; }); }); }
      out[i] = l;
    });
    out.forEach(function (l, i) { var p = l.cues.map(function (c) { return c.st; }); paint1(l.cues, i, out.length); l.cues.forEach(function (c, k) { if (c.su) c.st = p[k]; }); });
    st.lines = out; assign();
  }
  /* 장면 나눠 주기: 넣은 순서대로, 되도록 모든 영상이 한 번은 나오게. 사람이 고른 장면은 건드리지 않는다 */
  function assign() { spread(); stamp(); }
  function spread() {
    var xs = good(), all = [], free = [], took = {};
    st.lines.forEach(function (l) {
      if (l.real && l.real.no && !l.real.x && st.clips[l.real.no - 1] && st.clips[l.real.no - 1].state === 'ok') l.real.x = st.clips[l.real.no - 1]; if (l.real && l.real.x) l.real.no = 0; else if (l.real && l.real.no && st.busy === 'read') return;
      if (l.real) { if (!l.real.x || xs.indexOf(l.real.x) < 0) l.real.x = xs.filter(function (x) { return x.hasAudio; })[0] || null; if (l.real.x) { l.real.e = Math.min(l.real.e, l.real.x.duration); l.real.s = Math.min(l.real.s, Math.max(0, l.real.e - 0.3)); } }
      l.cues.forEach(function (c) {
        c.sc = c.sc.filter(function (q) { return xs.indexOf(q.x) >= 0; }); if (c.own && !c.sc.length && !c.hold) c.own = false;
        if (c.own) c.sc.forEach(function (q) { took[q.x.id] = (took[q.x.id] || 0) + 1; }); else c.sc = [];
        all.push(c); if (!c.own && !l.real) free.push(c);
      });
    });
    if (!xs.length || !free.length) return;
    var pool = xs.filter(function (x) { return !took[x.id]; }); if (pool.length < free.length / 4) pool = xs;
    var slots = free.filter(function (c, i) { return len(c.t) > 3 || !i || pool.length >= free.length; }), M = pool.length, C = slots.length, use = {}, plan = [];
    slots.forEach(function (c, i) {
      if (M <= C) plan.push([c, pool[Math.floor(i * M / C)]]);
      else for (var k = Math.floor(i * M / C); k < Math.floor((i + 1) * M / C); k++) plan.push([c, pool[k]]);
    });
    plan.forEach(function (p) { use[p[1].id] = (use[p[1].id] || 0) + 1; });
    var nth = {}; plan.forEach(function (p) { var x = p[1], k = nth[x.id] = (nth[x.id] || 0) + 1; p[0].sc.push({ x: x, s: best(x, k - 1, use[x.id], 1.2), z: null, fx: 0.5, fy: 0.45 }); });
  }
  function cues() { return [].concat.apply([], st.lines.map(function (l) { return l.cues.map(function (c) { return { l: l, c: c }; }); })); }

  /* ================= 시간 짜기 ================= */
  function lineKey(l) { return st.who + '|' + st.speed + '|' + (l.seed || 7) + '|' + l.t; }
  function audioOf(l) { return l.real || st.voice === 'none' ? null : st.voice === 'rec' ? l.rec : l.ai && l.ai.k === lineKey(l) ? l.ai.a : null; }
  function silent(t) { return clamp(0.32 + 0.1 * len(t), 0.7, 2.6); }
  function guess(l) { return l.real ? l.real.e - l.real.s : st.voice === 'none' ? l.cues.reduce(function (a, c) { return a + silent(c.t); }, 0) : (audioOf(l) ? audioOf(l).length / V.RATE : 0.3 + len(l.t) * 0.128 / (st.speed || 1.2) * 1.05) + 0.1; }
  /* 말마디 경계: 글자 수 비율로 잡고, 근처에서 소리가 가장 작은 곳으로 옮긴다 */
  function bounds(l, a, dur) {
    if (l.real && l.cues.every(function (c, i) { return !i || c.at > 0; }) && l.cues[l.cues.length - 1].at < dur) return l.cues.map(function (c, i) { return i ? c.at : 0; }).concat(dur);
    var w = l.cues.map(function (c) { return Math.max(1, len(c.t)); }), sum = w.reduce(function (p, q) { return p + q; }, 0), t = 0, out = [0];
    for (var i = 0; i < w.length - 1; i++) {
      t += w[i] / sum * dur; var at = t;
      if (a) { var h = Math.round(V.RATE * 0.02), lo = 1e9; for (var s = Math.max(out[i] + 0.25, t - 0.16); s <= Math.min(dur - 0.2, t + 0.16); s += 0.01) { var e = 0, p = Math.round(s * V.RATE); for (var k = p - h; k < p + h; k += 4) e += Math.abs(a[k] || 0); e *= 1 + Math.abs(s - t) * 2.5; if (e < lo) { lo = e; at = s; } } }
      out.push(Math.max(out[i] + 0.1, at));
    }
    out.push(dur); return out;
  }
  var ZW = [1.05, 1.2], ZS = { y: 1.18, r: 1.28, Y: 1.12, R: 1.38 };
  function plan() {
    var T = 0, shots = [], caps = [], sounds = [], amb = [], talk = [], n = 0;
    st.lines.forEach(function (l, li) {
      var a = audioOf(l), dur = guess(l), b, fr0 = Math.round(T * FPS);
      if (l.real || st.voice !== 'none') { var body = l.real ? dur : a ? a.length / V.RATE : dur - 0.1; b = bounds(l, l.real ? null : a, body); dur = body + (/[.!?]$/.test(l.t) ? 0.13 : 0.07); if (a) talk.push([T, a]); }
      else { b = [0]; l.cues.forEach(function (c, i) { b.push(b[i] + silent(c.t)); }); dur = b[b.length - 1]; }
      if (li === st.lines.length - 1) dur += 0.7; b[b.length - 1] = dur;
      l.cues.forEach(function (c, i) {
        var f0 = Math.round((T + b[i]) * FPS), f1 = Math.round((T + b[i + 1]) * FPS), N = f1 - f0; if (N < 1) return;
        caps.push({ at: f0, end: f1, t: c.t.trim(), st: c.st, y: c.y || 0.575, tags: c.tags });
        var list = l.real && !c.own ? (l.real.x ? [{ x: l.real.x, s: l.real.s + b[i], fx: 0.5, fy: 0.45, z: null, sync: true }] : []) : c.sc.slice(0, Math.max(1, Math.floor(N / FPS / MINCUT)));
        if (!list.length) { if (shots.length) shots[shots.length - 1].n += N; return; }
        if (list.length === 1 && N > 1.9 * FPS && !list[0].sync && list[0].z == null) { var q = list[0], half = N / 2 / FPS; list = [q, Object.assign({}, q, { s: Math.min(q.s + half, Math.max(0, q.x.duration - half - 0.05)), up: true })]; }
        list.forEach(function (q, k) {
          var p0 = f0 + Math.round(N * k / list.length), p1 = f0 + Math.round(N * (k + 1) / list.length), z = q.z != null ? q.z : c.st === 'w' ? ZW[n % 2] : ZS[c.st]; if (q.up && z) z *= 1.18;
          shots.push({ x: q.x, s: Math.max(0, Math.min(q.s, q.x.duration - (p1 - p0) / FPS - 0.04)), n: p1 - p0, at: p0, st: c.st, t: '', f: [q.fx, q.fy, z], z: 1, free: q.z != null, punch: q.pin != null ? !!q.pin : !!shots.length && (c.st !== 'w' || n % 3 === 2 || !!q.up), end: 0, c: c }); n++;
          if ((st.room || q.a) && q.x.hasAudio && !l.real) amb.push({ x: q.x, s: shots[shots.length - 1].s, n: p1 - p0, at: p0 });
        });
      });
      if (l.real && l.real.x) sounds.push({ x: l.real.x, s: l.real.s, n: Math.round((l.real.e - l.real.s) * FPS), at: fr0 });
      T += dur;
    });
    if (shots.length && shots[0].at) { shots[0].n += shots[0].at; shots[0].at = 0; }
    var end = Math.round(T * FPS); return { shots: shots, caps: caps, sounds: sounds, amb: amb, talk: talk, T: shots.reduce(function (a, s) { return a + s.n; }, 0) || end };
  }
  async function voiceBuffer(talk, sec) {
    if (!talk.length) return null;
    var ctx = new OfflineAudioContext(2, Math.ceil(sec * 48000), 48000), hp = ctx.createBiquadFilter(), pr = ctx.createBiquadFilter(), cp = ctx.createDynamicsCompressor();
    hp.type = 'highpass'; hp.frequency.value = 80; pr.type = 'peaking'; pr.frequency.value = 3200; pr.gain.value = 2.5; pr.Q.value = 0.9; cp.threshold.value = -24; cp.ratio.value = 3; cp.attack.value = 0.005; cp.release.value = 0.12; cp.knee.value = 8;
    hp.connect(pr); pr.connect(cp); cp.connect(ctx.destination);
    talk.forEach(function (t) { var b = ctx.createBuffer(1, t[1].length, V.RATE), s = ctx.createBufferSource(), g = ctx.createGain(), e = 0, i; b.copyToChannel(t[1], 0); for (i = 0; i < t[1].length; i += 3) e += t[1][i] * t[1][i]; g.gain.value = clamp(0.12 / Math.sqrt(e / (t[1].length / 3) + 1e-9), 0.2, 12); s.buffer = b; s.connect(g); g.connect(hp); s.start(t[0]); });      // 문장마다 크기를 맞춘다
    return ctx.startRendering();
  }

  /* ================= 만들기 ================= */
  async function voices(lines, on) {
    var todo = lines.filter(function (l) { return !l.real && l.t && !audioOf(l); }); if (!todo.length) return;
    V.begin(); await V.load(function (r, m) { halt(); on(r * 0.7, m); });
    for (var i = 0; i < todo.length; i++) { halt(); on(0.7 + 0.3 * i / todo.length, '목소리 입히는 중… ' + (i + 1) + '/' + todo.length); var l = todo[i], k = lineKey(l); l.ai = { k: k, a: await V.say(l.t, { voice: st.who, speed: st.speed, seed: l.seed || 7 }) }; await X.breathe(); }
  }
  function check() {
    if (!good().length) return '영상을 먼저 넣어 주세요.';
    if (!st.lines.length) return '대본을 적어 주세요. 한 줄이 한 문장입니다.';
    var o = st.lines.findIndex(function (l) { return /○/.test(l.t); }); if (o >= 0) return (o + 1) + '번째 줄의 ○○를 실제 내용으로 바꿔 주세요.';
    if (st.voice === 'rec') { var r = st.lines.findIndex(function (l) { return !l.real && !l.rec; }); if (r >= 0) return (r + 1) + '번째 줄 녹음이 아직 없습니다. 아래 장면 목록에서 녹음해 주세요.'; }
    var m = st.lines.findIndex(function (l) { return l.real && !l.real.x; }); if (m >= 0) return (m + 1) + '번째 줄에 쓸, 소리가 들어 있는 영상이 없습니다.';
    return '';
  }
  async function go() {
    if (st.busy) return; sync(); var bad = check(); say('scErr', bad, true); if (bad) return;
    if (root.SD_JOIN && !(await root.SD_JOIN.need())) { say('scErr', '가입하면 바로 만들 수 있습니다.'); return; }
    if (st.busy) return; stopPlay(); st.busy = 'make'; st.stop = false; paint(); prog(0, '시작하는 중…');
    try {
      var head = 0; if (st.voice === 'ai') { head = 35; await voices(st.lines, function (r, m) { prog(head * r, m); }); }
      halt(); var pl = plan(), vo = await voiceBuffer(pl.talk, pl.T / FPS), used = []; pl.shots.forEach(function (s) { if (used.indexOf(s.x) < 0) used.push(s.x); }); pl.sounds.forEach(function (s) { if (used.indexOf(s.x) < 0) used.push(s.x); });
      var o = await EN.browser.render({ name: '광고쇼츠_' + (st.lines[0].t || '완성'), style: 'bold', pl: pl, vo: vo, look: false, plain: false, mute: false, sfx: st.sfx, title: null, bgm: st.bgm ? 'assets/audio/bgm-' + st.bgm + '.m4a' : '', ending: { line1: '', line2: '', file: null }, clips: used.map(function (x) { return { x: x }; }) }, function (p, m) { halt(); prog(head + (100 - head) * p / 100, m); });
      if (st.out) URL.revokeObjectURL(st.out.url); o.used = used.length; st.out = o; result();
    } catch (e) { if (root.console) console.warn('[script]', e); say('scErr', err(e), !/취소했습니다/.test(e && e.message)); }
    st.busy = ''; $('scProg').classList.add('hidden'); paint(); preview();
  }
  function prog(p, m) { $('scProg').classList.remove('hidden'); $('scBar').style.width = p + '%'; $('scPct').textContent = Math.round(p) + '%'; if (m) $('scPm').textContent = m; $('scBar').parentNode.setAttribute('aria-valuenow', Math.round(p)); }
  function result() {
    var o = st.out, box = $('scOut'); box.textContent = ''; box.classList.remove('hidden'); box.appendChild(mk('h2', '', '광고 쇼츠가 완성됐습니다'));
    var c = mk('div', 'ad-out'), v = mk('video'), t = mk('div'), a = mk('a', 'btn btn-primary', '영상 저장하기'), b = mk('div', 'ad-outbtn'); v.controls = true; v.playsInline = true; v.src = o.url; a.href = o.url; a.download = o.file; b.appendChild(a);
    b.appendChild(btn('btn btn-ghost', '대본·장면 고치기', function () { $('scText').scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
    t.appendChild(mk('p', '', [o.duration.toFixed(1) + '초', '1080×1920', Math.max(1, Math.round(o.size / 1048576)) + 'MB', '영상 ' + o.used + '개', '컷 ' + o.pieces + '개'].join(' · ')));
    if (st.voice === 'ai') t.appendChild(mk('p', '', 'AI 목소리를 쓴 영상입니다. 올리는 곳에 AI 사용 표시 칸이 있으면 켜 주세요.')); t.appendChild(b); c.appendChild(v); c.appendChild(t); box.appendChild(c); box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ================= 영상 넣기 ================= */
  async function add(list) {
    if (st.busy) return; var bad = 0, over = 0, fresh = [];
    Array.prototype.slice.call(list).sort(function (a, b) { return a.name.localeCompare(b.name, 'ko', { numeric: true }); }).forEach(function (f) {
      if (!/^video\//.test(f.type) && !/\.(mp4|mov|m4v|mkv|webm)$/i.test(f.name)) { bad++; return; }
      var key = f.name + '|' + f.size + '|' + f.lastModified; if (st.clips.some(function (x) { return x.key === key; })) return;
      if (st.clips.length >= MAX) { over++; return; }
      var x = { id: ++st.seq, f: f, key: key, name: f.name, state: 'new' }; st.clips.push(x); fresh.push(x);
    });
    var note = [over ? '한 번에 ' + MAX + '개까지라서 ' + over + '개는 넣지 못했습니다.' : '', bad ? '영상이 아닌 파일 ' + bad + '개는 뺐습니다.' : ''];
    if (fresh.length) {
      st.busy = 'read'; st.stop = false; EN.browser.supported(); var next = 0, done = 0, off = false; paint(); prog(0, '영상 살펴보는 중…');
      var one = async function () {
        while (next < fresh.length && !off) {
          var x = fresh[next++];
          try { await read(x); x.state = 'ok'; } catch (e) { if (st.stop) { off = true; break; } if (root.console) console.warn('[script]', x.name, e); x.state = 'err'; x.why = /[가-힣]/.test(e && e.message) && !(e && e.code) ? e.message : '이 브라우저가 열지 못하는 형식입니다'; }
          prog(100 * ++done / fresh.length, '영상 살펴보는 중… ' + done + '/' + fresh.length); paintClips();
        }
      };
      await Promise.all([one(), one()]);
      if (off) { st.clips = st.clips.filter(function (x) { return x.state !== 'new'; }); note.push('취소했습니다. 살펴본 영상까지만 남겨 두었습니다.'); }
      var er = st.clips.filter(function (x) { return x.state === 'err'; }); if (er.length) note.push('열지 못한 영상 ' + er.length + '개는 빼고 만듭니다. ' + er[0].why + '.');
      st.busy = ''; $('scProg').classList.add('hidden');
    }
    say('scMsg', note.filter(Boolean).join(' '), over || bad); if ($('scText').value !== st.text) sync(); assign(); paint(); pick0(); preview(); apply();
  }
  function drop(x) { st.clips = st.clips.filter(function (y) { return y !== x; }); if (x.url) URL.revokeObjectURL(x.url); try { if (x.media) x.media.inp.dispose(); } catch (e) {} x.media = null; assign(); paint(); pick0(); preview(); }
  function shift(x, d) { var i = st.clips.indexOf(x), o = st.clips[i + d]; if (!o) return; st.clips[i + d] = x; st.clips[i] = o; assign(); paint(); preview(); }

  /* ================= 화면 ================= */
  function sync() { var t = $('scText').value; if (t === st.text && st.lines.length) return; st.text = t; parse(t); save(); }
  function paintClips() {
    var box = $('scClips'); box.textContent = ''; $('scCount').textContent = st.clips.length ? st.clips.length + '/' + MAX + '개' : ''; $('scOrder').classList.toggle('hidden', st.clips.length < 2);
    st.clips.forEach(function (x, i) {
      var d = mk('div', 'sc-clip ' + x.state); d.title = x.name; if (x.url) { var im = mk('img'); im.alt = x.name; im.src = x.url; d.appendChild(im); } else d.appendChild(mk('em', '', x.state === 'err' ? '못 엶' : '읽는 중')); d.appendChild(mk('i', '', String(i + 1)));
      var r = mk('div'); [['◀', -1, '앞으로'], ['▶', 1, '뒤로']].forEach(function (m) { var b = btn('', m[0], function () { if (!st.busy) shift(x, m[1]); }); b.setAttribute('aria-label', (i + 1) + '번 영상 ' + m[2]); b.disabled = !!st.busy; r.appendChild(b); });
      var q = btn('', '✕', function () { if (!st.busy) drop(x); }); q.setAttribute('aria-label', (i + 1) + '번 영상 빼기'); q.disabled = !!st.busy; r.appendChild(q); d.appendChild(r); box.appendChild(d);
    });
  }
  function clipNo(x) { return st.clips.indexOf(x) + 1; }
  function paintLines() {
    var box = $('scLines'); box.textContent = ''; $('scEdit').classList.toggle('hidden', !st.lines.length || !good().length);
    st.lines.forEach(function (l, i) {
      var r = mk('div', 'sc-line'), h = mk('div', 'sc-line-h'); h.appendChild(mk('b', '', (i + 1) + '. ' + (l.t || '(글 없음)'))); r.appendChild(h); l.row = h;
      if (l.real) { h.appendChild(btn('ad-x', '▶ 듣기', function () { playReal(l, this); })); r.appendChild(realRow(l)); }
      else if (st.voice === 'ai') { h.appendChild(btn('ad-x', '▶ 듣기', function () { playAi(l, this); })); h.appendChild(btn('ad-x', '다시 읽기', function () { l.seed = (l.seed || 7) + 1; playAi(l, h.children[1]); })); }
      else if (st.voice === 'rec') { h.appendChild(btn('ad-x' + (l.rec ? '' : ' need'), l.rec ? '다시 녹음' : '● 녹음', function () { record(l, this); })); if (l.rec) h.appendChild(btn('ad-x', '▶ 듣기', function () { play(l.rec, this); })); }
      l.cues.forEach(function (c) {
        var q = mk('div', 'sc-cue' + (st.cur === c ? ' cur' : '')), b = btn('sc-th', '', function () { pick(c); }), n = mk('input'), s = mk('select'), x = c.sc[0] ? c.sc[0].x : l.real && l.real.x; c.row = q;
        if (x && x.url) { var im = mk('img'); im.alt = ''; im.src = x.url; b.appendChild(im); b.appendChild(mk('i', '', clipNo(x) + (c.sc.length > 1 ? '+' + (c.sc.length - 1) : ''))); } else b.appendChild(mk('i', '', '이어서')); b.setAttribute('aria-label', '"' + c.t + '" 장면 바꾸기');
        n.value = c.t; n.className = 'st-' + c.st; n.maxLength = 30; n.disabled = !!st.busy; n.setAttribute('aria-label', '자막 글'); n.addEventListener('input', function () { c.t = n.value; preview(); }); n.addEventListener('focus', function () { pick(c); });
        Object.keys(ST).forEach(function (k) { var o = mk('option', '', ST[k]); o.value = k; o.selected = k === c.st; s.appendChild(o); }); s.disabled = !!st.busy; s.setAttribute('aria-label', '자막 모양'); s.addEventListener('change', function () { c.st = s.value; c.su = true; n.className = 'st-' + c.st; pick(c); });
        q.appendChild(b); q.appendChild(n); q.appendChild(s); r.appendChild(q);
      });
      box.appendChild(r);
    });
  }
  function realRow(l) {
    var r = mk('div', 'sc-real'), s = mk('select'); s.setAttribute('aria-label', '말이 들어 있는 영상'); good().filter(function (x) { return x.hasAudio; }).forEach(function (x) { var o = mk('option', '', clipNo(x) + '번 영상'); o.value = x.id; o.selected = x === l.real.x; s.appendChild(o); });
    s.addEventListener('change', function () { l.real = { x: st.clips.filter(function (x) { return x.id === Number(s.value); })[0], s: 0, e: 3 }; l.found = null; assign(); paint(); preview(); }); r.appendChild(s);
    [['s', '부터'], ['e', '까지']].forEach(function (k) { var n = mk('input'); n.type = 'number'; n.step = 0.1; n.min = 0; n.value = l.real[k[0]].toFixed(1); n.setAttribute('aria-label', k[1] + ' (초)'); n.addEventListener('change', function () { var d = l.real.x ? l.real.x.duration : 60, v = clamp(Number(n.value) || 0, 0, d); if (k[0] === 's') { l.real.s = Math.min(v, d - 0.3); l.real.e = Math.max(l.real.e, l.real.s + 0.3); } else l.real.e = Math.max(v, l.real.s + 0.3); assign(); paint(); preview(); }); r.appendChild(n); r.appendChild(mk('span', '', '초 ' + k[1])); });
    r.appendChild(btn('ad-x', '말 찾기', function () { find(l); }));
    if (l.found) { var d = mk('div', 'sc-found'); if (!l.found.length) d.appendChild(mk('small', '', '이 영상에서 말을 찾지 못했습니다.')); l.found.forEach(function (t) { d.appendChild(btn('', t.s.toFixed(1) + '초  ' + t.text, function () { if (st.busy) return; use(l, t); })); }); r.appendChild(d); }
    return r;
  }
  /* 영상 속 말을 받아써서 고르게 한다 (무료 받아쓰기 횟수를 쓴다) */
  async function find(l) {
    if (st.busy || !l.real.x) return; st.busy = 'find'; say('scErr', ''); paint(); prog(0, '영상 속 말을 찾는 중…'); var x = l.real.x;
    try { var ts = await EN.browser.analyze({ f: x.f, key: x.key, media: x.media, grade: '' }, function (p, m) { prog(p, m); }); l.found = ts.filter(function (t) { return t.text && t.e - t.s > 0.4; }).slice(0, 60); } catch (e) { say('scErr', /무료 받아쓰기/.test(err(e)) ? '오늘 무료 받아쓰기 횟수를 다 썼습니다. 그 줄의 시작과 끝 시간을 직접 적으면 받아쓰기 없이도 실제 말을 넣을 수 있습니다.' : err(e), true); }
    st.busy = ''; $('scProg').classList.add('hidden'); paint();
  }
  function use(l, t) { l.real.s = Math.max(0, t.s - 0.05); l.real.e = Math.min(l.real.x.duration, t.e + 0.08); l.t = t.text.trim(); l.cues = cut(l.t); l.found = null; paint1(l.cues, 1, 3); var i = st.lines.indexOf(l), k = -1, L = st.text.split('\n').map(function (s) { return s.trim() && ++k === i ? '[원본] ' + l.t : s; }); l.raw = '[원본] ' + l.t; st.text = L.join('\n'); $('scText').value = st.text; assign(); paint(); pick0(); preview(); save(); }

  /* ================= 작업 저장·불러오기 (영상은 담지 않고 이름만 적는다) ================= */
  function b64(a) { var u = new Uint8Array(a.length * 2), d = new DataView(u.buffer), s = '', i; for (i = 0; i < a.length; i++) d.setInt16(i * 2, clamp(a[i], -1, 1) * 32767, true); for (i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return root.btoa(s); }
  function unb64(s) { var b = root.atob(s), u = new Uint8Array(b.length), i; for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); var d = new DataView(u.buffer), a = new Float32Array(b.length >> 1); for (i = 0; i < a.length; i++) a[i] = d.getInt16(i * 2, true) / 32767; return a; }
  function saveJob() {
    sync(); if (!st.lines.length) { say('scErr', '저장할 대본이 없습니다.', true); return; }
    var j = { app: 'shortsdoctor-script', v: 1, set: { voice: st.voice, who: st.who, speed: st.speed, bgm: st.bgm, sfx: st.sfx, room: st.room }, clips: st.clips.map(function (x) { return x.name; }), lines: st.lines.map(function (l) {
      return { t: l.t, seed: l.seed, real: l.real && l.real.x ? { n: l.real.x.name, s: l.real.s, e: l.real.e } : null, rec: l.rec ? b64(l.rec) : undefined, cues: l.cues.map(function (c) { return { t: c.t, st: c.st, su: c.su, y: c.y, tags: c.tags, at: c.at, own: c.own, hold: c.hold, sc: c.own ? c.sc.map(function (q) { return { n: q.x.name, s: q.s, z: q.z, fx: q.fx, fy: q.fy, a: q.a, pin: q.pin }; }) : [] }; }) };
    }) }, a = mk('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j)], { type: 'application/json' })); a.download = '쇼츠작업_' + (st.lines[0].t || '').replace(/[^\w가-힣]+/g, '_').slice(0, 20) + '.json'; doc.body.appendChild(a); a.click(); a.remove();
  }
  async function loadJob(f) {
    if (st.busy) return; var j = null; try { j = JSON.parse(await f.text()); } catch (e) {}
    if (!j || j.app !== 'shortsdoctor-script' || !Array.isArray(j.lines)) { say('scMsg', '쇼츠닥터 작업 파일이 아닙니다.', true); return; }
    st.job = j; apply();
  }
  /* 작업 파일은 영상이 다 들어온 뒤에 이름으로 맞춘다. 영상을 먼저 넣어도, 나중에 넣어도 된다 */
  function apply() {
    var j = st.job; if (!j) return; var by = {}, need = {}; good().forEach(function (x) { by[x.name] = x; });
    j.lines.forEach(function (l) { if (l.real) need[l.real.n] = 1; (l.cues || []).forEach(function (c) { (c.sc || []).forEach(function (q) { need[q.n] = 1; }); }); });
    var miss = Object.keys(need).filter(function (n) { return !by[n]; }); if (miss.length) { say('scMsg', '작업 파일을 읽었습니다. 이 작업에 쓴 영상 ' + Object.keys(need).length + '개 중 ' + miss.length + '개가 아직 없습니다. 그 영상을 넣으면 그대로 맞춰집니다: ' + miss.slice(0, 3).join(', ') + (miss.length > 3 ? ' 등' : ''), true); return; }
    var pos = {}; (j.clips || []).forEach(function (n, i) { pos[n] = i; }); st.clips.sort(function (a, b) { return (pos[a.name] == null ? 99 : pos[a.name]) - (pos[b.name] == null ? 99 : pos[b.name]); });
    var s = j.set || {}; if (MODES.some(function (m) { return m[0] === s.voice; })) st.voice = s.voice; if (V.LIST.some(function (m) { return m[0] === s.who; })) st.who = s.who; if (s.speed >= 0.8 && s.speed <= 1.6) st.speed = Number(s.speed); if (BGMS.some(function (m) { return m[0] === s.bgm; })) st.bgm = s.bgm; st.sfx = s.sfx !== false; st.room = !!s.room;
    function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
    st.lines = j.lines.slice(0, 60).map(function (l) {
      var t = String(l.t || '').replace(/\s+/g, ' ').trim(), o = { id: ++st.seq, t: t, raw: (l.real ? '[원본] ' : '') + t, seed: num(l.seed), rec: null, real: l.real ? { x: by[l.real.n], s: num(l.real.s, 0), e: num(l.real.e, 3) } : null }; try { if (l.rec) o.rec = unb64(l.rec); } catch (e) {}
      o.cues = (l.cues || []).slice(0, 20).map(function (c) { return { t: String(c.t || '').slice(0, 30), st: ST[c.st] ? c.st : 'w', su: true, y: num(c.y), at: num(c.at), own: !!c.own, hold: !!c.hold, tags: Array.isArray(c.tags) ? c.tags.slice(0, 4).map(function (g) { return { t: String(g.t || '').slice(0, 24), x: num(g.x), y: num(g.y), c: ST[g.c] ? g.c : 'y', z: num(g.z) }; }) : undefined, sc: (c.sc || []).slice(0, 6).map(function (q) { return { x: by[q.n], s: num(q.s, 0), z: num(q.z, null), fx: num(q.fx, 0.5), fy: num(q.fy, 0.45), a: !!q.a, pin: q.pin == null ? null : !!q.pin }; }) }; }); if (!o.cues.length) o.cues = cut(t); return o;
    });
    st.job = null; st.text = st.lines.map(function (l) { return l.raw; }).join('\n'); $('scText').value = st.text; assign(); save(); paint(); pick0(); preview(); say('scMsg', '작업을 불러왔습니다. 그대로 만들거나 고쳐서 만들 수 있습니다.');
  }
  function paint() {
    paintClips(); paintLines(); var b = !!st.busy;
    [['scVoice', st.voice], ['scWho', st.who], ['scSpeed', String(st.speed)], ['scBgm', st.bgm]].forEach(function (p) { $(p[0]).querySelectorAll('button[data-v]').forEach(function (n) { var on = n.getAttribute('data-v') === p[1]; n.classList.toggle('on', on); n.setAttribute('aria-pressed', on); n.disabled = b; }); });
    $('scAi').classList.toggle('hidden', st.voice !== 'ai'); $('scRecTip').classList.toggle('hidden', st.voice !== 'rec'); $('scFile').disabled = b; $('scDrop').classList.toggle('off', b); ['scText', 'scSfx', 'scRoom'].forEach(function (i) { $(i).disabled = b; });
    $('scSfx').checked = st.sfx; $('scRoom').checked = st.room; summary();
  }
  function summary() {
    var g = $('scGo'); g.disabled = !!st.busy; g.textContent = st.busy === 'make' ? '만드는 중…' : st.out ? '바꾼 대로 다시 만들기' : '광고 쇼츠 만들기'; if (!st.lines.length) { $('scSum').textContent = ''; return; }
    var p = plan(), s = p.caps.length ? p.caps[p.caps.length - 1].end / FPS : 0, un = good().filter(function (x) { return !p.shots.some(function (q) { return q.x === x; }); });
    $('scSum').textContent = '대본 ' + st.lines.length + '줄 · 약 ' + Math.round(s) + '초' + (p.shots.length ? ' · 컷 ' + p.shots.length + '개' : '') + (s > 60 ? '. 60초가 넘습니다. 대본을 줄이는 편이 좋습니다.' : '') + (un.length ? '. 안 나오는 영상: ' + un.map(clipNo).join(', ') + '번' : '');
  }
  function pick0() { var a = cues(); if (!a.some(function (q) { return q.c === st.cur; })) st.cur = a[0] ? a[0].c : null; }
  function pick(c) { if (st.busy) return; if (st.cur && st.cur.row) st.cur.row.classList.remove('cur'); st.cur = c; if (c.row) c.row.classList.add('cur'); preview(); }
  function lineOf(c) { return st.lines.filter(function (l) { return l.cues.indexOf(c) >= 0; })[0]; }
  function scene(own) {      // 지금 고른 말마디의 장면. own 이면 사람이 고른 것으로 바꾼다
    var c = st.cur; if (!c) return null; var l = lineOf(c); if (!c.sc.length && l && l.real && l.real.x) { if (!own) return { x: l.real.x, s: l.real.s, fx: 0.5, fy: 0.45, z: null }; c.sc = [{ x: l.real.x, s: l.real.s, fx: 0.5, fy: 0.45, z: null }]; }
    if (own && c.sc.length) c.own = true; return c.sc[0] || null;
  }
  async function preview() {
    var c = st.cur, my = ++st.shot, cv = $('scCv'), g = cv.getContext('2d'), ph = $('scPhone'), p = plan(), sh = c && p.shots.filter(function (s) { return s.c === c; })[0]; ph.classList.toggle('empty', !sh && !(c && p.shots.length)); paintPick(); summary(); if (!c) return;
    if (!sh) { var cp = p.caps[cues().findIndex(function (q) { return q.c === c; })]; sh = p.shots.filter(function (s) { return cp && s.at <= cp.at; }).pop(); } if (!sh) return;
    try {
      var bm = await root.createImageBitmap(await EN.browser.frame(sh.x, sh.s + Math.min(0.5, sh.n / FPS / 2), 1080)); await Promise.all(["700 60px Pretendard", "400 60px 'Black Han Sans'"].map(function (f) { return doc.fonts.load(f, c.t || '가').catch(function () {}); })); if (my !== st.shot) return;
      X.picture(g, bm, bm.width, bm.height, sh, 12, { look: false, plain: false }); st.view = [bm.width / bm.height, sh]; if (c.t) X.drawCap(g, X.capLayer(c.t, c.st, 'bold'), { st: c.st, t: c.t, y: c.y || 0.575 }, 30, FPS); X.drawTags(g, c.tags); bm.close();
    } catch (e) { if (root.console) console.warn('[script] 미리보기', e); }
  }
  function paintPick() {
    var q = scene(), box = $('scPick'); $('scTool').classList.toggle('hidden', !st.cur || !good().length); box.textContent = ''; if (!st.cur) return;
    var hb = btn('sc-pk hold' + (st.cur.hold ? ' on' : ''), '이어서', function () { if (st.busy) return; var c = st.cur; c.own = c.hold = true; c.sc = []; assign(); paintLines(); preview(); }); hb.setAttribute('aria-label', '앞 장면 이어서 쓰기'); box.appendChild(hb);
    good().forEach(function (x) { var b = btn('sc-pk' + (q && q.x === x ? ' on' : ''), '', function () { if (st.busy) return; var c = st.cur; c.own = true; c.hold = false; c.sc = [{ x: x, s: best(x, 0, 1, 1.2), z: null, fx: 0.5, fy: 0.45 }]; assign(); paintLines(); preview(); }), im = mk('img'); im.alt = ''; im.src = x.url; b.appendChild(im); b.appendChild(mk('i', '', String(clipNo(x)))); b.setAttribute('aria-label', clipNo(x) + '번 영상 쓰기'); b.setAttribute('aria-pressed', !!(q && q.x === x)); box.appendChild(b); });
    $('scHigh').value = 1 - (st.cur.y || 0.575); $('scTag').value = st.cur.tags && st.cur.tags[0] ? st.cur.tags[0].t : ''; $('scAmb').checked = !!(q && q.a); $('scAmb').disabled = !q || !q.x.hasAudio || !!st.busy; $('scHigh').disabled = $('scTag').disabled = !!st.busy;
    ['scStart', 'scZoom', 'scFit'].forEach(function (i) { $(i).disabled = !q || !!st.busy; }); if (!q) return;
    $('scStart').max = Math.max(0, q.x.duration - 0.6).toFixed(1); $('scStart').value = q.s; $('scZoom').value = q.z || 1.2; $('scZoom').disabled = q.z === 0; $('scFit').checked = q.z === 0;
  }

  /* ================= 듣기·녹음 ================= */
  var au = null, ab = null, rec = null;
  function stopPlay() { if (au) au.pause(); if (ab) ab.classList.remove('on'); au = ab = null; }
  function play(a, b) { var same = ab === b; stopPlay(); if (same) return; ab = b; b.classList.add('on'); var r = new Float32Array(Math.floor(a.length * 16000 / V.RATE)); for (var i = 0; i < r.length; i++) { var p = i * V.RATE / 16000, k = Math.floor(p); r[i] = (a[k] + (a[k + 1] || 0) + (a[k + 2] || 0)) / 3; } au = new Audio(URL.createObjectURL(new Blob([X.wav(r)], { type: 'audio/wav' }))); au.onended = stopPlay; au.play().catch(stopPlay); }
  async function playAi(l, b) {
    if (st.busy) return; if (!l.t || /○/.test(l.t)) { say('scErr', '글을 먼저 채워 주세요.', true); return; } if (audioOf(l)) { play(audioOf(l), b); return; }
    st.busy = 'voice'; st.stop = false; say('scErr', ''); prog(0, '목소리 준비 중…'); $('scGo').disabled = true;
    try { await voices([l], function (r, m) { prog(100 * r, m); }); } catch (e) { say('scErr', err(e), !st.stop); }
    st.busy = ''; $('scProg').classList.add('hidden'); summary(); if (audioOf(l)) { stopPlay(); play(audioOf(l), b); }
  }
  function playReal(l, b) { if (!l.real.x) return; var same = ab === b; stopPlay(); if (same) return; ab = b; b.classList.add('on'); var u = URL.createObjectURL(l.real.x.f), e = l.real.e; au = new Audio(u); au.currentTime = l.real.s; au.ontimeupdate = function () { if (this.currentTime >= e) stopPlay(); }; au.onended = stopPlay; au.play().catch(stopPlay); }
  async function record(l, b) {
    if (rec) { rec.stop(); return; } if (st.busy) return; stopPlay(); say('scErr', '');
    var ms; try { ms = await root.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); } catch (e) { say('scErr', '마이크를 쓸 수 없습니다. 브라우저에서 마이크를 허용해 주세요.', true); return; }
    var parts = []; rec = new MediaRecorder(ms); st.busy = 'rec'; b.textContent = '■ 멈추기'; b.classList.add('on');
    rec.ondataavailable = function (e) { parts.push(e.data); };
    rec.onstop = async function () {
      ms.getTracks().forEach(function (t) { t.stop(); }); rec = null; st.busy = '';
      try { var d = await new OfflineAudioContext(1, V.RATE, V.RATE).decodeAudioData(await new Blob(parts).arrayBuffer()), a = V.trim(d.getChannelData(0).slice(), V.RATE); if (a.length < V.RATE * 0.25) throw 0; l.rec = a; } catch (e) { say('scErr', '소리가 녹음되지 않았습니다. 다시 해 주세요.', true); }
      paint();
    };
    rec.start(); root.setTimeout(function () { if (rec) rec.stop(); }, 20000);
  }

  /* ================= 시작 ================= */
  function chips(id, list, fn) { list.forEach(function (v) { var b = mk('button', '', v[1]); b.type = 'button'; b.setAttribute('data-v', v[0]); $(id).appendChild(b); }); $(id).addEventListener('click', function (e) { var b = e.target.closest('button[data-v]'); if (!b || st.busy) return; fn(b.getAttribute('data-v')); save(); paint(); preview(); }); }
  function init() {
    if (!$('scBox')) return; var tm = 0;
    try { var o = JSON.parse(root.localStorage.getItem(KEY)); if (o) { ['voice', 'who', 'speed', 'bgm', 'sfx'].forEach(function (k) { if (o[k] != null) st[k] = o[k]; }); $('scText').value = o.text || ''; } } catch (e) {}
    chips('scVoice', MODES, function (v) { st.voice = v; }); chips('scWho', V.LIST, function (v) { st.who = v; }); chips('scSpeed', SPEEDS, function (v) { st.speed = Number(v); }); chips('scBgm', BGMS, function (v) { st.bgm = v; });
    V.has().then(function (h) { $('scAiNote').textContent = h ? '목소리는 이 브라우저에 준비돼 있습니다. 대본은 어디에도 보내지 않습니다.' : '처음 한 번만 목소리 부품 ' + V.MB + 'MB를 내려받습니다. 와이파이나 컴퓨터에서 하는 편이 좋습니다. 대본은 어디에도 보내지 않습니다.'; });
    $('scFile').addEventListener('change', function () { var f = Array.from(this.files); this.value = ''; add(f); });
    var dz = $('scDrop'); ['dragover', 'dragenter'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); if (!st.busy) dz.classList.add('over'); }); }); ['dragleave', 'drop'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.remove('over'); }); }); dz.addEventListener('drop', function (e) { add(e.dataTransfer.files); });
    $('scText').addEventListener('input', function () { root.clearTimeout(tm); tm = root.setTimeout(function () { if (st.busy) return; sync(); paint(); pick0(); preview(); }, 500); });
    doc.querySelectorAll('[data-frame]').forEach(function (b) { b.addEventListener('click', function () { if (st.busy) return; var t = $('scText'); if (t.value.trim() && !/○/.test(t.value) && !root.confirm('지금 적은 대본을 지우고 틀을 넣을까요?')) return; t.value = FRAME[b.getAttribute('data-frame')]; sync(); paint(); pick0(); preview(); t.focus(); }); });
    $('scReal').addEventListener('click', function () { if (st.busy) return; if (!good().some(function (x) { return x.hasAudio; })) { say('scErr', '소리가 들어 있는 영상을 먼저 넣어 주세요.', true); return; } var t = $('scText'); t.value = t.value.replace(/\s+$/, '') + (t.value.trim() ? '\n' : '') + '[원본] 여기에 자막을 적으세요'; sync(); paint(); pick0(); preview(); say('scErr', '대본 끝에 [원본] 줄을 넣었습니다. 아래 장면 목록의 그 줄에서 영상을 고르고 "말 찾기"를 누르면 영상 속 말이 나옵니다. 줄은 원하는 자리로 옮기세요.'); });
    $('scSfx').addEventListener('change', function () { st.sfx = this.checked; save(); }); $('scRoom').addEventListener('change', function () { st.room = this.checked; });
    $('scStart').addEventListener('input', function () { var q = scene(true); if (q) { q.s = Number(this.value); preview(); } }); $('scZoom').addEventListener('input', function () { var q = scene(true); if (q) { q.z = Number(this.value); preview(); } }); $('scFit').addEventListener('change', function () { var q = scene(true); if (q) { q.z = this.checked ? 0 : null; preview(); } });
    $('scAmb').addEventListener('change', function () { var q = scene(true); if (q) q.a = this.checked; }); $('scHigh').addEventListener('input', function () { if (st.cur) { st.cur.y = 1 - Number(this.value); preview(); } });
    $('scTag').addEventListener('input', function () { var c = st.cur; if (!c) return; if (!c.tags || !c.tags.length) c.tags = [{ t: '' }]; c.tags[0].t = this.value.trim(); preview(); });
    $('scSave').addEventListener('click', saveJob); $('scLoad').addEventListener('change', function () { var f = this.files[0]; this.value = ''; if (f) loadJob(f); });
    $('scPhone').addEventListener('click', function (e) { var q = scene(true); if (!q || !st.view || st.busy || q.z === 0) return; var r = $('scCv').getBoundingClientRect(), f = st.view[1].f, w = EN.win(Math.max(1, f[2] || 1), f[0], f[1], st.view[0]); q.fx = clamp(w[0] + (e.clientX - r.left) / r.width * w[2], 0, 1); q.fy = clamp(w[1] + (e.clientY - r.top) / r.height * w[3], 0, 1); if (q.z == null) q.z = Math.round(Math.max(1.2, f[2]) * 100) / 100; preview(); });
    $('scGo').addEventListener('click', go); $('scCancel').addEventListener('click', function () { st.stop = true; V.cancel(); EN.browser.cancel(); $('scPm').textContent = '멈추는 중…'; });
    root.addEventListener('beforeunload', function (e) { if (st.busy === 'make' || st.busy === 'read') { e.preventDefault(); e.returnValue = ''; } });
    if (!EN.browser.supported()) say('scErr', '이 브라우저에서는 만들 수 없습니다. 크롬이나 엣지 최신 버전에서 열어 주세요.', true);
    sync(); paint();
  }
  root.SD_SCRIPT = { state: st, add: add, go: go, plan: plan, preview: preview, parse: parse };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})(window);
