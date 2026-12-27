/* 쇼츠닥터 · 가입 (광고/릴스 쇼츠만들기를 처음 쓸 때 한 번)
   비밀번호는 받지 않는다. 이름·이메일·동의만 받아 기존 신청 저장 경로(saveLead)로 보낸다. */
(function (root) {
  'use strict';
  var doc = root.document, KEY = 'sd_member', open = null;
  function member() { try { return !!root.localStorage.getItem(KEY); } catch (e) { return !!root.SD_MEMBER; } }
  function mark() { root.SD_MEMBER = true; try { root.localStorage.setItem(KEY, new Date().toISOString()); } catch (e) {} }
  function $(id) { return doc.getElementById(id); }
  /* → 가입돼 있거나 방금 가입했으면 true, 창을 닫으면 false */
  function need() {
    if (member()) return Promise.resolve(true);
    if (open) open(false);
    return new Promise(function (done) {
      var UI = root.SD_UI, S = root.SD_STORE, types = (root.SD_CONFIG || {}).TYPES || [], timer = 0;
      function end(v) { if (!open) return; open = null; root.clearInterval(timer); done(v); }
      open = end;
      UI.openModal('<h2 id="modalTitle">가입하고 바로 만들기</h2><p class="jn-sub">무료입니다. 이 브라우저에서 한 번만 하면 됩니다. 비밀번호는 받지 않습니다.</p>' +
        '<form id="jnForm" class="jn" novalidate><label for="jnName">이름 또는 닉네임</label><input id="jnName" type="text" maxlength="40" autocomplete="name">' +
        '<label for="jnMail">이메일</label><input id="jnMail" type="email" maxlength="80" autocomplete="email" placeholder="you@example.com">' +
        '<label for="jnType">어떤 일을 하세요?</label><select id="jnType">' + types.map(function (t) { return '<option value="' + UI.esc(t.key) + '">' + UI.esc(t.label) + '</option>'; }).join('') + '</select>' +
        '<label class="ad-check"><input type="checkbox" id="jnOk"><span>[필수] 개인정보 수집·이용에 동의합니다. 이름, 이메일, 하는 일을 가입 확인과 이용 안내에 쓰고, 2년 또는 동의를 거둘 때까지 보관합니다.</span></label>' +
        '<label class="ad-check"><input type="checkbox" id="jnAd"><span>[선택] 쇼츠 자료와 소식을 이메일로 받습니다.</span></label>' +
        '<p class="ad-msg bad" id="jnErr" role="alert"></p><button type="submit" class="btn btn-primary btn-block" id="jnGo">가입하고 시작하기</button></form>');
      timer = root.setInterval(function () { if (!$('jnForm')) end(false); }, 400);      // 창을 닫으면 만들기도 멈춘다
      $('jnForm').addEventListener('submit', async function (ev) {
        ev.preventDefault(); var b = $('jnGo'), er = $('jnErr'), k = $('jnType').value, t = types.filter(function (x) { return x.key === k; })[0] || {}; if (b.disabled) return; er.textContent = '';
        if (!$('jnOk').checked) { er.textContent = '개인정보 수집·이용에 동의해 주세요.'; return; }
        b.disabled = true; b.textContent = '가입하는 중…';
        var r = await Promise.resolve(S.saveLead({ name: $('jnName').value, email: $('jnMail').value, userType: k, userTypeLabel: t.label || '', consentPrivacy: true, consentMarketing: $('jnAd').checked, channelTitle: '광고/릴스 쇼츠만들기 가입', dataSource: 'join' })).catch(function () { return { ok: false, error: '가입 정보를 저장하지 못했습니다. 잠시 후 다시 눌러 주세요.' }; });
        if (r.ok && !r.sent) r = { ok: false, error: '가입 정보를 보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.' };
        if (!r.ok) { if ($('jnForm')) { er.textContent = r.error; b.disabled = false; b.textContent = '가입하고 시작하기'; } return; }
        mark(); end(true); UI.closeModal(); UI.toast('가입됐습니다. 이제 바로 만들 수 있습니다.', 'ok');
      });
    });
  }
  root.SD_JOIN = { need: need, member: member };
})(window);
