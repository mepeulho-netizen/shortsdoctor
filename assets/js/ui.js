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

    return '' +
      '<section class="panel" id="chartPanel">' +
        '<div class="panel-head"><h2>성과 구조</h2><p>어디서 터지고 어디서 죽는지</p></div>' +
        '<div class="chart-block">' +
          '<div class="chart-title">최근 쇼츠 조회수 흐름 (최근 ' + bars.length + '개)</div>' +
          '<div class="chart-sub">주황색 = 채널 평균 대비 3배 이상 터진 영상</div>' +
          '<div class="chart">' + barChart(bars, r.kpis.medianViews) + '</div>' +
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

  /* ==================================================================
     v2 · 골든 타임 & 최적 길이 (잠금 해제 영역)
     ================================================================== */
  function hmCell(c, maxAvg) {
    if (!c.count) return '<div class="hm-cell empty" title="' + esc(c.dayLabel + '요일 ' + c.bucketLabel) + ' · 발행 0건"><span>-</span></div>';
    var r = maxAvg ? Math.min(1, c.avg / maxAvg) : 0;
    var alpha = 0.06 + r * 0.6;
    return '<div class="hm-cell' + (c.count < 2 ? ' thin' : '') + '" style="background:rgba(255,46,91,' + alpha.toFixed(2) + ')"' +
      ' title="' + esc(c.dayLabel + '요일 ' + c.bucketLabel + ' · ' + c.count + '편 · 평균 ' + exact(c.avg) + '회') + '">' +
      '<b>' + n(c.avg) + '</b><i>' + c.count + '편</i></div>';
  }

  function renderGolden(r) {
    var g = r.golden || {}, L = r.lengths || {};
    var maxAvg = g.maxAvg || 0;
    var head = '<div class="hm-row head"><div class="hm-day"></div>' +
      SD_HOURS.map(function (h) { return '<div class="hm-th">' + esc(h.label) + '</div>'; }).join('') + '</div>';
    var rows = '';
    for (var day = 0; day < 7; day++) {
      var cells = (g.cells || []).filter(function (c) { return c.day === day; })
        .sort(function (a, b) { return SD_HOURS.map(function (x) { return x.key; }).indexOf(a.bucket) - SD_HOURS.map(function (x) { return x.key; }).indexOf(b.bucket); });
      rows += '<div class="hm-row"><div class="hm-day">' + esc(['일', '월', '화', '수', '목', '금', '토'][day]) + '</div>' +
        cells.map(function (c) { return hmCell(c, maxAvg); }).join('') + '</div>';
    }

    var bestLine = g.best
      ? '<div class="golden-best"><b>' + esc(g.best.dayLabel) + '요일 ' + esc(g.best.bucketLabel) + '</b>가 가장 잘 나왔습니다 — 평균 <b>' + n(g.best.avg) + '회</b> (' + g.best.count + '편)' +
        '<span>이 요일·시간대에 맞춰 업로드 시간을 고정해 보세요.</span></div>'
      : '<div class="golden-best"><b>아직 판단할 표본이 부족합니다</b><span>같은 슬롯에 2편 이상 올라간 뒤 다시 보세요.</span></div>';

    var maxMed = 0;
    (L.buckets || []).forEach(function (b) { if (b.count >= 2 && b.median > maxMed) maxMed = b.median; });
    var lenRows = (L.buckets || []).map(function (b) {
      var w = maxMed ? Math.round(b.median / maxMed * 100) : 0;
      var isBest = L.best && L.best.key === b.key;
      return '<div class="len-row' + (isBest ? ' best' : '') + '">' +
        '<span class="len-label">' + esc(b.label) + (isBest ? '<em>최적</em>' : '') + '</span>' +
        '<span class="len-bar"><i style="width:' + (b.count ? Math.max(4, w) : 0) + '%"></i></span>' +
        '<span class="len-val">' + (b.count ? n(b.median) + '회' : '-') + '<small>' + b.count + '편</small></span>' +
      '</div>';
    }).join('');

    var advice = L.best
      ? '가장 성과가 좋은 길이는 <b>' + esc(L.best.label) + '</b>(중간값 ' + n(L.best.median) + '회, ' + L.best.count + '편)입니다. 다음 2주는 이 길이로 고정하고 비교하세요.'
      : '길이 구간별 표본이 아직 부족합니다. 같은 길이로 3편 이상 올리면 비교가 가능해집니다.';

    return '' +
      '<section class="panel" id="goldenPanel">' +
        '<div class="panel-head"><h2>골든 타임 & 최적 길이</h2>' +
          '<p>최근 쇼츠 ' + (g.used || 0) + '개의 발행 시각(한국시간)과 길이로 계산했습니다</p></div>' +
        '<div class="golden-grid">' +
          '<div class="golden-block">' +
            '<div class="chart-title">요일 × 시간대 평균 조회수</div>' +
            '<div class="chart-sub">진한 칸일수록 그 시간에 올린 영상이 잘 나왔습니다</div>' +
            '<div class="hm">' + head + rows + '</div>' +
            bestLine +
          '</div>' +
          '<div class="golden-block">' +
            '<div class="chart-title">길이 구간별 성과 (중간값)</div>' +
            '<div class="chart-sub">15초 이하 / 16~30초 / 31~45초 / 46초 이상</div>' +
            '<div class="len-list">' + lenRows + '</div>' +
            '<p class="golden-advice">' + advice + '</p>' +
          '</div>' +
        '</div>' +
        '<p class="table-note">※ 발행 시각은 유튜브 공개 시각(UTC)을 한국시간으로 바꾼 값입니다. 표본이 적은 칸(1편)은 회색으로 표시했습니다.</p>' +
      '</section>';
  }

  /* ==================================================================
     v2 · 키워드 떡상 검색 화면
     ================================================================== */
  var SD_HOURS = (root.SD && root.SD.HOUR_BUCKETS) || [
    { key: 'h0', label: '00~06시' }, { key: 'h6', label: '06~12시' },
    { key: 'h12', label: '12~18시' }, { key: 'h18', label: '18~24시' }
  ];

  function renderExpect(s) {
    var st = s.stats || {};
    var days = s.days || 30;
    if (!st.count) {
      return '<section class="panel expect-empty"><div class="panel-head"><h2>기대 조회수 범위</h2></div>' +
        '<p>최근 ' + days + '일 안에 관련 쇼츠를 찾지 못했습니다. 기간을 90일로 늘리거나 다른 키워드로 시도해 보세요.</p></section>';
    }
    var max = st.max || 1;
    var left = Math.max(0, Math.min(98, st.p25 / max * 100));
    var width = Math.max(2, Math.min(99 - left, (st.p75 - st.p25) / max * 100));
    return '' +
      '<section class="panel expect" id="expectPanel">' +
        '<div class="expect-head">' +
          '<div><span class="expect-badge">기대 조회수 범위</span>' +
            '<h2>이 주제로 만들면 이 정도 나옵니다</h2>' +
            '<p>"' + esc(s.query) + '" · 최근 ' + days + '일 · 관련 쇼츠 ' + st.count + '개 기준</p></div>' +
        '</div>' +
        '<div class="expect-range">' +
          '<div class="ex-tile low"><span>하위 25%</span><b>' + n(st.p25) + '</b><i>회</i></div>' +
          '<div class="ex-tile mid"><span>중간값</span><b>' + n(st.median) + '</b><i>회</i></div>' +
          '<div class="ex-tile high"><span>상위 25%</span><b>' + n(st.p75) + '</b><i>회</i></div>' +
        '</div>' +
        '<div class="expect-bar"><i style="left:' + left.toFixed(1) + '%;width:' + width.toFixed(1) + '%"></i>' +
          '<span class="ex-mark low" style="left:' + left.toFixed(1) + '%"></span>' +
          '<span class="ex-mark high" style="left:' + (left + width).toFixed(1) + '%"></span></div>' +
        '<p class="expect-note">평균 ' + n(st.avg) + '회 · 최고 ' + n(st.max) + '회. 중간값 아래로 떨어지는 영상은 후킹·길이를 다시 점검하세요.</p>' +
      '</section>';
  }

  function srCard(v, i) {
    var url = 'https://www.youtube.com/shorts/' + v.id;
    var out = v.outlier ? v.outlier.toFixed(1) + '배' : '-';
    var rea = v.reaction ? (v.reaction * 100).toFixed(1) + '%' : '-';
    var chanBtn = v.channelId
      ? '<button type="button" class="sr-chan-btn" data-chan-id="' + esc(v.channelId) + '" data-chan-name="' + esc(v.channelTitle) + '" data-chan-subs="' + esc(v.subs || 0) + '" title="이 채널이 왜 터졌는지 보기">' + esc(v.channelTitle) + '</button>'
      : esc(v.channelTitle);
    return '' +
      '<article class="sr-card">' +
        '<a class="sr-thumb" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="유튜브에서 이 쇼츠 보기">' +
          thumbImg(v.thumb, v.channelTitle || v.title, v.id, 'sr-img') +
          '<span class="sr-dur">' + esc(root.SD.durLabel(v.durationSec)) + '</span>' +
          (i < 3 ? '<span class="sr-rank">TOP ' + (i + 1) + '</span>' : '') +
          '<span class="sr-play"><svg width="16" height="16" aria-hidden="true"><use href="#i-play"/></svg></span>' +
        '</a>' +
        '<div class="sr-body">' +
          '<h3 class="sr-title"><a href="' + esc(url) + '" target="_blank" rel="noopener" title="유튜브에서 보기">' + esc(v.title) + '</a></h3>' +
          '<p class="sr-chan">' + chanBtn +
            (v.subs ? ' · 구독자 ' + n(v.subs) + '명' : ' · 구독자 비공개') + '</p>' +
          '<div class="sr-metrics">' +
            '<span><b>' + n(v.views) + '</b>조회수</span>' +
            '<span' + (v.outlier >= 1 ? ' class="hot"' : '') + '><b>' + out + '</b>떡상배수</span>' +
            '<span><b>' + rea + '</b>반응도</span>' +
          '</div>' +
          '<div class="sr-actions">' +
            '<a class="btn btn-brand sm" href="' + esc(url) + '" target="_blank" rel="noopener">유튜브로 보기 ↗</a>' +
            '<button type="button" class="btn btn-ghost sm" data-comments="' + esc(v.id) + '" data-vtitle="' + esc(v.title) + '">베스트 댓글</button>' +
            '<span class="sr-date">' + esc(kdate(v.publishedAt)) + '</span>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function renderSearchList(s) {
    if (!s.videos || !s.videos.length) return '';
    var labels = { views: '조회수순', outlier: '떡상배수순', reaction: '반응도순' };
    return '' +
      '<section class="sr-wrap" id="searchResults">' +
        '<div class="sr-bar">' +
          '<h3>"' + esc(s.query) + '" 떡상 쇼츠 <b>' + s.total + '개</b></h3>' +
          '<span>' + esc(labels[s.order] || '') + ' · 최근 ' + s.days + '일' +
            (s.cached ? ' · 캐시' : '') + '</span>' +
        '</div>' +
        '<div class="sr-grid">' + s.videos.map(srCard).join('') + '</div>' +
        agencySlim() +
        '<p class="table-note">떡상배수 = 조회수 ÷ 채널 구독자수 (1배 이상이면 구독자보다 많이 본 영상) · 반응도 = (좋아요+댓글) ÷ 조회수</p>' +
      '</section>';
  }

  /* v3.5 · 검색 결과 하단 대행 신청 진입점 */
  function agencySlim() {
    var c = CFG.CUT_CTA || {};
    return '<section class="cut-upsell slim">' +
      '<div class="cut-upsell-txt">' +
        '<span class="chip-brand">대행</span>' +
        '<h3>찾은 구간, 직접 자르기 번거로우시면</h3>' +
        '<p>롱폼 1편에서 3컷을 뽑아 컷편집·자막까지 맡겨 드립니다. 지금은 무료로 샘플 1컷을 만들어 드립니다.</p>' +
      '</div>' +
      '<button type="button" class="btn btn-primary cut-cta" data-open-agency="1">' + esc(c.label || '컷편집·자막 대행 신청') + '</button>' +
    '</section>';
  }

  function renderComments(video, c) {
    var items = (c && c.items) || [];
    var kws = root.SD.extractKeywords(items.map(function (x) { return x.text; }), 12);
    var chips = kws.length
      ? '<div class="cm-kws">' + kws.map(function (k) {
          return '<span class="cm-kw">' + esc(k.word) + '<i>' + k.count + '</i></span>';
        }).join('') + '</div>'
      : '<p class="cm-empty">키워드를 뽑을 만큼 댓글이 모이지 않았습니다.</p>';
    var list = items.length
      ? items.map(function (x, i) {
          return '<li class="cm-item">' +
            '<div class="cm-top"><span class="cm-idx">' + (i + 1) + '</span>' +
            '<b>' + esc(x.author) + '</b><span class="cm-like">좋아요 ' + exact(x.likes) + '</span></div>' +
            '<p>' + esc(x.text) + '</p></li>';
        }).join('')
      : '<li class="cm-none">아직 표시할 댓글이 없습니다. (댓글 꺼짐 또는 초기 영상)</li>';

    return '' +
      '<h2 id="modalTitle">베스트 댓글 뜯어보기</h2>' +
      '<p class="sub cm-sub">' + esc(video.title || '') +
        ' · 댓글 ' + exact((c && c.total) || items.length) + '개 중 관련도 상위 ' + items.length + '개</p>' +
      '<div class="cm-block">' +
        '<div class="cm-head">자주 나온 반응 키워드</div>' + chips +
      '</div>' +
      '<ol class="cm-list">' + list + '</ol>' +
      '<p class="cm-note">유튜브 관련도순 상위 댓글입니다. 24시간 캐시되며, 댓글 작성자 정보는 공개된 값만 표시합니다.</p>';
  }

  /* ==================================================================
     v3 · 롱폼 → 쇼츠 3컷 결과
     ================================================================== */
  function cutLoading(url) {
    var cards = '';
    for (var i = 0; i < 3; i++) {
      cards += '<div class="cut-card skel-card"><div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
    }
    return '<div class="search-loading"><div class="spinner" role="status" aria-live="polite"></div>' +
      '<p><b>' + esc(String(url || '').slice(0, 48)) + '</b> 롱폼을 읽고 있습니다…</p>' +
      '<p class="loading-sub">자막 → 설명란 챕터 → 베스트 댓글 타임스탬프 순서로 확인합니다. (10~25초)</p></div>' +
      '<div class="cut-grid">' + cards + '</div>';
  }

  function cutErrorHtml(err) {
    var e = err || {};
    return '<div class="search-error">' +
      '<h3>' + esc(e.message || '3컷을 뽑지 못했습니다.') + '</h3>' +
      (e.hint ? '<p>' + esc(e.hint) + '</p>' : '') +
      '<p class="search-error-code">' + esc(e.code || 'ERROR') + '</p></div>';
  }

  function cutSignalChips(s) {
    s = s || {};
    var chips = [];
    chips.push('<span class="cs-chip ' + (s.transcript ? 'on' : 'off') + '">' + (s.transcript ? '자막 ' + (s.transcriptSentences || 0) + '문장' : '자막 없음') + '</span>');
    if (s.chapters) chips.push('<span class="cs-chip on">설명란 챕터 ' + s.chapters + '</span>');
    if (s.commentsTotal) chips.push('<span class="cs-chip on">댓글 ' + n(s.commentsTotal) + '개 중 타임스탬프 ' + (s.commentStamps || 0) + '</span>');
    if (s.heatmap) chips.push('<span class="cs-chip on">다시 본 구간 ' + s.heatmap + '</span>');
    return '<div class="cs-chips">' + chips.join('') + '</div>';
  }

  function cutCard(c, i) {
    var no = c.no || i + 1;
    return '' +
      '<article class="cut-card" id="cut' + no + '">' +
        '<header class="cut-head">' +
          '<span class="cut-no">CUT ' + no + '</span>' +
          '<span class="cut-time">' + esc(c.timeRange) + '</span>' +
          '<span class="cut-dur">' + esc(String(c.durationSec)) + '초</span>' +
          '<span class="cut-score" title="신호 종합 적합도">적합도 ' + esc(String(c.score)) + '</span>' +
        '</header>' +
        '<h3 class="cut-title">' + esc(c.suggestedTitle) + '</h3>' +
        '<div class="cut-block hook">' +
          '<span class="cut-label">첫 3초 후킹 대본</span>' +
          '<p class="cut-hook">' + esc(c.hookLine) + '</p>' +
          '<span class="cut-src">' + esc(c.hookSource || '') + '</span>' +
        '</div>' +
        '<div class="cut-block">' +
          '<span class="cut-label">이 구간을 고른 이유</span>' +
          '<p class="cut-reason">' + esc(c.reason) + '</p>' +
        '</div>' +
        '<div class="cut-block excerpt">' +
          '<span class="cut-label">구간 내용</span>' +
          '<p class="cut-excerpt">' + esc(c.excerpt) + '</p>' +
        '</div>' +
        '<div class="cut-actions">' +
          '<a class="btn btn-primary" href="' + esc(c.youtubeJumpUrl) + '" target="_blank" rel="noopener">구간 바로 재생</a>' +
          '<button type="button" class="btn btn-brand" data-edit-cut="' + no + '">이 구간 바로 편집</button>' +
          '<button type="button" class="btn btn-outline" data-copy-cut="' + no + '">대본·타임코드 복사</button>' +
        '</div>' +
      '</article>';
  }

  function renderRepurpose(p) {
    if (!p || !p.video || !(p.cuts || []).length) {
      return '<div class="search-error"><h3>구간을 찾지 못했습니다</h3>' +
        '<p>영상 길이나 공개 데이터를 확인한 뒤 다시 시도해 주세요.</p></div>';
    }
    var v = p.video;
    var pd = v.publishedAt ? new Date(v.publishedAt) : null;
    var plabel = pd && !isNaN(pd.getTime())
      ? '게시 ' + pd.getFullYear() + '.' + (pd.getMonth() + 1) + '.' + pd.getDate() : '';
    var meta = [
      esc(v.channelTitle || ''),
      esc(v.durationLabel || ''),
      '조회수 ' + n(v.views),
      plabel
    ].filter(Boolean);
    var notices = (p.notices || []).length
      ? '<ul class="cut-notices">' + p.notices.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      : '';
    var cta = (CFG.CUT_CTA || {});

    return '' +
      '<section class="cut-summary" id="cutResult">' +
        '<div class="cut-video">' +
          thumbImg(v.thumb, v.title, v.id, 'cut-thumb') +
          '<div class="cut-vinfo">' +
            '<span class="expect-badge">원본 롱폼</span>' +
            '<h2>' + esc(v.title) + '</h2>' +
            '<p class="cut-vmeta">' + meta.join(' · ') + '</p>' +
            cutSignalChips(p.signals) +
          '</div>' +
          '<a class="btn btn-outline cut-open" href="' + esc(v.url) + '" target="_blank" rel="noopener">원본 열기</a>' +
        '</div>' +
        notices +
      '</section>' +
      '<div class="cut-bar">' +
        '<h2>터질 구간 <b>' + p.cuts.length + '컷</b></h2>' +
        '<span>겹치지 않는 구간 · 길이 ' + p.cuts.map(function (c) { return c.durationSec + '초'; }).join(' / ') + '</span>' +
      '</div>' +
      '<div class="cut-grid">' + p.cuts.map(cutCard).join('') + '</div>' +
      '<section class="cut-upsell">' +
        '<div class="cut-upsell-txt">' +
          '<span class="chip-brand">대행 안내</span>' +
          '<h3>' + esc(cta.title || '직접 자르기 번거로우신가요?') + '</h3>' +
          '<p>' + esc(cta.desc || '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn btn-primary cut-cta" data-cut-cta="1">' + esc(cta.label || '대행 안내 받기') + '</button>' +
      '</section>' +
      '<p class="table-note">구간은 자막 타임코드·설명란 챕터·베스트 댓글 타임스탬프·다시 본 구간을 점수화해 고릅니다. 자막이 막힌 영상은 챕터·댓글·길이 균등 분할로 계산합니다.</p>';
  }

  /* v5 · 원본 롱폼 요약 + 추천 편집안 컨테이너 (카드는 remix.js 가 그림) */
  function renderRepurposeV5(p) {
    if (!p || !p.video) {
      return '<div class="search-error"><h3>롱폼 정보를 읽지 못했습니다</h3><p>주소를 확인하거나 대본 타임스탬프로 추천 타임라인을 만들어 보세요.</p></div>';
    }
    var v = p.video;
    var pd = v.publishedAt ? new Date(v.publishedAt) : null;
    var plabel = pd && !isNaN(pd.getTime())
      ? '게시 ' + pd.getFullYear() + '.' + (pd.getMonth() + 1) + '.' + pd.getDate() : '';
    var meta = [
      esc(v.durationLabel || ''),
      '조회수 ' + n(v.views),
      '댓글 ' + n(v.comments),
      plabel
    ].filter(Boolean);
    var notices = (p.notices || []).length
      ? '<ul class="cut-notices">' + p.notices.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      : '';

    return '' +
      '<section class="cut-summary" id="cutResult">' +
        '<div class="cut-video">' +
          thumbImg(v.thumb, v.title, v.id, 'cut-thumb') +
          '<div class="cut-vinfo">' +
            '<span class="expect-badge">원본 롱폼</span>' +
            '<h2>' + esc(v.title) + '</h2>' +
            '<p class="cut-vmeta">' + meta.join(' · ') + '</p>' +
            cutSignalChips(p.signals) +
          '</div>' +
          '<a class="btn btn-outline cut-open" href="' + esc(v.url) + '" target="_blank" rel="noopener">원본 열기</a>' +
        '</div>' +
        notices +
      '</section>' +
      '<div class="cut-bar">' +
        '<h2>추천 편집안 <b>' + (p.cuts || []).length + '개</b></h2>' +
        '<span>결론을 맨 앞에 꽂은 비선형 타임라인 · 조각 순서는 바꿀 수 있습니다</span>' +
      '</div>' +
      '<div id="remixPlans"></div>';
  }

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
    renderGolden: renderGolden, renderExpect: renderExpect,
    renderSearchList: renderSearchList, renderComments: renderComments,
    renderRepurpose: renderRepurpose,
    renderRepurposeV5: renderRepurposeV5, cutLoading: cutLoading, cutErrorHtml: cutErrorHtml,
    setSort: function (k) {
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'publishedAt' ? -1 : -1; }
    },
    getSort: function () { return { key: sortKey, dir: sortDir }; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
