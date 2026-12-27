/* =====================================================================
   쇼츠닥터 v8 · 광고/릴스 쇼츠만들기 (화면)
   ---------------------------------------------------------------------
   영상 넣기 → 대사 고르기 → 얼굴 맞추기 → 렌더까지 한 번에 하고, 그다음에 다듬는다.
     auto   원본만 넣기            edit  편집한 것 넣기          shorts  긴 영상 → 숏폼 3개
   계산은 ad-brain.js(고르기) · ad-local.js(렌더 엔진 2종)가 한다. 돈 드는 AI 호출은 없다.
   ===================================================================== */
(function (root) {
  'use strict';
  var doc = root.document, B = root.SD_BRAIN, EN = root.SD_ENGINE;
  var BGMS = [['tension', '빠른 비트'], ['lofi', '잔잔한 로파이'], ['acoustic', '어쿠스틱'], ['news', '정보·긴장감'], ['', '음악 없음']];
  var ST = { w: '기본', y: '노랑', r: '빨강', Y: '큰 노랑', R: '큰 빨강' };
  var LENS = { auto: [[15, '15초'], [30, '30초'], [45, '45초'], [60, '60초'], [0, '전부']], shorts: [[20, '20초 안팎'], [35, '35초 안팎'], [50, '50초 안팎']] };
  var COPY = {
    auto: ['촬영한 영상 넣기', '여러 개를 한 번에 넣어도 됩니다. 넣으면 바로 만들기 시작해요.'],
    edit: ['편집한 영상 넣기', '편집 스튜디오에서 구간을 고르거나, 이미 편집한 파일을 그대로 넣으세요.'],
    shorts: ['긴 영상 넣기', '강의, 인터뷰, 라이브처럼 말이 이어지는 영상이 잘 맞아요.']
  };
  var st = { mode: 'auto', len: { auto: 30, shorts: 35 }, files: [], pool: [], projs: [], pi: 0, busy: '', ready: false, pin: '', style: '', look: null, bgm: null, sfx: true, plain: false, cur: null, endFile: null, timer: 0, shot: 0, ranges: null };

  function $(id) { return doc.getElementById(id); }
  function K() { return root.SD_WORKER; }
  function mk(tag, cls, text) { var n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(cls, text, fn) { var b = mk('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function mmss(t) { t = Math.floor(t); return Math.floor(t / 60) + ':' + ('0' + t % 60).slice(-2); }
  function say(id, t, bad) { var n = $(id); n.textContent = t || ''; n.classList.toggle('bad', !!bad); }
  function sum(ls) { return ls.reduce(function (a, l) { return a + l.dur; }, 0); }
  function proj() { return st.projs[st.pi]; }
  function eng() { return EN[st.pin || (st.ready ? 'worker' : 'browser')]; }
  function errText(e) {
    var m = String((e && e.message) || e);
    if (/moov|Invalid data|영상 정보를 읽지/.test(m)) return '망가졌거나 읽을 수 없는 영상 파일입니다. 다른 파일로 넣어 주세요.';
    return /Failed to fetch|NetworkError|보내지 못/.test(m) ? 'PC 워커와 연결이 끊겼습니다. 워커 창이 켜져 있는지 확인해 주세요.' : /[가-힣]/.test(m) ? m.slice(0, 260) : '만들지 못했습니다. 다시 시도해 주세요. (' + m.slice(0, 120) + ')';
  }

  /* ---------------- 연결·방식 ---------------- */
  function newer(v) { var a = String(v || '0').split('.').map(Number); return a[0] > 1 || (a[0] === 1 && a[1] >= 3); }
  function usesWorker() { try { return st.pin === 'worker' || root.localStorage.getItem('sd_pcw') === '1'; } catch (e) { return st.pin === 'worker'; } }
  /* 크롬은 처음 한 번 '이 기기의 앱에 접근' 허용을 묻는다. 누를 시간을 주려고 처음에는 오래 기다리고, 겹쳐 부르지 않는다 */
  var pinging = null;
  function ping() { return pinging || (pinging = ping1().then(function () { pinging = null; }, function () { pinging = null; })); }
  async function access() {
    for (var n of ['loopback-network', 'local-network-access']) try { return (await root.navigator.permissions.query({ name: n })).state; } catch (e) {}
    return '';
  }
  async function ping1() {
    if (!usesWorker() && !K().state.online) { st.ready = st.old = false; paintEngine(); return; }      // 처음 온 사람에게 '내 PC 접근' 확인 창이 뜨지 않게
    var info = null; st.perm = await access();
    if (st.perm === 'prompt') paintEngine();
    try { info = await K().api('/health', { signal: AbortSignal.timeout ? AbortSignal.timeout(st.perm === 'prompt' ? 90000 : 4000) : undefined }); } catch (e) {}
    st.perm = await access();
    st.old = !!(info && info.ok && !newer(info.version)); st.ready = !!(info && info.ok && !st.old);
    if (st.ready) try { root.localStorage.setItem('sd_pcw', '1'); } catch (e) {}
    paintEngine();
  }
  function loop() {
    root.clearTimeout(st.timer);
    var vis = !doc.hidden && $('viewAd').offsetParent !== null;
    if (vis && st.left === undefined) { st.left = null; EN.quota().then(function (n) { st.left = n; paintEngine(); }); }
    (vis ? ping() : Promise.resolve()).then(function () { st.timer = root.setTimeout(loop, st.ready ? 15000 : 6000); });
  }
  function paintEngine() {
    var w = eng().name === 'worker', ok = w ? st.ready : EN.browser.supported();
    $('adEngine').querySelectorAll('button').forEach(function (b) { var on = b.getAttribute('data-v') === eng().name; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = !!st.busy; });
    $('adConn').className = 'ad-conn ' + (ok ? 'on' : 'off');
    $('adConnText').textContent = w
      ? (st.ready ? 'PC 워커 연결됨. 4K 카메라 원본과 긴 영상도 됩니다.' : st.perm === 'denied' ? '브라우저가 PC 워커 연결을 막고 있습니다. 주소창 왼쪽 아이콘을 눌러 로컬 네트워크(이 기기의 앱) 접근을 허용으로 바꾸고 새로고침해 주세요.' : st.perm === 'prompt' ? 'PC 워커에 연결하는 중… 브라우저가 접근을 물으면 허용을 눌러 주세요.' : st.old ? 'PC 워커가 옛 버전입니다. 워커 창을 닫고 start.bat 을 다시 켜 주세요.' : 'PC 워커가 꺼져 있습니다. worker 폴더의 start.bat 을 켜 주세요.')
      : (ok ? '설치 없이 이 브라우저에서 만듭니다. 영상은 올라가지 않고, 말소리만 글자로 바꾸려고 서버에 보냅니다.' + (st.left != null ? ' 오늘 무료 받아쓰기 ' + st.left + '번 남음 (1분 30초에 1번).' : '') : '이 브라우저에서는 만들 수 없습니다. 크롬이나 엣지 최신 버전에서 열어 주세요.');
    st.ok = ok; 
    paintBtns();
  }

  /* ---------------- 방식 고르기 ---------------- */
  function setMode(m) {
    var SC = root.SD_SCRIPT; if (st.busy || (SC && SC.state.busy)) return;
    $('viewAd').classList.toggle('sc', m === 'script');      // 영상 + 대본 방식은 ad-script.js 가 맡는다
    if (m === 'script') { $('adMode').querySelectorAll('button').forEach(function (b) { var on = b.getAttribute('data-v') === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); st.mode = m; return; }
    st.mode = m;
    $('adMode').querySelectorAll('button').forEach(function (b) { var on = b.getAttribute('data-v') === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('adStepT').textContent = COPY[m][0]; $('adStepD').textContent = COPY[m][1];
    $('adEditBox').classList.toggle('hidden', m !== 'edit'); $('adCapNote').classList.toggle('hidden', m === 'edit');
    $('adLenBox').classList.toggle('hidden', !LENS[m]); $('adTitle0').parentNode.classList.toggle('hidden', m === 'shorts');
    var box = $('adLen'); box.textContent = '';
    (LENS[m] || []).forEach(function (v) {
      var b = btn(st.len[m] === v[0] ? 'on' : '', v[1], function () { if (st.busy) return; st.len[m] = v[0]; setMode(m); });
      b.setAttribute('aria-pressed', st.len[m] === v[0]); box.appendChild(b);
    });
    paintBtns();
  }

  /* ---------------- 파일 ---------------- */
  function addFiles(list) {
    if (st.busy) return;
    var bad = '';
    if (st.ranges) { st.files = []; st.ranges = null; }
    Array.prototype.forEach.call(list, function (f) {
      if (!/^video\//.test(f.type) && !/\.(mp4|mov|m4v|mkv|webm|mts)$/i.test(f.name)) { bad = f.name; return; }
      var key = K()._fileKey(f);
      if (!st.files.some(function (x) { return x.key === key; })) st.files.push({ f: f, key: key, name: f.name, state: 'new' });
    });
    say('adFileMsg', bad ? '영상 파일만 넣을 수 있습니다: ' + bad : '', !!bad);
    paintFiles();
    if (st.files.length && st.ok) go();
  }
  function paintFiles() {
    var box = $('adFiles'); box.textContent = '';
    st.files.forEach(function (x) {
      var r = mk('div', 'ad-file ' + x.state);
      r.appendChild(mk('b', '', x.name));
      r.appendChild(mk('span', '', { 'new': '대기', run: '읽는 중', ok: x.by === 'plain' ? '준비됨' : x.count ? '대사 ' + x.count + '개' : '말 없는 영상', err: '실패' }[x.state]));
      var d = btn('ad-x', '빼기', function () { if (st.busy) return; st.files = st.files.filter(function (y) { return y !== x; }); if (!st.files.length) st.ranges = null; paintFiles(); });
      d.disabled = !!st.busy; r.appendChild(d); box.appendChild(r);
    });
    paintBtns();
  }

  /* ---------------- 한 번에 만들기 ---------------- */
  function prog(p, m) {
    $('adProg').classList.remove('hidden'); $('adBar').style.width = Math.max(0, Math.min(100, p)) + '%'; $('adPct').textContent = Math.round(p) + '%'; if (m) $('adMsg').textContent = m;
    $('adBar').parentNode.setAttribute('aria-valuenow', Math.round(p));
  }
  function halt() { if (st.stop) throw new Error('취소했습니다.'); }
  function begin(kind) { $('adUseW').classList.add('hidden'); st.busy = kind; st.stop = false; stopVoice(); say('adErr', ''); say('adErr2', ''); paintFiles(); paintEngine(); }
  function finish(e, where) {
    if (e) { if (root.console) console.warn('[ad]', e); say(where || 'adErr', errText(e), !/취소했습니다/.test(e.message)); }
    st.busy = ''; st.left = undefined; loop(); $('adUseW').classList.toggle('hidden', !(e && e.code === 'CODEC' && eng().name === 'browser')); $('adProg').classList.add('hidden'); st.files.forEach(function (x) { if (x.state === 'run') x.state = e ? 'err' : 'ok'; }); paintFiles(); paintEngine(); paintLines();
  }

  async function analyzeAll() {
    var n = st.files.length;
    for (var i = 0; i < n; i++) {
      var x = st.files[i], tag = n > 1 ? '(' + (i + 1) + '/' + n + ') ' : '';
      var skip = st.mode === 'edit' && st.plain, by = skip ? 'plain' : eng().name;
      if (x.takes && x.by === by) { x.state = 'ok'; continue; }
      x.state = 'run'; paintFiles();
      try { x.takes = await (skip && st.pin !== 'worker' ? EN.browser : eng()).analyze(x, function (p, m) { prog((i + p / 100) / n * 52, tag + m); }, skip); }
      catch (e) {
        if (e.code === 'CODEC' && st.ready && eng().name === 'browser') { st.pin = 'worker'; paintEngine(); i--; continue; }     // 브라우저가 못 여는 원본은 워커로 넘긴다
        x.state = 'err'; throw n > 1 ? Object.assign(new Error(x.name + ': ' + errText(e)), { code: e.code }) : e;
      }
      halt(); unghost(x); x.by = by; x.fi = i; x.count = x.takes.filter(function (t) { return t.pick; }).length; x.state = 'ok'; paintFiles();
      if (!skip) await autoLook(x);
    }
  }
  /* 받아쓰기는 말이 없는 영상에서 '시청해 주셔서 감사합니다' 같은 말을 지어낸다 → 쓰지 않는다 */
  var GHOST = /^((시청|구독|봐|들어)\S*\s*)*(감사합니다|고맙습니다)$|다음\s*(영상|시간)에\s*(서\s*)?(만나|봬|뵙)|구독과\s*좋아요|(자막|번역)\s*(제공|제작|by)|^(MBC|KBS|SBS|YTN)\s*뉴스/;
  function unghost(x) {
    var talk = x.takes.filter(function (t) { return t.pick; }), sec = sum(talk);
    x.takes.forEach(function (t) { if (GHOST.test(String(t.text || '').replace(/[.!?,~]/g, '').trim()) && (talk.length <= 3 || sec < (x.duration || 0) * 0.25)) { t.pick = false; t.kind = 'quiet'; t.reason = '영상에 없는 말로 보여 뺐습니다'; } });
  }
  /* 영상 여러 개인데 쓸 말이 거의 없으면 대본 방식이 맞다 */
  function quiet() {
    if (st.mode !== 'auto' || st.files.length < 3 || !root.SD_SCRIPT) return false;
    var say = 0, all = 0, few = 0; st.files.forEach(function (x) { var s = sum(x.takes.filter(function (t) { return t.pick; })); say += s; all += x.duration || 0; if (s < Math.min(3, (x.duration || 0) * 0.3)) few++; });
    return few >= st.files.length * 0.6 && say < all * 0.35;
  }
  function toScript() {
    var fs = st.files.map(function (x) { return x.f; }); setMode('script'); $('viewAd').scrollIntoView({ behavior: 'smooth', block: 'start' });
    root.SD_SCRIPT.add(fs); if (root.SD_UI) root.SD_UI.toast('말이 거의 없는 영상이라 "영상 + 대본" 방식으로 옮겼습니다. 대본을 적어 주세요.', 'ok');
  }
  function mine(t, x) { return Object.assign({}, t, { file: x, fi: x.fi, cues: t.cues.map(function (c) { return Object.assign({}, c); }) }); }
  function copy(l) { return mine(l, l.file); }

  function build() {
    st.pool = []; st.projs = []; st.pi = 0; st.cur = null; st.mute = false; st.flat = st.mode === 'edit' && st.plain;
    st.files.forEach(function (x) { x.takes.forEach(function (t) { st.pool.push(mine(t, x)); }); });
    var spoken = st.pool.some(function (l) { return l.pick; }), nm = st.files[0].name.replace(/\.[^.]+$/, '');
    if (st.flat) {
      st.pool = st.files.map(function (x) { return { id: 0, file: x, fi: x.fi, s: 0, e: x.duration, parts: [[0, x.duration]], dur: x.duration, text: x.name, cues: [], pick: true, kind: 'whole' }; });
      st.projs = [{ name: nm, title: '', lines: st.pool.map(copy) }]; return;
    }
    if (!spoken) {                                   // 말이 없는 제품 영상 → 장면을 고르게 뽑고 음악 위주로
      st.mute = true; st.pool = [];
      var want = st.mode === 'shorts' ? st.len.shorts * 3 : st.mode === 'auto' && st.len.auto ? Math.min(20, st.len.auto) : 20;
      st.files.forEach(function (x) { B.scenes(x.duration, want / st.files.length).forEach(function (t) { st.pool.push(mine(t, x)); }); });
      if (!st.pool.length) throw new Error('영상이 너무 짧습니다.');
      st.projs = st.mode !== 'shorts' ? [{ name: nm, title: '', lines: st.pool.map(copy) }] : [0, 1, 2].map(function (k) { return { name: nm + ' ' + (k + 1), title: '', lines: st.pool.filter(function (_, i) { return i % 3 === k; }).map(copy) }; }).filter(function (p) { return p.lines.length; });
      return;
    }
    var good = st.pool.filter(function (l) { return l.pick; });
    if (st.mode === 'shorts') {
      st.projs = B.pickShorts(good, 3, { ideal: st.len.shorts, min: st.len.shorts * 0.55, max: Math.min(59, st.len.shorts * 1.45) }).map(function (s, i) {
        var ls = s.lines.map(copy); return { name: (B.titles(ls, 1)[0] || B.titles(ls, 1, true)[0] || nm + ' ' + (i + 1)).replace(/\n/g, ' '), title: '', lines: ls };
      });
      if (!st.projs.length && st.files.some(function (x) { return x.by === 'browser' && x.upto; })) throw new Error('오늘 남은 무료 받아쓰기로는 영상 앞부분만 읽을 수 있어서 숏폼을 만들지 못했습니다. 내일 다시 하거나 "PC 워커" 방식을 써 주세요.');
      if (!st.projs.length) throw new Error('숏폼으로 나눌 만큼 이어지는 말이 없습니다. 말이 더 있는 영상을 넣어 주세요.');
      if (st.projs.length < 3) say('adErr', '말이 짧아서 ' + st.projs.length + '개만 나왔습니다.');
    } else if (st.mode === 'edit') {
      var ls = st.ranges ? st.files.reduce(function (a, x) {
        var kept = B.byRanges(x.takes, st.ranges.list), ids = {}; kept.forEach(function (t) { ids[t.id] = 1; });
        if (!st.ranges.exact) { var few = kept.filter(function (t) { return t.kind !== 'talk' && t.kind !== 'quiet' && !(t.kind === 'alt' && ids[t.same]); }); if (sum(few) >= sum(kept) * 0.5) kept = few; }   // 같은 말이 구간 안에 두 번이면 하나만, 절반 넘게 빠지면 고른 대로 다 쓴다
        return a.concat(kept.map(function (t) { return mine(t, x); }));
      }, []) : st.pool.filter(function (l) { return l.kind !== 'quiet'; }).map(copy);
      if (!ls.length) throw new Error('고른 구간에서 말소리를 찾지 못했습니다. 구간을 조금 넓혀 주세요.');
      st.projs = [{ name: (st.ranges && st.ranges.title) || nm, title: (st.ranges && st.ranges.title) || '', lines: ls }];
    } else st.projs = [{ name: nm, title: '', lines: B.fitLength(good, st.len.auto).map(copy) }];
    st.projs.forEach(function (p) { B.dress(p.lines); });
  }

  async function go() {
    if (st.busy || !st.files.length || !st.ok) return;
    if (root.SD_JOIN && !(await root.SD_JOIN.need())) { say('adErr', '가입하면 바로 만들 수 있습니다.'); return; }
    if (st.busy || !st.files.length) return;
    begin('go'); clearOuts(); $('adStudio').classList.add('hidden'); prog(1, '시작하는 중…');
    try {
      await analyzeAll(); if (quiet()) { finish(null); toScript(); return; }
      build(); halt();
      var cut = st.files.filter(function (x) { return x.by === 'browser' && x.upto; })[0];
      if (cut) say('adErr', '오늘 남은 무료 받아쓰기로는 앞부분 ' + Math.floor(cut.upto / 60) + '분 ' + Math.round(cut.upto % 60) + '초까지만 쓸 수 있어서, 그 안에서 만들었습니다. 전체를 쓰려면 "PC 워커" 방식을 골라 주세요.');
      var u = $('adTitle0').value.trim(); if (u && st.mode !== 'shorts' && !st.projs[0].title) st.projs[0].title = u;
      st.files.forEach(function (x) { x.look = !!st.look; });
      if (!st.flat) await EN.aim([].concat.apply([], st.projs.map(function (p) { return p.lines; })), eng(), function (r) { prog(52 + 13 * r, '얼굴을 찾아 화면을 맞추는 중…'); }, function () { return st.stop; });
      halt(); openStudio();
      for (var i = 0; i < st.projs.length; i++) await renderOne(i, 65 + 35 * i / st.projs.length, 35 / st.projs.length);
      finish(null); $('adOuts').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { finish(e); }
  }
  async function renderOne(i, from, span) {
    var p = st.projs[i], many = st.projs.length > 1 ? (i + 1) + '번째 영상 · ' : '';
    var spec = await makeSpec(p); halt();
    var old = p.out && p.out.url;
    p.out = await eng().render(spec, function (r, m) { prog(from + span * r / 100, many + m); }); if (/^blob:/.test(old || '')) URL.revokeObjectURL(old); paintOuts();
  }
  async function again(all) {
    if (st.busy || !st.projs.length) return;
    begin('again');
    try {
      for (var i = 0; i < st.projs.length; i++) {
        if (!all && i !== st.pi) continue;
        if (!st.flat) await EN.aim(st.projs[i].lines, eng(), null, function () { return st.stop; });
        await renderOne(i, all ? 100 * i / st.projs.length : 0, all ? 100 / st.projs.length : 100);
      }
      finish(null); $('adOuts').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { finish(e, 'adErr2'); }
  }
  function styleNow(p) { return st.style || (lines(p.title).length ? 'title' : 'hook'); }
  function bgmNow() { return st.bgm !== null ? st.bgm : st.flat ? '' : 'tension'; }
  async function makeSpec(p) {
    var b = bgmNow(), plain = st.flat;
    var ls = p.lines.filter(function (l) { return l.dur > 0.1; }); if (!ls.length) throw new Error('쓸 대사를 하나 이상 골라 주세요.');
    return { name: '광고_' + (lines(p.title).join('_') || p.name), style: styleNow(p), look: !!st.look && !plain, sfx: st.sfx && !plain, plain: plain, mute: !!st.mute, title: await titleCanvas(p),
      bgm: b ? 'assets/audio/bgm-' + b + '.m4a' : '', ending: { line1: $('adEnd1').value.trim(), line2: $('adEnd2').value.trim(), file: st.endFile },
      clips: ls.map(function (l) { return { x: l.file, parts: l.parts, cues: l.cues }; }) };
  }

  /* 로그로 찍은 원본은 검은색이 회색으로 떠 있다 → 그때만 광고 색감을 자동으로 켠다 */
  async function autoLook(x) {
    if (st.look !== null) return;
    try {
      if (eng().name === 'browser') { if (x.grade) { st.look = true; $('adLook').checked = true; } return; }
      var t = (x.takes.filter(function (a) { return a.pick; })[0] || { s: Math.min(1, (x.duration || 2) / 2) }).s, bm = await root.createImageBitmap(await EN.worker.frame(x, t, 200));
      st.look = !!EN.gradeOf(bm);
    } catch (e) { return; }
    $('adLook').checked = st.look;
  }

  /* ---------------- 완성본 ---------------- */
  function clearOuts() { st.projs.forEach(function (p) { if (p.out && /^blob:/.test(p.out.url)) URL.revokeObjectURL(p.out.url); p.out = null; }); $('adOuts').textContent = ''; $('adOuts').classList.add('hidden'); }
  function paintOuts() {
    var box = $('adOuts'), done = st.projs.filter(function (p) { return p.out; }); box.textContent = ''; box.classList.toggle('hidden', !done.length); if (!done.length) return;
    box.appendChild(mk('h2', '', done.length > 1 ? '숏폼 ' + done.length + '개가 나왔습니다' : '영상이 완성됐습니다'));
    if (done.length > 1) box.appendChild(btn('btn btn-primary ad-saveall', done.length + '개 모두 저장하기', async function () {
      for (var i = 0; i < done.length; i++) { var a = mk('a'); a.href = done[i].out.down; a.download = (i + 1) + '_' + done[i].out.file; doc.body.appendChild(a); a.click(); a.remove(); await new Promise(function (r) { root.setTimeout(r, 900); }); }
    }));
    var row = mk('div', 'ad-outrow' + (st.projs.length > 1 ? ' many' : '')); box.appendChild(row);
    st.projs.forEach(function (p, i) {
      if (!p.out) return;
      var o = p.out, c = mk('div', 'ad-out'), v = mk('video'), t = mk('div', 'ad-outtxt'); v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.src = o.url;
      c.appendChild(v); c.appendChild(t);
      if (st.projs.length > 1) t.appendChild(mk('h3', '', (i + 1) + '. ' + p.name));
      t.appendChild(mk('p', '', [o.duration.toFixed(1) + '초', '1080×1920', Math.max(1, Math.round(o.size / 1048576)) + 'MB', '컷 ' + o.pieces + '개', Math.round(o.seconds) + '초 만에 완성'].join(' · ')));
      if (o.path) t.appendChild(mk('p', 'ad-path', '저장된 곳: ' + o.path));
      var a = mk('a', 'btn btn-primary', '영상 저장하기'), row2 = mk('div', 'ad-outbtn'); a.href = o.down; a.download = o.file; row2.appendChild(a);
      row2.appendChild(btn('btn btn-ghost', '다듬기', function () { pickProj(i); $('adStudio').scrollIntoView({ behavior: 'smooth', block: 'start' }); })); t.appendChild(row2); row.appendChild(c);
    });
  }

  /* ---------------- 다듬기: 대사 ---------------- */
  function openStudio() { $('adStudio').classList.remove('hidden'); pickProj(0); }
  function pickProj(i) {
    st.pi = i; st.cur = null; var p = proj(), tb = $('adTabs'); tb.textContent = ''; tb.classList.toggle('hidden', st.projs.length < 2);
    st.projs.forEach(function (q, k) { var b = btn(k === i ? 'on' : '', (k + 1) + '. ' + q.name, function () { pickProj(k); }); b.setAttribute('aria-pressed', k === i); tb.appendChild(b); });
    $('adTitle').value = p.title; paintIdeas(); paintStyle(); paintBgm(); paintLines();
    var l = p.lines[0]; if (l) select(l, l.cues[0]); else preview();
  }
  function paintIdeas() {
    var box = $('adIdeas'), p = proj(), t = p ? B.titles(p.lines, 3) : []; box.textContent = '';
    t.forEach(function (s) { box.appendChild(btn('', s.replace(/\n/g, ' '), function () { $('adTitle').value = s; $('adTitle').dispatchEvent(new Event('input')); })); });
    box.previousElementSibling.classList.toggle('hidden', !t.length);
  }
  function move(l, d) { var p = proj().lines, i = p.indexOf(l), o = p[i + d]; if (!o) return; p[i + d] = l; p[i] = o; paintLines(); }
  function same(a, b) { return a.file === b.file && a.id === b.id; }
  function drop(l) { var p = proj(); p.lines = p.lines.filter(function (x) { return x !== l; }); if (st.cur && st.cur.line === l) { st.cur = null; preview(); } paintLines(); }
  function put(l) {
    var p = proj(), n = copy(l), i = 0; while (i < p.lines.length && (p.lines[i].fi < n.fi || (p.lines[i].fi === n.fi && p.lines[i].s < n.s))) i++;
    var near = p.lines[Math.max(0, i - 1)] || p.lines[0];
    if (near && near.file === n.file && near.cues[0] && near.cues[0].f) n.cues.forEach(function (c) { c.f = near.cues[0].f.slice(); });
    p.lines.splice(i, 0, n); paintLines(); select(n, n.cues[0]);
  }
  function cueRow(l, c) {
    var r = mk('div', 'ad-cue' + (st.cur && st.cur.cue === c ? ' cur' : '')), inp = mk('input', 'st-' + c.st), s = mk('select');
    inp.value = c.t; inp.maxLength = 40; inp.setAttribute('aria-label', '자막'); if (st.mute) inp.placeholder = '이 장면에 넣을 글 (선택)';
    inp.addEventListener('input', function () { c.t = inp.value; c.user = true; paintCaption(); });
    inp.addEventListener('focus', function () { select(l, c); });
    s.setAttribute('aria-label', '자막 모양');
    Object.keys(ST).forEach(function (k) { var o = mk('option', '', ST[k]); o.value = k; o.selected = k === c.st; s.appendChild(o); });
    s.addEventListener('change', function () { c.st = s.value; c.user = true; inp.className = 'st-' + c.st; select(l, c); });
    r.appendChild(inp); r.appendChild(s); c.row = r; return r;
  }
  function lineRow(l, i, n) {
    var on = i != null, r = mk('div', 'ad-line' + (on ? ' on' : '')), h = mk('div', 'ad-line-h'), lab = mk('label'), ck = mk('input');
    ck.type = 'checkbox'; ck.checked = on; ck.addEventListener('change', function () { on ? drop(l) : put(l); });
    lab.appendChild(ck); lab.appendChild(mk('span', '', on ? (i + 1) + '번째 · ' + l.dur.toFixed(1) + '초' : l.text || mmss(l.s) + ' 장면')); h.appendChild(lab);
    if (!st.mute && l.kind !== 'whole') { var play = btn('ad-play', '▶ ' + mmss(l.s), function () { listen(l, play); }); play.setAttribute('aria-label', '대사 들어보기'); h.appendChild(play); }
    if (on) [['↑', -1, '앞으로', i === 0], ['↓', 1, '뒤로', i === n - 1]].forEach(function (m) { var b = btn('ad-mv', m[0], function () { move(l, m[1]); }); b.disabled = m[3]; b.setAttribute('aria-label', m[2] + ' 옮기기'); h.appendChild(b); });
    r.appendChild(h);
    if (on) l.cues.forEach(function (c) { r.appendChild(cueRow(l, c)); }); else if (l.reason) r.appendChild(mk('em', '', l.reason));
    return r;
  }
  function paintLines() {
    var p = proj(), box = $('adLines'), was = box.querySelector('details'), open = was && was.open; box.textContent = ''; if (!p) { paintBtns(); return; }
    p.lines.forEach(function (l, i) { box.appendChild(lineRow(l, i, p.lines.length)); });
    var rest = st.pool.filter(function (l) { return !p.lines.some(function (q) { return same(q, l); }); });
    if (rest.length) {
      var d = mk('details'); d.open = !!open; d.appendChild(mk('summary', '', '쓰지 않은 ' + (st.mute ? '장면 ' : '대사 ') + rest.length + '개 보기'));
      var fill = function () { if (d.open && d.children.length === 1) rest.slice(0, 400).forEach(function (l) { d.appendChild(lineRow(l)); }); }; d.addEventListener('toggle', fill); fill(); box.appendChild(d);
    }
    var sec = sum(p.lines) + (hasEnd() ? 3 : 0);
    $('adSum').textContent = p.lines.length ? (st.mute ? '장면 ' : '대사 ') + p.lines.length + '개 · 약 ' + Math.round(sec) + '초' + (sec > 60 ? ' (60초가 넘으면 쇼츠로 안 올라가는 곳이 있어요)' : '') : '';
    paintBtns();
  }
  var voice = null, vb = null;
  function stopVoice() { if (voice) voice.pause(); if (vb) vb.classList.remove('on'); voice = vb = null; }
  async function listen(l, b) {
    var ag = vb === b; stopVoice(); if (ag) return; vb = b; b.classList.add('on');
    try { var u = await eng().voice(l); if (vb !== b) return; if (!u) throw 0; voice = new Audio(u); voice.onended = stopVoice; await voice.play(); } catch (e) { if (vb === b) stopVoice(); }
  }

  /* ---------------- 다듬기: 미리보기 ---------------- */
  function select(l, c) {
    if (st.cur && st.cur.cue && st.cur.cue.row) st.cur.cue.row.classList.remove('cur');
    st.cur = { line: l, cue: c }; if (c && c.row) c.row.classList.add('cur'); preview();
  }
  function foc() { var c = st.cur && st.cur.cue; if (st.flat) return [0.5, 0.4, st.cur && (st.cur.line.file.asp || 0.5625) < 0.62 ? 1 : 0]; return (c && c.f) || [0.5, 0.45, 1.05]; }
  var urls = [];
  async function preview() {
    var img = $('adImg'), bg = $('adBg'), c = st.cur, box = $('adPhone'), my = ++st.shot; box.classList.toggle('empty', !c); paintCaption(); paintTitle(); paintZoom();
    if (!c) return;
    box.classList.add('load');
    try {
      var u = URL.createObjectURL(await eng().frame(c.line.file, c.cue ? (c.cue.s + c.cue.e) / 2 : c.line.s + 0.1, 720, !!st.look)); urls.push(u); if (my !== st.shot) return;
      img.src = u; bg.src = u; await img.decode(); if (my !== st.shot) return; box.classList.remove('noimg'); c.line.file.asp = img.naturalWidth / img.naturalHeight; frameBox();
      img.style.filter = eng().name === 'browser' && st.look && !st.flat && c.line.file.grade || '';
      while (urls.length > 6) URL.revokeObjectURL(urls.shift());
    } catch (e) { if (my === st.shot) box.classList.add('noimg'); }
    if (my === st.shot) box.classList.remove('load');
  }
  function frameBox() {
    var img = $('adImg'), c = st.cur; if (!c || !img.naturalWidth) return;
    var asp = img.naturalWidth / img.naturalHeight, f = foc(), k = EN.ZOOM[c.cue ? c.cue.st : 'w'][0], fit = !f[2]; $('adPhone').classList.toggle('fit', fit); $('adCap').style.top = EN.capY(c.cue ? c.cue.st : 'w', f, asp) * 100 + '%';
    if (st.flat) k = 1;
    if (fit) { var m = Math.min(1, asp / 0.5625) * Math.min(1.22, k), h0 = m / asp * 0.5625; img.style.width = m * 100 + '%'; img.style.height = h0 * 100 + '%'; img.style.left = (1 - m) * 50 + '%'; img.style.top = (1 - h0) * 50 + '%'; st.win = null; return; }
    var w = EN.win(Math.max(1, f[2] * k), f[0], f[1], asp);
    img.style.width = 100 / w[2] + '%'; img.style.height = 100 / w[3] + '%'; img.style.left = -w[0] / w[2] * 100 + '%'; img.style.top = -w[1] / w[3] * 100 + '%'; st.win = w;
  }
  function paintZoom() { var f = foc(); $('adZoom').value = f[2] || 1; $('adZoom').disabled = !f[2]; $('adFit').checked = !f[2]; $('adZoomBox').classList.toggle('hidden', !st.cur || st.flat); }
  function setFocus(fn, all) { var c = st.cur; if (!c || !c.cue) return; (all ? proj().lines : [c.line]).forEach(function (l) { l.cues.forEach(function (q) { q.f = fn((q.f || [0.5, 0.45, 1.05]).slice(), q); }); }); paintZoom(); frameBox(); }
  function paintCaption() {
    var n = $('adCap'), c = st.cur && st.cur.cue, p = proj(); n.textContent = c ? c.t : ''; n.className = 'ad-cap c-' + (c ? c.st : 'w') + (p && styleNow(p) === 'hook' ? ' heavy' : '');
    $('adPhone').classList.toggle('dark', !!c && /r/i.test(c.st)); if (c) { void n.offsetWidth; n.classList.add('pop'); }
  }
  function lines(t) { return String(t || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 4); }
  function paintTitle() { var t = $('adTtl'), p = proj(), L = p ? lines(p.title) : []; t.textContent = L.join('\n'); t.style.display = p && L.length && styleNow(p) === 'title' ? '' : 'none'; }
  /* 제목 상자: 광고처럼 위에서 13% 자리에 검은 상자 + 흰 글씨 */
  async function titleCanvas(p) {
    var L = lines(p.title); if (styleNow(p) !== 'title' || !L.length) return null;
    var c = mk('canvas'), size = 68; c.width = 1080; c.height = 1920; var g = c.getContext('2d');
    try { await doc.fonts.load('700 68px Pretendard', L.join('')); } catch (e) {}
    function wid() { g.font = '700 ' + size + 'px Pretendard, sans-serif'; return Math.max.apply(null, L.map(function (t) { return g.measureText(t).width; })); }
    while (wid() > 900 && size > 30) size -= 2;
    var w = wid() + 72, lh = size * 1.26, h = lh * L.length + 34;
    g.fillStyle = '#000'; g.fillRect((1080 - w) / 2, 252, w, h); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    L.forEach(function (t, i) { g.fillText(t, 540, 252 + 17 + lh * (i + 0.53)); }); return c;
  }
  function hasEnd() { return !!(st.endFile || $('adEnd1').value.trim() || $('adEnd2').value.trim()); }

  /* ---------------- 단추 상태 ---------------- */
  function paintBtns() {
    var g = $('adGo'), n = st.files.length; g.disabled = !n || !!st.busy || !st.ok; g.classList.toggle('hidden', !n || st.busy === 'go');
    g.textContent = st.projs.length ? '처음부터 다시 만들기' : st.mode === 'shorts' ? '숏폼 3개 만들기' : '영상 만들기'; g.classList.toggle('btn-primary', !st.projs.length); g.classList.toggle('btn-outline', !!st.projs.length);
    var r = $('adRun'); r.disabled = !!st.busy || !st.ok || !proj() || !proj().lines.length; r.textContent = st.busy ? '만드는 중…' : st.projs.length > 1 ? '이 영상만 다시 만들기' : '바꾼 대로 다시 만들기';
    $('adRunAll').classList.toggle('hidden', st.projs.length < 2); $('adRunAll').disabled = !!st.busy || !st.ok;
    $('adFile').disabled = !!st.busy; $('adDrop').classList.toggle('off', !!st.busy);
  }
  function group(box, cb) { box.addEventListener('click', function (e) { var b = e.target.closest('button[data-v]'); if (b && !b.disabled) cb(b.getAttribute('data-v')); }); }
  function mark(box, v) { box.querySelectorAll('button[data-v]').forEach(function (b) { var on = b.getAttribute('data-v') === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
  function paintStyle() { var p = proj(); if (p) { mark($('adStyle'), styleNow(p)); $('adStyleBox').classList.toggle('hidden', st.flat); $('adLookBox').classList.toggle('hidden', st.flat); } }
  function paintBgm() { mark($('adBgm'), bgmNow()); }

  /* 편집 스튜디오에서 고른 구간을 그대로 받아 온다 */
  function fromEditor() {
    var E = root.SD_EDITOR, s = E && E.state; if (!s || !s.file) { if (root.SD_UI) root.SD_UI.toast('편집 스튜디오에 먼저 영상을 넣어 주세요.', 'error'); return; }
    if (st.busy) { if (root.SD_UI) root.SD_UI.toast('지금 만드는 영상이 끝난 뒤에 눌러 주세요.', 'error'); return; }
    var W = K().state, key = K()._fileKey(s.file), list = [], exact = false;
    if (W.takes && W.takesKey === key) { exact = true; W.takes.forEach(function (t) { if (t.on) list.push({ s: t.s, e: t.e }); }); }
    if (!list.length) { exact = false; list = E.pieces().map(function (p) { return { s: p.s, e: p.e }; }); }
    var old = st.files.filter(function (x) { return x.key === key; })[0];
    st.files = [old || { f: s.file, key: key, name: s.file.name, state: 'new' }]; st.ranges = { list: list, title: String(s.title || '').trim(), exact: exact }; st.plain = false; $('adPlain').checked = false;
    doc.querySelector('[data-tab-btn="ad"]').click(); setMode('edit');
    say('adFileMsg', '편집 스튜디오에서 고른 구간 ' + list.length + '곳을 그대로 가져왔습니다.'); paintFiles();
    ping().then(function () { if (st.ok) go(); });
  }

  function init() {
    if (!$('viewAd')) return;
    BGMS.forEach(function (b) { var n = mk('button', '', b[1]); n.type = 'button'; n.setAttribute('data-v', b[0]); $('adBgm').appendChild(n); });
    $('adUseW').addEventListener('click', async function () {
      if (st.busy) return; this.classList.add('hidden'); st.pin = 'worker'; paintEngine(); await ping(); if (!st.ready) await ping();
      if (st.ready && st.pin === 'worker' && st.files.length) go(); else this.classList.remove('hidden');
    });
    group($('adMode'), setMode); group($('adEngine'), function (v) { if (st.busy) return; st.pin = v; paintEngine(); if (v === 'worker') ping(); });
    $('adFile').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
    var dz = $('adDrop');
    ['dragover', 'dragenter'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); if (!st.busy) dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
    $('adPlain').addEventListener('change', function () { st.plain = this.checked; });
    $('adToEdit').addEventListener('click', function () { doc.querySelector('[data-tab-btn="edit"]').click(); root.scrollTo(0, 0); });
    $('adGo').addEventListener('click', go);
    $('adCancel').addEventListener('click', function () { st.stop = true; $('adMsg').textContent = '멈추는 중…'; eng().cancel(); });
    group($('adStyle'), function (v) { st.style = v; paintStyle(); paintCaption(); paintTitle(); if (v === 'title' && !$('adTitle').value.trim()) $('adTitle').focus(); });
    group($('adBgm'), function (v) { st.bgm = v; paintBgm(); });
    $('adTitle').addEventListener('input', function () { var p = proj(); if (!p) return; p.title = this.value; if (lines(p.title).length && st.style === 'hook') st.style = ''; paintStyle(); paintCaption(); paintTitle(); });
    $('adLook').addEventListener('change', function () { st.look = this.checked; preview(); });
    $('adSfx').addEventListener('change', function () { st.sfx = this.checked; });
    $('adZoom').addEventListener('input', function () { var v = Number(this.value); setFocus(function (f) { f[2] = v; return f; }); });
    $('adFit').addEventListener('change', function () { var on = this.checked; setFocus(function (f) { f[2] = on ? 0 : 1.05; return f; }); });
    $('adAllZoom').addEventListener('click', function () { var f = foc(); setFocus(function (g) { return [g[0], g[1], f[2]]; }, true); if (root.SD_UI) root.SD_UI.toast('모든 장면을 같은 크기로 맞췄습니다.', 'ok'); });
    $('adPhone').addEventListener('click', function (e) {
      if (!st.cur || !st.win || st.flat) return; var r = this.getBoundingClientRect(), x = st.win[0] + (e.clientX - r.left) / r.width * st.win[2], y = st.win[1] + (e.clientY - r.top) / r.height * st.win[3];
      setFocus(function (f) { return [x, y, f[2] || 1.05]; });
    });
    ['adEnd1', 'adEnd2'].forEach(function (i) { $(i).addEventListener('input', paintLines); });
    $('adEndFile').addEventListener('change', function () { st.endFile = this.files[0] || null; $('adEndName').textContent = st.endFile ? st.endFile.name : ''; $('adEndX').classList.toggle('hidden', !st.endFile); paintLines(); });
    $('adEndX').addEventListener('click', function () { st.endFile = null; $('adEndFile').value = ''; $('adEndName').textContent = ''; this.classList.add('hidden'); paintLines(); });
    $('adRun').addEventListener('click', function () { again(false); }); $('adRunAll').addEventListener('click', function () { again(true); });
    var ee = $('edToAd'); if (ee) ee.addEventListener('click', fromEditor);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) loop(); });
    root.addEventListener('beforeunload', function (e) { if (st.busy) { e.preventDefault(); e.returnValue = ''; } });
    setMode('auto'); setMode('script'); paintFiles(); paintEngine(); loop();
  }
  root.SD_AD = { onShow: loop, state: st, addFiles: addFiles, setMode: setMode, fromEditor: fromEditor, go: go };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})(window);
