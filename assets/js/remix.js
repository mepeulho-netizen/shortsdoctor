/* =====================================================================
   쇼츠닥터 v5 · 비선형 리믹스 추천 편집
   ---------------------------------------------------------------------
   "어디서 잘라야 할지 모르겠다면" → 이유와 함께 추천 타임라인을 조립합니다.

   · 서버(repurpose)가 뽑은 3컷 → 후킹(클라이맥스 맛보기) → 인트로 → 전개 → 마무리
     순서로 재조립한 비선형 타임라인 (조각 순서는 사용자가 바꿀 수 있음)
   · 대본/타임스탬프를 붙여넣으면 그 타임코드로 직접 조립 (서버 없이도 동작)
   · 만든 타임라인은 편집 스튜디오로 그대로 넘겨 실제 FFmpeg 렌더에 쓰입니다.
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var RCFG = CFG.REMIX || {};

  var state = { plans: [], source: '', video: null, script: '' };

  function $(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function clock(sec) {
    sec = Math.max(0, sec);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + r1(s).toFixed(1);
  }
  function fmtLong(sec) {
    var m = Math.floor(sec / 60), s = Math.round((sec % 60) * 10) / 10;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  var ROLE_LABEL = { hook: '후킹 · 맨 앞', intro: '인트로', body: '핵심 전개', end: '반전·마무리' };
  var ROLE_WHY = {
    hook: '결론·클라이맥스를 0~2초에 먼저 꽂아 이탈을 막습니다. 같은 구간은 맛보기로만 쓰고 뒤에서 반복하지 않습니다.',
    intro: '처음 보는 시청자가 3초 안에 상황을 이해하도록 맥락만 짧게 붙입니다.',
    body: '정보 밀도가 높은 구간을 4~8초로 끊어 리듬을 만듭니다. 길게 늘어지면 중간 이탈이 커집니다.',
    end: '질문·반전으로 끝내 댓글과 재시청을 유도합니다.'
  };

  /* ------------------------------------------------------------------ */
  /* 1. 서버 3컷 → 비선형 타임라인                                       */
  /* ------------------------------------------------------------------ */
  function planFromCut(cut, no) {
    var start = Number(cut.startSec) || 0;
    var end = Number(cut.endSec) || 0;
    var d = end - start;
    if (d < 3) return null;

    var maxPiece = Number(RCFG.maxPiece) || 10;
    var hookLen = clamp(d * 0.11, 1.4, Number(RCFG.hookSeconds) || 2.2);
    var climStart = start + Math.max(0, d * 0.70 - hookLen / 2);
    climStart = clamp(climStart, start, Math.max(start, end - hookLen));

    var introLen = clamp(d * 0.16, 1.2, 3);
    var intro = { s: start, e: start + introLen };

    var bodyStart = intro.e;
    var bodyEnd = clamp(end - clamp(d * 0.14, 1.2, 3), bodyStart + 0.8, end);
    var bodyPieces = [];
    var cursor = bodyStart;
    var chunks = Math.max(1, Math.min(3, Math.ceil((bodyEnd - bodyStart) / 5.5)));
    var chunkLen = (bodyEnd - bodyStart) / chunks;
    for (var i = 0; i < chunks; i++) {
      var cs = cursor;
      var ce = Math.min(bodyEnd, cs + Math.min(maxPiece, chunkLen));
      if (ce - cs >= 0.8) bodyPieces.push({ s: cs, e: ce });
      cursor = ce;
    }
    var endPiece = { s: Math.max(bodyEnd, end - clamp(d * 0.14, 0.8, 3)), e: end };

    var pieces = [
      { s: climStart, e: Math.min(end, climStart + hookLen), role: 'hook', label: '결론/클라이맥스 먼저' },
      { s: intro.s, e: intro.e, role: 'intro', label: '맥락' }
    ];
    bodyPieces.forEach(function (p, i) {
      pieces.push({ s: p.s, e: p.e, role: 'body', label: '전개 ' + (i + 1) });
    });
    if (endPiece.e - endPiece.s >= 0.8) pieces.push({ s: endPiece.s, e: endPiece.e, role: 'end', label: '마무리' });

    /* 총 길이 상한 */
    var maxTotal = Number(RCFG.maxTotal) || 90;
    var total = 0, kept = [];
    pieces.forEach(function (p) {
      if (total + (p.e - p.s) <= maxTotal || kept.length < 3) { kept.push(p); total += (p.e - p.s); }
    });

    return {
      no: no || 1,
      kind: 'cut',
      title: cut.suggestedTitle || '추천 편집안',
      hookLine: cut.hookLine || '',
      reason: cut.reason || '',
      quote: cut.excerpt || '',
      score: cut.score,
      timeRange: cut.timeRange,
      jumpUrl: cut.youtubeJumpUrl,
      pieces: kept,
      total: total,
      editCount: 0
    };
  }

  /* ------------------------------------------------------------------ */
  /* 2. 대본/타임스탬프 → 타임라인                                       */
  /* ------------------------------------------------------------------ */
  var HOOK_WORDS = /결론|핵심|진짜|이거|왜|정답|비밀|반전|실수|대박|무조건|제일|가장|중요|요점|포인트|마지막|끝|주의|경고|충격|솔직히|사실|꿀팁|비법|3가지|두\s?가지|세\s?가지|방법|이유/;

  /** "0:15 텍스트" / "[00:15] 텍스트" / "15초 텍스트" / "00:01:02 텍스트" */
  function parseScript(text) {
    var lines = String(text || '').split(/\r?\n/);
    var items = [];
    var rx = /^\s*[\[(]?\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)\s*[\])]?\s*[-–~:·]?\s*(.*)$/;
    var rxSec = /^\s*[\[(]?\s*(\d{1,4}(?:\.\d+)?)\s*초\s*[\])]?\s*[-–~:·]?\s*(.*)$/;
    var last = null;
    lines.forEach(function (line) {
      var t = null, body = '';
      var m = rx.exec(line);
      if (m) {
        t = (m[1] ? Number(m[1]) * 3600 : 0) + Number(m[2]) * 60 + Number(m[3]);
        body = m[4] || '';
      } else {
        var m2 = rxSec.exec(line);
        if (m2) { t = Number(m2[1]); body = m2[2] || ''; }
      }
      if (t == null) {
        /* 타임스탬프 없는 줄은 앞 줄 본문에 이어 붙인다 */
        if (last && line.trim()) last.text += ' ' + line.trim();
        return;
      }
      last = { start: t, text: String(body || '').trim() };
      items.push(last);
    });
    items = items.filter(function (x) { return isFinite(x.start); });
    items.sort(function (a, b) { return a.start - b.start; });

    /* 중복 시각 제거 */
    var uniq = [];
    items.forEach(function (x) {
      if (!uniq.length || Math.abs(uniq[uniq.length - 1].start - x.start) > 0.3) uniq.push(x);
    });
    return uniq;
  }

  function buildFromScript(text) {
    var items = parseScript(text);
    if (items.length < 2) return { error: '타임스탬프가 있는 줄이 2개 이상 필요합니다. 예) 0:15 결론부터 말하면…' };

    /* 각 줄의 끝 = 다음 줄 시작 (마지막은 +6초, 최대 10초) */
    var segs = items.map(function (it, i) {
      var next = i + 1 < items.length ? items[i + 1].start : it.start + 6;
      var e = Math.min(next, it.start + (Number(RCFG.maxPiece) || 10));
      return { s: it.start, e: Math.max(it.start + 0.6, e), text: it.text || '' };
    }).filter(function (s) { return s.e - s.s >= 0.6; });

    if (segs.length < 2) return { error: '구간 간격이 너무 촘촘합니다. 타임스탬프 간격을 1초 이상으로 적어 주세요.' };

    /* 후킹 점수: 키워드 + 숫자 + 질문 + 짧고 단정한 문장 */
    var scored = segs.map(function (s, i) {
      var t = s.text;
      var score = 0;
      if (HOOK_WORDS.test(t)) score += 3;
      if (/\d/.test(t)) score += 1.5;
      if (/[?？]/.test(t)) score += 1;
      if (/습니다|합니다|입니다|예요|이에요/.test(t)) score += 0.5;
      if (t.length >= 8 && t.length <= 40) score += 1;
      if (i === 0) score += 0.5;
      return { s: s.s, e: s.e, text: t, score: score, i: i };
    });
    var hook = scored.slice().sort(function (a, b) { return b.score - a.score; })[0];

    var maxTotal = Number(RCFG.maxTotal) || 90;
    var maxPieces = Number(RCFG.maxPieces) || 14;
    var pieces = [];
    var total = 0;

    function push(p) {
      if (total + (p.e - p.s) > maxTotal) return false;
      pieces.push(p); total += (p.e - p.s); return true;
    }

    push({ s: hook.s, e: hook.e, role: 'hook', label: '대본 후킹: ' + (hook.text || '결론').slice(0, 22), quote: hook.text });
    scored.forEach(function (x) {
      if (x === hook) return;
      if (pieces.length >= maxPieces - 1) return;
      var role = x.i === 0 ? 'intro' : (x.i === scored.length - 1 ? 'end' : 'body');
      push({ s: x.s, e: x.e, role: role, label: x.text.slice(0, 24), quote: x.text });
    });

    if (pieces.length < 2) return { error: '대본에서 조각을 2개 이상 만들지 못했습니다.' };
    return {
      no: 1,
      kind: 'script',
      title: '대본 기반 추천 타임라인',
      hookLine: hook.text,
      reason: '대본 ' + items.length + '줄 중 후킹 키워드·숫자·질문이 가장 강한 줄을 맨 앞에 배치했습니다.',
      quote: '',
      pieces: pieces,
      total: total,
      editCount: 0
    };
  }

  /* ------------------------------------------------------------------ */
  /* 3. 렌더                                                            */
  /* ------------------------------------------------------------------ */
  function pieceHtml(p, i, n) {
    var role = p.role || 'body';
    return '<div class="rm-piece ' + role + '">' +
      '<span class="rm-role">' + esc(ROLE_LABEL[role] || role) + '</span>' +
      '<div class="rm-time">' + clock(p.s) + '–' + clock(p.e) + '</div>' +
      '<div class="rm-dur">' + r1(p.e - p.s).toFixed(1) + '초' + (p.label ? ' · ' + esc(String(p.label).slice(0, 18)) : '') + '</div>' +
      '<div class="rm-piece-why">' + esc(ROLE_WHY[role] || '') + '</div>' +
      '<div class="rm-order-btns">' +
        '<button type="button" data-rm-up="' + i + '" title="왼쪽으로" aria-label="앞으로"' + (i === 0 ? ' disabled' : '') + '>←</button>' +
        '<button type="button" data-rm-down="' + i + '" title="오른쪽으로" aria-label="뒤로"' + (i === n - 1 ? ' disabled' : '') + '>→</button>' +
      '</div>' +
    '</div>';
  }

  function planHtml(plan, idx) {
    var n = plan.pieces.length;
    return '' +
      '<article class="rm-plan" data-rm-plan="' + idx + '">' +
        '<div class="rm-plan-head">' +
          '<span class="rm-plan-no">추천 편집안 ' + (plan.no || idx + 1) + '</span>' +
          (plan.score ? '<span class="chip-soft hot">적합도 ' + plan.score + '</span>' : '') +
          (plan.timeRange ? '<span class="chip-soft">' + esc(plan.timeRange) + '</span>' : '') +
          '<span class="chip-soft good">조각 ' + n + '개 · ' + fmtLong(plan.total) + '</span>' +
        '</div>' +
        '<h3 class="rm-plan-title">' + esc(plan.title) + '</h3>' +
        (plan.reason ? '<p class="rm-plan-why"><b>왜 이 구간인가</b> · ' + esc(plan.reason) + '</p>' : '') +
        (plan.quote ? '<p class="rm-quote">“' + esc(String(plan.quote).slice(0, 220)) + '”</p>' : '') +
        (plan.hookLine ? '<p class="rm-plan-why" style="margin-top:8px"><b>첫 3초 대본</b> · ' + esc(plan.hookLine) + '</p>' : '') +
        '<div class="rm-tl-label">비선형 타임라인 <span>후킹을 맨 앞에 · 화살표로 순서를 바꿔 보세요</span></div>' +
        '<div class="rm-tl">' + plan.pieces.map(function (p, i) { return pieceHtml(p, i, n); }).join('') + '</div>' +
        '<div class="rm-summary">' +
          '<span>합계 <b>' + fmtLong(plan.total) + '</b></span>' +
          '<span>· 후킹 맛보기 ' + plan.pieces.filter(function (x) { return x.role === 'hook'; }).length + '회 + 본편 ' + (n - plan.pieces.filter(function (x) { return x.role === 'hook'; }).length) + '개</span>' +
          '<span>· 1.1x 적용 시 <b>' + fmtLong(plan.total / 1.1) + '</b></span>' +
        '</div>' +
        '<div class="rm-actions">' +
          '<button type="button" class="btn btn-primary" data-rm-send="' + idx + '">이 편집안으로 편집 스튜디오 열기</button>' +
          (plan.jumpUrl ? '<a class="btn btn-outline" href="' + esc(plan.jumpUrl) + '" target="_blank" rel="noopener">구간 바로 재생</a>' : '') +
          '<button type="button" class="btn btn-ghost" data-rm-copy="' + idx + '">타임라인 복사</button>' +
        '</div>' +
        '<p class="rm-note">조각은 겹치지 않게 잡았고, 후킹 조각만 같은 구간을 맨 앞에 한 번 더 씁니다(맛보기). 편집 스튜디오에서 초 단위로 더 다듬을 수 있습니다.</p>' +
      '</article>';
  }

  function renderAll() {
    var box = $(state.target || 'cutBody');
    if (!box) return;
    box.innerHTML = state.plans.map(planHtml).join('') +
      '<p class="rm-note" style="text-align:center">추천은 자막 타임코드·설명란 챕터·댓글 타임스탬프·다시 본 구간을 점수화한 결과입니다. 최종 판단은 원본을 보며 해 주세요.</p>';
    bind(box);
  }

  function bind(box) {
    box.querySelectorAll('[data-rm-up]').forEach(function (b) {
      b.addEventListener('click', function () {
        var card = b.closest('[data-rm-plan]');
        var idx = Number(card.getAttribute('data-rm-plan'));
        var i = Number(b.getAttribute('data-rm-up'));
        swap(idx, i, i - 1);
      });
    });
    box.querySelectorAll('[data-rm-down]').forEach(function (b) {
      b.addEventListener('click', function () {
        var card = b.closest('[data-rm-plan]');
        var idx = Number(card.getAttribute('data-rm-plan'));
        var i = Number(b.getAttribute('data-rm-down'));
        swap(idx, i, i + 1);
      });
    });
    box.querySelectorAll('[data-rm-send]').forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = Number(b.getAttribute('data-rm-send'));
        send(idx);
      });
    });
    box.querySelectorAll('[data-rm-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = Number(b.getAttribute('data-rm-copy'));
        copyPlan(idx);
      });
    });
  }

  function swap(planIdx, from, to) {
    var plan = state.plans[planIdx];
    if (!plan || to < 0 || to >= plan.pieces.length) return;
    var p = plan.pieces.splice(from, 1)[0];
    plan.pieces.splice(to, 0, p);
    plan.editCount = (plan.editCount || 0) + 1;
    renderAll();
  }

  function copyPlan(idx) {
    var plan = state.plans[idx];
    if (!plan) return;
    var text = '[추천 편집안 ' + (plan.no || idx + 1) + '] ' + plan.title + '\n' +
      plan.pieces.map(function (p, i) {
        return (i + 1) + '. ' + (ROLE_LABEL[p.role] || p.role) + ' · ' + clock(p.s) + ' ~ ' + clock(p.e) +
          ' (' + r1(p.e - p.s) + '초)' + (p.label ? ' · ' + p.label : '');
      }).join('\n') +
      '\n합계 ' + fmtLong(plan.total);
    var done = function () { if (root.SD_UI) root.SD_UI.toast('타임라인을 복사했습니다.', 'ok'); };
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(text).then(done, function () {
        if (root.SD_UI) root.SD_UI.toast('복사하지 못했습니다.', 'error');
      });
      return;
    }
    var ta = doc.createElement('textarea');
    ta.value = text;
    doc.body.appendChild(ta);
    ta.select();
    try { doc.execCommand('copy'); done(); } catch (e) {}
    doc.body.removeChild(ta);
  }

  function send(idx) {
    var plan = state.plans[idx];
    if (!plan) return;
    if (!root.SD_EDITOR) return;
    root.SD_EDITOR.setPlan({
      planNo: plan.no || idx + 1,
      label: '추천 편집안 ' + (plan.no || idx + 1),
      pieces: plan.pieces.map(function (p) { return { s: p.s, e: p.e, role: p.role, label: p.label || '' }; }),
      title: plan.title && plan.title.length <= 70 ? plan.title : '',
      hook: plan.hookLine || '',
      videoTitle: state.video ? state.video.title : '',
      videoUrl: state.video ? state.video.url : ''
    });
    if (root.SD_APP && root.SD_APP.setTab) root.SD_APP.setTab('edit');
    if (root.SD_UI) root.SD_UI.toast('추천 타임라인을 편집 스튜디오에 넣었습니다. 영상 파일만 올려 주세요.', 'ok');
  }

  /* ------------------------------------------------------------------ */
  /* 4. 공개 API                                                        */
  /* ------------------------------------------------------------------ */
  function fromRepurpose(p) {
    state.video = p.video || null;
    state.source = 'server';
    state.script = '';
    var plans = [];
    (p.cuts || []).forEach(function (c, i) {
      var plan = planFromCut(c, c.no || i + 1);
      if (plan) plans.push(plan);
    });
    state.plans = plans;
    return plans;
  }

  function fromScript(text, no) {
    var plan = buildFromScript(text);
    if (plan.error) return plan;
    plan.no = no || 1;
    state.script = text;
    state.plans = [plan];
    state.video = state.video || null;
    state.source = 'script';
    return [plan];
  }

  root.SD_REMIX = {
    state: state,
    fromRepurpose: fromRepurpose,
    fromScript: fromScript,
    renderAll: renderAll,
    setTarget: function (id) { state.target = id; },
    plans: function () { return state.plans; },
    _parseScript: parseScript,
    _planFromCut: planFromCut
  };
})(typeof window !== 'undefined' ? window : globalThis);
