/* =====================================================================
   쇼츠닥터 코어 — 입력 파싱 · 진단 알고리즘 · 처방 생성 (순수 함수)
   ---------------------------------------------------------------------
   DOM 에 의존하지 않으므로 단위 테스트가 그대로 가능합니다.
   ===================================================================== */
(function (root) {
  'use strict';

  /* ============================ 1. 입력 파싱 ============================ */
  var VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  var HANDLE = /^@[A-Za-z0-9._-]{2,30}$/;
  var CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

  function parseInput(raw) {
    var input = String(raw == null ? '' : raw).trim();
    if (!input) {
      return { ok: false, reason: 'empty', message: '채널 주소나 쇼츠 링크를 입력해 주세요.' };
    }
    var text = input.replace(/\s+/g, '');

    if (HANDLE.test(text)) return { ok: true, kind: 'channel', handle: text.replace(/^@/, '') };
    if (CHANNEL_ID.test(text)) return { ok: true, kind: 'channel', channelId: text };

    var url = text;
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');

    var u;
    try { u = new URL(url); } catch (e) {
      return { ok: false, reason: 'invalid', message: '주소 형식을 알아볼 수 없습니다. 예) youtube.com/@채널명' };
    }
    var host = (u.hostname || '').toLowerCase().replace(/^www\./, '');
    var seg = u.pathname.split('/').filter(Boolean);

    if (host === 'youtu.be') {
      if (seg[0] && VIDEO_ID.test(seg[0])) return { ok: true, kind: 'video', videoId: seg[0] };
      return { ok: false, reason: 'invalid', message: 'youtu.be 뒤의 영상 ID를 확인해 주세요.' };
    }

    if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'music.youtube.com' &&
        host !== 'youtube-nocookie.com') {
      return {
        ok: false, reason: 'unsupported',
        message: '유튜브 주소만 진단할 수 있습니다. (youtube.com/@채널명 또는 youtube.com/shorts/영상ID)'
      };
    }

    if (seg[0] === 'shorts' || seg[0] === 'live' || seg[0] === 'embed' || seg[0] === 'v') {
      if (seg[1] && VIDEO_ID.test(seg[1])) return { ok: true, kind: 'video', videoId: seg[1] };
      return { ok: false, reason: 'invalid', message: '쇼츠 영상 주소에 영상 ID가 없습니다. 링크를 다시 복사해 주세요.' };
    }
    if (seg[0] === 'watch') {
      var v = u.searchParams.get('v');
      if (v && VIDEO_ID.test(v)) return { ok: true, kind: 'video', videoId: v };
      return { ok: false, reason: 'invalid', message: 'watch 주소에 영상 ID(v=)가 없습니다.' };
    }
    if (seg[0] === 'channel' && seg[1]) {
      if (CHANNEL_ID.test(seg[1])) return { ok: true, kind: 'channel', channelId: seg[1] };
      return { ok: false, reason: 'invalid', message: '채널 ID는 UC로 시작하는 24자리입니다.' };
    }
    if (seg[0] && seg[0].charAt(0) === '@') {
      var h = seg[0].replace(/^@/, '');
      if (h) return { ok: true, kind: 'channel', handle: h };
    }
    if ((seg[0] === 'c' || seg[0] === 'user') && seg[1]) {
      return { ok: true, kind: 'channel', username: decodeURIComponent(seg[1]) };
    }
    if (seg.length === 1 && seg[0] === '') {
      return { ok: false, reason: 'invalid', message: '채널 주소가 아니라 유튜브 홈입니다. 채널 주소를 넣어 주세요.' };
    }
    return {
      ok: false, reason: 'invalid',
      message: '채널 또는 쇼츠 주소를 찾지 못했습니다. 예) youtube.com/@채널명'
    };
  }

  /* ============================ 2. 유틸 ============================ */
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function num(n) { return typeof n === 'number' && isFinite(n) ? n : 0; }
  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mean(arr) {
    if (!arr.length) return 0;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += num(arr[i]);
    return s / arr.length;
  }
  function fmtNum(n) {
    n = Math.round(num(n));
    if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
    if (Math.abs(n) >= 1000) return n.toLocaleString('ko-KR');
    return String(n);
  }
  function daysSince(iso, now) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return 9999;
    return Math.floor(((now ? now.getTime() : Date.now()) - t) / 86400000);
  }
  function parseDuration(iso) {
    if (typeof iso === 'number') return iso;
    var m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
    if (!m) return 0;
    return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
  }
  function durLabel(sec) {
    sec = Math.round(num(sec));
    if (sec < 60) return sec + '초';
    var m = Math.floor(sec / 60), s = sec % 60;
    return s ? m + '분 ' + s + '초' : m + '분';
  }

  /* ============================ 3. 진단 ============================ */
  var WEIGHTS = { outlier: 30, consistency: 20, engagement: 25, format: 15, trend: 10 };
  var BENCH = {
    engagement: 0.06,     /* (좋아요+댓글)/조회수 — 쇼츠 상위권 기준 6% */
    weekly: 5,            /* 주 5편 이상이면 만점 */
    outlierTop3: 5,       /* 최근 쇼츠 중앙값 대비 상위 3개 평균 배율 5배면 만점 */
    titleLen: 35,         /* 모바일에서 잘리지 않는 제목 길이 */
    reachGood: 0.5        /* 구독자 대비 중앙 조회수 50% 이상이면 정상 노출 */
  };
  var HOOKS = ['이거', '왜', '모르면', '꼭', '실화', '충격', '비밀', '공식', '방법', '이유', '가지',
    '초', '분', '절대', '하지마', '꿀팁', '알고리즘', '떡상', '폭발', '저장', '공개', '최초',
    '역대', '주의', '경고', '진짜', '솔직', '리얼', '공짜', '무료', '돈', '월', '배', '단계', '루틴'];
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function bucketOf(sec) {
    if (sec < 30) return '<30';
    if (sec <= 60) return '30~60';
    return '60+';
  }
  var BUCKET_LABEL = { '<30': '30초 미만', '30~60': '30~60초', '60+': '60초 이상' };

  function gradeOf(total) {
    if (total >= 85) return 'S';
    if (total >= 70) return 'A';
    if (total >= 55) return 'B';
    if (total >= 40) return 'C';
    return 'D';
  }
  var GRADE_TEXT = {
    S: { label: '최상위', summary: '이미 터지는 구조를 갖고 있습니다. 지금 성과를 복제·확장하는 단계입니다.' },
    A: { label: '우수', summary: '기본기가 탄탄합니다. 한두 가지 축만 손보면 떡상 구간에 들어갑니다.' },
    B: { label: '보통', summary: '노출은 되지만 터지지 않습니다. 후킹과 업로드 리듬을 잡아야 합니다.' },
    C: { label: '미흡', summary: '채널 구조에 병목이 있습니다. 아래 처방 3가지를 먼저 처리하세요.' },
    D: { label: '위험', summary: '쇼츠 피드에서 거의 발견되지 않는 상태입니다. 기획부터 다시 세팅해야 합니다.' }
  };

  function analyzeChannel(channel, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var all = (channel.shorts || []).slice();
    var sorted = all.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });
    var recent = sorted.slice(0, opts.maxShorts || 50);

    var result = {
      channel: {
        id: channel.id, title: channel.title, handle: channel.handle,
        thumbnail: channel.thumbnail || '', subs: num(channel.subs),
        totalViews: num(channel.totalViews), videoCount: num(channel.videoCount),
        country: channel.country || '', source: channel.source || 'api'
      },
      counts: { shorts: sorted.length, recent: recent.length },
      generatedAt: now.toISOString()
    };

    if (!recent.length) {
      result.empty = true;
      result.score = { total: 0, grade: 'D', parts: [] };
      result.message = '이 채널에서 쇼츠(3분 이하 세로 영상)를 찾지 못했습니다. 최근 업로드가 일반 영상뿐이면 쇼츠 진단이 어렵습니다.';
      result.kpis = { outlierTop: 0, weekly: 0, engagement: 0 };
      result.rows = [];
      result.top = [];
      result.buckets = [];
      result.weekdays = [];
      result.recentBars = [];
      result.prescriptions = [];
      return result;
    }

    var views = recent.map(function (v) { return num(v.views); });
    var med = median(views) || 1;
    var avg = mean(views);
    var top3 = views.slice().sort(function (a, b) { return b - a; }).slice(0, 3);
    var top3avg = mean(top3);
    var outlierTop = Math.max.apply(null, views) / med;
    var outlierTop3 = top3avg / med;
    var subs = num(channel.subs);
    var reach = subs > 0 ? med / subs : 0;

    /* --- 3-1. 떡상 배율 (30) --- */
    var outRaw = WEIGHTS.outlier * clamp(Math.log(Math.max(outlierTop3, 1)) / Math.log(BENCH.outlierTop3), 0, 1);
    var reachPenalty = reach >= BENCH.reachGood ? 0 : (reach >= 0.2 ? 2 : 4);
    var outlierScore = clamp(outRaw - reachPenalty, 0, WEIGHTS.outlier);

    /* --- 3-2. 업로드 일관성 (20) --- */
    var n30 = sorted.filter(function (v) { return daysSince(v.publishedAt, now) <= 30; }).length;
    var n90 = sorted.filter(function (v) { return daysSince(v.publishedAt, now) <= 90; }).length;
    var w30 = n30 / 30 * 7;
    var w90 = n90 / 90 * 7;
    var consBase = 20 * clamp(((w30 * 0.6 + w90 * 0.4) / BENCH.weekly), 0, 1);
    var last = daysSince(sorted[0].publishedAt, now);
    var gapPenalty = last > 14 ? 6 : (last > 7 ? 3 : 0);
    var consScore = clamp(consBase - gapPenalty, 0, WEIGHTS.consistency);

    /* --- 3-3. 참여율 (25) --- */
    var totViews = 0, totLikes = 0, totComm = 0;
    for (var i = 0; i < recent.length; i++) {
      totViews += num(recent[i].views);
      totLikes += num(recent[i].likes);
      totComm += num(recent[i].comments);
    }
    var likeRate = totViews ? totLikes / totViews : 0;
    var commentRate = totViews ? totComm / totViews : 0;
    var engRate = likeRate + commentRate;
    var engScore = WEIGHTS.engagement * clamp(engRate / BENCH.engagement, 0, 1);

    /* --- 3-4. 길이·제목 패턴 (15) --- */
    var bmap = { '<30': [], '30~60': [], '60+': [] };
    recent.forEach(function (v) { bmap[bucketOf(num(v.durationSec))].push(num(v.views)); });
    var buckets = Object.keys(bmap).map(function (k) {
      return {
        key: k, label: BUCKET_LABEL[k], count: bmap[k].length,
        avg: Math.round(mean(bmap[k])), median: Math.round(median(bmap[k]))
      };
    }).filter(function (b) { return b.count > 0; });
    var best = null;
    buckets.forEach(function (b) {
      if (b.count < 2) return;
      if (!best || b.median > best.median) best = b;
    });
    if (!best && buckets.length) best = buckets[0];
    var coverage = best ? best.count / recent.length : 0;
    var bestLift = best && med ? best.median / med : 1;
    var lenScore = best
      ? 4 * clamp(coverage / 0.4, 0, 1) + 4 * clamp((bestLift - 1) / 0.5, 0, 1)
      : 3;

    var titleLens = recent.map(function (v) { return String(v.title || '').length; });
    var avgTitleLen = mean(titleLens);
    var over35 = titleLens.filter(function (l) { return l > BENCH.titleLen; }).length / recent.length;
    var numShare = recent.filter(function (v) { return /[0-9]/.test(v.title || ''); }).length / recent.length;
    var qShare = recent.filter(function (v) { return /[?？]/.test(v.title || '') || /(까|나요|을까|ㄹ까)/.test(v.title || ''); }).length / recent.length;
    var hookShare = recent.filter(function (v) {
      var t = String(v.title || '');
      for (var k = 0; k < HOOKS.length; k++) if (t.indexOf(HOOKS[k]) >= 0) return true;
      return false;
    }).length / recent.length;
    var titleScore = 2 * clamp((45 - avgTitleLen) / 10, 0, 1) +
      1.5 * clamp(numShare / 0.3, 0, 1) +
      1.5 * clamp(qShare / 0.2, 0, 1) +
      2 * clamp(hookShare / 0.4, 0, 1);
    var formatScore = clamp(lenScore + titleScore, 0, WEIGHTS.format);

    /* --- 3-5. 최근 추세 (10) --- */
    var trend = null, trendScore = 5;
    if (recent.length >= 12) {
      var r10 = mean(views.slice(0, 10));
      var p10 = mean(views.slice(10, 20));
      if (p10 > 0) {
        trend = (r10 - p10) / p10;
        trendScore = WEIGHTS.trend * clamp((r10 / p10 - 0.6) / 1.4, 0, 1);
      }
    }

    var parts = [
      { key: 'outlier', label: '떡상 배율', score: outlierScore, max: WEIGHTS.outlier,
        value: outlierTop3.toFixed(1) + '배',
        detail: '최근 ' + recent.length + '개 중 상위 3개 평균이 중앙값(' + fmtNum(med) + '회)의 ' + outlierTop3.toFixed(1) + '배' +
          (reachPenalty ? ' · 구독자 대비 조회 ' + Math.round(reach * 100) + '%로 노출 약함' : '') },
      { key: 'consistency', label: '업로드 일관성', score: consScore, max: WEIGHTS.consistency,
        value: '주 ' + (w30).toFixed(1) + '편',
        detail: '최근 30일 ' + n30 + '편 · 90일 ' + n90 + '편 · 마지막 업로드 ' + (last < 9000 ? last + '일 전' : '확인 불가') },
      { key: 'engagement', label: '참여율', score: engScore, max: WEIGHTS.engagement,
        value: (engRate * 100).toFixed(1) + '%',
        detail: '좋아요 ' + (likeRate * 100).toFixed(1) + '% + 댓글 ' + (commentRate * 100).toFixed(2) + '% (상위권 기준 ' + (BENCH.engagement * 100) + '%)' },
      { key: 'format', label: '길이·제목 패턴', score: formatScore, max: WEIGHTS.format,
        value: best ? best.label : '-',
        detail: '제목 평균 ' + Math.round(avgTitleLen) + '자 · 35자 초과 ' + Math.round(over35 * 100) + '% · 숫자 ' + Math.round(numShare * 100) + '% · 후킹어 ' + Math.round(hookShare * 100) + '%' },
      { key: 'trend', label: '최근 추세', score: trendScore, max: WEIGHTS.trend,
        value: trend === null ? '판단 불가' : (trend >= 0 ? '+' : '') + Math.round(trend * 100) + '%',
        detail: trend === null ? '영상이 12개 미만이라 추세를 계산하지 않았습니다' : '최근 10개 평균이 직전 10개 대비 ' + (trend >= 0 ? '상승' : '하락') }
    ];

    var total = Math.round(clamp(
      outlierScore + consScore + engScore + formatScore + trendScore, 0, 100));
    var grade = gradeOf(total);

    /* --- 3-6. 영상별 성과 --- */
    var rows = recent.map(function (v, idx) {
      var ratio = num(v.views) / med;
      var rate = num(v.views) ? (num(v.likes) + num(v.comments)) / num(v.views) : 0;
      var tag = ratio >= 3 ? '떡상' : ratio >= 1.5 ? '양호' : ratio >= 0.7 ? '보통' : '부진';
      return {
        i: idx + 1, id: v.id, title: v.title, publishedAt: v.publishedAt,
        daysAgo: daysSince(v.publishedAt, now), durationSec: num(v.durationSec),
        durationLabel: durLabel(v.durationSec), views: num(v.views), likes: num(v.likes),
        comments: num(v.comments), rate: rate, ratio: ratio, tag: tag,
        url: 'https://www.youtube.com/shorts/' + v.id,
        thumb: v.thumb || ''
      };
    });

    var top = rows.slice().sort(function (a, b) { return b.ratio - a.ratio; }).slice(0, 5);

    /* --- 3-7. 요일 성과 --- */
    var wd = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    recent.forEach(function (v) {
      var d = new Date(v.publishedAt);
      if (!isNaN(d.getTime())) wd[d.getDay()].push(num(v.views));
    });
    var weekdays = [0, 1, 2, 3, 4, 5, 6].map(function (d) {
      return { day: d, label: WEEKDAYS[d], count: wd[d].length, avg: Math.round(mean(wd[d])) };
    });
    var wdBest = weekdays.filter(function (w) { return w.count >= 2; })
      .sort(function (a, b) { return b.avg - a.avg; })[0] || null;

    /* --- 3-8. 차트용 최근 20개 --- */
    var recentBars = rows.slice(0, 20).reverse().map(function (r) {
      return { label: r.title, views: r.views, ratio: r.ratio, id: r.id };
    });

    result.score = {
      total: total, grade: grade, gradeLabel: GRADE_TEXT[grade].label,
      summary: GRADE_TEXT[grade].summary, parts: parts
    };
    result.kpis = {
      outlierTop: outlierTop, outlierTop3: outlierTop3, medianViews: Math.round(med),
      avgViews: Math.round(avg), weekly: w30, weekly90: w90,
      engagement: engRate, likeRate: likeRate, commentRate: commentRate,
      reach: reach, lastUploadDays: last, n30: n30, n90: n90,
      bestBucket: best ? best.label : '-', avgTitleLen: Math.round(avgTitleLen),
      over35Share: over35, trend: trend, bestWeekday: wdBest ? wdBest.label : ''
    };
    result.buckets = buckets;
    result.weekdays = weekdays;
    result.recentBars = recentBars;
    result.rows = rows;
    result.top = top;
    result.prescriptions = prescribe(result);
    return result;
  }

  /* ============================ 4. 처방 ============================ */
  function prescribe(r) {
    var p = r.score.parts, k = r.kpis, out = [];
    var byKey = {};
    p.forEach(function (x) { byKey[x.key] = x; });

    if (r.score.total >= 85) {
      return [
        {
          tag: '확장',
          title: '터진 영상의 구조를 그대로 복제하세요',
          finding: '상위 영상 배율 ' + k.outlierTop.toFixed(1) + '배 · 상위 3개 평균 ' + k.outlierTop3.toFixed(1) + '배로 이미 검증된 포맷이 있습니다.',
          action: '가장 잘 된 영상 1개를 골라 ① 첫 3초 문장 ② 자막 위치 ③ 길이를 그대로 두고 소재만 바꾼 2편을 7일 안에 올리세요.',
          expected: '검증된 포맷은 같은 조건에서 재현될 확률이 가장 높습니다. 상위 영상 대비 50% 성과만 나와도 채널 평균을 끌어올립니다.'
        },
        {
          tag: '리듬',
          title: '주 ' + Math.max(5, Math.round(k.weekly)) + '편 리듬을 90일 고정',
          finding: '현재 주 ' + k.weekly.toFixed(1) + '편 · 최근 30일 ' + k.n30 + '편.',
          action: '한 번에 3~5편을 만들어 예약 업로드로 2~3일 간격을 고정하세요. 업로드 요일은 ' + (k.bestWeekday || '성과 좋은 날') + '요일 중심으로 맞춥니다.',
          expected: '쇼츠는 업로드 간격이 일정할수록 신규 노출 테스트가 안정적으로 붙습니다.'
        },
        {
          tag: '수익화',
          title: '조회수를 상품·제휴로 연결',
          finding: '참여율 ' + (k.engagement * 100).toFixed(1) + '% · 중앙 조회수 ' + fmtNum(k.medianViews) + '회.',
          action: '상위 영상 설명과 고정 댓글에 ① 내 상품/서비스 링크 ② 제휴 링크 ③ 무료 자료(메일 수집) 중 하나를 반드시 넣으세요.',
          expected: '지금 구조는 조회수만 쌓이고 자산(구독자·메일·매출)이 남지 않습니다. 상위 영상 5개만 손봐도 전환 경로가 생깁니다.'
        }
      ];
    }

    /* 각 파트의 '잃은 점수'를 기준으로 후보 생성 */
    var cand = [];

    if (WEIGHTS.outlier - byKey.outlier.score > 3) {
      cand.push({
        w: (WEIGHTS.outlier - byKey.outlier.score) + 2, tag: '떡상',
        title: '편차를 만들지 못하고 있습니다 — 상위권 영상 배율을 끌어올리세요',
        finding: '상위 3개 평균 배율 ' + k.outlierTop3.toFixed(1) + '배(최고 ' + k.outlierTop.toFixed(1) + '배), 중앙값 ' + fmtNum(k.medianViews) + '회. 잘 된 영상과 평균 영상의 격차가 작습니다.',
        action: '① 첫 1초에 결론을 말하지 말고 결과 화면을 먼저 보여주기 ② 같은 주제를 3편으로 쪼개 연속 업로드 ③ 잘 된 영상의 제목·썸네일 문법을 다음 영상에 그대로 복사.',
        expected: '배율 ' + k.outlierTop3.toFixed(1) + '배 → 3배 이상이면 종합 점수 ' + Math.round((Math.log(3) / Math.log(5)) * 30 - (30 - byKey.outlier.score)) + '점대까지 회복됩니다.'
      });
    }
    if (WEIGHTS.engagement - byKey.engagement.score > 3) {
      cand.push({
        w: (WEIGHTS.engagement - byKey.engagement.score) + 2, tag: '참여율',
        title: '보고 넘어가는 영상입니다 — 좋아요·댓글·저장을 부르는 장치가 없습니다',
        finding: '참여율 ' + (k.engagement * 100).toFixed(1) + '% (좋아요 ' + (k.likeRate * 100).toFixed(1) + '% / 댓글 ' + (k.commentRate * 100).toFixed(2) + '%) — 쇼츠 상위권 기준 6%의 ' + Math.round(k.engagement / BENCH.engagement * 100) + '% 수준.',
        action: '① 영상 마지막 3초에 "이 중 뭐부터 해볼래?" 같은 선택형 질문 ② 본문 중간에 저장 유도 자막 1회 ③ 고정 댓글에 다음 편 예고.',
        expected: '참여율이 3%만 넘어도 추천 신호가 붙어 같은 영상의 조회수가 1.5~2배까지 벌어지는 사례가 흔합니다.'
      });
    }
    if (WEIGHTS.consistency - byKey.consistency.score > 3) {
      cand.push({
        w: (WEIGHTS.consistency - byKey.consistency.score) + 3, tag: '업로드',
        title: '업로드 간격이 들쭉날쭉합니다 — 리듬을 고정하세요',
        finding: '주 ' + k.weekly.toFixed(1) + '편(30일 ' + k.n30 + '편) · 마지막 업로드 ' + (k.lastUploadDays < 9000 ? k.lastUploadDays + '일 전' : '확인 불가') + '.',
        action: '주 5편을 목표로 최소 3일 간격을 지키세요. 3편을 한 번에 제작해 예약 업로드로 고정하면 빈 주가 사라집니다.',
        expected: '주 5편 리듬이 4주 유지되면 점수 ' + Math.round(WEIGHTS.consistency - byKey.consistency.score) + '점이 그대로 회복되고, 알고리즘 테스트 횟수도 5배가 됩니다.'
      });
    }
    if (WEIGHTS.format - byKey.format.score > 3) {
      var why = [];
      if (k.avgTitleLen > BENCH.titleLen) why.push('제목 평균 ' + k.avgTitleLen + '자(모바일 35자에서 잘림)');
      if (k.over35Share > 0.3) why.push('35자 초과 ' + Math.round(k.over35Share * 100) + '%');
      if (k.bestBucket !== '-') why.push('성과가 가장 좋은 구간 ' + k.bestBucket);
      cand.push({
        w: (WEIGHTS.format - byKey.format.score) + 1, tag: '포맷',
        title: '제목·길이가 성과 구간과 어긋납니다',
        finding: why.join(' · ') + '.',
        action: '① 제목은 35자 이내로 줄이고 숫자+궁금증 조합(예: "3초에 끝나는 OO 정리") ② 성과가 가장 좋은 길이(' + k.bestBucket + ')로 2주간 고정 ③ 첫 문장에 결과를 먼저 배치.',
        expected: '모바일에서 제목이 잘리지 않으면 클릭률이 오르고, 검증된 길이로 고정하면 평균 조회수가 안정됩니다.'
      });
    }
    if (k.trend !== null && k.trend < 0.1 && WEIGHTS.trend - byKey.trend.score > 2) {
      cand.push({
        w: (WEIGHTS.trend - byKey.trend.score) + 2, tag: '추세',
        title: '최근 영상이 직전보다 약해졌습니다',
        finding: '최근 10개 평균이 직전 10개 대비 ' + Math.round(k.trend * 100) + '% 변동.',
        action: '직전에 잘 나온 주제·형식을 그대로 한 번 더 쓰세요. 새 실험은 2주 쉬고 검증된 포맷으로 회복시킨 뒤 재개합니다.',
        expected: '하락 구간에서 새로운 시도를 늘리면 신호가 더 흐려집니다. 검증 포맷으로 먼저 바닥을 다지는 편이 빠릅니다.'
      });
    }
    if (k.reach > 0 && k.reach < BENCH.reachGood && WEIGHTS.outlier - byKey.outlier.score <= 3) {
      cand.push({
        w: 6, tag: '노출',
        title: '구독자 안에서만 소비됩니다 — 신규 시청자 유입 설계가 필요합니다',
        finding: '구독자 ' + fmtNum(r.channel.subs) + '명 대비 중앙 조회수 ' + fmtNum(k.medianViews) + '회(' + Math.round(k.reach * 100) + '%).',
        action: '쇼츠 피드용 주제(검색 수요가 있는 질문형)를 별도 트랙으로 운영하고, 영상 첫 2초에 맥락 설명을 넣어 처음 보는 시청자를 붙잡으세요.',
        expected: '구독자 비의존 조회가 늘면 같은 영상으로도 상위 노출 테스트가 반복됩니다.'
      });
    }
    if (!cand.length) {
      cand.push({
        w: 1, tag: '유지',
        title: '지금 구조를 유지하며 상위 영상만 강화하세요',
        finding: '다섯 지표가 모두 기준선 근처입니다.',
        action: '상위 영상 5개의 설명·고정 댓글에 전환 링크를 넣고, 같은 포맷으로 주 5편을 유지하세요.',
        expected: '지표가 고른 상태에서는 큰 변경보다 반복이 성과를 만듭니다.'
      });
    }
    cand.sort(function (a, b) { return b.w - a.w; });
    out = cand.slice(0, 3).map(function (c) {
      return { tag: c.tag, title: c.title, finding: c.finding, action: c.action, expected: c.expected };
    });
    return out;
  }

  var API = {
    parseInput: parseInput,
    analyzeChannel: analyzeChannel,
    parseDuration: parseDuration,
    fmtNum: fmtNum,
    durLabel: durLabel,
    gradeOf: gradeOf,
    clamp: clamp,
    median: median,
    mean: mean,
    BENCH: BENCH,
    WEIGHTS: WEIGHTS
  };
  root.SD = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
