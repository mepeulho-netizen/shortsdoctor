/* =====================================================================
   쇼츠닥터 v7.2 · 광고 영상 만들기 (메타광고용)
   ---------------------------------------------------------------------
   촬영 원본 → 잘 나온 대사 자동 고르기 → 자막 색·제목·확대·마무리 → 9:16 광고 MP4
   모든 계산은 PC 워커(worker/admode.py)가 한다. 돈 드는 AI 호출은 없다.
   ===================================================================== */
(function (root) {
  'use strict';
  var doc = root.document;
  var BGMS = [['tension', '빠른 비트'], ['lofi', '잔잔한 로파이'], ['acoustic', '어쿠스틱'], ['news', '정보·긴장감'], ['', '음악 없음']];
  var ST = { w: '기본', y: '노랑', r: '빨강', Y: '큰 노랑', R: '큰 빨강' };
  var st = { files: [], lines: [], busy: '', jobId: '', online: null, info: null, style: 'pov', look: null, bgm: 'tension', sfx: true, cur: null, endFile: null, timer: 0, gen: 0, scale: {} };

  function $(id) { return doc.getElementById(id); }
  function W() { return root.SD_WORKER; }
  function sleep(ms) { return new Promise(function (r) { root.setTimeout(r, ms); }); }
  function mk(tag, cls, text) { var n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function mmss(t) { t = Math.floor(t); return Math.floor(t / 60) + ':' + ('0' + t % 60).slice(-2); }
  function post(p, b) { return W().api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); }
  function say(id, t, bad) { var n = $(id); n.textContent = t || ''; n.classList.toggle('bad', !!bad); }
  function errText(e) {
    var m = String((e && e.message) || e);
    return /Failed to fetch|NetworkError|보내지 못/.test(m) ? 'PC 워커와 연결이 끊겼습니다. 워커 창이 켜져 있는지 확인해 주세요.' : m.slice(0, 200);
  }

  /* ---------------- 연결 ---------------- */
  function newer(v) { var a = String(v || '0').split('.').map(Number); return a[0] > 1 || (a[0] === 1 && a[1] >= 2); }
  async function ping() {
    try { st.info = await W().api('/health', { signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined }); st.online = !!st.info.ok; }
    catch (e) { st.online = false; st.info = null; }
    var ok = st.online && newer(st.info.version), box = $('adConn');
    box.className = 'ad-conn ' + (ok ? 'on' : 'off');
    $('adConnText').textContent = ok ? 'PC 워커 연결됨' : st.online ? 'PC 워커가 옛 버전입니다. 워커 창을 닫고 worker 폴더의 start.bat 을 다시 켜 주세요.'
      : 'PC 워커가 꺼져 있습니다. worker 폴더의 start.bat 을 더블클릭해 주세요. 켜지면 자동으로 연결됩니다.';
    st.ready = ok; paintBtns();
  }
  function loop() {
    root.clearTimeout(st.timer);
    var vis = !doc.hidden && $('viewAd').offsetParent !== null;
    (vis ? ping() : Promise.resolve()).then(function () { st.timer = root.setTimeout(loop, st.online ? 15000 : 4000); });
  }

  /* ---------------- 1. 원본 ---------------- */
  function addFiles(list) {
    if (st.busy) return;
    Array.prototype.forEach.call(list, function (f) {
      if (!/^video\//.test(f.type) && !/\.(mp4|mov|m4v|mkv|webm|mts)$/i.test(f.name)) { say('adFileMsg', '영상 파일만 넣을 수 있습니다: ' + f.name, true); return; }
      var key = W()._fileKey(f);
      if (!st.files.some(function (x) { return x.key === key; })) st.files.push({ f: f, key: key, name: f.name, focus: [0.5, 0.4, 1.2], state: 'new' });
    });
    paintFiles();
    if (st.ready) analyze(); else if (st.files.length) say('adFileMsg', 'PC 워커가 연결되면 [대사 고르기]를 눌러 주세요.');
  }
  function paintFiles() {
    var box = $('adFiles'); box.textContent = '';
    st.files.forEach(function (x) {
      var r = mk('div', 'ad-file ' + x.state);
      r.appendChild(mk('b', '', x.name));
      r.appendChild(mk('span', '', { 'new': '대기', run: x.msg || '분석 중…', ok: '대사 ' + (x.count || 0) + '개', err: '실패' }[x.state]));
      var d = mk('button', 'ad-x', '빼기'); d.type = 'button'; d.disabled = !!st.busy;
      d.addEventListener('click', function () {
        st.files = st.files.filter(function (y) { return y !== x; });
        st.lines = st.lines.filter(function (l) { return l.file !== x; });
        if (st.cur && st.cur.line.file === x) st.cur = null;
        paintFiles(); paintLines(); preview();
      });
      r.appendChild(d); box.appendChild(r);
    });
    paintBtns();
  }

  async function analyze() {
    if (st.busy || !st.ready) return;
    st.busy = 'analyze'; say('adFileMsg', ''); paintFiles();
    try {
      for (var i = 0; i < st.files.length; i++) {
        var x = st.files[i]; if (x.state === 'ok') continue;
        x.state = 'run';
        var tell = function (t) { x.msg = t; paintFiles(); };
        try {
          await W().upload(x.key, x.f, function (r) { tell('PC 워커로 보내는 중 ' + Math.round(r * 100) + '%'); });
          var j = await waitJob((await post('/analyze', { key: x.key })).id, function (j) { tell((j.message || '분석 중…') + ' ' + Math.round(j.progress) + '%'); });
          var ts = j.takes || [];
          x.count = ts.filter(function (t) { return t.pick; }).length;
          ts.forEach(function (t) { st.lines.push({ file: x, id: t.id, s: t.s, parts: t.parts, dur: t.dur, kind: t.kind, reason: t.reason, on: !!t.pick, cues: t.cues || [] }); });
          x.state = 'ok';
          await autoLook(x, ts);
        } catch (e) { x.state = 'err'; say('adFileMsg', x.name + ': ' + errText(e), true); }
        paintFiles(); paintLines();
      }
    } finally { st.busy = ''; paintFiles(); }
    if (!st.cur) { var l = picked()[0]; if (l) select(l, l.cues[0]); }
  }
  async function waitJob(id, on) {
    var miss = 0;
    while (true) {
      await sleep(900);
      var j;
      try { j = await W().api('/jobs/' + id); miss = 0; } catch (e) { if (++miss > 4) throw e; continue; }
      if (on) on(j);
      if (j.status === 'done') return j;
      if (j.status === 'cancelled') throw new Error('취소했습니다.');
      if (j.status === 'error') throw new Error(j.message || '실패했습니다.');
    }
  }

  function frameUrl(x, t, w) { return W().base + '/frame/' + encodeURIComponent(x.key) + '?t=' + t.toFixed(2) + '&w=' + (w || 720) + (st.look ? '&look=1' : ''); }
  /* 로그로 찍은 원본은 검은색이 회색으로 떠 있다 → 그때만 광고 색감을 자동으로 켠다 */
  async function autoLook(x, ts) {
    if (st.look !== null) return;
    try {
      var t = (ts.filter(function (a) { return a.pick; })[0] || ts[0] || { s: 1 }).s;
      var bm = await root.createImageBitmap(await (await fetch(frameUrl(x, t, 200))).blob());
      var c = doc.createElement('canvas'); c.width = 60; c.height = 60;
      var g = c.getContext('2d'); g.drawImage(bm, 0, 0, 60, 60);
      var d = g.getImageData(0, 0, 60, 60).data, v = [];
      for (var i = 0; i < d.length; i += 4) v.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      v.sort(function (a, b) { return a - b; });
      st.look = v[Math.floor(v.length * 0.02)] > 34 && v[Math.floor(v.length * 0.98)] < 205;
    } catch (e) { st.look = false; }
    $('adLook').checked = st.look;
  }

  /* ---------------- 2. 대사 ---------------- */
  function picked() { return st.lines.filter(function (l) { return l.on; }); }
  function move(l, d) {
    var p = picked(), i = p.indexOf(l), o = p[i + d]; if (!o) return;
    var a = st.lines.indexOf(l), b = st.lines.indexOf(o); st.lines[a] = o; st.lines[b] = l; paintLines();
  }
  function cueRow(l, c) {
    var r = mk('div', 'ad-cue' + (st.cur && st.cur.cue === c ? ' cur' : ''));
    var inp = mk('input', 'st-' + c.st); inp.value = c.t; inp.maxLength = 40; inp.setAttribute('aria-label', '자막');
    inp.addEventListener('input', function () { c.t = inp.value; paintCaption(); });
    inp.addEventListener('focus', function () { select(l, c); });
    var s = mk('select'); s.setAttribute('aria-label', '자막 모양');
    Object.keys(ST).forEach(function (k) { var o = mk('option', '', ST[k]); o.value = k; o.selected = k === c.st; s.appendChild(o); });
    s.addEventListener('change', function () { c.st = s.value; inp.className = 'st-' + c.st; select(l, c); });
    r.appendChild(inp); r.appendChild(s); c.row = r; return r;
  }
  function lineRow(l, i, n) {
    var r = mk('div', 'ad-line' + (l.on ? ' on' : '')), h = mk('div', 'ad-line-h');
    var lab = mk('label'), ck = mk('input'); ck.type = 'checkbox'; ck.checked = l.on;
    ck.addEventListener('change', function () { l.on = ck.checked; paintLines(); if (l.on) select(l, l.cues[0]); });
    lab.appendChild(ck); lab.appendChild(mk('span', '', l.on ? (i + 1) + '번째 · ' + l.dur.toFixed(1) + '초' : l.cues.map(function (c) { return c.t; }).join(' ')));
    h.appendChild(lab);
    var play = mk('button', 'ad-play', '▶ ' + mmss(l.s)); play.type = 'button'; play.setAttribute('aria-label', '대사 들어보기');
    play.addEventListener('click', function () { listen(l, play); }); h.appendChild(play);
    if (l.on) {
      [['↑', -1, '앞으로', i === 0], ['↓', 1, '뒤로', i === n - 1]].forEach(function (m) {
        var b = mk('button', 'ad-mv', m[0]); b.type = 'button'; b.disabled = m[3]; b.setAttribute('aria-label', m[2] + ' 옮기기');
        b.addEventListener('click', function () { move(l, m[1]); }); h.appendChild(b);
      });
    }
    r.appendChild(h);
    if (l.on) l.cues.forEach(function (c) { r.appendChild(cueRow(l, c)); });
    else if (l.reason) r.appendChild(mk('em', '', l.reason));
    return r;
  }
  function paintLines() {
    var box = $('adLines'), open = box.querySelector('details') && box.querySelector('details').open; box.textContent = '';
    var p = picked(), rest = st.lines.filter(function (l) { return !l.on; });
    p.forEach(function (l, i) { box.appendChild(lineRow(l, i, p.length)); });
    if (rest.length) {
      var d = mk('details'); d.open = !!open; d.appendChild(mk('summary', '', '뺀 대사 ' + rest.length + '개 보기 (다른 테이크·촬영 중 대화)'));
      rest.forEach(function (l) { d.appendChild(lineRow(l)); }); box.appendChild(d);
    }
    var sec = p.reduce(function (a, l) { return a + l.dur; }, 0) + (hasEnd() ? 3 : 0);
    $('adSum').textContent = p.length ? '대사 ' + p.length + '개 · 약 ' + Math.round(sec) + '초' + (sec > 60 ? ' (광고는 60초 안쪽을 권해요)' : '') : '';
    $('adStep2').classList.toggle('wait', !st.lines.length);
    paintBtns();
  }
  var voice = null, vb = null;
  function stopVoice() { if (voice) voice.pause(); if (vb) vb.classList.remove('on'); voice = vb = null; }
  function listen(l, b) {
    var again = vb === b; stopVoice(); if (again) return;
    voice = new Audio(W().base + '/voice/' + encodeURIComponent(l.file.key) + '?s=' + l.parts[0][0] + '&e=' + l.parts[l.parts.length - 1][1]);
    vb = b; b.classList.add('on'); voice.onended = stopVoice; voice.play().catch(stopVoice);
  }

  /* ---------------- 미리보기 ---------------- */
  function select(l, c) {
    if (st.cur && st.cur.cue && st.cur.cue.row) st.cur.cue.row.classList.remove('cur');
    st.cur = { line: l, cue: c }; if (c && c.row) c.row.classList.add('cur');
    $('adZoom').value = l.file.focus[2]; preview();
  }
  function preview() {
    var img = $('adImg'), c = st.cur; $('adPhone').classList.toggle('empty', !c);
    if (c) {
      var u = frameUrl(c.line.file, c.cue ? (c.cue.s + c.cue.e) / 2 : c.line.s);
      if (img.getAttribute('src') !== u) { $('adPhone').classList.add('load'); img.src = u; }
    } else img.removeAttribute('src');
    frameBox(); paintCaption(); paintTitle();
  }
  /* worker/admode.py 의 window() 와 같은 계산 */
  function frameBox() {
    var img = $('adImg'), c = st.cur; if (!c || !img.naturalWidth) return;
    var asp = img.naturalWidth / img.naturalHeight, f = c.line.file.focus, z = Number(f[2]) * ({ w: 1, y: 1.22, r: 1.22, Y: 1.45, R: 1.7 }[c.cue ? c.cue.st : 'w']);
    var b = asp < 0.5625 ? [1, asp / 0.5625] : [0.5625 / asp, 1], w = b[0] / z, h = b[1] / z;
    var x = Math.min(Math.max(f[0] - w / 2, 0), 1 - w), y = Math.min(Math.max(f[1] - 0.4 * h, 0), 1 - h);
    img.style.width = 100 / w + '%'; img.style.height = 100 / h + '%'; img.style.left = -x / w * 100 + '%'; img.style.top = -y / h * 100 + '%';
    st.win = [x, y, w, h];
  }
  function paintCaption() {
    var n = $('adCap'), c = st.cur && st.cur.cue; n.textContent = c ? c.t : '';
    n.className = 'ad-cap c-' + (c ? c.st : 'w') + (st.style === 'hook' ? ' heavy' : '');
    $('adPhone').classList.toggle('dark', !!c && /r/i.test(c.st));
    if (c) { void n.offsetWidth; n.classList.add('pop'); }
  }
  function titleLines() { return $('adTitle').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 4); }
  function paintTitle() { var t = $('adTtl'); t.textContent = titleLines().join('\n'); t.style.display = st.style === 'pov' && titleLines().length ? '' : 'none'; }

  /* 제목 상자: 레퍼런스 광고와 같은 자리(위에서 13%)에 검은 상자 + 흰 글씨 */
  async function titlePng() {
    var L = titleLines(); if (st.style !== 'pov' || !L.length) return null;
    var c = doc.createElement('canvas'); c.width = 1080; c.height = 1920; var g = c.getContext('2d'), size = 66;
    try { await doc.fonts.load('700 66px Pretendard', L.join('')); } catch (e) {}
    function wid() { g.font = '700 ' + size + 'px Pretendard, sans-serif'; return Math.max.apply(null, L.map(function (t) { return g.measureText(t).width; })); }
    while (wid() > 900 && size > 30) size -= 2;
    var w = wid() + 64, lh = size * 1.22, h = lh * L.length + 26;
    g.fillStyle = '#000'; g.fillRect((1080 - w) / 2, 252, w, h);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    L.forEach(function (t, i) { g.fillText(t, 540, 252 + 13 + lh * (i + 0.53)); });
    return new Promise(function (r) { c.toBlob(r, 'image/png'); });
  }
  function hasEnd() { return !!(st.endFile || $('adEnd1').value.trim() || $('adEnd2').value.trim()); }

  /* ---------------- 4. 만들기 ---------------- */
  function paintBtns() {
    var n = picked().length, b = $('adRun');
    b.disabled = !st.ready || !!st.busy || !n;
    b.textContent = st.busy === 'render' ? '만드는 중…' : '광고 영상 만들기';
    $('adCancel').classList.toggle('hidden', st.busy !== 'render');
    var a = $('adAnalyze'), todo = st.files.some(function (x) { return x.state !== 'ok'; });
    a.classList.toggle('hidden', !todo); a.disabled = !st.ready || !!st.busy;
    $('adHint').textContent = !st.ready ? 'PC 워커를 켜 주세요' : !st.files.length ? '먼저 촬영한 영상을 넣어 주세요' : st.busy === 'analyze' ? '대사를 고르는 중입니다' : !n ? '쓸 대사를 하나 이상 체크해 주세요' : '';
  }
  function prog(p, m) { $('adProg').classList.remove('hidden'); $('adBar').style.width = p + '%'; $('adPct').textContent = Math.round(p) + '%'; $('adMsg').textContent = m; }

  async function run() {
    if (st.busy || !st.ready || !picked().length) return;
    st.busy = 'render'; st.stop = false; stopVoice(); say('adErr', ''); $('adOut').classList.add('hidden'); paintFiles();
    try {
      var lines = picked(), tag = Date.now().toString(36), focus = {}, spec;
      prog(1, '준비하는 중…');
      for (var i = 0; i < lines.length; i++) focus[lines[i].file.key] = lines[i].file.focus;
      for (var k in focus) {   // 오래 켜 두면 워커가 원본을 정리했을 수 있다 → 없을 때만 다시 보낸다
        var x = st.files.filter(function (y) { return y.key === k; })[0];
        await W().upload(k, x.f, function (r) { prog(1 + 3 * r, '원본 확인 중…'); });
      }
      spec = {
        kind: 'ad', name: '광고_' + (titleLines().pop() || lines[0].cues[0].t), style: st.style, look: !!st.look, sfx: st.sfx, focus: focus,
        clips: lines.map(function (l) { return { key: l.file.key, parts: l.parts, cues: l.cues.map(function (c) { return { s: c.s, e: c.e, t: c.t, st: c.st }; }) }; }),
        ending: { line1: $('adEnd1').value, line2: $('adEnd2').value }
      };
      var png = await titlePng(); if (png) { spec.titleKey = 'adt-' + tag + '.png'; await W().upload(spec.titleKey, png); }
      if (st.endFile) { spec.ending.key = W()._fileKey(st.endFile); await W().upload(spec.ending.key, st.endFile); }
      if (st.bgm) {
        var r = await fetch('assets/audio/bgm-' + st.bgm + '.m4a'); if (!r.ok) throw new Error('배경음악을 불러오지 못했습니다.');
        var bb = await r.blob(); spec.bgm = { key: 'bgm-' + st.bgm + '-' + bb.size + '.m4a' }; await W().upload(spec.bgm.key, bb);
      }
      if (st.stop) throw new Error('취소했습니다.');
      st.jobId = (await post('/jobs', spec)).id;
      var j = await waitJob(st.jobId, function (j) { prog(5 + j.progress * 0.95, j.message + (j.status === 'queued' ? ' (앞 작업이 끝나면 시작)' : '')); });
      prog(100, '완성!');
      var u = W().base + '/jobs/' + st.jobId + '/result';
      $('adVideo').src = u; $('adDown').href = u + '?download=1';
      $('adMeta').textContent = [j.result.duration.toFixed(1) + '초', '1080×1920', (j.result.size / 1048576).toFixed(0) + 'MB', '컷 ' + j.result.pieces + '개', j.seconds.toFixed(0) + '초 걸림'].join(' · ');
      $('adPath').textContent = j.outputPath ? '저장된 곳: ' + j.outputPath : '';
      $('adProg').classList.add('hidden'); $('adOut').classList.remove('hidden'); $('adOut').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { $('adProg').classList.add('hidden'); say('adErr', errText(e), true); }
    finally { st.busy = ''; st.jobId = ''; paintFiles(); }
  }

  /* ---------------- 시작 ---------------- */
  function pickGroup(box, cb) {
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]'); if (!b) return;
      box.querySelectorAll('button[data-v]').forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      cb(b.getAttribute('data-v'));
    });
  }
  function init() {
    if (!$('viewAd')) return;
    BGMS.forEach(function (b, i) { var n = mk('button', i ? '' : 'on', b[1]); n.type = 'button'; n.setAttribute('data-v', b[0]); n.setAttribute('aria-pressed', !i); $('adBgm').appendChild(n); });
    $('adFile').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
    var dz = $('adDrop');
    ['dragover', 'dragenter'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
    $('adAnalyze').addEventListener('click', analyze);
    pickGroup($('adStyle'), function (v) { st.style = v; $('adTitleBox').classList.toggle('hidden', v !== 'pov'); preview(); });
    pickGroup($('adBgm'), function (v) { st.bgm = v; });
    $('adTitle').addEventListener('input', paintTitle);
    $('adLook').addEventListener('change', function () { st.look = this.checked; preview(); });
    $('adSfx').addEventListener('change', function () { st.sfx = this.checked; });
    $('adZoom').addEventListener('input', function () { if (st.cur) { st.cur.line.file.focus[2] = Number(this.value); frameBox(); } });
    $('adImg').addEventListener('load', function () { $('adPhone').classList.remove('load', 'noimg'); frameBox(); });
    $('adImg').addEventListener('error', function () { $('adPhone').classList.remove('load'); $('adPhone').classList.add('noimg'); });
    $('adPhone').addEventListener('click', function (e) {
      if (!st.cur || !st.win) return;
      var r = this.getBoundingClientRect(), f = st.cur.line.file.focus;
      f[0] = st.win[0] + (e.clientX - r.left) / r.width * st.win[2]; f[1] = st.win[1] + (e.clientY - r.top) / r.height * st.win[3]; frameBox();
    });
    ['adEnd1', 'adEnd2'].forEach(function (i) { $(i).addEventListener('input', paintLines); });
    $('adEndFile').addEventListener('change', function () { st.endFile = this.files[0] || null; $('adEndName').textContent = st.endFile ? st.endFile.name : ''; $('adEndX').classList.toggle('hidden', !st.endFile); paintLines(); });
    $('adEndX').addEventListener('click', function () { st.endFile = null; $('adEndFile').value = ''; $('adEndName').textContent = ''; this.classList.add('hidden'); paintLines(); });
    $('adRun').addEventListener('click', run);
    $('adCancel').addEventListener('click', function () { st.stop = true; if (st.jobId) W().api('/jobs/' + st.jobId + '/cancel', { method: 'POST' }).catch(function () {}); });
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) loop(); });
    paintLines(); paintFiles(); paintTitle(); loop();
  }
  root.SD_AD = { onShow: loop, state: st, addFiles: addFiles };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})(window);
