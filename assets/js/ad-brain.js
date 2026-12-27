/* =====================================================================
   쇼츠닥터 v8 · 광고 두뇌 (규칙만 사용 · AI 요금 없음)
   ---------------------------------------------------------------------
   받아쓴 말 → 쓸 대사 고르기 → 짧은 자막·색 → 길이 맞추기 → 숏폼 여러 개로 나누기
   PC 워커 방식과 브라우저 방식이 이 파일을 함께 쓴다.
   analyze() 는 worker/takes.py 를 그대로 옮긴 것이라 두 결과가 같아야 한다.
   ===================================================================== */
(function (root, factory) {
  var b = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = b; else root.SD_BRAIN = b;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  /* ---------------- 자막 색 ---------------- */
  // 아픈 말 뒤에 부정이 붙으면 좋은 말이 된다: "떡지지 않아요", "걱정 없이"
  var PAIN = '떡\\s*(?:져|지|진|질)|끈적|귀찮|망가|망하|망했|망치|불편|뭉치|굳는|굳어|무너|처지|축축|짜증|가라앉|실패|손상|따가|따갑|비싸|비싼|힘들|힘든|아프|아픈|아파|스트레스|고민|걱정|답답|지저분|더럽|더러|냄새|손해|후회|위험|지루|실수|포기|부족|번거|무겁|무거|어렵|어려|느리|느려|복잡|늙|칙칙|푸석|갈라지|막막|지치|지쳐|괴로|불안|찝찝|거슬|헷갈|까먹|새는|고장';
  var NEG = '[가-힣]{0,3}(?:\\s*(?:게|건|거|것|일|느낌|걱정))?\\s*(?:않|안\\s|없|아니|사라|줄어|줄여|덜\\s|해결|끝)';
  var GOODNEG = new RegExp('(?:' + PAIN + '|느낌|부담|자극)' + NEG + '|(?:' + PAIN + ').{0,12}(?:사라지|사라져|사라집|없어지|없어져|날아가|줄어)|안\\s*(?:씻|묻|떡|뭉|굳|아프|아파|힘들|비싸|무거|번거|지치)');
  var BADNEG = /(편하|편리|쉽|예쁘|예쁜|좋|맛있|깔끔|튼튼|선명)지\s*(가\s*)?(않|못)|안\s*(좋|예쁘|예뻐|편하|편해)|별로|효과\s*(가\s*)?없/;
  var GOOD = /볼륨|살아나|빵빵|에어리|부피감|힘이\s*(생|나|있)|쉽|쉬워|쉬운|간편|간단|편해|편하|편리|가볍|가벼|빠르|빨라|빠른|저렴|무료|공짜|할인|특가|추천|해결|완벽|최고|예쁘|예뻐|예쁜|맛있|성공|효과|대박|가능|깔끔|촉촉|부드럽|부드러|선명|튼튼|아끼|아낄|절약|절반|신기|만족|기적|비결|꿀팁|주목|끝이에요|끝입니다|끝나요|한\s*번에|한\s*번만|돈\s*벌|벌었|늘었|올랐|두\s*배/;
  var NUM = /\d[\d,.]*\s*(%|퍼센트|원|만|천|억|배|초|분|시간|kg|킬로|명|개월)/;
  var BAD = new RegExp(PAIN + '|씻어야|감아야|안\\s*(?:돼|되|나|없어)|못\\s*(?:하|해|써|쓰|했)|어떡|왜\\s*이렇|큰일');

  function styleOf(t) {
    t = String(t || '');
    if (/\?$/.test(t) && BAD.test(t)) return 'r';
    if (BADNEG.test(t)) return 'r';
    if (GOODNEG.test(t)) return 'y';
    if (BAD.test(t)) return GOOD.test(t) && t.search(GOOD) > t.search(BAD) ? 'y' : 'r';
    return GOOD.test(t) || NUM.test(t) ? 'y' : 'w';
  }

  function round(x, n) { var k = Math.pow(10, n); return Math.round(x * k) / k; }
  function norm(t) { return String(t || '').replace(/[^0-9A-Za-z가-힣]+/g, ''); }

  /* 단어 [[s,e,글자]] → 읽기 쉬운 짧은 자막 (worker/admode.py make_cues 와 같은 계산 + 이음말 앞에서 끊기) */
  function makeCues(words, max) {
    max = max || 14;
    var said = words.filter(function (w) { return !/^(음+|으음|어+|엄)[.,…~]*$/.test(w[2]); });      // '음', '어' 는 자막에서 뺀다
    if (said.length) words = said;
    var n = words.length, best = [[0, 0]], i, j;
    for (j = 1; j <= n; j++) {
      best[j] = [1e9, 0];
      var w = words[j - 1], gap = j < n ? words[j][0] - w[1] : 9, join = 0;
      if (j < n) {
        join = 5 - 14 * Math.min(0.5, Math.max(0, gap));
        if (/[.?!]$/.test(w[2])) join -= 9;
        else if (/^(한|두|세|네|몇|열|백|천|만|한두|두세)$/.test(w[2])) join += 6;      // '한 번', '두 개' 는 떼지 않는다
        else if (/((쓰|하|있|없|되|가|오|보|먹|사|주|드|지|르|나|키|리|내|라)는|같은|그런|이런|저런|어떤|모든|다른)$/.test(w[2])) join += 3;   // '쓰는 사람' 처럼 뒤를 꾸미는 말
        else if (/(요|죠|들|면|고|서|데|도|게|은|는|럼)[,]?$/.test(w[2])) join -= 3;
        else if (/(이|한|할|을|를|의|인|많이|좀|더|안|못|잘)$/.test(w[2])) join += 2;
        if (/^(결국|근데|그런데|그래서|그리고|하지만|그러면|그럼|왜냐하면|특히|아니면|그러니까)/.test(words[j][2])) join -= 7;
        if (/^(결국|근데|그런데|그래서|그리고|하지만|그러면|그럼|왜냐하면|특히|아니면|그러니까)$/.test(w[2])) join += 5;
        if (/^(줄|거|건|것|게|수|때|필요|정도|만큼|뿐|적|중|곳|동안|만한)(은|는|이|가|를|을|도|만|에|의|라|라서|라고|거든요|예요|에요|죠|야|데|인데|지|요|까지|부터|없이)*[.,?!]?$/.test(words[j][2]) && !/(요|죠|다|[.?!])$/.test(w[2])) join += 6;      // '바를 / 줄도', '할 / 필요' 처럼 앞말에 붙는 말
        if (/^(아니|않|없이|없는|없어|없고)/.test(words[j][2]) && !/[.?!]$/.test(w[2])) join += 7;      // '굳는 게 / 아니라' 처럼 뜻이 뒤집혀 보이지 않게
        if (norm(words[j][2]).length === 1 && gap < 0.3 && !/[.?!]$/.test(w[2])) join += 3;      // 한 글자짜리 말이 다음 줄 맨 앞에 혼자 오지 않게
      }
      for (i = Math.max(0, j - 7); i < j; i++) {
        var ln = j - i - 1, stop = false;
        for (var k = i; k < j; k++) { ln += words[k][2].length; if (k < j - 1 && /[.?!]$/.test(words[k][2])) stop = true; }
        var c = best[i][0] + join + 0.12 * (ln - 10) * (ln - 10) + (ln > max ? 6 * (ln - max) : 0) + (stop ? 12 : 0);
        if (c < best[j][0]) best[j] = [c, i];
      }
    }
    var out = []; j = n;
    while (j > 0) {
      i = best[j][1];
      var t = words.slice(i, j).map(function (x) { return x[2]; }).join(' ').replace(/[.,]+$/, '').trim();
      out.push({ s: round(words[i][0], 3), e: round(words[j - 1][1], 3), t: t, st: styleOf(t) });
      j = i;
    }
    return out.reverse();
  }

  /* ---------------- 소리 크기·무음 (takes.py 와 동일) ---------------- */
  var SR = 16000, HOP = 320;
  function frameDb(a) {
    var n = Math.floor(a.length / HOP), out = new Float64Array(n);
    for (var i = 0; i < n; i++) { var s = 0; for (var k = i * HOP, e = k + HOP; k < e; k++) s += a[k] * a[k]; out[i] = 20 * Math.log10(Math.sqrt(s / HOP) + 1e-6); }
    return out;
  }
  function pct(arr, p) {
    if (!arr.length) return -60;
    var a = Array.prototype.slice.call(arr).sort(function (x, y) { return x - y; }), k = (a.length - 1) * p / 100, f = Math.floor(k);
    return a[f] + (a[Math.min(a.length - 1, f + 1)] - a[f]) * (k - f);
  }
  function silences(db, min) {
    min = min || 0.3;
    if (!db.length) return [];
    var fl = pct(db, 10), ld = pct(db, 95), thr = Math.min(Math.max(fl + 0.35 * (ld - fl), -55), ld - 10), out = [], st = null;
    for (var i = 0; i <= db.length; i++) {
      var q = i < db.length && db[i] < thr;
      if (q && st === null) st = i;
      else if (!q && st !== null) { if ((i - st) * HOP / SR >= min) out.push([st * HOP / SR, i * HOP / SR]); st = null; }
    }
    return out;
  }

  /* ---------------- 비슷한 말 찾기 (파이썬 difflib 과 같은 방식) ---------------- */
  function blocks(a, b) {
    var pos = {}, out = [], q = [[0, a.length, 0, b.length]], i;
    for (i = 0; i < b.length; i++) (pos[b[i]] = pos[b[i]] || []).push(i);
    while (q.length) {
      var r = q.pop(), bi = r[0], bj = r[2], bs = 0, len = {};
      for (i = r[0]; i < r[1]; i++) {
        var nl = {}, ps = pos[a[i]] || [];
        for (var x = 0; x < ps.length; x++) {
          var j = ps[x]; if (j < r[2]) continue; if (j >= r[3]) break;
          var k = nl[j] = (len[j - 1] || 0) + 1;
          if (k > bs) { bi = i - k + 1; bj = j - k + 1; bs = k; }
        }
        len = nl;
      }
      if (bs) {
        out.push([bi, bj, bs]);
        if (r[0] < bi && r[2] < bj) q.push([r[0], bi, r[2], bj]);
        if (bi + bs < r[1] && bj + bs < r[3]) q.push([bi + bs, r[1], bj + bs, r[3]]);
      }
    }
    out.sort(function (p, q) { return p[0] - q[0] || p[1] - q[1]; });
    var m = []; // 이어진 조각은 하나로
    out.forEach(function (t) { var l = m[m.length - 1]; if (l && l[0] + l[2] === t[0] && l[1] + l[2] === t[1]) l[2] += t[2]; else m.push(t.slice()); });
    return m;
  }
  function covered(a, b) {
    if (!a || !b) return 0;
    var least = a.length < 8 ? 4 : 3;
    return blocks(a, b).reduce(function (s, x) { return s + (x[2] >= least ? x[2] : 0); }, 0) / a.length;
  }

  /* ---------------- 쓸 대사 고르기 (takes.py analyze 이식) ---------------- */
  var TALK = /잠시만|잠깐만요|다시\s*(갈게|할게|가겠|하겠|한\s*번\s*갈|찍)|죄송(해요|합니다)|편집\s*(해|부탁)|(한\s*)?번만\s*(더\s*)?(가져|갈게|할게|해\s*볼)|가져오겠|담아\s*주시|(쉬고|하고)\s*(가시|살짝)|대본|이거\s*바로\s*가|바로\s*가도|이대로\s*가도|(가도|봐도|해도|써도)\s*될\s*(것|거)\s*같은데|부탁(해서|해요|드려)|방금\s*(거|꺼|그거)|다시\s*해\s*(볼|보)|원장님|보여\s*줘야|뿌려야겠|해야겠|그것도\s*한\s*번|터는\s*시간|컷\s*(할게|하겠)|(바람|조명|카메라|마이크|화면|소리|각도|초점)\s*(은|는|이|가)?\s*괜찮|(라고|이라고)\s*하면\s*안/;
  var DANG = { '이': 1, '그': 1, '이렇게': 1, '그리고': 1, '근데': 1, '만약에': 1, '그럼': 1, '그러면': 1, '그래서': 1 };
  var NATURAL = /(요|죠|다|까|네|고|서|면|면은|데|도|지만|며|면서|자|야|돼|게|에|가|나|은|는|로)$/;

  function fixWords(sents, sil) {
    var out = [];
    sents.forEach(function (s, si) {
      s.words.forEach(function (w) {
        var a = Number(w.s), b = Number(w.e);
        sil.forEach(function (q) { if (q[1] <= a || q[0] >= b) return; if (b - q[1] >= 0.08) a = Math.max(a, q[1]); else if (q[0] - a >= 0.08) b = Math.min(b, q[0]); });
        out.push({ w: w.w, s: a, e: Math.max(b, a + 0.05), p: w.p == null ? 1 : Number(w.p), seg: si });
      });
    });
    return out;
  }
  function split(words) {
    var out = [], cur = [];
    words.forEach(function (w) {
      if (cur.length) {
        var l = cur[cur.length - 1], g = w.s - l.e, n = cur.reduce(function (a, x) { return a + norm(x.w).length; }, 0);
        var seg = w.seg !== l.seg, mark = /[.?!]$/.test(l.w), end = mark || /(요|죠|다|까)$/.test(norm(l.w));
        if (g > 0.55 || (seg && (g > 0.12 || n >= 34 || end)) || mark) { out.push(cur); cur = []; }
      }
      cur.push(w);
    });
    if (cur.length) out.push(cur);
    return out;
  }
  function stutter(ws) {
    var t = ws.map(function (w) { return norm(w.w); }), n = 0;
    t.forEach(function (x, i) { if (x.length >= 2 && t.slice(Math.max(0, i - 2), i).some(function (y) { return y.length >= 2 && y.slice(0, 2) === x.slice(0, 2); })) n++; });
    return n;
  }
  function cutOff(ws, others) {
    var last = norm(ws[ws.length - 1].w);
    if (last.length < 2 || /(요|죠|다|까)$/.test(last)) return false;
    return others.some(function (o) { return o.some(function (w) { var n = norm(w.w); return n.length > last.length && n.indexOf(last) === 0; }); });
  }

  /* 처음부터 고쳐 말한 줄: '빗질을 좀 해주면은 아 빗질을 좀 여러 번 …' → 고친 뒤부터 쓴다 */
  function afterFix(ws) {
    var t = ws.map(function (w) { return norm(w.w); }), from = 0;
    t.forEach(function (x, i) { if (i > 1 && /^(아|어|아니|아니다)$/.test(x) && t[0].length >= 2 && t[i + 1] === t[0] && t.length - i - 1 >= 3) from = i + 1; });
    return ws.slice(from);
  }
  /* 말하다 만 줄: '그리고 이거는 손에' → 곧 '그리고 이건 손에 묻지가 않아서 …' 로 다시 말한다 */
  function restart(x, y) {
    return x.ws.length >= 2 && x.n.length < 14 && !/(요|죠|다|까|네)$/.test(x.n) && y.s > x.s && y.s - x.e < 25 && y.n.length >= x.n.length + 5 &&
      x.ws.every(function (w, i) { return y.ws[i] && norm(w.w).charAt(0) === norm(y.ws[i].w).charAt(0); });
  }

  function analyze(audio, sents, opt) {
    opt = opt || {};
    var WIN = 150, db = frameDb(audio), sil = silences(db), items = [];
    split(fixWords(sents, sil)).forEach(function (ws) {
      ws = afterFix(ws);
      while (ws.length > 3 && DANG[norm(ws[ws.length - 1].w)]) ws = ws.slice(0, -1);
      var s = ws[0].s, e = ws[ws.length - 1].e, a = Math.floor(s * SR / HOP), seg = db.slice(a, Math.max(a + 1, Math.floor(e * SR / HOP)));
      items.push({ id: items.length, s: s, e: e, text: ws.map(function (w) { return w.w; }).join(' '), ws: ws, n: norm(ws.map(function (w) { return w.w; }).join('')), db: seg.length ? pct(seg, 80) : -60, same: null, pick: false, reason: '' });
    });
    if (!items.length) return [];
    var lens = items.filter(function (x) { return x.n.length >= 6; }), main = pct((lens.length ? lens : items).map(function (x) { return x.db; }), 50), pool = [];
    items.forEach(function (x) {
      if (TALK.test(x.text)) { x.kind = 'talk'; x.reason = '촬영 중 대화'; }
      else if (x.db < main - 9) { x.kind = 'quiet'; x.reason = '멀리서 작게 들리는 말'; }
      else if (x.n.length < 5 || (x.n.length < 8 && !/(요|죠|다|까|네)$/.test(x.n))) { x.kind = 'short'; x.reason = '너무 짧은 말'; }
      else {
        var pause = 0, prob = 0;
        x.ws.forEach(function (w, i) { prob += w.p; if (i) pause += Math.max(0, w.s - x.ws[i - 1].e - 0.25); });
        x.score = Math.min(x.n.length, 40) + 12 * prob / x.ws.length - 7 * pause - 6 * stutter(x.ws);
        if (cutOff(x.ws, items.filter(function (y) { return y !== x && Math.abs(y.s - x.s) < WIN; }).map(function (y) { return y.ws; }))) x.score -= 15;
        if (!NATURAL.test(x.n)) x.score -= 8;
        pool.push(x);
      }
    });
    var redone = [];
    pool = pool.filter(function (x) {
      var nx = items[x.id + 1], y = pool.filter(function (k) { return restart(x, k); })[0];
      // 스태프와 나누는 말에 바로 붙은 짧은 말도 촬영 중 대화다
      if (nx && nx.kind === 'talk' && nx.s - x.e < 0.4 && x.e - x.s < 2.5) { x.kind = 'talk'; x.reason = '촬영 중 대화'; return false; }
      if (y) { x.kind = 'alt'; x.reason = '말하다 다시 한 테이크'; redone.push([x, y]); return false; }
      return true;
    });
    var picked = [];
    pool.slice().sort(function (a, b) { return (b.score + 0.03 * b.s) - (a.score + 0.03 * a.s); }).forEach(function (x) {
      var near = picked.filter(function (p) { return Math.abs(p.s - x.s) < WIN; }), best = [0, null];
      near.forEach(function (p, i) { var c = covered(x.n, p.n); if (!i || c > best[0]) best = [c, p]; });
      var union = near.length ? covered(x.n, near.map(function (p) { return p.n; }).join('|')) : 0;
      if ((!NATURAL.test(x.n) && best[0] >= 0.3) || best[0] >= 0.55 || (union >= 0.7 && best[0] >= 0.3)) { x.kind = 'alt'; x.same = best[1].id; x.reason = '같은 말을 다시 한 테이크'; }
      else { x.kind = 'ok'; x.pick = true; picked.push(x); }
    });
    function linked(i) { return [i - 1, i + 1].filter(function (k) { return items[k] && items[k].pick; }).length; }
    picked.slice().sort(function (a, b) { return a.s - b.s; }).forEach(function (x) {
      var y = null;
      pool.forEach(function (k) {
        if (k.same === x.id && k.n.length >= 0.6 * x.n.length && covered(k.n, x.n) >= 0.7 && k.score > x.score - 12) {
          if (!y || linked(k.id) > linked(y.id) || (linked(k.id) === linked(y.id) && k.s > y.s)) y = k;
        }
      });
      if (y && linked(y.id) === 2 && linked(x.id) === 0) {
        pool.forEach(function (z) { if (z.same === x.id) z.same = y.id; });
        x.pick = false; x.kind = 'alt'; x.same = y.id; x.reason = y.reason;
        y.pick = true; y.kind = 'ok'; y.same = null; y.reason = '';
      }
    });
    redone.forEach(function (r) { r[0].same = r[1].pick ? r[1].id : r[1].same; });
    return items.map(function (x, i) {
      var lo = i ? items[i - 1].e : 0, hi = i + 1 < items.length ? items[i + 1].s : audio.length / SR;
      var a = Math.max(x.s - 0.08, Math.min(x.s, lo + 0.01)), b = Math.min(x.e + 0.12, Math.max(x.e, hi - 0.01)), parts = [], t = a;
      sil.forEach(function (q) { if (q[1] - q[0] >= 0.45 && q[0] > a + 0.15 && q[1] < b - 0.15) { parts.push([round(t, 3), round(q[0] + 0.1, 3)]); t = q[1] - 0.08; } });
      parts.push([round(t, 3), round(b, 3)]);
      return { id: x.id, s: round(a, 3), e: round(b, 3), text: x.text, parts: parts, dur: round(parts.reduce(function (n, p) { return n + p[1] - p[0]; }, 0), 2),
        cues: makeCues(x.ws.map(function (w) { return [round(w.s, 3), round(w.e, 3), String(w.w).trim()]; })), pick: x.pick, kind: x.kind, same: x.same, reason: x.reason };
    });
  }

  /* ---------------- 문장의 쓸모 점수 ---------------- */
  var LINK = /^(그렇|그런|상태에서|그래서|그리고|그러면|그럼|근데|그런데|하지만|그러니까|또|그다음|그거|그게|이거는|이게|그건|아니면|이렇게|이\s*상태|네\s|예\s|아\s|어\s|음\s)/;
  var HOOK = /왜|어떻게|방법|비결|이유|진짜|사실|절대|아직도|혹시|여러분|분들|하지\s*마|모르|아세요|아시나요|하시나요|있으신가요|있잖아요|쓰시잖아요|주목|꼭|제일|가장|첫\s*번째|\?/;
  var CTA = /구매|링크|댓글|팔로우|구독|좋아요\s*눌|프로필|문의|신청|할인|주문|만나\s*보/;
  function text(l) { return l.text || (l.cues || []).map(function (c) { return c.t; }).join(' '); }
  /* 말하다 고쳐 말한 줄: '빗질을 좀 해주면은 아 빗질을 좀 …' */
  function redo(t) { var m = /\s(아|어|아니|아니다)\s+([가-힣]{2,})/.exec(t); return !!m && t.slice(0, m.index).indexOf(m[2]) >= 0; }
  function value(l) {
    var t = text(l), v = 1.2 * Math.min(l.dur, 6);
    (l.cues || []).forEach(function (c) { if (c.st !== 'w') v += 1.6; });
    if (HOOK.test(t)) v += 1.5;
    if (CTA.test(t)) v += 2;
    if (norm(t).length / Math.max(0.6, l.dur) < 3) v -= 2;          // 말이 듬성듬성한 줄
    if (!/(요|죠|다|까|고|서|면|면은|데|도)$/.test(norm(t))) v -= 1.5;     // 말하다 만 줄
    if (redo(t)) v -= 3;
    return v;
  }
  function opener(l) {
    var t = text(l).trim(), v = 0;
    if (HOOK.test(t)) v += 5;
    if (NUM.test(t)) v += 2;
    if ((l.cues || []).some(function (c) { return c.st === 'r'; })) v += 2.5;
    if (LINK.test(t)) v -= 6;
    if (redo(t)) v -= 4;
    if (l.dur > 7) v -= 1.5;
    return v;
  }
  function closer(l) {
    var t = norm(text(l)), v = /(요|죠|다|까|네)$/.test(t) ? 3 : -5;
    if (CTA.test(text(l))) v += 3;
    if ((l.cues || []).slice(-1).some(function (c) { return /y/i.test(c.st); })) v += 1.5;
    if ((l.cues || []).slice(-1).some(function (c) { return /r/i.test(c.st); })) v -= 3;      // 불편한 말로 끝나면 답이 없는 영상처럼 보인다
    return v;
  }

  /* 목표 길이에 맞게 덜 중요한 대사를 덜어낸다. 이어지는 말은 되도록 붙여 둔다. */
  function fitLength(lines, target) {
    var total = lines.reduce(function (a, l) { return a + l.dur; }, 0);
    if (!target || total <= target * 1.12 || lines.length < 2) return lines.slice();
    var Q = 4, cap = Math.round(target * 1.05 * Q), n = lines.length, NO = -1e9;
    // best[끝줄][길이] = 그 줄까지 골랐을 때 점수. 건너뛰면 감점.
    var best = [], from = [], ans = [NO, -1, 0];
    for (var i = 0; i < n; i++) {
      var d = Math.max(1, Math.round(lines[i].dur * Q)), v = value(lines[i]);
      best[i] = new Float64Array(cap + 1).fill(NO); from[i] = new Int32Array(cap + 1).fill(-1);
      if (d <= cap) best[i][d] = v + 1.5 * opener(lines[i]) - 0.15 * i + (i ? 0 : 4);
      for (var j = 0; j < i; j++) {
        var brk = j === i - 1 ? 0 : 2.2 + (LINK.test(text(lines[i])) ? 2.5 : 0) + (/(요|죠|다|까)$/.test(norm(text(lines[j]))) ? 0 : 3);
        for (var c = d; c <= cap; c++) { var p = best[j][c - d]; if (p > NO / 2 && p + v - brk > best[i][c]) { best[i][c] = p + v - brk; from[i][c] = j; } }
      }
      var cl = closer(lines[i]);
      for (var q = 0; q <= cap; q++) { var sc = best[i][q] + 1.2 * cl - Math.max(0, cap * 0.75 - q) * 0.25; if (best[i][q] > NO / 2 && sc > ans[0]) ans = [sc, i, q]; }
    }
    if (ans[1] < 0) return [lines[0]];
    var out = []; i = ans[1]; q = ans[2];
    while (i >= 0) { out.push(lines[i]); var pj = from[i][q]; q -= Math.max(1, Math.round(lines[i].dur * Q)); i = pj; }
    return out.reverse();
  }

  /* ---------------- 긴 영상 → 숏폼 N개 ---------------- */
  var STOP = /^(이|그|저|것|거|수|때|좀|더|안|못|잘|다|또|왜|네|예|아|어|음|막|뭐|이제|그냥|정말|진짜|너무|되게|약간|우리|제가|저는|저희|여러분|이거|그거|이게|그게|이런|그런|저런|이렇게|그렇게|있는|없는|하는|있어요|없어요|같아요|합니다|있습니다|때문에|그래서|그리고|근데|하지만|그러면|지금|오늘|많이|조금|한번|한|두|세|번|거예요|거죠|하고|해서|하면|되는|돼요|됩니다)$/;
  function stem(w) { return norm(w).replace(/(으로는|에서는|이라는|라는|에서|으로|에게|한테|까지|부터|처럼|이나|이랑|하고|은|는|이|가|을|를|에|의|도|만|로|와|과|요)$/, ''); }
  function terms(lines) {
    var m = {};
    lines.forEach(function (l) { text(l).split(/\s+/).forEach(function (w) { var k = stem(w); if (k.length >= 2 && !STOP.test(norm(w)) && !STOP.test(k)) m[k] = (m[k] || 0) + 1; }); });
    return m;
  }
  function cosine(a, b) {
    var d = 0, x = 0, y = 0, k;
    for (k in a) { x += a[k] * a[k]; if (b[k]) d += a[k] * b[k]; }
    for (k in b) y += b[k] * b[k];
    return x && y ? d / Math.sqrt(x * y) : 0;
  }

  function shortCandidates(lines, o) {
    var out = [], all = terms(lines), total = lines.reduce(function (a, l) { return a + l.dur; }, 0);
    for (var i = 0; i < lines.length; i++) {
      var dur = 0, val = 0, gap = 0, op = opener(lines[i]);
      // 앞 말과 바로 이어져 있으면 중간에서 시작하는 셈이다
      var prev = lines[i - 1], cold = prev && lines[i].file === prev.file && lines[i].s - prev.e < 0.35 && !/(요|죠|다|까|네)$/.test(norm(text(prev))) ? 5 : 0;
      for (var j = i; j < lines.length; j++) {
        if (j > i && lines[j].file !== lines[j - 1].file) break;
        dur += lines[j].dur; val += value(lines[j]);
        if (j > i) gap += Math.max(0, lines[j].s - lines[j - 1].e - 4) > 0 ? 1 : 0;
        if (dur > o.max) break;
        if (dur < o.min) continue;
        var next = lines[j + 1], rest = next && next.file === lines[j].file ? Math.min(1.5, Math.max(0, next.s - lines[j].e)) : 1.5;
        var tm = terms(lines.slice(i, j + 1)), foc = 0, cnt = 0;
        for (var k in tm) { cnt += tm[k]; if (tm[k] >= 2) foc += tm[k] * Math.min(1, tm[k] / all[k] + 0.2); }
        var sc = 9 * val / dur + 1.7 * op + 1.5 * closer(lines[j]) + 2.2 * rest - cold - 1.2 * gap + 9 * (cnt ? foc / cnt : 0) - Math.abs(dur - o.ideal) * 0.16;
        out.push({ i: i, j: j, dur: dur, score: sc, terms: tm });
      }
    }
    out.sort(function (a, b) { return b.score - a.score; });
    out.total = total;
    return out;
  }
  /* 겹치지 않고 내용이 서로 다른 n개를 고른다. 영상이 짧으면 길이를 줄여서라도 n개를 맞춘다. */
  function pickShorts(lines, n, o) {
    n = n || 3; o = o || {};
    lines = lines.slice().sort(function (a, b) { return (a.fi || 0) - (b.fi || 0) || a.s - b.s; });
    var total = lines.reduce(function (a, l) { return a + l.dur; }, 0), max = o.max || 58, min = o.min || 20, ideal = o.ideal || 35;
    if (total < n * ideal * 1.25) { ideal = Math.max(8, total / n * 0.8); min = Math.max(5, ideal * 0.55); max = Math.min(max, Math.max(ideal * 1.6, min + 6)); }
    var c = shortCandidates(lines, { min: min, max: max, ideal: ideal });
    // 비슷한 시작·끝 후보가 상위를 다 차지하지 않게 시작 줄마다 3개까지만 남긴다
    var per = {}, top = c.filter(function (x) { per[x.i] = (per[x.i] || 0) + 1; return per[x.i] <= 3; }).slice(0, 160), beam = [{ set: [], score: 0 }];
    for (var r = 0; r < n; r++) {
      var nb = [];
      beam.forEach(function (b) {
        top.forEach(function (x, xi) {
          if (b.set.length && xi <= b.last) return;
          var ok = true, pen = 0;
          b.set.forEach(function (y) { if (x.i <= y.j && y.i <= x.j) ok = false; else pen += 14 * cosine(x.terms, y.terms); });
          if (ok) nb.push({ set: b.set.concat(x), score: b.score + x.score - pen, last: xi });
        });
      });
      if (!nb.length) break;
      nb.sort(function (a, b) { return b.score - a.score; }); beam = nb.slice(0, 400);
    }
    var set = beam[0].set.slice().sort(function (a, b) { return b.score - a.score; });
    return set.map(function (x) { return { lines: lines.slice(x.i, x.j + 1), dur: round(x.dur, 1), score: round(x.score, 1), terms: x.terms }; });
  }

  /* 제목 후보: 실제로 한 말에서만 뽑는다(지어내지 않는다) */
  function titles(lines, n, loose) {
    var c = [];
    lines.forEach(function (l, li) {
      var cs = l.cues || [];
      for (var i = 0; i < cs.length; i++) {
        [1, 2].forEach(function (k) {
          var g = cs.slice(i, i + k); if (g.length < k) return;
          var a = g.map(function (x) { return x.t; }), t = a.join(' '), len = norm(t).length;
          if (len < 6 || len > 24 || LINK.test(t) || /^(그렇|그런|그럴|그래|저렇|해서|하면|되면)/.test(t) || a.some(function (x) { return norm(x).length > 14; })) return;
          var s = (HOOK.test(t) ? 4 : 0) + (NUM.test(t) ? 3 : 0) + g.filter(function (x) { return x.st !== 'w'; }).length * 2 + (/(요|죠|다|까|이유|방법|\?)$/.test(t) ? 3 : -4) - (li === 0 ? 1.5 : 0) - Math.abs(len - 15) * 0.15;
          if (k === 2 && /(요|죠|다|까)$/.test(norm(a[0]))) s -= 3;
          if (i > 0 && k === 1 && !/(요|죠|다|까)\??$/.test(cs[i - 1].t)) s -= 2;   // 문장 뒷부분만 떼어 낸 것
          c.push({ t: a.join('\n').replace(/[.,]/g, ''), s: s });
        });
      }
    });
    c.sort(function (a, b) { return b.s - a.s; });
    var out = [];
    c.forEach(function (x) { if (out.length < (n || 3) && (loose || x.s > 1) && !out.some(function (y) { return covered(norm(x.t), norm(y)) > 0.4 || covered(norm(y), norm(x.t)) > 0.4; })) out.push(x.t); });
    return out;
  }

  /* 강조가 너무 많으면 아무것도 안 튄다 → 색을 솎고, 15초에 한 번쯤 큰 글씨를 준다 */
  function dress(lines) {
    var all = []; lines.forEach(function (l) { l.cues.forEach(function (c) { all.push(c); }); });
    all.forEach(function (c) { if (!c.user) c.st = styleOf(c.t); });
    // 색 자막이 넷 이상 이어지면 그중 덜 중요한 것(문장 끝이 아닌 것)부터 흰색으로 돌린다
    var tail = lines.map(function (l) { return l.cues[l.cues.length - 1]; }), run = [];
    all.forEach(function (c) {
      if (c.st === 'w') { run = []; return; }
      run.push(c); if (run.length < 4) return;
      var x = run.slice(1).filter(function (q) { return !q.user && tail.indexOf(q) < 0; })[0] || run.slice(1).filter(function (q) { return !q.user; })[0]; if (!x) return;
      x.st = 'w'; run = run.slice(run.indexOf(x) + 1);
    });
    var t = 0, last = -8, dur = lines.reduce(function (a, l) { return a + l.dur; }, 0);
    lines.forEach(function (l) {
      l.cues.forEach(function (c, i) {
        var at = t + (c.s - l.s), len = norm(c.t).length;
        if (!c.user && (c.st === 'y' || c.st === 'r') && len >= 3 && len <= 8 && i === l.cues.length - 1 && at - last > 13 && at < dur - 0.5 && at > 2) { c.st = c.st === 'y' ? 'Y' : 'R'; last = at; }
      });
      t += l.dur;
    });
    return lines;
  }

  /* 말이 없는 영상: 고르게 나눈 장면으로 대신한다 */
  function scenes(dur, target) {
    var len = 1.8, n = Math.max(1, Math.min(Math.floor(dur / len), Math.round((target || 15) / len))), out = [];
    for (var i = 0; i < n; i++) {
      var s = n === 1 ? 0 : (dur - len) * i / (n - 1), e = Math.min(dur, s + len);
      out.push({ id: i, s: round(s, 3), e: round(e, 3), text: '', parts: [[round(s, 3), round(e, 3)]], dur: round(e - s, 2), cues: [{ s: round(s, 3), e: round(e, 3), t: '', st: 'w' }], pick: true, kind: 'scene', same: null, reason: '' });
    }
    return out;
  }

  /* 편집 스튜디오에서 고른 구간 [{s,e}] 에 맞춰 대사를 자르고 그 순서대로 늘어놓는다 */
  function byRanges(takes, ranges) {
    var out = [];
    ranges.forEach(function (r) {
      takes.forEach(function (t) {
        var parts = t.parts.map(function (p) { return [Math.max(p[0], r.s), Math.min(p[1], r.e)]; }).filter(function (p) { return p[1] - p[0] > 0.12; });
        var cues = t.cues.filter(function (c) { var m = (c.s + c.e) / 2; return m >= r.s && m < r.e; });
        if (!parts.length || !cues.length) return;
        out.push(Object.assign({}, t, { s: parts[0][0], e: parts[parts.length - 1][1], parts: parts, dur: round(parts.reduce(function (a, p) { return a + p[1] - p[0]; }, 0), 2), cues: cues.map(function (c) { return Object.assign({}, c); }), pick: true }));
      });
    });
    return out;
  }

  return { styleOf: styleOf, makeCues: makeCues, frameDb: frameDb, silences: silences, analyze: analyze, fitLength: fitLength, pickShorts: pickShorts, titles: titles, dress: dress, scenes: scenes, byRanges: byRanges, value: value, opener: opener, norm: norm, covered: covered };
});
