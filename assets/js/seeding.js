/* =====================================================================
   쇼츠닥터 v5 · 🎯 협찬 유망주 찾기 (브랜드 시딩 레이더)
   ---------------------------------------------------------------------
   · 유튜브 : YouTube Data API v3(기존 search 액션) 실시간.
              구독자 1만 미만만 골라 조회수 배율·최근 떡상 비율·업로드 주기·
              참여율을 계산하고 '왜 지금 협찬하면 좋은지' 문장을 자동 생성.
              채널 설명란의 공개 이메일/인스타는 서버가 이미 파싱해 내려줍니다.
   · 인스타 : 공개 API가 없어 자동 수집하지 않습니다(가짜 연동 금지).
              담당자가 직접 저장한 후보만 표시하는 수동 DB.
   · 무료 4명 고정 + 5번째부터 잠금(연락처는 DOM에도 넣지 않음) → 멤버십 신청 퍼널
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var SC = CFG.SEEDING || {};

  var state = {
    platform: 'youtube',
    q: '',
    days: 90,
    candidates: [],
    busy: false,
    sort: 'score',
    onlyContact: false,
    done: false,
    ig: []
  };

  var LS_IG = 'sd_seed_ig_v1';
  var SS_CACHE = 'sd_seed_cache_v1';

  function $(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) {
    n = Math.round(Number(n) || 0);
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
    return n.toLocaleString('ko-KR');
  }
  function r1(v) { return Math.round((Number(v) || 0) * 10) / 10; }
  function r2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mean(arr) { return arr.length ? arr.reduce(function (a, b) { return a + b; }, 0) / arr.length : 0; }

  /* ------------------------------------------------------------------ */
  /* 1. 후보 계산                                                        */
  /* ------------------------------------------------------------------ */
  /** 가성비 점수 0~100 — 실제 수치만 사용 */
  function scoreFor(c) {
    var score = 0;
    score += 38 * Math.min(1, (c.outlier || 0) / 5);
    score += 22 * Math.min(1, (c.boomRate || 0) / 0.35);
    score += 14 * Math.min(1, (c.engagement || 0) / 0.08);
    score += 12 * Math.min(1, (c.perWeek || 0) / 3);
    score += 6 * (c.email || c.insta ? 1 : 0);
    score += 4 * Math.max(0, 1 - (c.daysSince || 0) / 45);
    score += 4 * Math.min(1, (c.count || 0) / 4);
    return Math.round(clamp(score, 0, 100));
  }

  /** 영상 목록 → 채널 지표 재계산 (검색 결과 / 정밀 채널 액션 공용) */
  function recalc(c) {
    c.videos.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });
    var views = c.videos.map(function (v) { return Number(v.views) || 0; });
    c.count = c.videos.length;
    c.avg = mean(views);
    c.median = median(views);
    c.max = views.length ? Math.max.apply(null, views) : 0;
    c.outlier = c.subs > 0 ? c.avg / c.subs : 0;
    c.topOutlier = c.subs > 0 ? c.max / c.subs : 0;
    /* 떡상 비율 = 최근 영상 중 '구독자 수 2배' 이상 돌파한 비율 (구독자가 없으면 중앙값 2배) */
    var baseLine = c.subs > 0 ? c.subs * 2 : c.median * 2;
    c.boomRate = baseLine > 0 ? c.videos.filter(function (v) { return (Number(v.views) || 0) >= baseLine; }).length / Math.max(1, c.count) : 0;
    c.boomCount = Math.round(c.boomRate * c.count);
    c.medianBoomRate = c.median > 0 ? c.videos.filter(function (v) { return (Number(v.views) || 0) >= c.median * 2; }).length / Math.max(1, c.count) : 0;
    c.beatRate = c.subs > 0 ? c.videos.filter(function (v) { return (Number(v.views) || 0) >= c.subs; }).length / Math.max(1, c.count) : 0;
    var eng = c.videos.filter(function (v) { return (Number(v.views) || 0) > 0; })
      .map(function (v) { return ((Number(v.likes) || 0) + (Number(v.comments) || 0)) / Number(v.views); });
    c.engagement = mean(eng);
    var times = c.videos.map(function (v) { return new Date(v.publishedAt).getTime(); })
      .filter(function (t) { return isFinite(t); }).sort(function (a, b) { return b - a; });
    if (times.length >= 2) {
      var span = (times[0] - times[times.length - 1]) / 86400000;
      var gaps = [];
      for (var i = 1; i < times.length; i++) gaps.push((times[i - 1] - times[i]) / 86400000);
      c.gapDays = mean(gaps);
      c.perWeek = span > 0 ? (times.length - 1) / Math.max(1, span / 7) : 0;
    } else { c.gapDays = 0; c.perWeek = 0; }
    c.lastAt = c.videos[0] ? c.videos[0].publishedAt : '';
    c.daysSince = c.lastAt ? Math.floor((Date.now() - new Date(c.lastAt).getTime()) / 86400000) : 999;
    c.score = scoreFor(c);
    c.reason = reasonFor(c);
    c.tags = tagsFor(c);
    return c;
  }

  function buildCandidates(search) {
    var maxSubs = Number(SC.maxSubs) || 10000;
    var vids = (search.videos || []).slice();
    var byCh = {};
    vids.forEach(function (v) {
      var id = v.channelId;
      if (!id) return;
      if (!byCh[id]) {
        byCh[id] = {
          channelId: id,
          title: v.channelTitle || '',
          handle: v.channelHandle || '',
          subs: Number(v.subs) || 0,
          thumb: '',
          email: v.contactEmail || '',
          insta: v.contactInsta || '',
          videos: []
        };
      }
      var c = byCh[id];
      if (!c.email && v.contactEmail) c.email = v.contactEmail;
      if (!c.insta && v.contactInsta) c.insta = v.contactInsta;
      c.videos.push({
        id: v.id, title: v.title, views: Number(v.views) || 0,
        likes: Number(v.likes) || 0, comments: Number(v.comments) || 0,
        publishedAt: v.publishedAt, durationSec: Number(v.durationSec) || 0,
        thumb: v.thumb || ''
      });
    });

    var out = [];
    Object.keys(byCh).forEach(function (id) {
      var c = byCh[id];
      /* 1만 미만만. 구독자 비공개(0)·너무 작은 채널은 제외 */
      var minSubs = Number(SC.minSubs) || 0;
      if (!(c.subs > 0) || c.subs >= maxSubs || c.subs < minSubs) return;
      if (!c.videos.length) return;
      c.uid = Math.random().toString(36).slice(2, 7);
      recalc(c);
      out.push(c);
    });

    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, Number(SC.maxCandidates) || 24);
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function tagsFor(c) {
    var t = [];
    if (c.outlier >= 3) t.push({ cls: 'hot', text: '노출 폭발 ' + r1(c.outlier) + 'x' });
    else if (c.outlier >= 1.5) t.push({ cls: 'good', text: '노출 성장 ' + r1(c.outlier) + 'x' });
    if (c.boomRate >= 0.2) t.push({ cls: 'hot', text: '구독자 2배 ' + Math.round(c.boomRate * 100) + '%' });
    if (c.perWeek >= 2) t.push({ cls: 'good', text: '주 ' + r1(c.perWeek) + '회 업로드' });
    if (c.engagement >= 0.06) t.push({ cls: 'good', text: '참여율 ' + (c.engagement * 100).toFixed(1) + '%' });
    if (c.subs < 5000) t.push({ cls: '', text: '단가 낮은 구간' });
    if (c.email || c.insta) t.push({ cls: '', text: '공개 연락처' });
    if (c.enriched) t.push({ cls: '', text: '최근 ' + c.count + '편 정밀 분석' });
    return t.slice(0, 5);
  }

  /** 왜 지금 협찬하면 가성비가 좋은지 — 실제 수치 조합 문장 */
  function reasonFor(c) {
    var bits = [];
    if (c.subs < 3000) bits.push('구독자 ' + fmt(c.subs) + '명의 마이크로 채널이라 협찬 단가 부담이 낮습니다');
    else if (c.subs < 7000) bits.push('구독자 ' + fmt(c.subs) + '명 구간이라 단가와 도달의 균형이 좋습니다');
    else bits.push('구독자 ' + fmt(c.subs) + '명으로 1만 미만 상단이지만 아직 단가가 낮은 편입니다');

    if (c.outlier >= 1.2) {
      bits.push('최근 ' + c.count + '편 평균 조회수 ' + fmt(c.avg) + '회가 구독자의 ' + r1(c.outlier) + '배로, 알고리즘 노출이 붙고 있는 구간입니다');
    } else {
      bits.push('평균 조회수 ' + fmt(c.avg) + '회(구독자 대비 ' + r1(c.outlier) + '배)로 아직 상승 여지가 큽니다');
    }

    if (c.boomRate >= 0.15 && c.count > 1) bits.push('최근 ' + c.count + '편 중 ' + c.boomCount + '편(' + Math.round(c.boomRate * 100) + '%)이 구독자 수의 2배 이상 조회됐습니다');
    else if (c.boomRate >= 0.15) bits.push('최근 영상이 구독자 수의 ' + r1(c.avg / Math.max(1, c.subs)) + '배 조회됐습니다');
    if (c.perWeek >= 1.2) bits.push('주 ' + r1(c.perWeek) + '회 꾸준히 올려 시딩 영상이 묻히지 않습니다');
    if (c.engagement >= 0.06) bits.push('참여율 ' + (c.engagement * 100).toFixed(1) + '%로 반응이 좋습니다');
    if (c.daysSince <= 14) bits.push('최근 ' + (c.daysSince <= 0 ? '오늘' : c.daysSince + '일 전') + ' 업로드로 계정이 살아 있습니다');

    return bits.join('. ') + '.';
  }

  /* ------------------------------------------------------------------ */
  /* 2. 렌더                                                            */
  /* ------------------------------------------------------------------ */
  function metric(label, value, sub) {
    return '<div><span>' + label + '</span><b>' + value + '</b>' + (sub ? '<i>' + sub + '</i>' : '') + '</div>';
  }

  function mailto(c) {
    var subject = '[협찬 제안] ' + (c.title || '') + ' 채널 콘텐츠 협업 문의';
    var body = '안녕하세요, ' + (c.title || '') + ' 채널 담당자님.\n\n' +
      '브랜드 마케팅 담당자입니다. 채널의 ' + fmt(c.subs) + '명 구독자·평균 ' + fmt(c.avg) + '회 조회수 흐름을 보고 연락드렸습니다.\n' +
      '제품 협찬(시딩) 제안을 드리고 싶어 이메일 드립니다.\n\n' +
      '· 제안 제품:\n· 희망 일정:\n· 원고/촬영 가이드: 협의\n\n' +
      '괜찮으시면 회신 부탁드립니다. 감사합니다.';
    return 'mailto:' + String(c.email || '') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }

  function contactHtml(c) {
    var out = [];
    if (c.email) {
      out.push('<span class="email" title="' + esc(c.email) + '">' + esc(c.email) + '</span>');
      out.push('<button type="button" class="btn btn-ghost" data-seed-copy="' + esc(c.email) + '">' +
        '<svg width="13" height="13" aria-hidden="true"><use href="#i-copy"/></svg> 복사</button>');
      out.push('<a class="btn btn-primary" href="' + esc(mailto(c)) + '">' +
        '<svg width="13" height="13" aria-hidden="true"><use href="#i-mail"/></svg> 메일 보내기</a>');
    }
    if (c.insta) {
      var h = String(c.insta).replace(/^@/, '');
      out.push('<span class="email">@' + esc(h) + '</span>');
      out.push('<button type="button" class="btn btn-ghost" data-seed-copy="' + esc(h) + '">복사</button>');
      out.push('<a class="btn btn-outline" href="https://www.instagram.com/' + encodeURIComponent(h) + '" target="_blank" rel="noopener">인스타 열기</a>');
    }
    if (!c.email && !c.insta) {
      out.push('<span class="seed-none">공개 연락처 없음 · 채널 소개에서 문의</span>');
      out.push('<a class="btn btn-outline" href="https://www.youtube.com/channel/' + esc(c.channelId) + '/about" target="_blank" rel="noopener">채널 정보</a>');
    }
    return out.join('');
  }

  function cardHtml(c, i, locked) {
    var chanUrl = 'https://www.youtube.com/channel/' + c.channelId;
    var inner = '' +
      '<div class="seed-head">' +
        '<div class="seed-ava">' + esc((c.title || '?').slice(0, 1)) + '</div>' +
        '<div style="min-width:0">' +
          '<span class="seed-name">' + esc(c.title) + '</span>' +
          '<span class="seed-handle">' + (c.handle ? esc(String(c.handle).replace(/^@/, '@')) + ' · ' : '') + '구독자 ' + fmt(c.subs) + '명</span>' +
        '</div>' +
      '</div>' +
      '<div class="seed-badges">' + c.tags.map(function (t) {
        return '<span class="chip-soft ' + t.cls + '">' + esc(t.text) + '</span>';
      }).join('') + '</div>' +
      '<div class="seed-metrics">' +
        metric('평균 조회수', fmt(c.avg) + '회', '구독자 대비 ' + r1(c.outlier) + 'x') +
        metric('최근 떡상', Math.round(c.boomRate * 100) + '%', '구독자 2배 이상 ' + (c.boomCount || 0) + '편') +
        metric('업로드', c.perWeek ? '주 ' + r1(c.perWeek) + '회' : '최근 ' + c.count + '편',
          c.perWeek ? '평균 ' + r1(c.gapDays) + '일 간격' : (c.count > 1 ? '주기 계산 중' : '주기 판단 불가')) +
      '</div>' +
      '<p class="seed-why"><b>추천 이유</b> · ' + esc(c.reason) + '</p>' +
      '<div class="seed-contact' + (locked ? ' seed-contact-locked' : '') + '">' +
        (locked
          ? '<span class="seed-mask">●●●●●●@●●●●●.com</span><span class="seed-none">멤버십에서 공개</span>' +
            '<button type="button" class="btn btn-primary sm" data-seed-unlock="1">잠금 해제</button>'
          : contactHtml(c)) +
      '</div>' +
      '<div class="seed-foot">' +
        '<a href="' + chanUrl + '" target="_blank" rel="noopener">채널 열기 ↗</a>' +
        '<span class="seed-handle">최근 ' + c.count + '편 기준' + (c.engagement ? ' · 참여율 ' + (c.engagement * 100).toFixed(1) + '%' : '') + '</span>' +
      '</div>';

    var head = '<span class="seed-rank">' + (locked ? '🔒' : 'FREE') + ' · ' + (i + 1) + '위</span>';

    if (!locked) {
      return '<article class="seed-card free" data-seed-card="' + i + '">' + head + inner + '</article>';
    }
    /* 잠금 카드도 수치·추천 이유는 그대로 보여 주고, 연락처만 가린다 */
    return '<article class="seed-card locked" data-seed-card="' + i + '">' + head + inner + '</article>';
  }

  function ctaHtml(total, free) {
    var m = SC.membership || {};
    return '<section class="seed-cta">' +
      '<div>' +
        '<h3>전체 ' + total + '명의 연락처·이메일을 한 번에 열기</h3>' +
        '<p>무료로는 상위 ' + free + '명까지 보실 수 있습니다. ' + esc(m.name || '기업 시딩 멤버십') + '에서 ' +
          '남은 ' + Math.max(0, total - free) + '명의 공개 이메일·인스타·채널 링크를 CSV로 받아 바로 시딩 메일을 보낼 수 있습니다.</p>' +
        '<div class="seed-cta-tags">' + (m.bullets || []).map(function (b) { return '<span>' + esc(b) + '</span>'; }).join('') + '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-primary" data-seed-membership="1">멤버십 신청 · 전체 열기</button>' +
    '</section>';
  }

  /* 상위 N명 정밀 분석: 채널 액션(최근 영상 100편)으로 지표를 다시 계산 */
  var enrichState = { running: false, done: 0, total: 0 };

  function applyChannel(c, ch) {
    if (!ch) return;
    c.subs = Number(ch.subs) || c.subs;
    c.title = ch.title || c.title;
    c.handle = ch.handle || c.handle;
    if (ch.thumbnail) c.thumb = ch.thumbnail;
    if (ch.contact) {
      c.email = ch.contact.email || c.email;
      c.insta = ch.contact.insta || c.insta;
    }
    var vids = (ch.shorts || []).map(function (v) {
      return {
        id: v.id, title: v.title, views: Number(v.views) || 0,
        likes: Number(v.likes) || 0, comments: Number(v.comments) || 0,
        publishedAt: v.publishedAt, durationSec: Number(v.durationSec) || 0,
        thumb: v.thumb || ''
      };
    }).filter(function (v) { return v.id; });
    if (vids.length) c.videos = vids;
    c.enriched = true;
    recalc(c);
  }

  function enrich(list) {
    var API = root.SD_API;
    if (!API || !API.channelInfo || !list.length) { enrichState.running = false; return; }
    enrichState = { running: true, done: 0, total: list.length };
    render();
    var queue = list.slice();
    var BATCH = 4;

    function worker() {
      if (!queue.length) return Promise.resolve();
      var c = queue.shift();
      return API.channelInfo(c.channelId).then(function (ch) {
        applyChannel(c, ch);
      }, function () {
        c.enrichFailed = true;
      }).then(function () {
        enrichState.done++;
        if (enrichState.done % 2 === 0) render();
        return worker();
      });
    }
    var runners = [];
    for (var i = 0; i < BATCH; i++) runners.push(worker());
    Promise.all(runners).then(function () {
      enrichState.running = false;
      /* 구독자 조건이 바뀐 후보는 다시 걸러낸다 */
      var maxSubs = Number(SC.maxSubs) || 10000;
      var minSubs = Number(SC.minSubs) || 0;
      state.candidates = state.candidates.filter(function (c) {
        return c.subs > 0 && c.subs < maxSubs && c.subs >= minSubs;
      });
      state.candidates.sort(function (a, b) { return b.score - a.score; });
      render();
    });
  }

  function render() {
    var box = $('seedBody');
    if (!box) return;

    if (state.platform === 'instagram') { box.innerHTML = igHtml(); bindIg(box); return; }

    if (!state.done) {
      box.innerHTML = '<div class="seed-empty"><b style="display:block;font-size:15px;color:#0C1626;margin-bottom:6px">찾고 싶은 키워드를 넣어 보세요</b>' +
        '예: 남성 그루밍 · 미용실 · 인테리어 · 헬스·식단 · 1인 카페<br>' +
        '유튜브 공식 API로 <b>구독자 1만 미만</b> 채널만 골라 조회수 배율·떡상 비율·연락처를 계산합니다.</div>';
      return;
    }
    if (!state.candidates.length) {
      box.innerHTML = '<div class="seed-empty"><b style="display:block;font-size:15px;color:#0C1626;margin-bottom:6px">조건에 맞는 1만 미만 채널을 찾지 못했습니다</b>' +
        '키워드를 넓게(예: "남성 스타일링" → "남자 머리") 잡거나 기간을 90일로 늘려 다시 시도해 주세요.<br>' +
        '검색 결과의 채널 중 구독자 1만 미만이 없을 수 있습니다.</div>';
      return;
    }

    var list = sorted();
    var free = Number(SC.freeCount) || 4;
    var cards = list.map(function (c, i) { return cardHtml(c, i, i >= free); }).join('');
    var cta = list.length > free ? ctaHtml(list.length, free) : '';

    var contacts = list.filter(function (c) { return c.email || c.insta; }).length;
    box.innerHTML = '' +
      '<div class="seed-summary">' +
        '<div><h2>“' + esc(state.q) + '” 협찬 유망주 <b>' + list.length + '명</b></h2>' +
          '<p>구독자 1만 미만 · 최근 ' + state.days + '일 영상 기준 · 공개 연락처 보유 ' + contacts + '명 · 무료 열람 ' + Math.min(free, list.length) + '명' +
            (enrichState.running ? ' · <b>상위 ' + enrichState.total + '명 정밀 분석 중… (' + enrichState.done + '/' + enrichState.total + ')</b>' : ' · 상위 ' + Math.min(Number(SC.enrichCount) || 8, list.length) + '명 정밀 분석 완료') +
          '</p></div>' +
        '<div class="seed-summary-r">' +
          '<label class="seed-filter"><input type="checkbox" id="seedOnlyContact"' + (state.onlyContact ? ' checked' : '') + '> 연락처 있는 채널만</label>' +
          '<div class="ed-seg ed-seg-tight" id="seedSort">' +
            '<button type="button" data-seed-sort="score" class="' + (state.sort === 'score' ? 'on' : '') + '"><b>가성비</b></button>' +
            '<button type="button" data-seed-sort="outlier" class="' + (state.sort === 'outlier' ? 'on' : '') + '"><b>조회수 배율</b></button>' +
            '<button type="button" data-seed-sort="recent" class="' + (state.sort === 'recent' ? 'on' : '') + '"><b>최근 업로드</b></button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="seed-grid">' + cards + cta + '</div>' +
      '<p class="rm-note" style="margin-top:14px">· 평균 조회수는 검색으로 확인된 최근 ' + state.days + '일 영상 기준이라 실제 채널 전체 평균과 다를 수 있습니다.<br>' +
        '· 연락처는 채널 설명란에 공개된 값만 사용합니다. 메일 발송 전 상대 채널의 협업 정책을 확인하세요.</p>';

    bindCards(box);
  }

  function sorted() {
    var arr = state.candidates.slice();
    if (state.onlyContact) arr = arr.filter(function (c) { return !!(c.email || c.insta); });
    if (state.sort === 'outlier') arr.sort(function (a, b) { return b.outlier - a.outlier; });
    else if (state.sort === 'recent') arr.sort(function (a, b) { return (a.daysSince || 999) - (b.daysSince || 999); });
    else arr.sort(function (a, b) { return b.score - a.score; });
    return arr;
  }

  function bindCards(box) {
    box.querySelectorAll('[data-seed-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-seed-copy');
        if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
          root.navigator.clipboard.writeText(v).then(function () {
            if (root.SD_UI) root.SD_UI.toast('복사했습니다: ' + v, 'ok');
          }, function () { if (root.SD_UI) root.SD_UI.toast('복사하지 못했습니다.', 'error'); });
        } else if (root.SD_UI) root.SD_UI.toast(v + ' 를 길게 눌러 복사하세요.');
      });
    });
    box.querySelectorAll('[data-seed-unlock]').forEach(function (b) {
      b.addEventListener('click', openMembership);
    });
    box.querySelectorAll('[data-seed-membership]').forEach(function (b) {
      b.addEventListener('click', openMembership);
    });
    var oc = $('seedOnlyContact');
    if (oc) oc.addEventListener('change', function () { state.onlyContact = !!oc.checked; render(); });
    box.querySelectorAll('[data-seed-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.sort = b.getAttribute('data-seed-sort');
        render();
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 3. 인스타그램 (수동 DB · 솔직한 안내)                                */
  /* ------------------------------------------------------------------ */
  function igHtml() {
    var list = state.ig || [];
    return '' +
      '<section class="seed-ig-note">' +
        '<h3>인스타그램 1만 미만 후보 · 수동 DB</h3>' +
        '<p>인스타그램은 <b>공개 검색 API가 없어 자동 수집을 하지 않습니다.</b> 여기서는 담당자가 직접 저장한 후보만 보여 줍니다. ' +
          '유튜브는 실시간 API로 자동 분석되지만, 인스타는 계정 단위 수동 등록·관리 방식입니다.</p>' +
        '<ul>' +
          '<li>자동 팔로워/조회수 수집 없음 — 숫자는 담당자가 확인해 직접 입력</li>' +
          '<li>등록한 후보는 이 브라우저에만 저장됩니다(서버 전송 없음)</li>' +
          '<li>정식 오픈 시 시딩 DB 연동을 준비 중입니다</li>' +
        '</ul>' +
      '</section>' +
      '<section class="seed-ig-note" style="margin-top:12px">' +
        '<h3>후보 직접 추가</h3>' +
        '<div class="seed-ig-form">' +
          '<input id="igHandle" type="text" placeholder="@인스타 계정">' +
          '<input id="igFollowers" type="text" inputmode="numeric" placeholder="팔로워 수 (예: 4200)">' +
          '<input id="igCategory" type="text" placeholder="카테고리 (예: 남성 그루밍)">' +
          '<input id="igContact" type="text" placeholder="연락처 (DM·이메일)">' +
          '<button type="button" class="btn btn-primary sm" id="igAdd">후보 저장</button>' +
        '</div>' +
        (list.length
          ? '<div class="seed-ig-list">' + list.map(function (x, i) {
              return '<div class="seed-ig-item"><div><b>@' + esc(String(x.handle).replace(/^@/, '')) + '</b>' +
                '<span>' + esc(x.category || '카테고리 없음') + ' · 팔로워 ' + fmt(x.followers) + '명 · ' + esc(x.contact || '연락처 없음') + '</span></div>' +
                '<button type="button" class="btn btn-ghost sm" data-ig-del="' + i + '">삭제</button></div>';
            }).join('') + '</div>'
          : '<p class="seed-none" style="margin-top:12px">아직 저장한 후보가 없습니다.</p>') +
      '</section>';
  }

  function bindIg(box) {
    var add = $('igAdd');
    if (add) add.addEventListener('click', function () {
      var handle = ($('igHandle').value || '').trim();
      if (!handle) { if (root.SD_UI) root.SD_UI.toast('인스타 계정을 입력해 주세요.', 'error'); return; }
      var f = Number(String($('igFollowers').value || '').replace(/[^0-9]/g, '')) || 0;
      if (f >= (Number(SC.maxSubs) || 10000)) {
        if (root.SD_UI) root.SD_UI.toast('1만 미만 계정만 등록할 수 있습니다. (입력 ' + f.toLocaleString('ko-KR') + '명)', 'error');
        return;
      }
      state.ig.unshift({
        handle: handle, followers: f,
        category: ($('igCategory').value || '').trim(),
        contact: ($('igContact').value || '').trim(),
        ts: Date.now()
      });
      saveIg();
      render();
      if (root.SD_UI) root.SD_UI.toast('인스타 후보를 저장했습니다.', 'ok');
    });
    box.querySelectorAll('[data-ig-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.ig.splice(Number(b.getAttribute('data-ig-del')), 1);
        saveIg();
        render();
      });
    });
  }

  function loadIg() {
    try {
      var raw = root.localStorage.getItem(LS_IG);
      state.ig = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(state.ig)) state.ig = [];
    } catch (e) { state.ig = []; }
  }
  function saveIg() {
    try { root.localStorage.setItem(LS_IG, JSON.stringify(state.ig.slice(0, 200))); } catch (e) {}
  }

  /* ------------------------------------------------------------------ */
  /* 4. 실행                                                            */
  /* ------------------------------------------------------------------ */
  function loadingHtml(q) {
    var sk = '';
    for (var i = 0; i < 4; i++) sk += '<div class="seed-card"><div class="skel" style="height:18px;width:60%"></div><div class="skel" style="height:44px;margin-top:10px"></div><div class="skel" style="height:60px;margin-top:10px"></div></div>';
    return '<div class="search-loading"><div class="spinner" role="status" aria-live="polite"></div>' +
      '<p><b>“' + esc(q) + '”</b> 1만 미만 채널을 찾고 있습니다…</p>' +
      '<p class="loading-sub">영상 검색 → 채널 필터(1만 미만) → 조회수·주기·연락처 계산 (5~15초)</p></div>' +
      '<div class="seed-grid">' + sk + '</div>';
  }

  function cacheKey(q, days) { return SS_CACHE + ':' + q + ':' + days; }
  function cacheGet(q, days) {
    try {
      var raw = root.sessionStorage.getItem(cacheKey(q, days));
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.ts) return null;
      if (Date.now() - o.ts > (Number(SC.cacheMinutes) || 30) * 60000) return null;
      return o.data;
    } catch (e) { return null; }
  }
  function cacheSet(q, days, data) {
    try { root.sessionStorage.setItem(cacheKey(q, days), JSON.stringify({ ts: Date.now(), data: data })); } catch (e) {}
  }

  function run(q) {
    if (state.busy) return;
    var query = String(q || '').trim();
    var err = $('seedError');
    if (err) err.textContent = '';
    if (!query) {
      if (err) err.textContent = '찾고 싶은 카테고리나 키워드를 입력해 주세요. 예) 남성 그루밍';
      if ($('seedQ')) $('seedQ').focus();
      return;
    }
    if (state.platform === 'instagram') { render(); return; }

    state.q = query;
    state.days = Number($('seedDays') ? $('seedDays').value : 90) || 90;
    var hit = cacheGet(query, state.days);
    if (hit) {
      state.candidates = buildCandidates(hit);
      state.done = true;
      render();
      if (state.candidates.length) enrich(state.candidates.slice(0, Number(SC.enrichCount) || 8));
      return;
    }

    state.busy = true;
    var box = $('seedBody');
    if (box) box.innerHTML = loadingHtml(query);
    var API = root.SD_API;

    API.search(query, state.days, 'outlier').then(function (s) {
      /* 결과가 너무 적고 90일이 아니면 90일로 한 번 더 (캐시되면 무료) */
      if ((s.videos || []).length < 12 && state.days < 90) {
        return API.search(query, 90, 'outlier').then(function (s2) {
          if ((s2.videos || []).length > (s.videos || []).length) {
            state.days = 90;
            if ($('seedDays')) $('seedDays').value = '90';
            return s2;
          }
          return s;
        }, function () { return s; });
      }
      return s;
    }).then(function (s) {
      state.busy = false;
      state.done = true;
      cacheSet(query, state.days, s);
      state.candidates = buildCandidates(s);
      state.enriched = false;
      render();
      if (state.candidates.length) enrich(state.candidates.slice(0, Number(SC.enrichCount) || 8));
      if (root.SD_STORE && root.SD_STORE.logEvent) {
        root.SD_STORE.logEvent({
          event: '시딩검색', channelTitle: '협찬 유망주: ' + query.slice(0, 50),
          dataSource: 'proxy', score: state.candidates.length
        });
      }
    }).catch(function (e) {
      state.busy = false;
      state.done = false;
      var b = $('seedBody');
      if (b) {
        b.innerHTML = '<div class="seed-empty"><b style="display:block;color:#B42318;margin-bottom:6px">' +
          esc((e && e.message) || '유망주를 찾지 못했습니다.') + '</b>' +
          esc((e && e.hint) || '잠시 후 다시 시도해 주세요.') + '</div>';
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 5. 멤버십 신청 모달                                                 */
  /* ------------------------------------------------------------------ */
  function openMembership() {
    var UI = root.SD_UI, API = root.SD_API;
    if (!UI || !UI.openModal) return;
    var m = SC.membership || {};
    var total = state.candidates.length;
    var free = Number(SC.freeCount) || 4;
    var price = m.price ? m.price : '상담 후 안내';

    UI.openModal('' +
      '<h2 id="modalTitle">' + esc(m.name || '기업 시딩 멤버십') + ' 신청</h2>' +
      '<div class="mem-head"><span class="mem-price">' + esc(price) + '</span>' +
        '<span class="seed-handle">전체 ' + total + '명 중 ' + Math.max(0, total - free) + '명 잠금 해제</span></div>' +
      '<ul class="mem-list">' + (m.bullets || []).map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul>' +
      '<p class="ci-note">' + esc(m.note || '결제는 상담 후 진행됩니다.') + '</p>' +
      '<form id="memForm" novalidate>' +
        '<div class="field"><label for="memName">담당자 이름 <em class="req">필수</em></label><input id="memName" type="text" maxlength="40" placeholder="홍길동" data-autofocus></div>' +
        '<div class="field"><label for="memCompany">회사·브랜드 <em class="req">필수</em></label><input id="memCompany" type="text" maxlength="60" placeholder="예) 모이르"></div>' +
        '<div class="field"><label for="memContact">연락처 <em class="req">필수</em></label><input id="memContact" type="text" maxlength="60" placeholder="010-0000-0000 또는 이메일"></div>' +
        '<div class="field"><label for="memMemo">찾는 카테고리 <span class="opt">선택</span></label><textarea id="memMemo" rows="2" maxlength="500" placeholder="예) 남성 그루밍 1만 미만 20명"></textarea></div>' +
        '<label class="ag-consent"><input type="checkbox" id="memConsent"><span>개인정보 수집·이용에 동의합니다 <em class="req">필수</em></span></label>' +
        '<p class="err-inline" id="memErr" role="alert"></p>' +
        '<div class="modal-actions"><button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
          '<button type="submit" class="btn btn-primary" id="memSubmit">신청 접수</button></div>' +
      '</form>', {
      onOpen: function (mm) {
        var form = mm.querySelector('#memForm');
        form.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var name = mm.querySelector('#memName').value.trim();
          var company = mm.querySelector('#memCompany').value.trim();
          var contact = mm.querySelector('#memContact').value.trim();
          var consent = mm.querySelector('#memConsent').checked;
          var err = mm.querySelector('#memErr');
          err.textContent = '';
          if (name.length < 2) { err.textContent = '담당자 이름을 2자 이상 입력해 주세요.'; return; }
          if (company.length < 2) { err.textContent = '회사·브랜드를 입력해 주세요.'; return; }
          if (contact.length < 5) { err.textContent = '연락처를 확인해 주세요.'; return; }
          if (!consent) { err.textContent = '개인정보 수집·이용 동의에 체크해 주세요.'; return; }

          var btn = mm.querySelector('#memSubmit');
          btn.disabled = true; btn.textContent = '접수 중…';
          API.agency({
            name: name, contact: contact,
            package: (m.name || '기업 시딩 멤버십'), packageKey: 'seeding',
            captionStyle: '', videoUrl: '', videoTitle: '',
            cutSummary: '협찬 유망주 ' + total + '명 (키워드: ' + state.q + ') · ' + company,
            memo: '[시딩 멤버십] ' + company + ' / ' + (mm.querySelector('#memMemo').value.trim()),
            consentPrivacy: true, consentMarketing: false,
            utm: root.SD_STORE ? root.SD_STORE.captureUtm() : {},
            ref: doc.referrer || ''
          }).then(function (a) {
            var body = doc.getElementById('modalBody');
            body.innerHTML = '<div class="ag-done"><div class="ag-done-icon"><svg width="26" height="26" aria-hidden="true"><use href="#i-check"/></svg></div>' +
              '<h2 id="modalTitle">멤버십 신청이 접수됐습니다</h2>' +
              '<p class="ag-receipt">접수번호 <b>' + esc((a && a.id) || '-') + '</b></p>' +
              '<p class="sub">담당자가 1영업일 안에 연락드리고, 전체 유망주 목록·CSV 전달 방법을 안내드립니다.</p>' +
              (a && a.duplicate ? '<p class="ag-dup">같은 내용으로 이미 접수된 신청이 있어 기존 접수번호를 보여드렸습니다.</p>' : '') +
              '<div class="modal-actions"><button type="button" class="btn btn-primary" data-close="1">닫기</button></div></div>';
            if (root.SD_UI) root.SD_UI.toast('멤버십 신청이 접수됐습니다.', 'ok');
          }).catch(function (e2) {
            btn.disabled = false; btn.textContent = '신청 접수';
            err.textContent = ((e2 && e2.message) || '접수에 실패했습니다.') + ' 잠시 후 다시 시도해 주세요.';
          });
        });
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 6. 배선                                                            */
  /* ------------------------------------------------------------------ */
  function setPlatform(p) {
    state.platform = p === 'instagram' ? 'instagram' : 'youtube';
    var box = $('seedPlatform');
    if (box) Array.prototype.forEach.call(box.querySelectorAll('[data-platform]'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-platform') === state.platform);
    });
    var form = $('formSeed');
    if (form) form.style.display = state.platform === 'instagram' ? 'none' : '';
    var chips = $('seedChips');
    if (chips) chips.style.display = state.platform === 'instagram' ? 'none' : '';
    render();
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    loadIg();
    var form = $('formSeed');
    if (form) form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      run($('seedQ').value);
    });
    if ($('seedQ')) $('seedQ').addEventListener('input', function () { if ($('seedError')) $('seedError').textContent = ''; });
    if ($('seedDays')) $('seedDays').addEventListener('change', function () {
      if (state.done && state.q) run(state.q);
    });
    doc.querySelectorAll('[data-seed-kw]').forEach(function (b) {
      b.addEventListener('click', function () {
        if ($('seedQ')) { $('seedQ').value = b.getAttribute('data-seed-kw'); $('seedQ').focus(); }
      });
    });
    var box = $('seedPlatform');
    if (box) box.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-platform]');
      if (b) setPlatform(b.getAttribute('data-platform'));
    });
    setPlatform('youtube');
  }

  root.SD_SEED = {
    bind: bind, run: run, render: render, setPlatform: setPlatform,
    state: state,
    _build: buildCandidates,
    _openMembership: openMembership,
    _reason: reasonFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
