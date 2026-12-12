/* =====================================================================
   쇼츠닥터 v5 · 채널 인사이트 (떡상 이유 분석 모달)
   ---------------------------------------------------------------------
   검색 결과에서 채널명을 누르면 외부 이동 없이 이 모달이 열립니다.
   ① 떡상한 이유 분석  ② 떡상한 영상 비율(%)
   ③ 업로드 주기        ④ 평균 조회수  ⑤ 최근 영상 목록 + 바로가기
   데이터: Apps Script 채널 액션(기존 action=channel) 재사용 → 재배포 불필요
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;

  function fmt(n) { return root.SD ? root.SD.fmtNum(n) : String(Math.round(n || 0)); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mean(arr) {
    if (!arr.length) return 0;
    var s = 0; arr.forEach(function (v) { s += num(v); });
    return s / arr.length;
  }
  function dayLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate();
  }
  function agoLabel(iso) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return '';
    var d = Math.floor((Date.now() - t) / 86400000);
    if (d <= 0) return '오늘';
    if (d === 1) return '어제';
    if (d < 30) return d + '일 전';
    if (d < 365) return Math.floor(d / 30) + '개월 전';
    return Math.floor(d / 365) + '년 전';
  }

  /* ------------------------------------------------------------------ */
  /* 1. 계산                                                             */
  /* ------------------------------------------------------------------ */
  function compute(ch, rawVideos) {
    var subs = num(ch && ch.subs);
    var vids = (rawVideos || []).filter(function (v) { return v && num(v.views) >= 0; });
    vids.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });

    var views = vids.map(function (v) { return num(v.views); });
    var med = median(views);
    var avg = mean(views);
    var maxV = views.length ? Math.max.apply(null, views) : 0;

    /* 떡상 기준: 구독자 수 × 2 이상 (구독자를 알 수 없으면 중앙값 × 2) */
    var base = subs > 0 ? subs * 2 : (med > 0 ? med : avg) * 2;
    var boom = vids.filter(function (v) { return base > 0 && num(v.views) >= base; });
    var boomRate = vids.length ? boom.length / vids.length : 0;
    var medianBoom = vids.filter(function (v) { return med > 0 && num(v.views) >= med * 2; });
    var medianBoomRate = vids.length ? medianBoom.length / vids.length : 0;
    var beatSubs = subs > 0 ? vids.filter(function (v) { return num(v.views) >= subs; }) : [];
    var beatRate = vids.length && subs > 0 ? beatSubs.length / vids.length : 0;

    var avgOutlier = subs > 0 ? avg / subs : 0;
    var topOutlier = subs > 0 && maxV ? maxV / subs : 0;

    /* 업로드 주기 */
    var times = vids.map(function (v) { return new Date(v.publishedAt).getTime(); })
      .filter(function (t) { return isFinite(t) && t > 0; })
      .sort(function (a, b) { return b - a; });
    var gapDays = 0, perWeek = 0, cadence = 0;
    if (times.length >= 2) {
      var span = (times[0] - times[times.length - 1]) / 86400000;
      var gaps = [];
      for (var i = 1; i < times.length; i++) gaps.push((times[i - 1] - times[i]) / 86400000);
      gaps = gaps.filter(function (g) { return g >= 0; });
      gapDays = mean(gaps);
      var windowDays = Math.min(90, Math.max(7, span || 30));
      perWeek = (times.length - 1) / (windowDays / 7);
      var sd = 0;
      gaps.forEach(function (g) { sd += Math.pow(g - gapDays, 2); });
      sd = Math.sqrt(sd / Math.max(1, gaps.length));
      cadence = gapDays > 0 ? Math.max(0, Math.min(1, 1 - sd / (gapDays * 2))) : 0;
    }

    /* 반응도 */
    var engagements = vids.filter(function (v) { return num(v.views) > 0; })
      .map(function (v) { return (num(v.likes) + num(v.comments)) / num(v.views); });
    var engagement = mean(engagements);

    /* 길이 */
    var durs = vids.map(function (v) { return num(v.durationSec); }).filter(function (d) { return d > 0; });
    var avgDur = mean(durs);
    var shortShare = durs.length ? durs.filter(function (d) { return d <= 30; }).length / durs.length : 0;

    /* 제목 후킹 패턴 */
    var titles = vids.map(function (v) { return String(v.title || ''); });
    var pats = {
      number: titles.filter(function (t) { return /\d/.test(t); }).length,
      question: titles.filter(function (t) { return /[?？]|까요|나요|뭐|왜|어떻게/.test(t); }).length,
      howto: titles.filter(function (t) { return /방법|하는 법|하는법|꿀팁|비법|루틴|정리|비교/.test(t); }).length,
      first: titles.filter(function (t) { return /처음|초보|입문|시작/.test(t); }).length,
      result: titles.filter(function (t) { return /후|결과|변화|전후|비포|애프터/.test(t); }).length
    };
    var kws = root.SD && root.SD.extractKeywords ? root.SD.extractKeywords(titles, 8) : [];

    /* 추세: 최근 5편 vs 이전 5편 */
    var recentAvg = mean(views.slice(0, 5));
    var prevAvg = mean(views.slice(5, 10));
    var trend = prevAvg > 0 ? (recentAvg - prevAvg) / prevAvg : 0;

    var reasons = buildReasons({
      subs: subs, med: med, avg: avg, maxV: maxV, avgOutlier: avgOutlier, topOutlier: topOutlier,
      boomRate: boomRate, medianBoomRate: medianBoomRate, beatRate: beatRate, perWeek: perWeek, gapDays: gapDays,
      engagement: engagement, avgDur: avgDur, shortShare: shortShare, pats: pats,
      kws: kws, trend: trend, count: vids.length, cadence: cadence
    });

    return {
      subs: subs, count: vids.length, median: med, avg: avg, max: maxV,
      avgOutlier: avgOutlier, topOutlier: topOutlier, boomRate: boomRate, medianBoomRate: medianBoomRate, beatRate: beatRate,
      perWeek: perWeek, gapDays: gapDays, cadence: cadence, engagement: engagement,
      avgDur: avgDur, shortShare: shortShare, pats: pats, keywords: kws, trend: trend,
      reasons: reasons, videos: vids
    };
  }

  function buildReasons(k) {
    var out = [];

    if (k.subs > 0 && k.avgOutlier > 0) {
      var lvl = k.avgOutlier >= 3 ? '아주 강합니다' : k.avgOutlier >= 1.5 ? '강한 편입니다' : k.avgOutlier >= 1 ? '나쁘지 않습니다' : '아직 약합니다';
      out.push({
        tag: '노출 배율',
        text: '구독자 <b>' + fmt(k.subs) + '명</b> 대비 평균 조회수 <b>' + fmt(k.avg) + '회(' + k.avgOutlier.toFixed(1) + '배)</b>. ' +
          '구독자 밖으로 나가는 노출이 ' + lvl + '. 최고 영상은 <b>' + k.topOutlier.toFixed(1) + '배</b>까지 터졌습니다.'
      });
    }
    if (k.boomRate > 0) {
      out.push({
        tag: '떡상 비율',
        text: '최근 ' + k.count + '편 중 <b>' + Math.round(k.boomRate * 100) + '%(' + Math.round(k.boomRate * k.count) + '편)</b>가 ' +
          (k.subs > 0 ? '구독자 수의 2배(' + fmt(k.subs * 2) + '회)' : '채널 중앙값의 2배') +
          '를 넘었습니다.' + (k.medianBoomRate > 0 ? ' 자기 중앙값(' + fmt(k.median) + '회)의 2배를 넘은 영상은 ' + Math.round(k.medianBoomRate * 100) + '%입니다.' : '')
      });
    } else {
      out.push({
        tag: '떡상 비율',
        text: '최근 ' + k.count + '편 중 구독자 수의 2배를 넘은 영상은 <b>없습니다</b>. 대신 구독자 대비 평균 노출이 <b>' + k.avgOutlier.toFixed(1) + '배</b>로 유지되는지가 핵심입니다.'
      });
    }
    if (k.perWeek > 0) {
      out.push({
        tag: '업로드',
        text: '최근 흐름 기준 <b>주 ' + (Math.round(k.perWeek * 10) / 10) + '회</b>, 평균 <b>' + (Math.round(k.gapDays * 10) / 10) + '일</b> 간격으로 올립니다.' +
          (k.cadence >= 0.6 ? ' 간격이 일정해 알고리즘이 다음 영상을 예측하기 좋은 상태입니다.' : ' 간격이 들쭉날쭉해 리듬을 고정하면 노출이 더 안정됩니다.')
      });
    }
    if (k.engagement > 0) {
      out.push({
        tag: '반응도',
        text: '좋아요+댓글 비율 <b>' + (k.engagement * 100).toFixed(1) + '%</b>' +
          (k.engagement >= 0.06 ? ' — 상위권 기준 6%를 넘습니다. 시청자가 끝까지 보고 반응하는 신호입니다.'
            : ' — 상위권 기준 6%보다 낮습니다. 첫 3초 후킹과 마지막 질문으로 반응을 끌어올릴 여지가 있습니다.')
      });
    }
    if (k.avgDur > 0) {
      out.push({
        tag: '길이',
        text: '평균 길이 <b>' + Math.round(k.avgDur) + '초</b>' +
          (k.shortShare >= 0.7 ? ', 30초 이하가 ' + Math.round(k.shortShare * 100) + '%로 쇼츠 피드에 최적화돼 있습니다.'
            : '. 30초 이하 비중은 ' + Math.round(k.shortShare * 100) + '%입니다.')
      });
    }
    if (k.pats && (k.pats.number || k.pats.question || k.pats.howto)) {
      var bits = [];
      if (k.pats.question) bits.push('질문·궁금증 ' + k.pats.question + '편');
      if (k.pats.number) bits.push('숫자 ' + k.pats.number + '편');
      if (k.pats.howto) bits.push('방법/꿀팁 ' + k.pats.howto + '편');
      if (k.pats.result) bits.push('전후/결과 ' + k.pats.result + '편');
      out.push({ tag: '제목 후킹', text: '제목 패턴: ' + bits.join(' · ') + '. ' + (k.keywords.length ? '자주 쓰는 키워드는 <b>' + k.keywords.slice(0, 5).map(function (x) { return esc(x.word); }).join(', ') + '</b>입니다.' : '') });
    }
    if (k.count >= 6 && Math.abs(k.trend) > 0.15) {
      out.push({
        tag: '추세',
        text: k.trend > 0
          ? '최근 5편 평균이 직전보다 <b>' + Math.round(k.trend * 100) + '% 높습니다</b> — 상승 구간입니다.'
          : '최근 5편 평균이 직전보다 <b>' + Math.abs(Math.round(k.trend * 100)) + '% 낮습니다</b> — 다음 영상의 반등 여부를 보세요.'
      });
    }
    return out.slice(0, 5);
  }

  /* ------------------------------------------------------------------ */
  /* 2. 렌더                                                             */
  /* ------------------------------------------------------------------ */
  function meter(p, cls) {
    return '<div class="ci-meter ' + (cls || '') + '"><i style="width:' + Math.max(2, Math.min(100, p)).toFixed(1) + '%"></i></div>';
  }

  function renderModal(ch, ins, opt) {
    opt = opt || {};
    var title = ch && ch.title ? ch.title : (opt.name || '채널');
    var thumb = ch && ch.thumbnail ? '<img src="' + esc(ch.thumbnail) + '" alt="">' : esc(title.slice(0, 1));
    var handle = ch && (ch.handle || ch.customUrl) ? '@' + String(ch.handle || ch.customUrl).replace(/^@/, '') : '';
    var chanUrl = ch && ch.id ? 'https://www.youtube.com/channel/' + ch.id : '';
    var subsTxt = ins.subs > 0 ? fmt(ins.subs) + '명' : '비공개';

    var stat = function (label, value, sub) {
      return '<div class="ci-stat"><span>' + label + '</span><b>' + value + '</b>' + (sub ? '<i>' + sub + '</i>' : '') + '</div>';
    };

    var reasons = (ins.reasons || []).map(function (r) {
      return '<li><b>' + esc(r.tag) + '</b> · ' + r.text + '</li>';
    }).join('');

    var vids = (ins.videos || []).slice(0, 8).map(function (v) {
      var url = 'https://www.youtube.com/shorts/' + v.id;
      return '<a class="ci-vid" href="' + esc(url) + '" target="_blank" rel="noopener">' +
        (v.thumb ? '<img src="' + esc(v.thumb) + '" alt="" loading="lazy">' : '<span></span>') +
        '<div><b>' + esc(v.title || '(제목 없음)') + '</b>' +
        '<span>' + agoLabel(v.publishedAt) + ' · ' + (v.durationSec ? Math.round(v.durationSec) + '초' : '길이 -') + '</span></div>' +
        '<em>' + fmt(v.views) + '회</em></a>';
    }).join('');

    return '' +
      '<div class="ci-head">' +
        '<div class="ci-ava">' + thumb + '</div>' +
        '<div style="min-width:0">' +
          '<h2 id="modalTitle">' + esc(title) + '</h2>' +
          '<p class="ci-sub">' + (handle ? esc(handle) + ' · ' : '') +
            '구독자 <b>' + subsTxt + '</b> · ' +
            (chanUrl ? '<a href="' + esc(chanUrl) + '" target="_blank" rel="noopener">채널 열기 ↗</a>' : '') +
            (chanUrl ? ' · <a href="' + esc(chanUrl) + '/shorts" target="_blank" rel="noopener">쇼츠 탭 ↗</a>' : '') +
          '</p>' +
        '</div>' +
      '</div>' +
      '<div class="ci-stats">' +
        stat('평균 조회수', fmt(ins.avg) + '회', '중앙값 ' + fmt(ins.median) + '회') +
        stat('구독자 대비 배율', ins.avgOutlier ? ins.avgOutlier.toFixed(1) + 'x' : '-', '최고 ' + (ins.topOutlier ? ins.topOutlier.toFixed(1) + 'x' : '-')) +
        stat('떡상 비율', Math.round(ins.boomRate * 100) + '%', '구독자 2배 이상') +
        stat('업로드 주기', ins.perWeek ? '주 ' + (Math.round(ins.perWeek * 10) / 10) + '회' : '-', ins.gapDays ? '평균 ' + (Math.round(ins.gapDays * 10) / 10) + '일 간격' : '') +
      '</div>' +
      '<div class="ci-block">' +
        '<h4>떡상한 이유 분석</h4>' +
        (reasons ? '<ul class="ci-reasons">' + reasons + '</ul>' : '<p class="ci-sub">분석할 영상이 부족합니다.</p>') +
        '<div style="margin-top:10px">' + meter(ins.boomRate * 100) +
          '<span class="ci-note" style="display:block;margin:0">떡상 비율 ' + Math.round(ins.boomRate * 100) + '%(구독자 2배) · 중앙값 2배 ' + Math.round((ins.medianBoomRate || 0) * 100) + '% · 참여율 ' + (ins.engagement * 100).toFixed(1) + '% · 업로드 규칙성 ' + Math.round(ins.cadence * 100) + '%</span>' +
        '</div>' +
      '</div>' +
      (vids ? '<div class="ci-block"><h4>최근 영상 · 바로가기</h4><div class="ci-vids">' + vids + '</div></div>' : '') +
      '<p class="ci-note">최근 업로드 ' + ins.count + '편 기준 · 유튜브 공개 지표만 사용합니다' +
        (opt.cached ? ' · 캐시된 채널 데이터' : '') + '. 쇼츠 판별은 3분 이하 영상 기준입니다.</p>' +
      '<div class="ci-actions">' +
        '<button type="button" class="btn btn-primary" data-ci-diagnose="' + esc(ch && ch.id ? ch.id : '') + '">이 채널 정밀 진단</button>' +
        '<button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
      '</div>';
  }

  function loadingHtml(name) {
    return '<h2 id="modalTitle">' + esc(name || '채널') + ' 분석 중</h2>' +
      '<p class="sub">최근 업로드 → 조회수 → 업로드 주기 순서로 계산합니다. (3~8초)</p>' +
      '<div class="ci-loading">' +
        '<div class="skel" style="height:56px"></div><div class="skel" style="height:64px"></div>' +
        '<div class="skel" style="height:120px"></div></div>';
  }

  function errorHtml(ch, err) {
    var e = err || {};
    var chanUrl = ch && ch.id ? 'https://www.youtube.com/channel/' + ch.id : '';
    return '<h2 id="modalTitle">' + esc((ch && ch.title) || '채널') + '</h2>' +
      '<div class="state-hint" style="margin-top:8px">' + esc(e.message || '채널 정보를 불러오지 못했습니다.') + '<br>' +
        esc(e.hint || '잠시 후 다시 시도해 주세요.') + '</div>' +
      '<div class="modal-actions">' +
        (chanUrl ? '<a class="btn btn-outline" href="' + esc(chanUrl) + '" target="_blank" rel="noopener">채널 열기</a>' : '') +
        '<button type="button" class="btn btn-primary" data-close="1">닫기</button></div>';
  }

  /* ------------------------------------------------------------------ */
  /* 3. 공개 API                                                         */
  /* ------------------------------------------------------------------ */
  /**
   * 채널명 클릭 → 모달. 외부 이동·페이지 전환 없음.
   * @param {object} ch    {id, title, subs, thumbnail, handle} (검색 행에서 온 최소 정보)
   * @param {array}  known 그 채널의 검색 결과 영상 (프록시 실패 시 대체 데이터)
   */
  function open(ch, known) {
    var UI = root.SD_UI, API = root.SD_API;
    if (!UI || !UI.openModal) return;
    var box = { ch: ch || {} };
    UI.openModal(loadingHtml(box.ch.title), {
      onOpen: function (m) {
        m.addEventListener('click', function (ev) {
          var d = ev.target.closest('[data-ci-diagnose]');
          if (!d) return;
          var id = d.getAttribute('data-ci-diagnose');
          if (!id || !root.SD_APP) return;
          UI.closeModal();
          root.SD_APP.run('https://www.youtube.com/channel/' + id);
        });
      }
    });

    function paint(ins, opt) {
      var body = doc.getElementById('modalBody');
      if (!body) return;
      body.innerHTML = renderModal(box.ch, ins, opt || {});
    }

    /* 검색 결과로 즉시 계산한 1차 인사이트(빠른 표시) */
    if (known && known.length >= 1) {
      try { paint(compute(box.ch, known), { cached: true }); } catch (e) {}
    }

    if (!box.ch.id || !API || !API.channelInfo) return;
    API.channelInfo(box.ch.id).then(function (full) {
      box.ch = {
        id: full.id || box.ch.id,
        title: full.title || box.ch.title,
        subs: full.subs != null ? full.subs : box.ch.subs,
        thumbnail: full.thumbnail || box.ch.thumbnail,
        handle: full.handle || box.ch.handle,
        videoCount: full.videoCount
      };
      paint(compute(box.ch, full.shorts || []), {});
    }).catch(function (err) {
      /* 이미 검색 결과로 계산한 화면이 있으면 유지, 없으면 오류 안내 */
      if (!(known && known.length)) {
        var body = doc.getElementById('modalBody');
        if (body) body.innerHTML = errorHtml(box.ch, err);
      }
    });
  }

  root.SD_INSIGHT = { compute: compute, open: open, renderModal: renderModal, loadingHtml: loadingHtml, errorHtml: errorHtml };
})(typeof window !== 'undefined' ? window : globalThis);
