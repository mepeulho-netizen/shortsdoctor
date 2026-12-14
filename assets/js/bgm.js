/* =====================================================================
   쇼츠닥터 v7 · BGM 라이브러리 + 영상 맞춤 추천
   ---------------------------------------------------------------------
   · 곡 목록: config.js 기본 4곡 + assets/js/bgm-catalog.js (tools/make_bgm.py 로 합성한 CC0 곡)
   · 추천: 제목·자막·파일명 키워드 → 콘텐츠 태그, 편집 템포/스타일 → 에너지
           두 가지를 점수로 합쳐 서로 다른 장르 4곡을 고릅니다.
   ===================================================================== */
(function (root) {
  'use strict';

  var CFG = root.SD_CONFIG || {};
  var ECFG = CFG.EDIT || {};
  var LIB = root.SD_BGM_LIB || { genres: [], tracks: [] };

  var GENRES = {};
  (LIB.genres || []).forEach(function (g) { GENRES[g.key] = g; });
  var BASE = (ECFG.bgmTracks || []).map(function (t) {
    var o = {};
    for (var k in t) o[k] = t[k];
    o.base = true;
    return o;
  });
  var ALL = BASE.concat(LIB.tracks || []);
  var BY = {};
  ALL.forEach(function (t) { BY[t.key] = t; });

  /* 콘텐츠 키워드 → 곡 태그 */
  var KW = [
    [/요리|레시피|먹방|맛집|음식|디저트|카페|베이킹|라면|밥|커피|간식|편의점/, ['요리', '먹방', '카페'], '요리·먹방'],
    [/운동|헬스|다이어트|홈트|러닝|축구|농구|야구|골프|스포츠|근육|스트레칭/, ['운동', '스포츠'], '운동·스포츠'],
    [/여행|해외|호텔|바다|캠핑|여름|휴가|비행|공항|제주/, ['여행', '여름', '캠핑', '휴가'], '여행'],
    [/뷰티|메이크업|화장|피부|헤어|왁스|머리|볼륨|스타일링|네일|향수/, ['뷰티'], '뷰티·헤어'],
    [/패션|코디|옷|룩|신발|스니커즈|쇼핑|하울/, ['패션', '쇼핑'], '패션·쇼핑'],
    /* 짧은 단어는 다른 낱말 속에 끼어 있으면 오인식됨: 그냥(냥)·아이폰(아이)·컨트롤(롤)·산책(책)·돈까스(돈) */
    [/강아지|고양이|댕댕|냥이|냥냥|집사|반려|펫/, ['반려동물'], '반려동물'],
    [/아이(?!폰|패드|템|디어|돌|콘|스|언|큐|라인)|육아|아기|키즈|가족|엄마|아빠/, ['아이', '가족'], '가족·육아'],
    [/게임|(^|[^트])롤(?!러|빵|케)|배그|플스|닌텐도|피파/, ['게임'], '게임'],
    [/아이폰|갤럭시|노트북|테크|가전|언박싱|개봉|리뷰|후기|비교/, ['테크', '언박싱', '리뷰', '비교'], '리뷰·언박싱'],
    [/자동차|차량|드라이브|바이크|오토바이/, ['자동차'], '자동차'],
    [/주식|경제|돈(?!까스|가스|키호테)|부동산|재테크|투자|코인|뉴스|이슈|정책/, ['경제', '뉴스', '이슈'], '경제·이슈'],
    [/꿀팁|방법|하는\s?법|정리|팁|노하우|알려|설명|정보/, ['정보', '꿀팁'], '정보·꿀팁'],
    [/공부|시험|자격증|영어|독서|(^|[^산])책(?!상|임)/, ['공부'], '공부'],
    [/동기|성공|자기계발|습관|루틴|도전|목표/, ['동기부여', '자기계발'], '동기부여'],
    [/감동|사연|눈물|비포|애프터|변신|졸업|추억|고마/, ['감동', '비포애프터', '사연'], '감동·변신'],
    [/웃긴|ㅋㅋ|레전드|몰카|예능|개그|웃음/, ['웃긴', '예능'], '예능·웃음'],
    [/공포|미스터리|반전|실험|충격|소름|사건/, ['미스터리', '반전', '실험'], '반전·미스터리'],
    [/힐링|자연|asmr|ASMR|명상|수면|풍경|산책/, ['힐링', '자연', 'ASMR'], '힐링'],
    [/춤|댄스|챌린지|파티|클럽/, ['댄스', '챌린지', '파티'], '댄스·챌린지'],
    [/브이로그|일상|하루|vlog|VLOG|출근|자취/, ['브이로그', '일상'], '브이로그·일상']
  ];
  var DEFAULT_GENRES = { lofi: 1, acoustic: 1, house: 1, news: 1 };

  function genreLabel(key) {
    var g = GENRES[key];
    if (g) return g.label;
    return { lofi: '로파이 칠', trap: '트랩 텐션', acoustic: '어쿠스틱 브이로그', news: '뉴스·정보 비트' }[key] || key || '';
  }

  function textTags(text) {
    var tags = {}, hits = [];
    var s = String(text || '');
    KW.forEach(function (row) {
      if (row[0].test(s)) {
        row[1].forEach(function (t) { tags[t] = 1; });
        hits.push(row[2]);
      }
    });
    return { tags: tags, hits: hits };
  }

  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 10000;
  }

  function overlap(t, tags) {
    var n = 0, hit = '';
    (t.tags || []).forEach(function (x) { if (tags[x]) { n++; if (!hit) hit = x; } });
    return { n: n, hit: hit };
  }

  /**
   * ctx: { text, energy(1~5|null), shuffle(정수) }
   * 반환: [{ track, reason, score }] — 서로 다른 장르 n곡
   */
  function recommend(ctx, n) {
    ctx = ctx || {};
    n = n || 4;
    var tt = textTags(ctx.text);
    var hasTags = Object.keys(tt.tags).length > 0;
    var target = Number(ctx.energy) || 0;
    var shuffle = Number(ctx.shuffle) || 0;
    var scored = ALL.map(function (t) {
      var ov = overlap(t, tt.tags);
      var e = Number(t.energy) || 3;
      var s = ov.n * 3;
      if (target) s -= Math.abs(e - target) * 1.1;
      if (!hasTags && DEFAULT_GENRES[t.genre]) s += 1.2;
      s += hash(t.key + ':' + shuffle) * (shuffle ? 2.2 : 0.6);
      return { track: t, score: s, ov: ov, e: e };
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    var out = [], seen = {};
    for (var i = 0; i < scored.length && out.length < n; i++) {
      var g = scored[i].track.genre || scored[i].track.key;
      if (seen[g]) continue;
      seen[g] = 1;
      out.push(scored[i]);
    }
    out.forEach(function (r) {
      var t = r.track;
      var why;
      if (r.ov.n) {
        var kw = tt.hits.filter(function (h) { return h.indexOf(r.ov.hit) >= 0; })[0] || tt.hits[0] || r.ov.hit;
        why = '‘' + kw + '’ 영상에 어울리는 ' + genreLabel(t.genre);
      } else if (target && Math.abs(r.e - target) <= 0.6) {
        why = target >= 4 ? '빠른 편집 템포에 맞는 에너지' : target <= 2 ? '차분한 편집 템포에 맞는 잔잔함' : '말소리를 가리지 않는 중간 에너지';
      } else {
        why = '쇼츠에 무난한 ' + ((t.moods || [])[0] || genreLabel(t.genre)) + ' 무드';
      }
      r.reason = why;
    });
    return out;
  }

  function search(q, genre) {
    q = String(q || '').trim().toLowerCase();
    return ALL.filter(function (t) {
      if (genre && t.genre !== genre) return false;
      if (!q) return true;
      var hay = [t.name, genreLabel(t.genre), (t.moods || []).join(' '), (t.tags || []).join(' '), t.desc || ''].join(' ').toLowerCase();
      return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
    });
  }

  function genreList() {
    var counts = {};
    ALL.forEach(function (t) { var g = t.genre || 'etc'; counts[g] = (counts[g] || 0) + 1; });
    var keys = (LIB.genres || []).map(function (g) { return g.key; });
    Object.keys(counts).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.filter(function (k) { return counts[k]; }).map(function (k) { return { key: k, label: genreLabel(k), count: counts[k] }; });
  }

  root.SD_BGM = {
    all: function () { return ALL; },
    count: function () { return ALL.length; },
    byKey: function (k) { return BY[k] || null; },
    genres: genreList,
    genreLabel: genreLabel,
    recommend: recommend,
    search: search,
    textTags: textTags
  };
})(typeof window !== 'undefined' ? window : globalThis);
