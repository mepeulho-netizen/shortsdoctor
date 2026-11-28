/* =====================================================================
   저장 계층 — 자동 저장(진단로그) · 리드(DB) · UTM · 관리자 CSV
   ---------------------------------------------------------------------
   서버(Apps Script)가 연결되면 서버로 전송하고,
   서버가 없거나 실패해도 브라우저 localStorage 에 그대로 남긴다.
   ===================================================================== */
(function (root) {
  'use strict';

  var K_LEADS = 'sd_leads_v1';
  var K_LOGS = 'sd_logs_v1';
  var K_UTM = 'sd_utm_v1';
  var K_SID = 'sd_sid_v1';
  var MAX_LOG = 400;
  var MAX_LEAD = 400;

  function cfg() { return root.SD_CONFIG || {}; }
  function nowIso() { return new Date().toISOString(); }
  function uid(prefix) {
    var r = Math.random().toString(36).slice(2, 8).toUpperCase();
    var t = Date.now().toString(36).toUpperCase();
    return (prefix || 'SD') + '-' + t + '-' + r;
  }
  function read(key, fallback) {
    try {
      var raw = root.localStorage.getItem(key);
      var v = raw ? JSON.parse(raw) : fallback;
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function write(key, val) {
    try { root.localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { return false; }
  }

  function sessionId() {
    var sid = '';
    try {
      sid = root.sessionStorage.getItem(K_SID) || '';
      if (!sid) { sid = uid('S'); root.sessionStorage.setItem(K_SID, sid); }
    } catch (e) { sid = 'S-NA'; }
    return sid;
  }

  /* ------------------------------ UTM ------------------------------ */
  function captureUtm() {
    var out = {
      utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '',
      fbclid: '', gclid: '', referrer: ''
    };
    try {
      var sp = new URLSearchParams(root.location.search || '');
      Object.keys(out).forEach(function (k) {
        if (k === 'referrer') return;
        if (sp.get(k)) out[k] = String(sp.get(k)).slice(0, 120);
      });
      if (out.utm_source || out.utm_medium || out.utm_campaign) {
        root.sessionStorage.setItem(K_UTM, JSON.stringify(out));
        return out;
      }
      var saved = root.sessionStorage.getItem(K_UTM);
      if (saved) {
        var s = JSON.parse(saved);
        if (s && typeof s === 'object') return s;
      }
      if (root.document && root.document.referrer) {
        try { out.referrer = new URL(root.document.referrer).hostname; } catch (e) { out.referrer = ''; }
      }
      root.sessionStorage.setItem(K_UTM, JSON.stringify(out));
    } catch (e) { /* 무시 */ }
    return out;
  }

  /* --------------------------- 서버 전송 --------------------------- */
  function serverUrl() {
    var base = (root.SD_API ? root.SD_API.apiBase() : '') || '';
    return base;
  }

  function post(payload) {
    var base = serverUrl();
    if (!base) return Promise.resolve({ sent: false, reason: 'no-server' });
    /* text/plain 으로 보내 preflight(OPTIONS) 없이 Apps Script doPost 에 닿게 한다 */
    return root.SD_API.fetchJson(base, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      timeout: 20000
    }).then(function (res) {
      return { sent: !!(res && res.ok !== false), reason: (res && res.error && res.error.message) || '' };
    }).catch(function (e) {
      return { sent: false, reason: (e && e.message) || 'network' };
    });
  }

  /* --------------------------- 진단로그 --------------------------- */
  function logEvent(ev) {
    var base = {
      type: 'log',
      logId: uid('L'),
      ts: nowIso(),
      sessionId: sessionId(),
      event: ev.event || '진단',
      channelId: ev.channelId || '',
      channelTitle: ev.channelTitle || '',
      channelUrl: ev.channelUrl || '',
      subs: ev.subs || 0,
      score: ev.score == null ? '' : ev.score,
      grade: ev.grade || '',
      outlier: ev.outlier == null ? '' : Math.round(ev.outlier * 10) / 10,
      weekly: ev.weekly == null ? '' : Math.round(ev.weekly * 10) / 10,
      engagement: ev.engagement == null ? '' : Math.round(ev.engagement * 1000) / 10,
      dataSource: ev.dataSource || '',
      utm: captureUtm(),
      ref: (root.document && root.document.referrer) || '',
      page: (root.location && root.location.pathname) || ''
    };
    var logs = read(K_LOGS, []);
    base.sent = '';
    logs.unshift(base);
    if (logs.length > MAX_LOG) logs = logs.slice(0, MAX_LOG);
    write(K_LOGS, logs);

    return post(base).then(function (r) {
      if (r.sent) {
        var cur = read(K_LOGS, []);
        for (var i = 0; i < cur.length; i++) if (cur[i].logId === base.logId) { cur[i].sent = 'Y'; break; }
        write(K_LOGS, cur);
      }
      return r;
    });
  }

  /* ----------------------------- 리드 ----------------------------- */
  function normalizeEmail(v) { return String(v || '').trim().toLowerCase(); }
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v || '').trim()); }
  function validPhone(v) {
    if (!String(v || '').trim()) return true;
    var d = String(v).replace(/[^0-9]/g, '');
    return d.length >= 9 && d.length <= 11;
  }
  function maskName(v) {
    var s = String(v || '').trim();
    if (s.length <= 1) return s;
    if (s.length === 2) return s[0] + '*';
    return s[0] + '*'.repeat(Math.min(2, s.length - 2)) + s[s.length - 1];
  }

  function saveLead(input) {
    var lead = {
      type: 'lead',
      leadId: uid('R'),
      ts: nowIso(),
      sessionId: sessionId(),
      name: String(input.name || '').trim().slice(0, 40),
      email: normalizeEmail(input.email).slice(0, 80),
      phone: String(input.phone || '').replace(/[^0-9+]/g, '').slice(0, 20),
      userType: input.userType || '',
      userTypeLabel: input.userTypeLabel || '',
      consentPrivacy: !!input.consentPrivacy,
      consentMarketing: !!input.consentMarketing,
      channelId: input.channelId || '',
      channelTitle: input.channelTitle || '',
      channelUrl: input.channelUrl || '',
      subs: input.subs || 0,
      score: input.score == null ? '' : input.score,
      grade: input.grade || '',
      dataSource: input.dataSource || '',
      utm: captureUtm(),
      ref: (root.document && root.document.referrer) || ''
    };
    if (!lead.name) return { ok: false, error: '이름(닉네임)을 입력해 주세요.' };
    if (!validEmail(lead.email)) return { ok: false, error: '이메일 주소 형식을 확인해 주세요.' };
    if (!validPhone(lead.phone)) return { ok: false, error: '연락처는 숫자 9~11자리로 입력해 주세요.' };
    if (!lead.userType) return { ok: false, error: '운영 유형을 선택해 주세요.' };
    if (!lead.consentPrivacy) return { ok: false, error: '개인정보 수집·이용에 동의해 주세요.' };

    var leads = read(K_LEADS, []);
    var dup = null;
    for (var i = 0; i < leads.length; i++) {
      if (normalizeEmail(leads[i].email) === lead.email) { dup = leads[i]; break; }
    }
    if (dup) {
      /* 같은 이메일 재방문: 새 행을 만들지 않고 최신 진단으로 갱신(중복 방지) */
      dup.ts = lead.ts;
      dup.name = lead.name;
      dup.phone = lead.phone || dup.phone;
      dup.userType = lead.userType;
      dup.userTypeLabel = lead.userTypeLabel;
      dup.channelId = lead.channelId;
      dup.channelTitle = lead.channelTitle;
      dup.channelUrl = lead.channelUrl;
      dup.score = lead.score;
      dup.grade = lead.grade;
      dup.consentMarketing = lead.consentMarketing;
      lead.leadId = dup.leadId;
      lead.repeat = true;
    } else {
      leads.unshift(lead);
    }
    if (leads.length > MAX_LEAD) leads = leads.slice(0, MAX_LEAD);
    write(K_LEADS, leads);
    lead.sent = '';

    return post(lead).then(function (r) {
      var cur = read(K_LEADS, []);
      for (var j = 0; j < cur.length; j++) {
        if (cur[j].leadId === lead.leadId) { cur[j].sent = r.sent ? 'Y' : 'N'; break; }
      }
      write(K_LEADS, cur);
      return { ok: true, lead: lead, sent: r.sent, reason: r.reason || '' };
    }).catch(function () {
      return { ok: true, lead: lead, sent: false, reason: 'network' };
    });
  }

  function leads() { return read(K_LEADS, []); }
  function logs() { return read(K_LOGS, []); }
  function clearAll() {
    write(K_LEADS, []); write(K_LOGS, []);
  }

  /* --------------------------- 서버 조회 --------------------------- */
  function fetchServer(key, kind) {
    var base = serverUrl();
    if (!base) return Promise.resolve(null);
    var url = base + '?action=' + (kind === 'leads' ? 'leads' : 'logs') + '&key=' + encodeURIComponent(key || '');
    return root.SD_API.fetchJson(url, { timeout: 20000 }).then(function (data) {
      if (!data || data.ok !== true) {
        var e = (data && data.error) || {};
        throw new root.SD_API.ApiError(e.code || 'PROXY', e.message || '서버에서 데이터를 받지 못했습니다.', e.hint || '');
      }
      return data;
    });
  }

  /* ----------------------------- CSV ----------------------------- */
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; /* 스프레드시트 수식 주입 방지 */
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function toCSV(rows, cols) {
    var head = cols.map(function (c) { return csvCell(c.label); }).join(',');
    var body = rows.map(function (r) {
      return cols.map(function (c) {
        var v = typeof c.get === 'function' ? c.get(r) : r[c.key];
        return csvCell(v);
      }).join(',');
    }).join('\r\n');
    return '\ufeff' + head + '\r\n' + body + (body ? '\r\n' : '');
  }
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: (mime || 'text/csv') + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = root.document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    root.document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      root.document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  }

  root.SD_STORE = {
    captureUtm: captureUtm, sessionId: sessionId,
    logEvent: logEvent, saveLead: saveLead,
    leads: leads, logs: logs, clearAll: clearAll,
    fetchServer: fetchServer,
    toCSV: toCSV, download: download,
    validEmail: validEmail, validPhone: validPhone, maskName: maskName,
    uid: uid, serverUrl: serverUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);
