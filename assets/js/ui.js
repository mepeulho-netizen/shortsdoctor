/* =====================================================================
   화면 렌더링 — 모든 데이터 문자열은 esc() 를 거쳐 삽입한다.
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var GRADE_CLASS = { S: 'g-S', A: 'g-A', B: 'g-B', C: 'g-C', D: 'g-D' };

  /* ------------------------------ 유틸 ------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function n(v) { return root.SD.fmtNum(v); }
  function exact(v) { return Math.round(Number(v) || 0).toLocaleString('ko-KR'); }
  function pct(v, d) { return (v * 100).toFixed(d == null ? 1 : d) + '%'; }
  function el(id) { return doc.getElementById(id); }
  function qs(s, r) { return (r || doc).querySelector(s); }
  function qsa(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function kdate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return (d.getMonth() + 1) + '.' + d.getDate();
  }

  /* 썸네일: 실제 URL → 실패 시 그라데이션 플레이스홀더 */
  var PALETTE = [['#2B3F63', '#0F1E36'], ['#4B3B6B', '#241B45'], ['#0E5C4E', '#08312A'],
    ['#7A3B2E', '#3A1811'], ['#2D4A7A', '#132640'], ['#5B2B4A', '#2A1224']];
  function hash(s) {
    var h = 0;
    for (var i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  function placeholderSvg(label, seed) {
    var c = PALETTE[hash(seed || label) % PALETTE.length];
    var t = esc(String(label || 'SD').slice(0, 2));
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="' + c[0] + '"/><stop offset="1" stop-color="' + c[1] + '"/></linearGradient></defs>' +
      '<rect width="160" height="90" fill="url(#g)"/>' +
      '<circle cx="128" cy="22" r="20" fill="rgba(255,255,255,.08)"/>' +
      '<text x="12" y="58" font-family="sans-serif" font-size="24" font-weight="700" fill="rgba(255,255,255,.85)">' + t + '</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function thumbImg(url, label, seed, cls) {
    var src = url || placeholderSvg(label, seed);
    return '<img class="' + (cls || '') + '" src="' + esc(src) + '" alt="" loading="lazy" ' +
      'onerror="this.onerror=null;this.src=\'' + placeholderSvg(label, seed) + '\'">';
  }

  /* ------------------------------ 채널 카드 ------------------------------ */
  function renderChannelCard(ch) {
    var isDemo = ch.source === 'demo';
    var badge = isDemo
      ? '<span class="badge-demo">샘플 데이터</span>'
      : '<span class="badge-demo badge-live">실시간</span>';
    var subs = ch.subs ? n(ch.subs) + '명' : '비공개';
    var handle = ch.customUrl ? (ch.customUrl.charAt(0) === '@' ? ch.customUrl : '@' + ch.customUrl) : '';
    var meta = [
      '구독자 <b>' + subs + '</b>',
      '전체 영상 <b>' + n(ch.videoCount) + '</b>개',
      '쇼츠 <b>' + n((ch.shorts || []).length) + '</b>개 분석'
    ];
    return '' +
      '<div class="chan-card">' +
        '<div class="avatar">' + (ch.thumbnail ? '<img src="' + esc(ch.thumbnail) + '" alt="" onerror="this.remove()">' : esc(String(ch.title || '?').slice(0, 1))) + '</div>' +
        '<div class="chan-main">' +
          '<div class="chan-name">' + esc(ch.title) + badge + '</div>' +
          '<div class="chan-meta">' + (handle ? '<span>' + esc(handle) + '</span>' : '') +
            meta.map(function (m) { return '<span>' + m + '</span>'; }).join('') +
          '</div>' +
        '</div>' +
        '<a class="btn btn-ghost" href="https://www.youtube.com/channel/' + esc(ch.id) + '" target="_blank" rel="noopener">채널 열기</a>' +
      '</div>';
  }

  /* ------------------------------ 점수 ------------------------------ */
  function ringSvg(total, grade) {
    var r = 78, c = 2 * Math.PI * r;
    var filled = Math.max(0, Math.min(100, total)) / 100 * c;
    var colors = { S: ['#8B5CF6', '#6D28D9'], A: ['#10B981', '#059669'], B: ['#3B82F6', '#2563EB'], C: ['#F59E0B', '#D97706'], D: ['#EF4444', '#B91C1C'] };
    var col = colors[grade] || colors.D;
    return '' +
      '<svg viewBox="0 0 190 190" role="img" aria-label="종합 점수 ' + total + '점, 등급 ' + grade + '">' +
        '<defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">' +
          '<stop offset="0" stop-color="' + col[0] + '"/><stop offset="1" stop-color="' + col[1] + '"/></linearGradient></defs>' +
        '<circle cx="95" cy="95" r="' + r + '" fill="none" stroke="#EDF2F8" stroke-width="14"/>' +
        '<circle cx="95" cy="95" r="' + r + '" fill="none" stroke="url(#ringGrad)" stroke-width="14" stroke-linecap="round" ' +
          'stroke-dasharray="' + filled.toFixed(1) + ' ' + c.toFixed(1) + '"/>' +
      '</svg>' +
      '<div class="ring-center">' +
        '<div class="ring-score">' + total + '<small>/100</small></div>' +
        '<div class="ring-grade">' + grade + '등급 · ' + esc(root.SD ? (function () {
          var t = { S: '최상위', A: '우수', B: '보통', C: '미흡', D: '위험' };
          return t[grade] || '';
        })() : '') + '</div>' +
      '</div>';
  }

  function partClass(key) {
    return key === 'engagement' ? 'mint' : key === 'consistency' ? 'blue' : key === 'format' ? 'amber' : '';
  }

  function renderScore(r) {
    var sched = r.score;
    var parts = sched.parts.map(function (p) {
      var w = p.max ? Math.round(p.score / p.max * 100) : 0;
      return '' +
        '<li class="part">' +
          '<span class="part-label">' + esc(p.label) + '</span>' +
          '<span class="part-bar ' + partClass(p.key) + '"><i style="width:' + w + '%"></i></span>' +
          '<span class="part-val">' + esc(p.value) + '</span>' +
          '<span class="part-detail">' + esc(p.detail) + ' · ' + Math.round(p.score) + '/' + p.max + '점</span>' +
        '</li>';
    }).join('');

    return '' +
      '<section class="panel" id="scorePanel">' +
        '<div class="panel-head">' +
          '<h2>종합 진단</h2>' +
          '<p>5개 지표 · 최근 쇼츠 ' + r.counts.recent + '개 기준 · ' + kdate(r.generatedAt) + ' 진단</p>' +
        '</div>' +
        '<div class="score-card">' +
          '<div class="ring">' + ringSvg(sched.total, sched.grade) + '</div>' +
          '<div class="score-summary">' +
            '<h3><span class="grade-pill ' + GRADE_CLASS[sched.grade] + '">' + sched.grade + '</span>' + esc(sched.summary) + '</h3>' +
            '<p>' + esc(r.channel.title) + ' 채널은 현재 <b>' + sched.total + '점</b>입니다. ' +
              (sched.total >= 70 ? '잘 되고 있는 축은 유지하고, 남은 구멍만 메우면 됩니다.' : '아래 처방전의 순서대로 하나씩 처리하세요.') + '</p>' +
            '<p class="score-note">※ 점수는 채널 내부 상대 성과와 쇼츠 공개 벤치마크를 함께 쓴 참고 지표입니다. 유튜브 공식 평가가 아닙니다.</p>' +
          '</div>' +
        '</div>' +
        '<ul class="parts">' + parts + '</ul>' +
      '</section>';
  }

  /* ------------------------------ KPI ------------------------------ */
  function renderKpis(r) {
    var k = r.kpis;
    var out = '' +
      '<section class="panel" id="kpiPanel">' +
        '<div class="panel-head"><h2>핵심 지표 3개 <span class="badge-live badge-demo" style="vertical-align:2px">무료 공개</span></h2>' +
        '<p>진단의 뼈대가 되는 숫자입니다</p></div>' +
        '<div class="kpis">' +
          '<div class="kpi"><div class="kpi-label">떡상 배율 (상위 3개 평균)</div>' +
            '<div class="kpi-value">' + k.outlierTop3.toFixed(1) + '<span>배</span></div>' +
            '<div class="kpi-sub">최고 ' + k.outlierTop.toFixed(1) + '배 · 중앙값 ' + n(k.medianViews) + '회</div></div>' +
          '<div class="kpi"><div class="kpi-label">주당 업로드 (30일)</div>' +
            '<div class="kpi-value">' + k.weekly.toFixed(1) + '<span>편</span></div>' +
            '<div class="kpi-sub">30일 ' + k.n30 + '편 · 마지막 ' + (k.lastUploadDays < 9000 ? k.lastUploadDays + '일 전' : '-') + '</div></div>' +
          '<div class="kpi"><div class="kpi-label">참여율 (좋아요+댓글)</div>' +
            '<div class="kpi-value">' + (k.engagement * 100).toFixed(1) + '<span>%</span></div>' +
            '<div class="kpi-sub">좋아요 ' + (k.likeRate * 100).toFixed(1) + '% · 댓글 ' + (k.commentRate * 100).toFixed(2) + '%</div></div>' +
        '</div>' +
      '</section>';
    return out;
  }

  /* ------------------------------ 잠금 ------------------------------ */
  function renderLock() {
    return '' +
      '<section class="lock" id="lockPanel">' +
        '<div class="lock-blur" aria-hidden="true">' +
          '<div class="panel-head"><h2>맞춤 후킹 처방전</h2></div>' +
          '<div style="height:64px;background:#EEF3F9;border-radius:12px;margin-bottom:10px"></div>' +
          '<div style="height:64px;background:#EEF3F9;border-radius:12px;margin-bottom:10px"></div>' +
          '<div style="height:64px;background:#EEF3F9;border-radius:12px"></div>' +
        '</div>' +
        '<div class="lock-overlay">' +
          '<div class="lock-inner">' +
            '<div class="lock-icon"><svg width="22" height="22" aria-hidden="true"><use href="#i-lock"/></svg></div>' +
            '<h3>진단은 끝났습니다. 처방전을 열어보세요</h3>' +
            '<p>아래 항목이 잠겨 있습니다. 이름과 이메일만 남기면 바로 열립니다.</p>' +
            '<div class="lock-list"><span>전체 쇼츠 상세 분석표</span><span>맞춤 후킹 처방전 3가지</span><span>터진 쇼츠 TOP 5</span><span>길이·요일별 성과</span></div>' +
            '<button type="button" class="btn btn-primary" id="btnOpenGate">무료로 전체 분석표 열기</button>' +
            '<p class="lock-small">광고 문자는 보내지 않습니다. 언제든 수신 거부할 수 있습니다.</p>' +
          '</div>' +
        '</div>' +
      '</section>';
  }

  /* ------------------------------ 게이트 폼 ------------------------------ */
  function renderGate() {
    var req = CFG.LEAD_REQUIRED || {};
    var types = (CFG.TYPES || []).map(function (t, i) {
      return '<label class="type-opt"><input type="radio" name="userType" value="' + esc(t.key) + '"' + (i === 0 ? '' : '') + '>' +
        '<b>' + esc(t.label) + '</b><span>' + esc(t.desc) + '</span></label>';
    }).join('');

    return '' +
      '<section class="panel" id="gatePanel" style="margin-top:18px">' +
        '<div class="gate-head">' +
          '<div class="lock-icon"><svg width="22" height="22" aria-hidden="true"><use href="#i-lock"/></svg></div>' +
          '<div><h2>전체 분석표 + 맞춤 처방전 받기</h2>' +
          '<p>어떤 분야인지 알려주시면 <b>그 분야에 맞는 다음 행동</b>까지 함께 안내해 드립니다.</p></div>' +
        '</div>' +
        '<form id="gateForm" novalidate>' +
          '<div class="form-grid">' +
            '<div class="field" data-field="name"><label for="gateName">이름 / 닉네임<span class="req">*</span></label>' +
              '<input id="gateName" name="name" type="text" maxlength="40" autocomplete="name" placeholder="홍길동"></div>' +
            '<div class="field" data-field="email"><label for="gateEmail">이메일<span class="req">*</span></label>' +
              '<input id="gateEmail" name="email" type="email" maxlength="80" autocomplete="email" placeholder="you@example.com">' +
              '<span class="hint">진단 결과 요약과 개선 가이드를 보내드립니다.</span></div>' +
            '<div class="field" data-field="phone"><label for="gatePhone">연락처<span class="' + (req.phone ? 'req' : 'opt') + '">' + (req.phone ? '*' : '(선택)') + '</span></label>' +
              '<input id="gatePhone" name="phone" type="tel" maxlength="20" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000"></div>' +
            '<div class="field" data-field="hp" aria-hidden="true" style="position:absolute;left:-9999px">' +
              '<label for="gateHp">회사명</label><input id="gateHp" name="hp" type="text" tabindex="-1" autocomplete="off"></div>' +
            '<div class="types">' +
              '<div class="field"><label>운영 유형<span class="req">*</span></label>' +
                '<div class="type-grid" id="typeGrid">' + types + '</div>' +
                '<span class="msg" id="typeMsg"></span></div>' +
            '</div>' +
            '<div class="checks">' +
              '<label class="check lg"><input type="checkbox" id="gatePrivacy" name="privacy">' +
                '<span>[필수] 개인정보 수집·이용에 동의합니다. <button type="button" class="link" id="linkPrivacy">내용 보기</button></span></label>' +
              '<label class="check"><input type="checkbox" id="gateMarketing" name="marketing"' + (req.marketing ? ' checked' : '') + '>' +
                '<span>' + (req.marketing ? '[필수]' : '[선택]') + ' 쇼츠 진단·개선 자료를 이메일로 받습니다. (언제든 해지 가능)</span></label>' +
            '</div>' +
            '<div class="form-error" id="gateError"></div>' +
            '<div class="form-actions">' +
              '<button type="submit" class="btn btn-primary" id="gateSubmit">분석표 열기</button>' +
              '<span class="form-note">입력 정보는 진단·상담 목적으로만 사용하며 제3자에게 판매하지 않습니다.</span>' +
            '</div>' +
          '</div>' +
        '</form>' +
      '</section>';
  }

  /* ------------------------------ 처방 ------------------------------ */
  function renderRx(r) {
    return '' +
      '<section class="panel" id="rxPanel">' +
        '<div class="panel-head"><h2>맞춤 후킹 처방전</h2><p>약한 지표 순서로 3가지만 뽑았습니다</p></div>' +
        '<div class="rx">' +
          r.prescriptions.map(function (p, i) {
            return '<article class="rx-item">' +
              '<div class="rx-top"><span class="rx-idx">' + (i + 1) + '</span><span class="rx-tag">' + esc(p.tag) + '</span></div>' +
              '<h3>' + esc(p.title) + '</h3>' +
              '<div class="rx-line"><b>진단</b><span>' + esc(p.finding) + '</span></div>' +
              '<div class="rx-line"><b>처방</b><span>' + esc(p.action) + '</span></div>' +
              '<div class="rx-line"><b>기대</b><span>' + esc(p.expected) + '</span></div>' +
            '</article>';
          }).join('') +
        '</div>' +
      '</section>';
  }

  /* ------------------------------ 차트 ------------------------------ */
  function barChart(bars, med) {
    var w = 720, h = 220, pad = 30, base = h - 34;
    var max = Math.max.apply(null, bars.map(function (b) { return b.views; }).concat([1]));
    var bw = (w - pad * 2) / bars.length;
    var topIdx = 0;
    bars.forEach(function (b, i) { if (b.views > bars[topIdx].views) topIdx = i; });
    var rects = bars.map(function (b, i) {
      var bh = Math.max(3, Math.sqrt(b.views / max) * (base - 28));
      var lbl = i === topIdx ? '<text x="' + (pad + i * bw + bw / 2).toFixed(1) + '" y="' + (base - bh - 5).toFixed(1) + '" text-anchor="middle" font-size="10" font-weight="700" fill="#C2410C">' + exact(b.views) + '</text>' : '';
      var x = pad + i * bw + bw * 0.18;
      var y = base - bh;
      var hot = b.ratio >= 3;
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="4" fill="' +
        (hot ? 'url(#barHot)' : 'url(#barCool)') + '"><title>' + esc(b.label) + ' · ' + exact(b.views) + '회 (' + b.ratio.toFixed(1) + '배)</title></rect>' + lbl;
    }).join('');
    var labels = bars.map(function (b, i) {
      if (i % 4 !== 0 && i !== bars.length - 1) return '';
      var x = pad + i * bw + bw / 2;
      return '<text x="' + x.toFixed(1) + '" y="' + (base + 16) + '" text-anchor="middle" font-size="10" fill="#8A99AC">' + esc(kdateFromBar(b)) + '</text>';
    }).join('');
    var medLine = '';
    if (med > 0 && med < max) {
      var my = base - Math.sqrt(med / max) * (base - 28);
      medLine = '<line x1="' + pad + '" y1="' + my.toFixed(1) + '" x2="' + (w - pad) + '" y2="' + my.toFixed(1) + '" stroke="#94A3B8" stroke-width="1" stroke-dasharray="4 4"/>' +
        '<text x="' + (pad + 2) + '" y="' + (my - 5).toFixed(1) + '" text-anchor="start" font-size="9.5" fill="#64748B">중앙값 ' + exact(med) + '회</text>';
    }
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="최근 쇼츠 조회수 막대 그래프">' +
      '<defs><linearGradient id="barHot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB05C"/><stop offset="1" stop-color="#F2721B"/></linearGradient>' +
      '<linearGradient id="barCool" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF9DB2"/><stop offset="1" stop-color="#FF2E5B"/></linearGradient></defs>' +
      '<line x1="' + pad + '" y1="' + base + '" x2="' + (w - pad) + '" y2="' + base + '" stroke="#E3E9F1"/>' +
      '<text x="' + pad + '" y="18" font-size="11" fill="#8A99AC">최고 ' + exact(max) + '회 · 세로축은 √(제곱근) 비율</text>' +
      medLine + rects + labels + '</svg>';
  }
  function kdateFromBar(b) { return b.dateLabel || ''; }

  function hBars(items, unitLabel) {
    var max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1]));
    return items.map(function (it) {
      var w = Math.round(it.value / max * 100);
      return '<div style="display:grid;grid-template-columns:76px minmax(0,1fr) 78px;gap:10px;align-items:center;margin:7px 0">' +
        '<span style="font-size:12.5px;color:#4A5B72;font-weight:600">' + esc(it.label) + '</span>' +
        '<span style="height:8px;background:#EEF3F9;border-radius:99px;overflow:hidden;display:block">' +
          '<i style="display:block;height:100%;width:' + w + '%;border-radius:99px;background:' + (it.color || 'linear-gradient(90deg,#6AA7FF,#2E7BF6)') + '"></i></span>' +
        '<span style="font-size:12px;color:#5B6B80;text-align:right;white-space:nowrap">' + esc(it.text) + '</span>' +
      '</div>';
    }).join('');
  }

  function renderCharts(r) {
    var bars = r.recentBars.map(function (b, i) {
      var row = r.rows[r.rows.length - 1 - i];
      return { views: b.views, ratio: b.ratio, label: b.label, dateLabel: row ? kdate(row.publishedAt) : '' };
    });
    /* 최신이 오른쪽: recentBars 는 오래된→최신 순으로 이미 정렬됨 */
    var bucketItems = r.buckets.map(function (b) {
      return { label: b.label + ' (' + b.count + ')', value: b.avg, text: n(b.avg) + '회' };
    });
    var wdItems = r.weekdays.map(function (w) {
      return {
        label: w.label + '요일 (' + w.count + ')', value: w.avg, text: w.count ? n(w.avg) + '회' : '-',
        color: 'linear-gradient(90deg,#38D6A8,#0FB98B)'
      };
    }).filter(function (w) { return true; });

    return '' +
      '<section class="panel" id="chartPanel">' +
        '<div class="panel-head"><h2>성과 구조</h2><p>어디서 터지고 어디서 죽는지</p></div>' +
        '<div class="chart-block">' +
          '<div class="chart-title">최근 쇼츠 조회수 흐름 (최근 ' + bars.length + '개)</div>' +
          '<div class="chart-sub">주황색 = 채널 평균 대비 3배 이상 터진 영상</div>' +
          '<div class="chart">' + barChart(bars, r.kpis.medianViews) + '</div>' +
        '</div>' +
        '<div class="chart-block">' +
          '<div class="chart-title">영상 길이별 평균 조회수</div>' +
          '<div class="chart-sub">가장 잘 나오는 길이 구간을 찾아 고정하는 것이 핵심입니다</div>' +
          hBars(bucketItems) +
        '</div>' +
        '<div class="chart-block">' +
          '<div class="chart-title">업로드 요일별 평균 조회수</div>' +
          '<div class="chart-sub">표본이 1개뿐인 요일은 참고만 하세요</div>' +
          hBars(wdItems) +
        '</div>' +
      '</section>';
  }

  /* ------------------------------ TOP ------------------------------ */
  function renderTop(r) {
    if (!r.top.length) return '';
    return '' +
      '<section class="panel" id="topPanel">' +
        '<div class="panel-head"><h2>터진 쇼츠 TOP 5</h2><p>이 포맷을 복제하는 것이 가장 빠릅니다</p></div>' +
        '<div class="top-list">' +
          r.top.map(function (t, i) {
            return '<a class="top-item" href="' + esc(t.url) + '" target="_blank" rel="noopener">' +
              '<span class="top-thumb">' + thumbImg(t.thumb, t.title, t.id) + '</span>' +
              '<span class="top-rank">' + (i + 1) + '</span>' +
              '<span><span class="top-title">' + esc(t.title) + '</span>' +
                '<span class="top-sub">' + exact(t.views) + '회 · 좋아요 ' + exact(t.likes) + ' · ' + esc(t.durationLabel) + ' · ' + esc(t.daysAgo < 9000 ? t.daysAgo + '일 전' : '') + '</span></span>' +
              '<span class="top-mult">' + t.ratio.toFixed(1) + '배<small>배율</small></span>' +
            '</a>';
          }).join('') +
        '</div>' +
      '</section>';
  }

  /* ------------------------------ 표 ------------------------------ */
  var sortKey = 'publishedAt', sortDir = -1;
  function renderTable(r) {
    var rows = r.rows.slice().sort(function (a, b) {
      var va = a[sortKey], vb = b[sortKey];
      if (sortKey === 'publishedAt') { va = new Date(va).getTime(); vb = new Date(vb).getTime(); }
      if (typeof va === 'string') return va.localeCompare(vb) * sortDir;
      return (va - vb) * sortDir;
    });
    var th = function (key, label, cls) {
      var arrow = sortKey === key ? (sortDir === 1 ? ' ▲' : ' ▼') : '';
      return '<th class="sortable ' + (cls || '') + '" data-sort="' + key + '">' + label + arrow + '</th>';
    };
    return '' +
      '<section class="panel" id="tablePanel">' +
        '<div class="panel-head"><h2>전체 쇼츠 분석표</h2><p>' + rows.length + '개 · 제목을 눌러 원본 영상으로 이동</p></div>' +
        '<div class="table-wrap"><table class="data" id="shortsTable">' +
          '<thead><tr>' + th('publishedAt', '게시일') + th('title', '제목') + th('durationSec', '길이', 'num-cell') +
            th('views', '조회수', 'num-cell') + th('likes', '좋아요', 'num-cell') + th('comments', '댓글', 'num-cell') +
            th('rate', '참여율', 'num-cell') + th('ratio', '배율', 'num-cell') + '<th>성과</th>' +
          '</tr></thead><tbody>' +
          rows.map(function (x) {
            var tagCls = x.tag === '떡상' ? 'tag-hot' : x.tag === '양호' ? 'tag-good' : x.tag === '보통' ? 'tag-mid' : 'tag-low';
            return '<tr>' +
              '<td>' + kdate(x.publishedAt) + '</td>' +
              '<td class="title-cell"><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a></td>' +
              '<td class="num-cell">' + esc(x.durationLabel) + '</td>' +
              '<td class="num-cell">' + exact(x.views) + '</td>' +
              '<td class="num-cell">' + exact(x.likes) + '</td>' +
              '<td class="num-cell">' + exact(x.comments) + '</td>' +
              '<td class="num-cell">' + (x.rate * 100).toFixed(1) + '%</td>' +
              '<td class="num-cell"><b>' + x.ratio.toFixed(1) + '배</b></td>' +
              '<td><span class="tag ' + tagCls + '">' + esc(x.tag) + '</span></td>' +
            '</tr>';
          }).join('') +
          '</tbody></table></div>' +
        '<p class="table-note">배율 = 해당 영상 조회수 ÷ 채널 최근 쇼츠 중앙값(' + n(r.kpis.medianViews) + '회). 3배 이상을 떡상으로 봅니다.</p>' +
      '</section>';
  }

  /* ------------------------------ CTA ------------------------------ */
  function renderCTA(userType, r) {
    var cta = (CFG.CTA || {})[userType] || (CFG.CTA || {}).creator || {};
    var others = Object.keys(CFG.CTA || {}).filter(function (k) { return k !== userType; }).slice(0, 2);
    var link = cta.link || '';
    var btn = '<button type="button" class="btn btn-primary cta-go" data-cta="' + esc(userType) + '" data-link="' + esc(link) + '">' + esc(cta.label || '신청하기') + '</button>';

    return '' +
      '<section class="panel cta-panel" id="ctaPanel">' +
        '<div class="panel-head"><h2>다음 단계</h2><p>진단에서 끝내지 말고 한 가지만 더 해보세요</p></div>' +
        '<div class="cta-grid">' +
          '<div class="cta-card primary">' +
            '<span class="cta-badge">' + esc(cta.badge || '') + ' 맞춤</span>' +
            '<h3>' + esc(cta.title || '') + '</h3>' +
            '<p>' + esc(cta.desc || '') + '</p>' + btn +
            '<span class="cta-note">' + esc(cta.note || '') + '</span>' +
          '</div>' +
          '<div>' +
            '<div class="cta-card" style="height:100%">' +
              '<span class="cta-badge">진단 결과 요약</span>' +
              '<h3>' + esc(r.channel.title) + ' · ' + r.score.total + '점 (' + r.score.grade + ')</h3>' +
              '<p>' + (r.score.total >= 85 ? '다음 단계: ' : '약점 1순위: ') + esc(r.prescriptions[0] ? r.prescriptions[0].tag : '-') + '. 처방전 1번부터 순서대로 2주만 실행해 보세요.</p>' +
              '<button type="button" class="btn btn-on-dark" id="btnCopySummary" style="margin-top:6px">요약 복사</button>' +
            '</div>' +
            '<div class="cta-others">' +
              others.map(function (k) {
                var o = CFG.CTA[k];
                return '<div class="cta-mini"><span>' + esc(o.badge) + ' · ' + esc(o.title) + '</span>' +
                  '<button type="button" class="cta-go" data-cta="' + esc(k) + '" data-link="' + esc(o.link || '') + '">보기</button></div>';
              }).join('') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</section>';
  }

  /* ------------------------------ 사이드 ------------------------------ */
  function renderSide(r, ch) {
    var k = r.kpis;
    var src = ch.source === 'demo' ? '샘플 데이터' : (root.SD_API ? root.SD_API.modeLabel(ch.mode || 'api') : '실시간');
    return '' +
      '<div class="panel">' +
        '<div class="panel-head"><h2 style="font-size:15px">진단 요약</h2></div>' +
        '<ul class="side-list">' +
          '<li><span>종합 점수</span><b>' + r.score.total + '점 · ' + r.score.grade + '등급</b></li>' +
          '<li><span>분석 쇼츠</span><b>' + r.counts.recent + '개</b></li>' +
          '<li><span>중앙 조회수</span><b>' + n(k.medianViews) + '회</b></li>' +
          '<li><span>평균 조회수</span><b>' + n(k.avgViews) + '회</b></li>' +
          '<li><span>최근 90일 업로드</span><b>' + k.n90 + '편 (주 ' + k.weekly90.toFixed(1) + ')</b></li>' +
          '<li><span>가장 잘 나온 길이</span><b>' + esc(k.bestBucket) + '</b></li>' +
          '<li><span>제목 평균 길이</span><b>' + k.avgTitleLen + '자</b></li>' +
          '<li><span>데이터</span><b>' + esc(src) + '</b></li>' +
        '</ul>' +
        (r.score.total >= 70 ? '' : '<div class="side-cta"><button type="button" class="btn btn-primary btn-block" id="btnSideGate">처방전 3가지 받기</button></div>') +
        '<p class="disclaimer">본 진단은 공개 데이터 기반 참고 자료입니다. 유튜브 알고리즘의 공식 평가나 노출을 보장하지 않습니다.</p>' +
      '</div>';
  }

  /* ------------------------------ 토스트 ------------------------------ */
  var toastTimer = null;
  function toast(msg, kind) {
    var t = el('toast');
    if (!t) {
      t = doc.createElement('div');
      t.id = 'toast';
      t.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:200;' +
        'background:#0F1E36;color:#fff;padding:12px 18px;border-radius:12px;font-size:14px;font-weight:600;' +
        'box-shadow:0 18px 30px -14px rgba(0,0,0,.5);max-width:min(90vw,480px);text-align:center;' +
        'opacity:0;transition:opacity .2s,transform .2s;pointer-events:none';
      doc.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.background = kind === 'error' ? '#B42318' : kind === 'ok' ? '#0B7A5A' : '#0F1E36';
    t.style.opacity = '1';
    t.style.transform = 'translateX(-50%) translateY(0)';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.style.opacity = '0'; }, 2600);
  }

  root.SD_UI = {
    esc: esc, n: n, pct: pct, el: el, qs: qs, qsa: qsa, kdate: kdate, toast: toast,
    placeholderSvg: placeholderSvg, thumbImg: thumbImg,
    renderChannelCard: renderChannelCard, renderScore: renderScore, renderKpis: renderKpis,
    renderLock: renderLock, renderGate: renderGate, renderRx: renderRx,
    renderCharts: renderCharts, renderTop: renderTop, renderTable: renderTable,
    renderCTA: renderCTA, renderSide: renderSide,
    setSort: function (k) {
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'publishedAt' ? -1 : -1; }
    },
    getSort: function () { return { key: sortKey, dir: sortDir }; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
