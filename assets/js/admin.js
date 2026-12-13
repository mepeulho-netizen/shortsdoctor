/* =====================================================================
   관리자 화면 (?admin=1) — 리드DB · 진단로그 · CSV 내보내기
   브라우저 저장분(localStorage) + 서버(Apps Script) 조회분을 함께 보여준다.
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var S = root.SD_STORE;
  var UI = root.SD_UI;

  /* 관리자 잠금은 서버(Apps Script ADMIN_KEY)가 직접 검증한다.
     공개 JS 에는 어떤 비밀값도 두지 않으며, 키는 이 탭의 메모리에만 보관한다(새로고침 시 다시 입력). */
  var st = { tab: 'leads', q: '', serverKey: '', verified: false, serverLeads: null, serverLogs: null, serverDisc: null, serverAgencies: null, error: '' };

  function isOk() { return st.verified && !!st.serverKey; }
  function esc(s) { return UI.esc(s); }
  function fmtTs(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ------------------------------ 잠금 ------------------------------ */
  function renderLock(host) {
    host.innerHTML = '' +
      '<div class="state-card" style="margin:40px auto">' +
        '<div class="state-icon" style="background:#EAF0FA;color:#2E5AAC"><svg width="26" height="26" aria-hidden="true"><use href="#i-lock"/></svg></div>' +
        '<h2>관리자 확인</h2>' +
        '<p>수집된 리드와 진단로그를 보려면 서버 관리자 키를 입력하세요.</p>' +
        '<div style="margin-top:18px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">' +
          '<input id="adminPw" type="password" placeholder="관리자 키" autocomplete="off" style="height:46px;border:1px solid #C9D4E2;border-radius:11px;padding:0 14px;min-width:220px">' +
          '<button type="button" class="btn btn-primary" id="adminGo">들어가기</button>' +
        '</div>' +
        '<p class="side-note" style="font-size:12px;color:#8A99AC;margin-top:12px">Apps Script 스크립트 속성의 ADMIN_KEY 를 서버가 직접 확인합니다. 키는 이 탭에만 잠시 보관됩니다.</p>' +
        '<p id="adminPwMsg" style="color:#B42318;font-size:13px;font-weight:600;margin-top:10px"></p>' +
      '</div>';
    var busy = false;
    var go = function () {
      if (busy) return;
      var v = doc.getElementById('adminPw').value.trim();
      var msg = doc.getElementById('adminPwMsg');
      if (!v) { msg.textContent = '관리자 키를 입력하세요.'; return; }
      if (!S.serverUrl()) { msg.textContent = '서버가 연결되지 않았습니다. config.js 의 API_BASE 를 확인하세요.'; return; }
      busy = true;
      msg.style.color = '#6B7B90';
      msg.textContent = '확인 중…';
      S.fetchServer(v, 'leads').then(function () {
        st.serverKey = v;
        st.verified = true;
        loadServer(host);
      }).catch(function (e) {
        busy = false;
        msg.style.color = '#B42318';
        msg.textContent = (e && e.code === 'FORBIDDEN') ? '관리자 키가 맞지 않습니다.' : ((e && e.message) || '서버 확인에 실패했습니다.');
      });
    };
    doc.getElementById('adminGo').addEventListener('click', go);
    doc.getElementById('adminPw').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  }

  /* ------------------------------ 통계 ------------------------------ */
  function computeStats(leads, logs, agencies) {
    var views = logs.filter(function (l) { return l.event === '진단'; });
    var gate = logs.filter(function (l) { return l.event === '게이트열람'; });
    var unlock = logs.filter(function (l) { return l.event === '해제'; });
    var cta = logs.filter(function (l) { return l.event === 'CTA클릭'; });
    return {
      leads: leads.length,
      views: views.length,
      gates: gate.length,
      unlocks: unlock.length,
      cta: cta.length,
      agencies: (agencies || []).length,
      gateRate: views.length ? Math.round(unlock.length / views.length * 100) : 0,
      leadRate: views.length ? Math.round(leads.length / views.length * 100) : 0
    };
  }

  function statCards(s) {
    return '<div class="stat-row">' +
      '<div class="stat"><span>수집 리드 (DB)</span><b>' + s.leads + '</b></div>' +
      '<div class="stat"><span>진단 실행</span><b>' + s.views + '</b></div>' +
      '<div class="stat"><span>게이트 → 해제율</span><b>' + s.gateRate + '%</b></div>' +
      '<div class="stat"><span>진단 → 리드 전환율</span><b>' + s.leadRate + '%</b></div>' +
      '<div class="stat"><span>대행문의</span><b>' + s.agencies + '</b></div>' +
    '</div>';
  }

  /* ------------------------------ 리드 표 ------------------------------ */
  var LEAD_COLS = [
    { key: 'ts', label: '일시' }, { key: 'name', label: '이름' }, { key: 'email', label: '이메일' },
    { key: 'phone', label: '연락처' }, { key: 'userTypeLabel', label: '운영유형' },
    { key: 'channelTitle', label: '진단 채널' }, { key: 'score', label: '점수' }, { key: 'grade', label: '등급' },
    { key: 'consentMarketing', label: '수신동의' },
    { key: 'utm_source', label: 'utm_source' }, { key: 'utm_medium', label: 'utm_medium' },
    { key: 'utm_campaign', label: 'utm_campaign' }, { key: 'sent', label: '서버' }
  ];
  var LOG_COLS = [
    { key: 'ts', label: '일시' }, { key: 'event', label: '이벤트' }, { key: 'channelTitle', label: '채널' },
    { key: 'score', label: '점수' }, { key: 'grade', label: '등급' }, { key: 'outlier', label: '배율' },
    { key: 'weekly', label: '주당' }, { key: 'engagement', label: '참여율(%)' }, { key: 'dataSource', label: '데이터' },
    { key: 'utm_source', label: 'utm_source' }, { key: 'sessionId', label: '세션' }, { key: 'sent', label: '서버' }
  ];
  /* v2 · 발굴채널(공개 연락처) */
  var DISC_COLS = [
    { key: 'lastSeen', label: '최근수집' }, { key: 'channelTitle', label: '채널명' }, { key: 'handle', label: '핸들' },
    { key: 'subs', label: '구독자' }, { key: 'publicEmail', label: '공개 이메일' }, { key: 'instagram', label: '인스타그램' },
    { key: 'sources', label: '수집경로' }, { key: 'channelUrl', label: '채널 URL' }
  ];

  function flatDisc(list) {
    return list.map(function (d) {
      return {
        lastSeen: d.lastSeen, channelTitle: d.channelTitle, handle: d.handle, subs: d.subs,
        publicEmail: d.publicEmail, instagram: d.instagram, sources: d.sources, channelUrl: d.channelUrl
      };
    });
  }

  /* v3.5 · 대행문의 */
  var AG_COLS = [
    { key: 'ts', label: '접수일시' }, { key: 'agencyId', label: '문의ID' }, { key: 'name', label: '이름' },
    { key: 'contact', label: '연락처' }, { key: 'package', label: '패키지' }, { key: 'captionStyle', label: '자막스타일' },
    { key: 'videoTitle', label: '영상제목' }, { key: 'videoUrl', label: '롱폼URL' },
    { key: 'cutSummary', label: '3컷요약' }, { key: 'memo', label: '요청사항' }, { key: 'status', label: '상태' }
  ];

  function flatAgency(list) {
    return list.map(function (a) {
      var o = {};
      AG_COLS.forEach(function (c) { o[c.key] = a[c.key]; });
      return o;
    });
  }

  function flatRows(leads) {
    return leads.map(function (l) {
      var o = {};
      LEAD_COLS.forEach(function (c) { o[c.key] = l[c.key]; });
      var u = l.utm || {};
      o.utm_source = u.utm_source || '';
      o.utm_medium = u.utm_medium || '';
      o.utm_campaign = u.utm_campaign || '';
      o.consentMarketing = l.consentMarketing ? 'Y' : 'N';
      o.sent = l.sent === 'Y' ? 'Y' : (l.sent === 'N' ? 'N' : '-');
      return o;
    });
  }
  function flatLogs(logs) {
    return logs.map(function (l) {
      var o = {};
      LOG_COLS.forEach(function (c) { o[c.key] = l[c.key]; });
      var u = l.utm || {};
      o.utm_source = u.utm_source || '';
      o.sent = l.sent === 'Y' ? 'Y' : (l.sent === 'N' ? 'N' : '-');
      return o;
    });
  }

  function tableHtml(rows, cols) {
    if (!rows.length) return '<div class="admin-empty">아직 데이터가 없습니다. 진단기를 실행해 보세요.</div>';
    return '<div class="table-wrap"><table class="data"><thead><tr>' +
      cols.map(function (c) { return '<th>' + esc(c.label) + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr>' + cols.map(function (c) {
          var v = r[c.key];
          if (c.key === 'sent') return '<td><span class="pill ' + (v === 'Y' ? 'ok' : v === 'N' ? 'fail' : '') + '">' + esc(v) + '</span></td>';
          if (c.key === 'ts') return '<td>' + esc(fmtTs(v)) + '</td>';
          if (c.key === 'channelTitle' || c.key === 'email') return '<td class="wrap-cell">' + esc(v) + '</td>';
          return '<td>' + esc(v == null ? '' : v) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ------------------------------ 렌더 ------------------------------ */
  function render(host) {
    if (!isOk()) { renderLock(host); return; }
    var lLeads = S.leads().map(function (l) { l._src = '로컬'; return l; });
    var lLogs = S.logs().map(function (l) { l._src = '로컬'; return l; });
    var sLeads = (st.serverLeads || []).map(function (l) { l._src = '서버'; return l; });
    var sLogs = (st.serverLogs || []).map(function (l) { l._src = '서버'; return l; });
    var disc = flatDisc(st.serverDisc || []);
    var agencies = flatAgency(st.serverAgencies || []);

    var leads = sLeads.concat(lLeads);
    var logs = sLogs.concat(lLogs);
    var stats = computeStats(leads, logs, agencies);
    stats.discover = disc.length;

    var q = st.q.toLowerCase();
    var fLeads = flatRows(leads).filter(function (r) {
      if (!q) return true;
      return JSON.stringify(r).toLowerCase().indexOf(q) >= 0;
    });
    var fLogs = flatLogs(logs).filter(function (r) {
      if (!q) return true;
      return JSON.stringify(r).toLowerCase().indexOf(q) >= 0;
    });
    var fDisc = disc.filter(function (r) {
      if (!q) return true;
      return JSON.stringify(r).toLowerCase().indexOf(q) >= 0;
    });
    var fAgency = agencies.filter(function (r) {
      if (!q) return true;
      return JSON.stringify(r).toLowerCase().indexOf(q) >= 0;
    });

    host.innerHTML = '' +
      statCards(stats) +
      '<div class="admin-bar">' +
        '<div class="admin-tabs">' +
          '<button type="button" class="admin-tab ' + (st.tab === 'leads' ? 'active' : '') + '" data-tab="leads">리드DB (' + leads.length + ')</button>' +
          '<button type="button" class="admin-tab ' + (st.tab === 'logs' ? 'active' : '') + '" data-tab="logs">진단로그 (' + logs.length + ')</button>' +
          '<button type="button" class="admin-tab ' + (st.tab === 'discover' ? 'active' : '') + '" data-tab="discover">발굴채널 (' + disc.length + ')</button>' +
          '<button type="button" class="admin-tab ' + (st.tab === 'agency' ? 'active' : '') + '" data-tab="agency">대행문의 (' + agencies.length + ')</button>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
          '<input type="search" id="adminSearch" placeholder="이메일·채널·UTM 검색" value="' + esc(st.q) + '">' +
          '<button type="button" class="btn btn-ghost" id="adminReload">서버 새로고침</button>' +
          '<button type="button" class="btn btn-dark" id="adminCsv">CSV 다운로드</button>' +
        '</div>' +
      '</div>' +
      '<div class="admin-panel">' +
        (st.tab === 'leads'
          ? (sLeads.length ? '<p style="font-size:12.5px;color:#6B7B90;margin-bottom:10px">서버 ' + sLeads.length + '건 + 브라우저 ' + lLeads.length + '건</p>' : '') + tableHtml(fLeads, LEAD_COLS)
          : st.tab === 'logs'
          ? (sLogs.length ? '<p style="font-size:12.5px;color:#6B7B90;margin-bottom:10px">서버 ' + sLogs.length + '건 + 브라우저 ' + lLogs.length + '건</p>' : '') + tableHtml(fLogs, LOG_COLS)
          : st.tab === 'agency'
          ? (fAgency.length ? '<p style="font-size:12.5px;color:#6B7B90;margin-bottom:10px">컷편집·자막 대행 신청 ' + fAgency.length + '건</p>' + tableHtml(fAgency, AG_COLS)
            : '<div class="admin-empty">아직 대행문의가 없습니다. 사이트 ‘롱폼→쇼츠 3컷’ 결과 하단의 신청 버튼으로 접수됩니다.<br>서버 관리자 키를 넣고 새로고침해 보세요.</div>')
          : (fDisc.length ? '<p style="font-size:12.5px;color:#6B7B90;margin-bottom:10px">공개 이메일·인스타가 확인된 채널입니다. 서버 키를 넣고 새로고침하면 최신 목록을 불러옵니다.</p>' + tableHtml(fDisc, DISC_COLS)
            : '<div class="admin-empty">아직 발굴된 채널이 없습니다. 채널 진단·키워드 검색을 하면 설명란에 공개된 이메일·인스타그램이 자동으로 저장됩니다.<br>서버 관리자 키를 넣고 새로고침해 보세요.</div>')) +
      '</div>' +
      '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
        '<button type="button" class="btn btn-ghost" id="adminClear">브라우저 저장분 비우기</button>' +
        '<button type="button" class="btn btn-ghost" id="adminKeyBtn">서버 관리자 키 입력</button>' +
        '<span style="font-size:12px;color:#8A99AC;align-self:center">' + esc(st.error || '') + '</span>' +
      '</div>';

    /* 이벤트 */
    UI.qsa('[data-tab]', host).forEach(function (b) {
      b.addEventListener('click', function () { st.tab = b.getAttribute('data-tab'); render(host); });
    });
    var se = doc.getElementById('adminSearch');
    var tmr = null;
    se.addEventListener('input', function () {
      if (tmr) clearTimeout(tmr);
      tmr = setTimeout(function () { st.q = se.value; render(host); }, 250);
    });
    doc.getElementById('adminCsv').addEventListener('click', function () {
      if (st.tab === 'leads') {
        S.download('쇼츠닥터_리드DB_' + dateStr() + '.csv', S.toCSV(fLeads, LEAD_COLS));
      } else if (st.tab === 'logs') {
        S.download('쇼츠닥터_진단로그_' + dateStr() + '.csv', S.toCSV(fLogs, LOG_COLS));
      } else if (st.tab === 'agency') {
        S.download('쇼츠닥터_대행문의_' + dateStr() + '.csv', S.toCSV(fAgency, AG_COLS));
      } else {
        S.download('쇼츠닥터_발굴채널_' + dateStr() + '.csv', S.toCSV(fDisc, DISC_COLS));
      }
      UI.toast('CSV를 내려받았습니다. (Excel에서 바로 열립니다)');
    });
    doc.getElementById('adminReload').addEventListener('click', function () {
      if (!S.serverUrl()) {
        st.error = '서버가 연결되지 않았습니다. config.js 의 API_BASE 또는 설정에서 주소를 넣어 주세요.';
        render(host);
        return;
      }
      if (!st.serverKey) { askServerKey(host); return; }
      loadServer(host);
    });
    doc.getElementById('adminKeyBtn').addEventListener('click', function () { askServerKey(host); });
    doc.getElementById('adminClear').addEventListener('click', function () {
      if (!root.confirm('브라우저에 저장된 리드/로그를 모두 지웁니다. 서버 데이터는 그대로입니다. 계속할까요?')) return;
      S.clearAll();
      render(host);
      UI.toast('브라우저 저장분을 비웠습니다.');
    });
  }

  function dateStr() {
    var d = new Date();
    return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
  }

  function askServerKey(host) {
    UI.openModal('' +
      '<h2 id="modalTitle">서버 관리자 키</h2>' +
      '<p class="sub">Apps Script 스크립트 속성의 ADMIN_KEY 값입니다. 이 브라우저 세션에만 보관합니다.</p>' +
      '<div class="field"><label for="srvKey">관리자 키</label><input id="srvKey" type="password" data-autofocus></div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
      '<button type="button" class="btn btn-primary" id="srvGo">조회</button></div>', {
      onOpen: function () {
        doc.getElementById('srvGo').addEventListener('click', function () {
          st.serverKey = doc.getElementById('srvKey').value.trim();
          UI.closeModal();
          loadServer(host);
        });
      }
    });
  }

  function loadServer(host) {
    st.error = '불러오는 중…';
    render(host);
    Promise.all([S.fetchServer(st.serverKey, 'leads'), S.fetchServer(st.serverKey, 'logs'),
      root.SD_API.discover(st.serverKey, 300).catch(function () { return []; }),
      root.SD_API.agencies(st.serverKey, 300).catch(function () { return []; })])
      .then(function (res) {
        st.serverLeads = (res[0] && res[0].leads) || [];
        st.serverLogs = (res[1] && res[1].logs) || [];
        st.serverDisc = res[2] || [];
        st.serverAgencies = res[3] || [];
        st.error = '';
        render(host);
        UI.toast('서버 데이터 ' + st.serverLeads.length + '건 / 로그 ' + st.serverLogs.length + '건 / 발굴채널 ' + st.serverDisc.length + '건 / 대행문의 ' + st.serverAgencies.length + '건을 불러왔습니다.', 'ok');
      })
      .catch(function (e) {
        st.error = (e && e.message) || '서버 조회 실패';
        render(host);
      });
  }

  root.SD_ADMIN = { boot: render };
})(typeof window !== 'undefined' ? window : globalThis);
