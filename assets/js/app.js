/* =====================================================================
   앱 컨트롤러 — 화면 전환 · 진단 실행 · 게이트 · 모달 · 이벤트 배선
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var UI = root.SD_UI;
  var S = root.SD_STORE;
  var API = root.SD_API;
  var SD = root.SD;
  var REPORT = root.SD_REPORT;

  var state = {
    view: 'home',
    tab: 'diag',
    input: '',
    channel: null,
    result: null,
    unlocked: false,
    userType: '',
    lastError: null,
    busy: false,
    search: null,
    searchBusy: false,
    searchDone: false,
    cut: null,
    cutBusy: false,
    cutDone: false
  };

  function el(id) { return doc.getElementById(id); }
  function show(view) {
    state.view = view;
    ['viewHome', 'viewLoading', 'viewError', 'viewResult', 'viewAdmin', 'viewSearch', 'viewCut', 'viewEdit', 'viewAd', 'viewSeed'].forEach(function (v) {
      var node = el(v);
      if (node) node.classList.toggle('hidden', v !== ('view' + view.charAt(0).toUpperCase() + view.slice(1)));
    });
    if (view !== 'result') root.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function showId(viewId) {
    ['viewHome', 'viewLoading', 'viewError', 'viewResult', 'viewAdmin', 'viewSearch', 'viewCut', 'viewEdit', 'viewAd', 'viewSeed'].forEach(function (v) {
      var node = el(v);
      if (node) node.classList.toggle('hidden', v !== viewId);
    });
    state.view = viewId.replace('view', '').toLowerCase();
  }

  /* ------------------------------ 모드 표시 ------------------------------ */
  function paintMode() {
    var m = API.mode();
    var label = API.modeLabel(m);
    [['modeChip', 'modeLabel'], ['resultModeChip', 'resultModeLabel']].forEach(function (pair) {
      var chip = el(pair[0]), txt = el(pair[1]);
      if (chip) chip.setAttribute('data-mode', m);
      if (txt) txt.textContent = label;
    });
  }

  /* ------------------------------ 모달 ------------------------------ */
  function openModal(html, opts) {
    var m = el('modal');
    el('modalBody').innerHTML = html;
    m.classList.remove('hidden');
    doc.body.style.overflow = 'hidden';
    var f = m.querySelector('[data-autofocus]');
    if (f && f.focus) f.focus();
    if (opts && opts.onOpen) opts.onOpen(m);
  }
  function closeModal() {
    el('modal').classList.add('hidden');
    el('modalBody').innerHTML = '';
    doc.body.style.overflow = '';
  }
  /* 관리자 화면(admin.js)에서도 같은 모달을 쓰도록 노출 */
  if (root.SD_UI) { root.SD_UI.openModal = openModal; root.SD_UI.closeModal = closeModal; }

  function settingsModal() {
    var s = API.settings();
    var m = API.mode();
    var html = '' +
      '<h2 id="modalTitle">설정</h2>' +
      '<p class="sub">API 키나 서버 주소를 넣으면 실제 채널을 진단합니다. 넣지 않으면 샘플 채널로 화면을 확인할 수 있습니다.</p>' +
      '<div class="field" style="margin-bottom:14px">' +
        '<label for="setBase">① Apps Script 웹앱 주소 <span class="opt">(권장)</span></label>' +
        '<input id="setBase" type="text" placeholder="https://script.google.com/macros/s/.../exec" value="' + UI.esc(s.apiBase) + '" data-autofocus>' +
        '<span class="hint">Code.gs 를 배포하면 나오는 /exec 주소. API 키를 사이트에 노출하지 않습니다.</span>' +
      '</div>' +
      '<div class="field" style="margin-bottom:14px">' +
        '<label for="setKey">② YouTube Data API v3 키 <span class="opt">(간편 테스트)</span></label>' +
        '<input id="setKey" type="text" placeholder="AIza..." value="' + UI.esc(s.apiKey) + '">' +
        '<span class="hint">이 브라우저에만 저장됩니다. 배포용으로는 ①을 권장합니다.</span>' +
      '</div>' +
      '<div class="state-hint" style="font-size:12.5px">현재 모드: <b>' + UI.esc(API.modeLabel(m)) + '</b>' +
        (m === 'demo' ? ' — 실제 채널을 진단하려면 위 둘 중 하나를 넣어 주세요.' : '') + '</div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-outline" id="setClear">연결 해제</button>' +
        '<button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
        '<button type="button" class="btn btn-primary" id="setSave">저장</button>' +
      '</div>';

    openModal(html, {
      onOpen: function (m2) {
        m2.querySelector('#setSave').addEventListener('click', function () {
          var base = m2.querySelector('#setBase').value.trim();
          var key = m2.querySelector('#setKey').value.trim();
          if (base && !/^https:\/\/script\.google\.com\//.test(base)) {
            UI.toast('Apps Script 주소는 https://script.google.com/... 형식이어야 합니다.', 'error');
            return;
          }
          API.saveSettings({ apiBase: base, apiKey: key });
          paintMode();
          closeModal();
          UI.toast(key || base ? '설정을 저장했습니다. 이제 실제 채널을 진단할 수 있습니다.' : '샘플 모드로 돌아왔습니다.', 'ok');
        });
        m2.querySelector('#setClear').addEventListener('click', function () {
          API.saveSettings({ apiBase: '', apiKey: '' });
          m2.querySelector('#setBase').value = '';
          m2.querySelector('#setKey').value = '';
          paintMode();
          UI.toast('연결을 해제했습니다. 샘플 모드로 동작합니다.');
        });
      }
    });
  }

  function privacyHtml() {
    var v = CFG.PRIVACY_VERSION || '2026-11-28';
    return '' +
      '<h2 id="modalTitle">개인정보 처리방침</h2>' +
      '<p class="sub">시행일 ' + UI.esc(v) + ' · 쇼츠닥터(ShortsDoctor)</p>' +
      '<div class="doc">' +
      '<h3>1. 수집하는 항목</h3>' +
      '<ul><li>필수: 이름(닉네임), 이메일, 운영 유형, 진단한 채널 정보(공개 데이터)</li>' +
      '<li>선택: 연락처</li><li>자동 수집: 접속 경로(UTM), 유입 페이지, 진단·가입 시각, 브라우저 세션 식별자</li></ul>' +
      '<h3>2. 이용 목적</h3>' +
      '<ul><li>가입 확인과 광고/릴스 쇼츠만들기 이용 안내</li><li>진단 결과 및 개선 자료 발송</li><li>서비스 품질 개선과 통계 분석</li><li>동의한 경우에 한해 관련 서비스 안내</li></ul>' +
      '<h3>3. 보유 기간</h3>' +
      '<p>수집일로부터 2년 또는 동의 철회 시까지 보관하며, 이후 지체 없이 파기합니다.</p>' +
      '<h3>4. 제3자 제공</h3>' +
      '<p>이용자의 별도 동의 없이 개인정보를 제3자에게 제공하거나 판매하지 않습니다. 다만 법령에 따라 요구되는 경우는 예외로 합니다.</p>' +
      '<h3>5. 처리 위탁</h3>' +
      '<p>데이터 보관을 위해 Google Workspace(Google Sheets)를 이용하며, 해당 데이터는 운영자만 접근할 수 있습니다.</p>' +
      '<h3>6. 이용자의 권리</h3>' +
      '<p>언제든지 열람·정정·삭제·처리정지를 요청할 수 있으며, 수신 동의는 메일 하단의 해지 링크 또는 회신으로 철회할 수 있습니다.</p>' +
      '<h3>7. 쿠키 및 저장소</h3>' +
      '<p>서비스는 로그인 없이 동작하며, 입력값과 진단 기록 일부를 브라우저(localStorage)에 저장합니다. 브라우저 데이터를 지우면 함께 삭제됩니다.</p>' +
      '<h3>8. YouTube API</h3>' +
      '<p>이 서비스는 YouTube API 서비스 약관에 따라 공개 데이터만 조회하며, YouTube가 제공하지 않는 데이터를 임의로 생성하지 않습니다.</p>' +
      '</div>';
  }

  function samplesModal() {
    var list = root.SD_SAMPLES.all().map(function (ch) {
      var r = SD.analyzeChannel(ch);
      return '<button type="button" class="sample-row" data-sample="' + UI.esc(ch.handle.replace('@', '')) + '">' +
        '<span class="avatar" style="width:42px;height:42px;border-radius:12px;font-size:16px">' + UI.esc(ch.title.slice(0, 1)) + '</span>' +
        '<span style="flex:1;min-width:0"><b>' + UI.esc(ch.title) + '</b><span>' + UI.esc(ch.handle) + ' · 구독자 ' + UI.n(ch.subs) + '명</span></span>' +
        '<span class="grade-pill g-' + r.score.grade + '" style="margin:0">' + r.score.grade + '</span>' +
      '</button>';
    }).join('');
    openModal('<h2 id="modalTitle">샘플 채널</h2>' +
      '<p class="sub">API 연결 없이 전체 기능을 확인할 수 있는 데모 데이터입니다. 실제 채널이 아닙니다.</p>' +
      '<div class="sample-modal-list">' + list + '</div>');
  }

  /* ------------------------------ 진단 실행 ------------------------------ */
  function setLoading(on, title, sub) {
    if (title) el('loadingTitle').textContent = title;
    if (sub) el('loadingSub').textContent = sub;
    if (on) showId('viewLoading');
  }

  function run(raw) {
    if (state.busy) return;
    var input = String(raw || '').trim();
    if (!input) {
      el('homeError').textContent = '채널 주소나 쇼츠 링크를 입력해 주세요.';
      el('inputUrl').focus();
      return;
    }
    var parsed = SD.parseInput(input);
    if (!parsed.ok) {
      el('homeError').textContent = parsed.message;
      el('inputUrl').focus();
      return;
    }
    el('homeError').textContent = '';
    state.input = input;
    state.busy = true;
    setLoading(true, '쇼츠를 불러오고 있습니다', API.mode() === 'demo'
      ? '샘플 채널 데이터를 계산하는 중입니다.'
      : '최근 업로드 → 쇼츠 필터 → 지표 계산 순서로 진행합니다. (5~10초)');

    API.diagnose(input).then(function (channel) {
      var result = SD.analyzeChannel(channel, { maxShorts: CFG.MAX_SHORTS || 50 });
      state.channel = channel;
      state.result = result;
      state.busy = false;
      var saved = restoreSession();
      if (saved && saved.channelId === channel.id) {
        state.unlocked = true;
        state.userType = saved.userType || '';
      }
      renderResult();
      if (!result.empty) {
        S.logEvent({
          event: '진단', channelId: channel.id, channelTitle: channel.title,
          channelUrl: 'https://www.youtube.com/channel/' + channel.id,
          subs: channel.subs, score: result.score.total, grade: result.score.grade,
          outlier: result.kpis.outlierTop3, weekly: result.kpis.weekly,
          engagement: result.kpis.engagement, dataSource: channel.source
        });
      }
    }).catch(function (err) {
      state.busy = false;
      state.lastError = err;
      showError(err);
    });
  }

  function showError(err) {
    var e = err || {};
    el('errTitle').textContent = e.code === 'DEMO_MISS' ? '샘플 모드에서는 3개 채널만 진단합니다'
      : e.code === 'CHANNEL_NOT_FOUND' || e.code === 'NOT_FOUND' ? '채널을 찾지 못했습니다'
      : '진단하지 못했습니다';
    el('errMsg').textContent = e.message || '알 수 없는 오류가 발생했습니다.';
    el('errHint').textContent = e.hint || '';
    var box = el('errSamples');
    box.innerHTML = (e.samples || API.mode() === 'demo')
      ? root.SD_SAMPLES.all().map(function (ch) {
          return '<button type="button" class="btn btn-ghost" data-run-sample="' + UI.esc(ch.handle.replace('@', '')) + '">' + UI.esc(ch.title) + '</button>';
        }).join('')
      : '';
    el('btnRetry').style.display = e.retry === false ? 'none' : '';
    showId('viewError');
    if (e.samples) UI.toast('샘플 채널 3개 중 하나를 선택하거나 설정에서 API를 연결하세요.', 'error');
  }

  /* ------------------------------ 결과 렌더 ------------------------------ */
  function renderResult() {
    var ch = state.channel, r = state.result;
    el('chanCard').innerHTML = UI.renderChannelCard(ch);

    if (r.empty) {
      el('mainCol').innerHTML = '<section class="panel"><div class="panel-head"><h2>진단할 쇼츠가 없습니다</h2></div>' +
        '<p style="color:#5B6B80;font-size:14.5px">' + UI.esc(r.message) + '</p>' +
        '<div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap">' +
        '<a class="btn btn-outline" href="https://www.youtube.com/channel/' + UI.esc(ch.id) + '/shorts" target="_blank" rel="noopener">쇼츠 탭 열기</a>' +
        '<button type="button" class="btn btn-primary" id="btnBackEmpty">다른 채널 진단</button></div></section>';
      el('sideCol').innerHTML = '';
      showId('viewResult');
      var b = el('btnBackEmpty');
      if (b) b.addEventListener('click', goHome);
      return;
    }

    renderMain();
    el('sideCol').innerHTML = UI.renderSide(r, ch);
    bindResultEvents();
    showId('viewResult');
    paintMode();
  }

  function renderMain() {
    var r = state.result;
    var html = UI.renderScore(r) + UI.renderKpis(r);
    if (!state.unlocked) {
      html += UI.renderLock();
    } else {
      html += UI.renderRx(r) + UI.renderGolden(r) + UI.renderCharts(r) + UI.renderTop(r) + UI.renderTable(r) + UI.renderCTA(state.userType || 'creator', r);
    }
    el('mainCol').innerHTML = html;
  }

  function bindResultEvents() {
    var openGate = el('btnOpenGate');
    if (openGate) openGate.addEventListener('click', openGatePanel);
    var sideGate = el('btnSideGate');
    if (sideGate) sideGate.addEventListener('click', openGatePanel);
    var gateForm = el('gateForm');
    if (gateForm) gateForm.addEventListener('submit', onSubmitGate);
    var pick = el('typeGrid');
    if (pick) pick.addEventListener('change', function () {
      var c = pick.querySelector('input[name="userType"]:checked');
      if (c) { state.userType = c.value; el('typeMsg').textContent = ''; }
    });
    var pv = el('linkPrivacy');
    if (pv) pv.addEventListener('click', function () { openModal(privacyHtml()); });

    /* 표 정렬 */
    var table = el('shortsTable');
    if (table) {
      table.addEventListener('click', function (ev) {
        var th = ev.target.closest('th[data-sort]');
        if (!th) return;
        ev.preventDefault();
        UI.setSort(th.getAttribute('data-sort'));
        var parent = el('tablePanel');
        var tmp = doc.createElement('div');
        tmp.innerHTML = UI.renderTable(state.result);
        parent.replaceWith(tmp.firstElementChild);
        bindResultEvents();
      });
    }

    /* CTA */
    UI.qsa('.cta-go').forEach(function (b) {
      b.addEventListener('click', function () { onCta(b.getAttribute('data-cta'), b.getAttribute('data-link')); });
    });
    var copyBtn = el('btnCopySummary');
    if (copyBtn) copyBtn.addEventListener('click', copySummary);

    /* 처방전 잠금 해제 상태에서 상단 스크롤 */
    var rx = el('rxPanel');
    if (rx && state.focusRx) {
      state.focusRx = false;
      rx.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function openGatePanel() {
    if (state.unlocked) return;
    var lock = el('lockPanel');
    if (lock) lock.classList.add('hidden');
    var existing = el('gatePanel');
    if (existing) { existing.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var holder = doc.createElement('div');
    holder.innerHTML = UI.renderGate();
    el('mainCol').appendChild(holder.firstElementChild);
    bindResultEvents();
    el('gatePanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
    el('gateName').focus({ preventScroll: true });
    if (state.result) {
      S.logEvent({
        event: '게이트열림', channelId: state.channel.id, channelTitle: state.channel.title,
        score: state.result.score.total, grade: state.result.score.grade, dataSource: state.channel.source
      });
    }
  }

  function fieldError(name, msg) {
    var f = doc.querySelector('[data-field="' + name + '"]');
    if (!f) return;
    f.classList.toggle('invalid', !!msg);
    var m = f.querySelector('.msg');
    if (!m) { m = doc.createElement('span'); m.className = 'msg'; f.appendChild(m); }
    m.textContent = msg || '';
  }

  function onSubmitGate(ev) {
    ev.preventDefault();
    if (state.busy) return;
    var name = el('gateName').value.trim();
    var email = el('gateEmail').value.trim();
    var phone = el('gatePhone').value.trim();
    var hp = el('gateHp') ? el('gateHp').value.trim() : '';
    var typeInput = doc.querySelector('#typeGrid input[name="userType"]:checked');
    var privacy = el('gatePrivacy').checked;
    var marketing = el('gateMarketing').checked;
    var req = CFG.LEAD_REQUIRED || {};
    var errBox = el('gateError');
    var fails = [];

    fieldError('name', ''); fieldError('email', ''); fieldError('phone', '');
    if (!name) { fieldError('name', '이름 또는 닉네임을 입력해 주세요.'); fails.push('name'); }
    if (!email) { fieldError('email', '이메일을 입력해 주세요.'); fails.push('email'); }
    else if (!S.validEmail(email)) { fieldError('email', '이메일 형식을 확인해 주세요. 예) name@company.com'); fails.push('email'); }
    if (req.phone && !phone) { fieldError('phone', '연락처를 입력해 주세요.'); fails.push('phone'); }
    else if (phone && !S.validPhone(phone)) { fieldError('phone', '숫자 9~11자리로 입력해 주세요.'); fails.push('phone'); }
    if (!typeInput) {
      el('typeMsg').textContent = '운영 유형을 하나 선택해 주세요.';
      fails.push('type');
    } else {
      el('typeMsg').textContent = '';
      state.userType = typeInput.value;
    }
    if (!privacy) { fails.push('privacy'); }
    if (req.marketing && !marketing) { fails.push('marketing'); }

    if (fails.length) {
      var msgs = {
        name: '이름 또는 닉네임을 입력해 주세요.',
        email: '이메일을 입력해 주세요.',
        phone: '연락처를 입력해 주세요.',
        privacy: '개인정보 수집·이용에 동의해 주세요.',
        marketing: '자료 수신 동의가 필요합니다. (수신은 언제든 해지할 수 있습니다)',
        type: '운영 유형을 선택해 주세요.'
      };
      errBox.textContent = msgs[fails[0]] || '입력값을 다시 확인해 주세요.';
      errBox.classList.add('show');
      var focusMap = { name: 'gateName', email: 'gateEmail', phone: 'gatePhone', privacy: 'gatePrivacy', marketing: 'gateMarketing', type: 'typeGrid' };
      var target = el(focusMap[fails[0]]);
      if (target && target.focus) target.focus({ preventScroll: true });
      return;
    }
    errBox.classList.remove('show');
    if (hp) { /* 허니팟: 봇으로 판단, 조용히 성공 처리 */ }

    var btn = el('gateSubmit');
    btn.disabled = true;
    btn.textContent = '저장 중…';

    var typeLabel = '';
    (CFG.TYPES || []).forEach(function (t) { if (t.key === state.userType) typeLabel = t.label; });

    S.saveLead({
      name: name, email: email, phone: phone, userType: state.userType, userTypeLabel: typeLabel,
      consentPrivacy: privacy, consentMarketing: marketing,
      channelId: state.channel.id, channelTitle: state.channel.title,
      channelUrl: 'https://www.youtube.com/channel/' + state.channel.id,
      subs: state.channel.subs, score: state.result.score.total, grade: state.result.score.grade,
      dataSource: state.channel.source
    }).then(function (res) {
      if (!res.ok) {
        btn.disabled = false; btn.textContent = '분석표 열기';
        errBox.textContent = res.error || '저장에 실패했습니다.';
        errBox.classList.add('show');
        return;
      }
      unlock(res);
    }).catch(function () {
      btn.disabled = false; btn.textContent = '분석표 열기';
      errBox.textContent = '저장 중 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.';
      errBox.classList.add('show');
    });
  }

  function unlock(res) {
    state.unlocked = true;
    try {
      root.sessionStorage.setItem('sd_unlock', JSON.stringify({
        channelId: state.channel.id, userType: state.userType, leadId: res.lead.leadId, ts: Date.now()
      }));
    } catch (e) {}
    var gate = el('gatePanel');
    if (gate) gate.remove();
    state.focusRx = true;
    renderMain();
    bindResultEvents();
    UI.toast(res.sent ? '저장 완료 · 전체 분석표가 열렸습니다.' : '저장 완료 · 전체 분석표가 열렸습니다. (브라우저에 백업됨)', 'ok');
    S.logEvent({
      event: '해제', channelId: state.channel.id, channelTitle: state.channel.title,
      score: state.result.score.total, grade: state.result.score.grade,
      engagement: state.result.kpis.engagement, dataSource: state.channel.source
    });
  }

  function onCta(key, link) {
    S.logEvent({
      event: 'CTA클릭', channelId: state.channel ? state.channel.id : '',
      channelTitle: state.channel ? state.channel.title : '',
      score: state.result ? state.result.score.total : '', grade: state.result ? state.result.score.grade : ''
    });
    if (link) {
      root.open(link, '_blank', 'noopener');
      UI.toast('새 창에서 열었습니다.');
    } else {
      UI.toast('준비 중인 프로그램입니다. 신청 정보는 저장되었고, 오픈 시 이메일로 안내드립니다.');
    }
  }

  function copySummary() {
    var r = state.result, ch = state.channel;
    var text = '[' + ch.title + ' 쇼츠 진단]\n' +
      '종합 ' + r.score.total + '점 (' + r.score.grade + '등급)\n' +
      '· 떡상 배율 ' + r.kpis.outlierTop3.toFixed(1) + '배\n' +
      '· 주당 업로드 ' + r.kpis.weekly.toFixed(1) + '편\n' +
      '· 참여율 ' + (r.kpis.engagement * 100).toFixed(1) + '%\n' +
      '처방 1: ' + (r.prescriptions[0] ? r.prescriptions[0].title : '-');
    var done = function () { UI.toast('요약을 복사했습니다.', 'ok'); };
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(text).then(done, function () { UI.toast('복사하지 못했습니다.', 'error'); });
    } else {
      var ta = doc.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
      doc.body.appendChild(ta); ta.select();
      try { doc.execCommand('copy'); done(); } catch (e) { UI.toast('복사하지 못했습니다.', 'error'); }
      doc.body.removeChild(ta);
    }
  }

  function goHome() {
    state.channel = null; state.result = null; state.unlocked = false; state.userType = '';
    el('inputUrl').value = '';
    el('homeError').textContent = '';
    showId('viewHome');
    if (root.history && root.history.replaceState) {
      try { root.history.replaceState({}, '', root.location.pathname); } catch (e) {}
    }
    el('inputUrl').focus();
  }

  /* ==================================================================
     v2 · 탭 전환
     ================================================================== */
  function setTab(tab) {
    state.tab = tab;
    UI.qsa('[data-tab-btn]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab-btn') === tab);
    });
    doc.body.classList.toggle('tab-search', tab === 'search');
    doc.body.classList.toggle('tab-cut', tab === 'cut');
    doc.body.classList.toggle('tab-edit', tab === 'edit');
    if (tab === 'search') {
      showId('viewSearch');
      var q0 = el('searchQ') ? el('searchQ').value.trim() : '';
      if (!state.searchDone && !state.searchBusy && q0) runSearch();
    } else if (tab === 'cut') {
      showId('viewCut');
      if (state.cutDone) renderCutResult();
    } else if (tab === 'edit') {
      showId('viewEdit');
      if (root.SD_EDITOR) root.SD_EDITOR.onShow();
    } else if (tab === 'ad') {
      showId('viewAd');
      if (root.SD_AD) root.SD_AD.onShow();
    } else if (tab === 'seed') {
      showId('viewSeed');
      if (root.SD_SEED) { root.SD_SEED.bind(); root.SD_SEED.render(); }
    } else if (state.result) {
      showId('viewResult');
    } else {
      showId('viewHome');
    }
    doc.body.classList.toggle('tab-seed', tab === 'seed');
  }

  /* ==================================================================
     v2 · 키워드 떡상 검색
     ================================================================== */
  function searchLoading(q) {
    var skel = '';
    for (var i = 0; i < 4; i++) skel += '<div class="sr-card skel-card"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
    return '<div class="search-loading"><div class="spinner" role="status" aria-live="polite"></div>' +
      '<p><b>"' + UI.esc(q) + '"</b> 최근 쇼츠를 모으고 있습니다…</p>' +
      '<p class="loading-sub">검색 → 영상 지표 → 채널 구독자 순서로 진행합니다. (5~15초)</p></div>' +
      '<div class="sr-grid">' + skel + '</div>';
  }

  function searchErrorHtml(err) {
    var e = err || {};
    return '<div class="search-error">' +
      '<h3>' + UI.esc(e.message || '검색하지 못했습니다.') + '</h3>' +
      (e.hint ? '<p>' + UI.esc(e.hint) + '</p>' : '') +
      '<p class="search-error-code">' + UI.esc(e.code || 'ERROR') + '</p></div>';
  }

  function runSearch() {
    if (state.searchBusy) return;
    var q = el('searchQ') ? el('searchQ').value.trim() : '';
    if (!q) {
      if (el('searchError')) el('searchError').textContent = '키워드를 입력해 주세요. 예) 남자 머리';
      if (el('searchQ')) el('searchQ').focus();
      return;
    }
    var days = el('searchDays') ? el('searchDays').value : '30';
    var order = el('searchOrder') ? el('searchOrder').value : 'views';
    state.searchBusy = true;
    el('searchError').textContent = '';
    el('searchBody').innerHTML = searchLoading(q);

    API.search(q, days, order).then(function (s) {
      state.searchBusy = false;
      state.searchDone = true;
      state.search = s;
      var note = (s.videos && s.videos.length)
        ? ''
        : '<div class="search-error"><h3>결과가 없습니다</h3><p>' + UI.esc(s.note || '기간을 늘리거나 다른 키워드로 시도해 보세요.') + '</p></div>';
      el('searchBody').innerHTML = UI.renderExpect(s) + note + UI.renderSearchList(s);
      bindSearchEvents();
      S.logEvent({
        event: '검색', channelTitle: '검색: ' + q.slice(0, 60), dataSource: 'proxy',
        score: s.stats ? s.stats.median : '', grade: '', outlier: '', weekly: '', engagement: ''
      });
      if (root.history && root.history.replaceState) {
        try { root.history.replaceState({}, '', '?tab=search&q=' + encodeURIComponent(q)); } catch (e) {}
      }
    }).catch(function (err) {
      state.searchBusy = false;
      el('searchBody').innerHTML = searchErrorHtml(err);
    });
  }

  function bindSearchEvents() {
    UI.qsa('[data-comments]').forEach(function (b) {
      if (b.__bound) return;
      b.__bound = true;
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        openComments(b.getAttribute('data-comments'), b.getAttribute('data-vtitle') || '');
      });
    });
    /* v5 · 채널명 클릭 → 외부 이동 없이 분석 모달 */
    UI.qsa('[data-chan-id]').forEach(function (b) {
      if (b.__boundChan) return;
      b.__boundChan = true;
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        openChannelInsight(b.getAttribute('data-chan-id'), b.getAttribute('data-chan-name'), Number(b.getAttribute('data-chan-subs')) || 0);
      });
    });
  }

  /** 채널 분석 모달: 검색 결과에 있는 그 채널 영상으로 우선 계산하고, 채널 액션이 오면 정밀 갱신 */
  function openChannelInsight(channelId, name, subs) {
    if (!channelId || !root.SD_INSIGHT) return;
    var known = ((state.search && state.search.videos) || []).filter(function (v) { return v.channelId === channelId; });
    root.SD_INSIGHT.open({ id: channelId, title: name || (known[0] && known[0].channelTitle) || '채널', subs: subs || (known[0] && known[0].subs) || 0 }, known);
    S.logEvent({ event: '채널모달', channelId: channelId, channelTitle: name || '', dataSource: 'proxy' });
  }

  /* ==================================================================
     v2 · 베스트 댓글 뜯어보기
     ================================================================== */
  function openComments(videoId, title) {
    if (!videoId) return;
    openModal('<h2 id="modalTitle">베스트 댓글</h2>' +
      '<p class="sub">' + UI.esc(title || '') + '</p>' +
      '<div class="cm-loading"><span class="spinner sm"></span> 댓글을 가져오는 중…</div>');
    API.comments(videoId).then(function (c) {
      el('modalBody').innerHTML = UI.renderComments({ id: videoId, title: title }, c);
    }).catch(function (e) {
      el('modalBody').innerHTML = '<h2 id="modalTitle">댓글을 불러오지 못했습니다</h2>' +
        '<p class="sub">' + UI.esc(e.message || '알 수 없는 오류') + '</p>' +
        (e.hint ? '<div class="state-hint">' + UI.esc(e.hint) + '</div>' : '') +
        '<div class="modal-actions"><a class="btn btn-outline" href="https://www.youtube.com/shorts/' + UI.esc(videoId) + '" target="_blank" rel="noopener">유튜브에서 보기</a>' +
        '<button type="button" class="btn btn-primary" data-close="1">닫기</button></div>';
    });
  }

  /* ==================================================================
     v2 · 성적표 이미지 저장
     ================================================================== */
  function saveReport() {
    if (!state.result || !state.channel || !REPORT) return;
    var canvas;
    try {
      canvas = REPORT.render(state.result, state.channel);
    } catch (e) {
      UI.toast('이미지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
      return;
    }
    var url = REPORT.dataUrl(canvas);
    REPORT.save(canvas, state.channel).then(function () {
      UI.toast('성적표 이미지를 저장했습니다. (1080×1350 PNG)', 'ok');
    }, function () {
      UI.toast('자동 저장이 막혔습니다. 아래 이미지를 길게 눌러 저장하세요.', 'error');
    });
    openModal('<h2 id="modalTitle">성적표 이미지</h2>' +
      '<p class="sub">1080×1350 PNG · 인스타그램·카카오톡 공유용</p>' +
      '<div class="report-preview"><img src="' + url + '" alt="쇼츠닥터 성적표"></div>' +
      '<p class="cm-note">저장이 안 되면 이미지를 길게 눌러 “사진에 저장”을 선택하세요.</p>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
        '<button type="button" class="btn btn-primary" id="reportSaveAgain">이미지 저장</button>' +
      '</div>', {
      onOpen: function (m) {
        var b = m.querySelector('#reportSaveAgain');
        if (b) b.addEventListener('click', function () { REPORT.save(canvas, state.channel); });
      }
    });
  }

  /* ==================================================================
     v3 · 롱폼 → 쇼츠 3컷
     ================================================================== */
  function runCut(raw) {
    if (state.cutBusy) return;
    var input = String(raw || '').trim();
    var errBox = el('cutError');
    errBox.textContent = '';
    if (!input) {
      errBox.textContent = '롱폼 영상 주소를 입력해 주세요. 예) youtube.com/watch?v=…';
      el('cutUrl').focus();
      return;
    }
    var parsed = SD.parseInput(input);
    if (!parsed.ok) {
      errBox.textContent = parsed.message;
      el('cutUrl').focus();
      return;
    }
    if (parsed.kind !== 'video') {
      errBox.textContent = '롱폼 영상 주소가 필요합니다. 채널 주소가 아니라 영상 주소(watch?v=·youtu.be·/live/)를 넣어 주세요.';
      el('cutUrl').focus();
      return;
    }
    state.cutBusy = true;
    state.cutDone = false;
    el('cutBody').innerHTML = UI.cutLoading(input);
    API.repurpose(input).then(function (p) {
      state.cutBusy = false;
      state.cutDone = true;
      state.cut = p;
      renderCutResult();
      if (root.history && root.history.replaceState) {
        try { root.history.replaceState({}, '', '?tab=cut&u=' + encodeURIComponent(input)); } catch (e) {}
      }
    }).catch(function (err) {
      state.cutBusy = false;
      state.cutDone = false;
      state.cut = null;
      el('cutBody').innerHTML = UI.cutErrorHtml(err);
    });
  }

  function cutCopyText(p, c) {
    return '[' + p.video.title + '] CUT ' + c.no + '\n' +
      '구간: ' + c.timeRange + ' (' + c.durationSec + '초)\n' +
      '링크: ' + c.youtubeJumpUrl + '\n' +
      '제목: ' + c.suggestedTitle + '\n' +
      '첫 3초: ' + c.hookLine + '\n' +
      '근거: ' + c.reason + '\n' +
      '내용: ' + c.excerpt;
  }

  function copyText(text, okMsg) {
    var done = function () { UI.toast(okMsg || '복사했습니다.', 'ok'); };
    var fail = function () { UI.toast('복사하지 못했습니다. 길게 눌러 직접 복사해 주세요.', 'error'); };
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(text).then(done, fail);
      return;
    }
    var ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.left = '-9999px';
    doc.body.appendChild(ta);
    ta.select();
    try { doc.execCommand('copy'); done(); } catch (e) { fail(); }
    doc.body.removeChild(ta);
  }

  function renderCutResult() {
    var p = state.cut;
    if (!p) return;
    el('cutBody').innerHTML = UI.renderRepurposeV5(p) +
      '<section class="cut-upsell">' +
        '<div class="cut-upsell-txt">' +
          '<span class="chip-brand">대행 안내</span>' +
          '<h3>' + UI.esc((CFG.CUT_CTA || {}).title || '직접 자르기 번거로우신가요?') + '</h3>' +
          '<p>' + UI.esc((CFG.CUT_CTA || {}).desc || '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn btn-primary cut-cta" data-cut-cta="1">' + UI.esc((CFG.CUT_CTA || {}).label || '대행 안내 받기') + '</button>' +
      '</section>';
    if (root.SD_REMIX) {
      root.SD_REMIX.setTarget('remixPlans');
      root.SD_REMIX.fromRepurpose(p);
      root.SD_REMIX.renderAll();
    }
    showId('viewCut');
  }

  /** v5 · 대본/타임스탬프만으로 추천 타임라인 (서버 없이도 동작) */
  function runScriptPlan() {
    if (!root.SD_REMIX) return;
    var text = el('cutScript') ? el('cutScript').value : '';
    if (!String(text || '').trim()) {
      el('cutError').textContent = '대본을 붙여넣어 주세요. 예) 0:15 결론부터 말하면 이게 제일 중요합니다';
      if (el('cutScript')) el('cutScript').focus();
      return;
    }
    var res = root.SD_REMIX.fromScript(text, 1);
    if (res && res.error) { el('cutError').textContent = res.error; return; }
    el('cutError').textContent = '';
    state.cutDone = true;
    el('cutBody').innerHTML = '<div class="cut-bar"><h2>대본으로 만든 추천 편집안</h2>' +
      '<span>타임스탬프를 읽어 후킹이 가장 강한 줄을 맨 앞에 배치했습니다</span></div><div id="remixPlans"></div>';
    root.SD_REMIX.setTarget('remixPlans');
    root.SD_REMIX.renderAll();
    showId('viewCut');
    S.logEvent({ event: '대본타임라인', channelTitle: '대본 추천', dataSource: 'local' });
  }

  var SCRIPT_EXAMPLE = '0:01 인트로, 오늘은 남자 머리 스타일링 3가지를 비교합니다\n' +
    '0:09 첫 번째는 왁스 대신 크림을 쓰는 방식입니다\n' +
    '0:15 결론부터 말하면 두 번째가 제일 무난합니다\n' +
    '0:24 두 번째는 드라이 없이 손으로만 잡는 방법입니다\n' +
    '0:33 세 번째는 옆머리를 눌러주는 순서가 핵심입니다\n' +
    '0:41 정리하면 손에 남는 잔여감이 가장 적은 걸 고르세요';

  /* ==================================================================
     v3.5 · 컷편집·자막 대행 신청 모달
     - 방금 분석한 롱폼 URL·제목·3컷 타임코드를 자동으로 채운다
     - 가격은 config.js packages[].price 로만 제어 (지금은 전부 무료)
     ================================================================== */
  function ctaCfg() { return CFG.CUT_CTA || {}; }

  function cutSummaryText(p) {
    if (!p || !(p.cuts || []).length) return '';
    return p.cuts.map(function (c) {
      return 'CUT ' + c.no + ' · ' + c.timeRange + ' (' + c.durationSec + '초) · ' + c.suggestedTitle;
    }).join('\n');
  }

  function validContact(v) {
    var s = String(v || '').trim();
    if (s.length < 3 || s.length > 60) return false;
    if (/^[0-9+\-\s()]+$/.test(s)) {
      var d = s.replace(/[^0-9]/g, '');
      return d.length >= 9 && d.length <= 11;
    }
    return /^[a-z0-9._\-]{3,40}$/i.test(s) || S.validEmail(s);
  }

  function agencyModalHtml(pre) {
    var c = ctaCfg();
    var pkgs = c.packages || [];
    var styles = c.captionStyles || ['깔끔 정보형', '강조 릴스형', '예능 풀자막'];
    var pkgHtml = pkgs.map(function (p, i) {
      var price = p.price ? p.price : (p.badge || '무료');
      return '<button type="button" class="ag-pkg' + (i === 0 ? ' on' : '') + '" data-pkg="' + UI.esc(p.key) + '" aria-pressed="' + (i === 0) + '">' +
        '<span class="ag-pkg-top"><b>' + UI.esc(p.name) + '</b><i class="ag-price">' + UI.esc(price) + '</i></span>' +
        '<span class="ag-pkg-desc">' + UI.esc(p.desc || '') + '</span>' +
      '</button>';
    }).join('');
    var styleHtml = styles.map(function (s, i) {
      return '<button type="button" class="ag-style' + (i === 0 ? ' on' : '') + '" data-style="' + UI.esc(s) + '" aria-pressed="' + (i === 0) + '">' + UI.esc(s) + '</button>';
    }).join('');
    var preBlock = pre.videoTitle || pre.cutSummary
      ? '<div class="ag-prefill">' +
          '<span class="ag-pre-label">방금 분석한 롱폼</span>' +
          (pre.videoTitle ? '<p class="ag-pre-title">' + UI.esc(pre.videoTitle) + '</p>' : '') +
          (pre.videoUrl ? '<a class="ag-pre-url" href="' + UI.esc(pre.videoUrl) + '" target="_blank" rel="noopener">' + UI.esc(pre.videoUrl) + '</a>' : '') +
          (pre.cutSummary ? '<ul class="ag-pre-cuts">' + pre.cutSummary.split('\n').map(function (l) { return '<li>' + UI.esc(l) + '</li>'; }).join('') + '</ul>' : '') +
          '<span class="ag-pre-note">이 정보가 그대로 접수됩니다. 필요하면 아래에서 고쳐도 됩니다.</span>' +
        '</div>'
      : '';

    return '' +
      '<h2 id="modalTitle">컷편집·자막 대행 신청</h2>' +
      '<p class="sub">' + UI.esc(pre.cutSummary || pre.videoUrl
        ? (c.desc || '3컷 그대로 숏폼 컷편집·자막까지 맡겨 주세요.')
        : (c.descGeneral || '롱폼 1편을 넣어 주시면 3컷을 뽑아 컷편집·자막까지 맡아 드립니다.')) +
        (c.freeNote ? '<br><b class="ag-free">' + UI.esc(c.freeNote) + '</b>' : '') + '</p>' +
      preBlock +
      '<form id="agForm" novalidate>' +
        '<div class="field"><label for="agName">이름 <em class="req">필수</em></label>' +
          '<input id="agName" type="text" autocomplete="name" maxlength="40" placeholder="홍길동" data-autofocus></div>' +
        '<div class="field"><label for="agContact">연락처 <em class="req">필수</em></label>' +
          '<input id="agContact" type="text" autocomplete="tel" maxlength="60" inputmode="text" placeholder="010-0000-0000 또는 카카오톡 ID">' +
          '<span class="hint">휴대폰 번호나 오픈카톡에서 쓸 ID 중 편한 것으로 적어 주세요.</span></div>' +
        '<div class="field"><label>패키지</label><div class="ag-pkgs" id="agPkgs">' + pkgHtml + '</div></div>' +
        '<div class="field"><label>자막 스타일</label><div class="ag-styles" id="agStyles">' + styleHtml + '</div></div>' +
        '<div class="field"><label for="agUrl">롱폼 주소 <span class="opt">선택</span></label>' +
          '<input id="agUrl" type="text" inputmode="url" value="' + UI.esc(pre.videoUrl || '') + '" placeholder="youtube.com/watch?v=…"></div>' +
        '<div class="field"><label for="agCuts">3컷 요약 <span class="opt">선택</span></label>' +
          '<textarea id="agCuts" rows="3" placeholder="CUT 1 · 02:14 ~ 02:56 …">' + UI.esc(pre.cutSummary || '') + '</textarea></div>' +
        '<div class="field"><label for="agMemo">요청사항 <span class="opt">선택</span></label>' +
          '<textarea id="agMemo" rows="3" maxlength="1000" placeholder="예) 자막은 두껍게, 첫 컷은 인트로 빼고 시작"></textarea></div>' +
        '<label class="ag-consent"><input type="checkbox" id="agConsent">' +
          '<span>개인정보 수집·이용에 동의합니다 <em class="req">필수</em></span></label>' +
        '<details class="ag-privacy"><summary>수집 항목과 보관 기간 보기</summary>' +
          '<p>이름·연락처·신청한 영상 정보를 대행 상담과 작업 진행 목적으로만 사용합니다. 상담 종료 후 6개월 뒤 파기하며, 제3자에게 제공하지 않습니다. 동의는 언제든 철회할 수 있습니다.</p></details>' +
        '<p class="err-inline" id="agError" role="alert"></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-outline" data-close="1">닫기</button>' +
          '<button type="submit" class="btn btn-primary" id="agSubmit">' + UI.esc(c.label || '무료로 신청하기') + '</button>' +
        '</div>' +
      '</form>';
  }

  function agencyDoneHtml(a) {
    var c = ctaCfg();
    var kakao = c.kakaoLink
      ? '<a class="btn btn-primary" href="' + UI.esc(c.kakaoLink) + '" target="_blank" rel="noopener">카카오톡으로 바로 문의</a>'
      : '';
    return '' +
      '<div class="ag-done">' +
        '<div class="ag-done-icon"><svg width="26" height="26" aria-hidden="true"><use href="#i-check"/></svg></div>' +
        '<h2 id="modalTitle">신청이 접수됐습니다</h2>' +
        '<p class="ag-receipt">접수번호 <b>' + UI.esc(a.id || '-') + '</b></p>' +
        '<p class="sub">남겨 주신 연락처로 <b>1영업일 안에</b> 연락드립니다. 영상 링크와 3컷 정보는 함께 접수됐습니다.</p>' +
        (a.duplicate ? '<p class="ag-dup">같은 내용으로 이미 접수된 신청이 있어 기존 접수번호를 보여드렸습니다.</p>' : '') +
        '<div class="modal-actions">' + kakao +
          '<button type="button" class="btn btn' + (kakao ? '-outline' : '-primary') + '" data-close="1">닫기</button>' +
        '</div>' +
      '</div>';
  }

  function openAgencyModal(opts) {
    var p = state.cut;
    var has = function (k) { return !!opts && Object.prototype.hasOwnProperty.call(opts, k); };
    var pre = {
      videoUrl: has('videoUrl') ? opts.videoUrl : (p && p.video ? p.video.url : ''),
      videoTitle: has('videoTitle') ? opts.videoTitle : (p && p.video ? p.video.title : ''),
      cutSummary: has('cutSummary') ? opts.cutSummary : cutSummaryText(p)
    };
    openModal(agencyModalHtml(pre), {
      onOpen: function (m) {
        var form = m.querySelector('#agForm');
        var err = m.querySelector('#agError');
        var pkgBox = m.querySelector('#agPkgs');
        var styleBox = m.querySelector('#agStyles');
        var chosen = { pkg: (ctaCfg().packages || [])[0] || null, style: (ctaCfg().captionStyles || ['깔끔 정보형'])[0] };

        if (pkgBox) pkgBox.addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-pkg]');
          if (!b) return;
          UI.qsa('[data-pkg]', pkgBox).forEach(function (x) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
          b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
          chosen.pkg = (ctaCfg().packages || []).filter(function (x) { return x.key === b.getAttribute('data-pkg'); })[0] || chosen.pkg;
        });
        if (styleBox) styleBox.addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-style]');
          if (!b) return;
          UI.qsa('[data-style]', styleBox).forEach(function (x) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
          b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
          chosen.style = b.getAttribute('data-style');
        });

        form.addEventListener('submit', function (ev) {
          ev.preventDefault();
          var name = m.querySelector('#agName').value.trim();
          var contact = m.querySelector('#agContact').value.trim();
          var consent = m.querySelector('#agConsent').checked;
          var fail = function (msg, focusId) {
            err.textContent = msg;
            var f = m.querySelector('#' + focusId);
            if (f) f.focus();
          };
          err.textContent = '';
          if (name.length < 2) return fail('이름을 2자 이상 입력해 주세요.', 'agName');
          if (!validContact(contact)) return fail('연락처를 확인해 주세요. 휴대폰 번호(010-0000-0000) 또는 카카오톡 ID로 적어 주세요.', 'agContact');
          if (!consent) return fail('개인정보 수집·이용 동의에 체크해 주세요.', 'agConsent');

          var btn = m.querySelector('#agSubmit');
          btn.disabled = true;
          btn.textContent = '접수 중…';

          API.agency({
            name: name,
            contact: contact,
            package: chosen.pkg ? chosen.pkg.name : '',
            packageKey: chosen.pkg ? chosen.pkg.key : '',
            captionStyle: chosen.style,
            videoUrl: m.querySelector('#agUrl').value.trim(),
            videoTitle: pre.videoTitle,
            cutSummary: m.querySelector('#agCuts').value.trim(),
            memo: m.querySelector('#agMemo').value.trim(),
            consentPrivacy: true,
            consentMarketing: false,
            utm: S.captureUtm(),
            ref: (doc.referrer || '')
          }).then(function (a) {
            el('modalBody').innerHTML = agencyDoneHtml(a || {});
            UI.toast('대행 신청이 접수됐습니다. 접수번호 ' + ((a && a.id) || ''), 'ok');
          }).catch(function (e2) {
            btn.disabled = false;
            btn.textContent = ctaCfg().label || '무료로 신청하기';
            err.textContent = (e2 && e2.message ? e2.message + ' ' : '') + '접수 저장에 실패했습니다. 잠시 후 다시 눌러 주세요.';
          });
        });
      }
    });
  }

  function bindCutEvents() {
    var form = el('formCut');
    if (form) {
      form.addEventListener('submit', function (ev) { ev.preventDefault(); runCut(el('cutUrl').value); });
    }
    if (el('cutUrl')) el('cutUrl').addEventListener('input', function () { if (el('cutError')) el('cutError').textContent = ''; });
    if (el('btnCutScriptPlan')) el('btnCutScriptPlan').addEventListener('click', runScriptPlan);
    if (el('btnCutScriptExample')) el('btnCutScriptExample').addEventListener('click', function () {
      if (el('cutScript')) { el('cutScript').value = SCRIPT_EXAMPLE; el('cutScript').focus(); }
    });
    if (el('btnCutSample')) {
      el('btnCutSample').addEventListener('click', function () {
        var sch = CFG.CUT_SAMPLE || {};
        if (!sch.url) return;
        el('cutUrl').value = sch.url;
        runCut(sch.url);
      });
    }
    if (el('cutBody')) {
      el('cutBody').addEventListener('click', function (ev) {
        var cp = ev.target.closest('[data-copy-cut]');
        if (cp && state.cut) {
          var no = Number(cp.getAttribute('data-copy-cut'));
          var cut = (state.cut.cuts || []).filter(function (c) { return c.no === no; })[0];
          if (cut) copyText(cutCopyText(state.cut, cut), 'CUT ' + no + ' 대본·타임코드를 복사했습니다.');
          return;
        }
        var ed = ev.target.closest('[data-edit-cut]');
        if (ed && state.cut) {
          var eno = Number(ed.getAttribute('data-edit-cut'));
          var ecut = (state.cut.cuts || []).filter(function (c) { return c.no === eno; })[0];
          if (ecut && root.SD_EDITOR) {
            root.SD_EDITOR.init();
            root.SD_EDITOR.prefill({
              cutNo: ecut.no,
              start: ecut.startSec,
              end: ecut.endSec,
              title: ecut.suggestedTitle,
              hook: ecut.hookLine,
              videoTitle: state.cut.video ? state.cut.video.title : '',
              videoUrl: state.cut.video ? state.cut.video.url : ''
            });
            S.logEvent({
              event: 'CTA클릭', channelTitle: '쇼츠 자동 편집',
              channelId: state.cut.video ? state.cut.video.channelId : '',
              score: ecut.score, grade: '', page: '롱폼→쇼츠 3컷'
            });
            setTab('edit');
            UI.toast('CUT ' + eno + ' 구간·제목을 채웠습니다. 영상 파일만 올려 주세요.', 'ok');
          }
          return;
        }
        var cta = ev.target.closest('[data-cut-cta]');
        if (cta) {
          S.logEvent({
            event: 'CTA클릭', channelTitle: '컷편집 대행',
            channelId: state.cut ? state.cut.video.channelId : '',
            score: state.cut ? state.cut.cuts.length : '', grade: '', page: '롱폼→쇼츠 3컷'
          });
          openAgencyModal();
        }
      });
    }
  }

  /* ------------------------------ 시작 ------------------------------ */
  function restoreSession() {
    try {
      var raw = root.sessionStorage.getItem('sd_unlock');
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && o.channelId && Date.now() - (o.ts || 0) < 1000 * 60 * 60 * 3) return o;
    } catch (e) {}
    return null;
  }

  function boot() {
    if (previewLocked()) { showPreviewGate(); return; }
    start();
  }

  /* v3 · 비공개 테스트 잠금 — 코드를 맞히기 전에는 서비스 화면·API 호출이 없다 */
  function previewLocked() {
    if (!CFG.PREVIEW_LOCK) return false;
    try {
      return root.localStorage.getItem('sd_preview_ok') !== String(CFG.PREVIEW_PASS || '');
    } catch (e) {
      return true;
    }
  }

  function showPreviewGate() {
    doc.body.classList.add('pg-on');
    var g = el('previewGate');
    if (!g) { start(); return; }
    g.classList.remove('hidden');
    var form = el('pgForm');
    if (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var code = el('pgCode').value.trim();
        if (code === String(CFG.PREVIEW_PASS || '')) {
          try { root.localStorage.setItem('sd_preview_ok', code); } catch (e) {}
          doc.body.classList.remove('pg-on');
          g.classList.add('hidden');
          start();
        } else {
          el('pgErr').textContent = '접속 코드가 맞지 않습니다. 다시 확인해 주세요.';
          el('pgCode').focus();
          el('pgCode').select();
        }
      });
    }
    var c = el('pgCode');
    if (c) c.focus();
  }

  var started = false;
  function start() {
    if (started) return;
    started = true;
    paintMode();
    S.captureUtm();

    el('formMain').addEventListener('submit', function (ev) {
      ev.preventDefault();
      run(el('inputUrl').value);
    });
    el('inputUrl').addEventListener('input', function () { el('homeError').textContent = ''; });
    /* v2 탭 */
    UI.qsa('[data-tab-btn]').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab-btn')); });
    });
    if (el('formSearch')) {
      el('formSearch').addEventListener('submit', function (ev) {
        ev.preventDefault();
        state.searchDone = false;
        runSearch();
      });
    }
    ['searchDays', 'searchOrder'].forEach(function (id) {
      var sel = el(id);
      if (sel) sel.addEventListener('change', function () {
        if (state.searchDone && el('searchQ').value.trim()) runSearch();
      });
    });
    UI.qsa('[data-kw]').forEach(function (b) {
      b.addEventListener('click', function () {
        el('searchQ').value = b.getAttribute('data-kw');
        state.searchDone = false;
        runSearch();
      });
    });
    if (el('btnReport')) el('btnReport').addEventListener('click', saveReport);
    bindCutEvents();

    el('btnSettings').addEventListener('click', settingsModal);
    el('btnSettingsFoot').addEventListener('click', settingsModal);
    el('btnOpenSettingsErr').addEventListener('click', settingsModal);
    el('btnSamples').addEventListener('click', samplesModal);
    el('btnPrivacy').addEventListener('click', function () { openModal(privacyHtml()); });
    el('btnBack').addEventListener('click', goHome);
    el('btnBackTop').addEventListener('click', goHome);
    el('btnRetry').addEventListener('click', function () { run(state.input); });
    el('btnPrint').addEventListener('click', function () {
      UI.toast('인쇄 창이 열립니다. "PDF로 저장"을 선택하세요.');
      setTimeout(function () { root.print(); }, 400);
    });
    doc.addEventListener('click', function (ev) {
      root.__sdClicks = (root.__sdClicks || 0) + 1;
      var t = ev.target.closest('[data-close]');
      if (t) { closeModal(); return; }
      var s1 = ev.target.closest('[data-sample]');
      if (s1) {
        closeModal();
        var key = s1.getAttribute('data-sample');
        var ch = root.SD_SAMPLES.findByQuery(key);
        if (ch) { el('inputUrl').value = ch.handle; run(ch.handle); }
        return;
      }
      var s2 = ev.target.closest('[data-run-sample]');
      if (s2) {
        var k2 = s2.getAttribute('data-run-sample');
        var ch2 = root.SD_SAMPLES.findByQuery(k2);
        if (ch2) { el('inputUrl').value = ch2.handle; run(ch2.handle); }
      }
      var ag = ev.target.closest('[data-open-agency]');
      if (ag) {
        S.logEvent({ event: 'CTA클릭', channelTitle: '컷편집 대행', channelId: '', page: state.view || '' });
        // 떡상 검색 화면에서 열면 롱폼 3컷 정보는 미리 채우지 않는다 (엉뚱한 롱폼이 붙는 것 방지)
        openAgencyModal(state.tab === 'search' ? { videoUrl: '', videoTitle: '', cutSummary: '' } : undefined);
      }
    });
    doc.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !el('modal').classList.contains('hidden')) closeModal();
    });

    /* 진입 파라미터: ?u=주소, ?c=샘플키, ?admin=1 */
    var sp = new URLSearchParams(root.location.search);
    if (sp.get('admin') === '1') {
      doc.body.classList.add('admin-mode');
      showId('viewAdmin');
      if (root.SD_ADMIN) root.SD_ADMIN.boot(el('adminRoot'));
      return;
    }
    var u = sp.get('u') || sp.get('url');
    var c = sp.get('c');
    var tab = sp.get('tab');
    var sq = sp.get('q');
    if (tab === 'cut') {
      setTab('cut');
      if (u) { el('cutUrl').value = u; runCut(u); }
      state.focusRx = false;
      return;
    }
    if (tab === 'edit') {
      setTab('edit');
      state.focusRx = false;
      return;
    }
    if (tab === 'ad') {
      setTab('ad');
      state.focusRx = false;
      return;
    }
    if (tab === 'seed') {
      setTab('seed');
      if (sq && root.SD_SEED) {
        el('seedQ').value = sq;
        root.SD_SEED.run(sq);
      }
      state.focusRx = false;
      return;
    }
    if (tab === 'search' || sq) {
      if (sq) {
        el('searchQ').value = sq;
        setTab('search');
      } else {
        state.searchDone = true;
        setTab('search');
      }
      state.focusRx = false;
      return;
    }
    if (c) {
      var sch = root.SD_SAMPLES.findByQuery(c);
      if (sch) u = sch.handle;
    } else if (u) {
      el('inputUrl').value = u;
    }
    if (u) {
      el('inputUrl').value = u;
      run(u);
    } else {
      showId('viewHome');
    }
    state.focusRx = false;
  }

  root.SD_APP = { run: run, state: state, goHome: goHome, openModal: openModal, closeModal: closeModal, settingsModal: settingsModal, privacyHtml: privacyHtml, openAgencyModal: openAgencyModal, setTab: setTab, openChannelInsight: openChannelInsight };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
