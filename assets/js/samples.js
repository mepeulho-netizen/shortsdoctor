/* =====================================================================
   데모(샘플) 채널 3종 — API 키/백엔드 없이도 전체 기능을 검수할 수 있게 함
   ---------------------------------------------------------------------
   ※ 실제 채널이 아닙니다. 실제 API 응답과 동일한 스키마로 생성하며,
     화면에는 항상 '샘플 데이터' 배지가 붙습니다.
   ===================================================================== */
(function () {
  'use strict';

  /* 결정론적 난수 (같은 채널 = 항상 같은 결과) */
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  function pick(r, arr) { return arr[Math.floor(r() * arr.length) % arr.length]; }
  function gauss(r) { return (r() + r() + r() + r() - 2) / 2; } // 대략 -1..1
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) {
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) +
      'T' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':00.000Z';
  }
  function vid(seed, i) {
    var chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
    var r = rng(seed * 97 + i * 13);
    var out = '';
    for (var k = 0; k < 11; k++) out += chars[Math.floor(r() * chars.length)];
    return out;
  }

  /* 오늘 기준 (테스트 재현성을 위해 앱 시작 시각을 사용하되, 일 단위로 절삭) */
  var NOW = new Date();
  NOW.setUTCHours(9, 0, 0, 0);

  /* ---------------------------------------------------------------- */
  var PERSONAS = [
    {
      key: 'creator',
      id: chanId('creator'),
      handle: '@daily_miso',
      title: '하루한컷 미소',
      subs: 12400,
      totalViews: 4380000,
      videoCount: 214,
      country: 'KR',
      seed: 20260101,
      baseViews: 7200,
      subsBias: 0,
      durations: [17, 22, 26, 31, 28, 34, 24, 19, 41, 29],
      gapDays: [1, 1, 2, 1, 1, 2, 1, 3, 1, 2],
      lastUploadDays: 1,
      hitChance: 0.14,
      hitMul: 16,
      likeRate: 0.052,
      commentRate: 0.0042,
      titles: [
        '이거 모르면 쇼츠 3년 날립니다',
        '3초에 사람 붙잡는 첫문장 공식',
        '왜 내 쇼츠만 조회수가 안 나올까?',
        '월 300만 버는 계정의 공통점 3가지',
        '퇴근 후 30분으로 쇼츠 만드는 법',
        '조회수 1만에서 멈추는 진짜 이유',
        '쇼츠 편집, 이 순서만 지키세요',
        '돈 안 들이고 조회수 뽑는 법',
        '알고리즘한테 사랑받는 제목 쓰는 법',
        '이 자막 하나로 시청지속 2배',
        '초보가 가장 많이 하는 실수',
        '쇼츠 대박 난 날의 공통점',
        '하루 1개 올리면 생기는 일',
        '조회수 떡상하는 시간대 실화?',
        '영상 길이 몇 초가 좋을까?',
        '쇼츠로 100만 찍는 사람들의 습관',
        '첫 1초에 이걸 넣으세요',
        '저장 폭발하는 쇼츠 구조',
        '구독자 0명에서 시작하는 법',
        '쇼츠 조회수 0 나오는 이유 4가지'
      ]
    },
    {
      key: 'local',
      id: chanId('local'),
      handle: '@jeyang_hair',
      title: '자양동 헤어살롱 지음',
      subs: 3870,
      totalViews: 486000,
      videoCount: 96,
      country: 'KR',
      seed: 20260202,
      baseViews: 1250,
      subsBias: 0,
      durations: [48, 55, 62, 71, 58, 66, 44, 52, 60, 49],
      gapDays: [3, 3, 2, 5, 3, 4, 2, 6, 3, 3],
      lastUploadDays: 6,
      hitChance: 0.07,
      hitMul: 6,
      likeRate: 0.038,
      commentRate: 0.0026,
      titles: [
        '가을에 어울리는 남자 헤어스타일 추천드립니다 고객님들',
        '자양동 미용실에서 시술한 애즈펌 과정 영상입니다',
        '남성분들 머리 손질 어떻게 하시나요 같이 보실까요',
        '오늘 방문해주신 고객님 시술 전후 모습 공개합니다',
        '요즘 유행하는 댄디컷 스타일 보여드릴게요',
        '머리 볼륨 없을 때 셋팅하는 방법 알려드립니다',
        '자양동 헤어살롱 지음 새로 오픈했습니다',
        '남자 머리 왁스 바르는 순서 설명드립니다',
        '커트만으로 분위기 바꾸는 방법 공유합니다',
        '고객님 머리 스타일링 전체 과정 보여드립니다',
        '겨울철 두피 관리 어떻게 하면 좋을까요',
        '미용실에서 쓰는 드라이 기술 알려드립니다',
        '남성 펌 종류별 차이점 설명드릴게요',
        '오늘의 시술 기록 남겨봅니다',
        '손상모 관리 이렇게 하시면 됩니다',
        '단발병 오시는 분들께 드리는 조언'
      ]
    },
    {
      key: 'brand',
      id: chanId('brand'),
      handle: '@grooming_lab',
      title: '그루밍랩',
      subs: 21400,
      totalViews: 9820000,
      videoCount: 380,
      country: 'KR',
      seed: 20260303,
      baseViews: 23500,
      subsBias: 0,
      durations: [24, 28, 31, 35, 26, 22, 38, 29, 33, 27],
      gapDays: [1, 1, 1, 2, 1, 1, 1, 1, 2, 1],
      lastUploadDays: 1,
      hitChance: 0.08,
      hitMul: 9,
      likeRate: 0.015,
      commentRate: 0.0011,
      titles: [
        '남자 머리 3분 완성 루틴',
        '왁스 vs 젤 차이 3가지',
        '면도 후 피부 진정 5단계',
        '머리 볼륨 살리는 법 4가지',
        '남자 헤어라인 정리 3분 루틴',
        '여름 두피 관리 필수템 3개',
        '아침 5분 스타일링 순서',
        '남성 그루밍 입문 7단계',
        '흰머리 커버 자연스럽게 하는 법',
        '머리 기름기 1분 관리',
        '향 좋은 왁스 고르는 기준 3가지',
        '머리숱 살리는 세팅 2배 늘리기',
        '샴푸 고르는 5가지 기준',
        '드라이기 각도 하나로 볼륨 2배',
        '남자 앞머리 정리 4가지 스타일',
        '세팅력 유지 8시간 비결'
      ]
    }
  ];

  function chanId(key) {
    var s = 'demo' + key;
    while (s.length < 21) s += '0';
    return 'UC' + s + 'x';
  }

  var DAYS = 130;

  function buildChannel(p) {
    var r = rng(p.seed);
    var shorts = [];
    var day = p.lastUploadDays;
    var i = 0;
    while (day < DAYS && shorts.length < 46) {
      var idx = i % p.titles.length;
      var dur = p.durations[i % p.durations.length];
      var isHit = r() < p.hitChance;
      var noise = gauss(r);
      var views = Math.round(p.baseViews * Math.exp(noise * 0.55) * (isHit ? p.hitMul * (0.6 + r()) : 1));
      if (views < 40) views = 40 + Math.round(r() * 60);
      var likes = Math.round(views * p.likeRate * (0.7 + r() * 0.7));
      var comments = Math.max(0, Math.round(views * p.commentRate * (0.5 + r() * 1.2)));
      var d = new Date(NOW.getTime() - day * 86400000);
      d.setUTCHours(9 + ((i * 7) % 12), (i * 13) % 60, 0, 0);
      shorts.push({
        id: vid(p.seed, i),
        title: p.titles[idx] + (i >= p.titles.length ? ' #' + (Math.floor(i / p.titles.length) + 1) : ''),
        publishedAt: iso(d),
        durationSec: dur,
        views: views,
        likes: likes,
        comments: comments,
        thumb: ''
      });
      day += p.gapDays[i % p.gapDays.length];
      i++;
    }
    shorts.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });
    return {
      key: p.key,
      id: p.id,
      title: p.title,
      handle: p.handle,
      customUrl: p.handle,
      description: '샘플 채널 · 실제 데이터가 아닙니다.',
      thumbnail: '',
      country: p.country,
      subs: p.subs,
      totalViews: p.totalViews,
      videoCount: p.videoCount,
      publishedAt: '2023-04-11T00:00:00Z',
      shorts: shorts,
      source: 'demo'
    };
  }

  var cache = {};
  function get(key) {
    if (!cache[key]) {
      var p = null;
      for (var i = 0; i < PERSONAS.length; i++) if (PERSONAS[i].key === key) p = PERSONAS[i];
      if (!p) return null;
      cache[key] = buildChannel(p);
    }
    return cache[key];
  }
  function all() { return PERSONAS.map(function (p) { return get(p.key); }); }

  function findByQuery(q) {
    if (!q) return null;
    var n = String(q).toLowerCase().replace(/^@/, '');
    var list = all();
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (String(c.key || '').toLowerCase() === n) return c;
      if (c.id.toLowerCase() === String(q).toLowerCase()) return c;
      if (c.handle.toLowerCase().replace(/^@/, '') === n) return c;
      if (c.title.replace(/\s/g, '').toLowerCase() === n.replace(/\s/g, '')) return c;
    }
    return null;
  }

  function findByVideoId(id) {
    var list = all();
    for (var i = 0; i < list.length; i++) {
      for (var j = 0; j < list[i].shorts.length; j++) {
        if (list[i].shorts[j].id === id) return { channel: list[i], video: list[i].shorts[j] };
      }
    }
    return null;
  }

  window.SD_SAMPLES = { get: get, all: all, findByQuery: findByQuery, findByVideoId: findByVideoId, personas: PERSONAS };
})();
