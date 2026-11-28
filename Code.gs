/**
 * =====================================================================
 *  쇼츠닥터 (ShortsDoctor) · Google Apps Script 백엔드  v2.0.0
 * ---------------------------------------------------------------------
 *  하는 일
 *   1) doGet  : YouTube Data API v3 프록시 + 시트 24시간 캐싱 + 관리자 조회
 *               · action=channel   채널 진단 (채널 + 쇼츠 50개)
 *               · action=video     영상 1개 → 소속 채널 진단
 *               · action=search    키워드 '떡상 쇼츠' 검색 (기간·정렬·기대 조회수 범위)
 *               · action=comments  터진 영상 베스트 댓글 10개
 *               · action=discover  발굴채널(공개 연락처) 조회 [관리자]
 *               · action=stats / leads / logs [관리자]
 *   2) doPost : 진단로그 / 리드DB 자동 저장 (중복 체크 포함)
 *   3) 시트   : 진단로그 · 리드DB · API캐시 · 발굴채널 4개 자동 생성
 *
 *  v2 추가
 *   · 키워드 떡상 검색 (search.list → videos.list → channels.list, 24h 캐시)
 *   · 베스트 댓글 (commentThreads.list order=relevance, 24h 캐시)
 *   · 채널 공개 이메일 / 인스타그램 자동 추출 → 발굴채널 시트 업서트
 *   · 기본 탭 Sheet1 / 시트1 자동 삭제
 *
 *  최초 1회
 *   · 스크립트 편집기 → 프로젝트 설정 → 스크립트 속성
 *       YT_API_KEY : YouTube Data API v3 키 (필수)
 *       ADMIN_KEY  : 관리자 조회용 비밀번호 (권장, 없으면 setup()이 자동 생성)
 *   · setup() 실행 → 시트가 만들어지고 SHEET_ID 가 속성에 저장됨
 *   · 배포 → 배포 관리 → 수정 → 버전: 새 버전 → 배포 (/exec URL 유지)
 * =====================================================================
 */

var PROP = PropertiesService.getScriptProperties();

var SHEET_LOG = '진단로그';
var SHEET_LEAD = '리드DB';
var SHEET_CACHE = 'API캐시';
var SHEET_DISC = '발굴채널';
var SS_NAME = '쇼츠닥터_DB';
var VERSION = '2.0.0';

var HEAD_LOG = ['로그ID', '일시', '이벤트', '채널ID', '채널명', '채널URL', '구독자', '점수', '등급',
  '떡상배율', '주당업로드', '참여율', '데이터소스', 'utm_source', 'utm_medium', 'utm_campaign',
  '유입ref', '세션ID', '페이지'];
var HEAD_LEAD = ['리드ID', '일시', '이름', '이메일', '연락처', '운영유형', '마케팅동의', '개인정보동의',
  '채널ID', '채널명', '채널URL', '구독자', '점수', '등급', '데이터소스',
  'utm_source', 'utm_medium', 'utm_campaign', '유입ref', '상태', '메모'];
var HEAD_CACHE = ['캐시키', '저장시각', '만료시각', '호출수', '데이터(JSON)'];
var HEAD_DISC = ['채널ID', '채널명', '핸들', '구독자', '영상수', '공개이메일', '인스타그램',
  '채널URL', '수집경로', '최초수집', '최근수집', '채널설명'];

var W_LOG = [150, 150, 90, 210, 200, 250, 90, 70, 60, 80, 80, 80, 90, 120, 120, 140, 180, 180, 120];
var W_LEAD = [150, 150, 110, 220, 130, 160, 90, 90, 210, 200, 250, 90, 70, 60, 90, 120, 120, 140, 180, 90, 200];
var W_CACHE = [260, 150, 150, 70, 600];
var W_DISC = [210, 200, 140, 90, 80, 230, 170, 260, 280, 150, 150, 420];

var CACHE_TTL_HOURS = 24;
var SHORT_MAX_SEC = 185;
var STATUS = ['신규', '연락완료', '자료발송', '상담', '계약', '종결'];
var SEARCH_MAX = 50;
var DAYS_ALLOWED = [7, 30, 90];

/* =====================================================================
   0. 최초 설정
   ===================================================================== */
function setup() {
  var ss = getSS_();
  ensureSheet_(ss, SHEET_LOG, HEAD_LOG, W_LOG);
  ensureSheet_(ss, SHEET_LEAD, HEAD_LEAD, W_LEAD);
  ensureSheet_(ss, SHEET_CACHE, HEAD_CACHE, W_CACHE);
  ensureSheet_(ss, SHEET_DISC, HEAD_DISC, W_DISC);

  var lead = ss.getSheetByName(SHEET_LEAD);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).build();
  lead.getRange(2, 20, Math.max(lead.getMaxRows() - 1, 1), 1).setDataValidation(rule);

  if (!PROP.getProperty('ADMIN_KEY')) {
    var key = 'sd-' + Utilities.getUuid().slice(0, 8);
    PROP.setProperty('ADMIN_KEY', key);
    Logger.log('관리자 키가 생성되었습니다: ' + key + ' (스크립트 속성 ADMIN_KEY)');
  }
  Logger.log('시트 준비 완료: ' + ss.getUrl());
  return ss.getUrl();
}

function getSS_() {
  var id = PROP.getProperty('SHEET_ID');
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) { /* 삭제된 경우 새로 만든다 */ }
  }
  var ss = SpreadsheetApp.create(SS_NAME);
  PROP.setProperty('SHEET_ID', ss.getId());
  return ss;
}

function ensureSheet_(ss, name, headers, widths) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    var cur = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), headers.length)).getValues()[0];
    for (var i = 0; i < headers.length; i++) {
      if (String(cur[i] || '').trim() === '') sh.getRange(1, i + 1).setValue(headers[i]);
    }
  }
  sh.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#0F1E36')
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  try { sh.setFrozenRows(1); } catch (e1) { /* 일부 런타임에서 void 반환 */ }
  try { sh.setRowHeight(1, 34); } catch (e2) { /* 무시 */ }
  for (var w = 0; w < widths.length; w++) sh.setColumnWidth(w + 1, widths[w]);
  cleanDefaultSheets_(ss);
  return sh;
}

/* 기본 탭(Sheet1 / 시트1 / Sheet2 …)이 비어 있으면 삭제 — v2에서 한국어 '시트1'까지 처리 */
function cleanDefaultSheets_(ss) {
  var sheets = ss.getSheets();
  if (sheets.length <= 1) return;
  for (var i = sheets.length - 1; i >= 0; i--) {
    var s = sheets[i];
    var nm = s.getName();
    if (!/^(Sheet|시트)\s*\d*$/.test(nm)) continue;
    if (s.getLastRow() > 0 || ss.getSheets().length <= 1) continue;
    try { ss.deleteSheet(s); } catch (e) { /* 마지막 탭은 남긴다 */ }
  }
}

/* =====================================================================
   1. doGet — YouTube 프록시 / 관리자 조회
   ===================================================================== */
function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = p.action || 'ping';
  try {
    if (action === 'ping') {
      return out_({
        ok: true, service: '쇼츠닥터', version: VERSION,
        features: ['channel', 'video', 'search', 'comments', 'discover', 'stats', 'leads', 'logs'],
        time: new Date().toISOString()
      });
    }
    if (action === 'channel') {
      if (!p.q) throw err_('BAD_INPUT', '채널 주소(q)가 비어 있습니다.');
      return out_({ ok: true, channel: fetchChannelCached_(String(p.q)) });
    }
    if (action === 'video') {
      if (!p.id) throw err_('BAD_INPUT', '영상 ID가 비어 있습니다.');
      return out_({ ok: true, channel: fetchVideoCached_(String(p.id)) });
    }
    if (action === 'search') {
      if (!p.q) throw err_('BAD_INPUT', '검색어(q)가 비어 있습니다.');
      return out_({ ok: true, search: searchCached_(String(p.q), p.days, String(p.order || 'views')) });
    }
    if (action === 'comments') {
      if (!p.id) throw err_('BAD_INPUT', '영상 ID가 비어 있습니다.');
      return out_({ ok: true, comments: commentsCached_(String(p.id)) });
    }
    if (action === 'discover') {
      requireAdmin_(p.key);
      return out_({ ok: true, discover: getDiscover_(toInt_(p.limit, 300)) });
    }
    if (action === 'stats') {
      requireAdmin_(p.key);
      return out_({ ok: true, stats: getStats_() });
    }
    if (action === 'leads') {
      requireAdmin_(p.key);
      return out_({ ok: true, leads: getLeads_(toInt_(p.limit, 300)) });
    }
    if (action === 'logs') {
      requireAdmin_(p.key);
      return out_({ ok: true, logs: getLogs_(toInt_(p.limit, 300)) });
    }
    return out_({ ok: false, error: { code: 'BAD_ACTION', message: '알 수 없는 요청입니다: ' + action } });
  } catch (err) {
    return out_({ ok: false, error: { code: err.code || 'ERROR', message: err.message || String(err), hint: err.hint || '' } });
  }
}

/* =====================================================================
   2. doPost — 로그 / 리드 저장
   ===================================================================== */
function doPost(e) {
  try {
    var body = parseBody_(e);
    var type = body.type || body.action || 'log';
    if (type === 'lead') return out_(saveLead_(body));
    return out_(saveLog_(body));
  } catch (err) {
    return out_({ ok: false, error: { code: err.code || 'ERROR', message: err.message || String(err) } });
  }
}

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) throw err_('BAD_INPUT', '요청 본문이 비어 있습니다.');
  var text = e.postData.contents;
  if (text.length > 20000) throw err_('TOO_BIG', '요청 본문이 너무 큽니다.');
  try { return JSON.parse(text); } catch (err) { throw err_('BAD_JSON', 'JSON 형식이 아닙니다.'); }
}

function saveLog_(b) {
  var sh = ensureSheet_(getSS_(), SHEET_LOG, HEAD_LOG, W_LOG);
  var row = [
    str_(b.logId, 40) || ('L-' + Date.now()),
    nowStr_(),
    str_(b.event, 20) || '진단',
    str_(b.channelId, 60), str_(b.channelTitle, 200), str_(b.channelUrl, 300),
    num_(b.subs), num_(b.score), str_(b.grade, 4),
    num_(b.outlier), num_(b.weekly), num_(b.engagement), str_(b.dataSource, 20),
    str_(b.utm && b.utm.utm_source, 120), str_(b.utm && b.utm.utm_medium, 120), str_(b.utm && b.utm.utm_campaign, 160),
    str_(b.ref, 300), str_(b.sessionId, 60), str_(b.page, 200)
  ];
  sh.appendRow(row);
  return { ok: true, id: row[0] };
}

function saveLead_(b) {
  if (!b.name || !b.email) throw err_('BAD_INPUT', '이름과 이메일은 필수입니다.');
  if (!isEmail_(b.email)) throw err_('BAD_INPUT', '이메일 형식이 올바르지 않습니다.');
  if (!b.userType) throw err_('BAD_INPUT', '운영 유형이 없습니다.');

  var sh = ensureSheet_(getSS_(), SHEET_LEAD, HEAD_LEAD, W_LEAD);
  var email = String(b.email).trim().toLowerCase();
  var last = sh.getLastRow();
  var rowIdx = 0, memo = '';
  if (last >= 2) {
    var emails = sh.getRange(2, 4, last - 1, 1).getValues();
    for (var i = emails.length - 1; i >= 0; i--) {
      if (String(emails[i][0]).trim().toLowerCase() === email) { rowIdx = i + 2; break; }
    }
  }

  var row = [
    rowIdx ? sh.getRange(rowIdx, 1).getValue() : ('R-' + Date.now()),
    nowStr_(),
    str_(b.name, 60), email, str_(b.phone, 30), str_(b.userTypeLabel || b.userType, 60),
    b.consentMarketing ? 'Y' : 'N', b.consentPrivacy ? 'Y' : 'N',
    str_(b.channelId, 60), str_(b.channelTitle, 200), str_(b.channelUrl, 300),
    num_(b.subs), num_(b.score), str_(b.grade, 4), str_(b.dataSource, 20),
    str_(b.utm && b.utm.utm_source, 120), str_(b.utm && b.utm.utm_medium, 120), str_(b.utm && b.utm.utm_campaign, 160),
    str_(b.ref, 300),
    rowIdx ? sh.getRange(rowIdx, 20).getValue() || '신규' : '신규',
    memo
  ];

  if (rowIdx) {
    /* 같은 이메일 = 같은 사람. 새 행을 만들지 않고 최신 진단 정보로 갱신 */
    sh.getRange(rowIdx, 2, 1, 3).setValues([[row[1], row[2], row[3]]]);
    sh.getRange(rowIdx, 5, 1, 15).setValues([row.slice(4, 19)]);
    sh.getRange(rowIdx, 21).setValue('재진단 ' + nowStr_());
    return { ok: true, id: row[0], duplicate: true, row: rowIdx };
  }
  sh.appendRow(row);
  return { ok: true, id: row[0], duplicate: false };
}

/* =====================================================================
   3. YouTube 프록시 (캐시 경유)
   ===================================================================== */
function fetchChannelCached_(q) {
  var ref = parseTarget_(q);
  var cacheKey = 'ch:' + (ref.channelId || ref.handle || ref.username || ref.videoId || q).toLowerCase();
  var hit = cacheGet_(cacheKey);
  if (hit) {
    if (hit.contact && (hit.contact.email || hit.contact.insta)) recordDiscovery_(hit, '채널진단(캐시)');
    return hit;
  }

  var channel = ref.videoId ? lookupVideo_(ref.videoId) : lookupChannel_(ref);
  var shorts = loadShorts_(channel);
  channel.shorts = shorts;
  channel.source = 'proxy';
  channel.fetchedAt = new Date().toISOString();
  cacheSet_(cacheKey, channel);
  if (channel.contact && (channel.contact.email || channel.contact.insta)) recordDiscovery_(channel, '채널진단');
  return channel;
}

function fetchVideoCached_(id) {
  var cacheKey = 'ch:video:' + String(id).toLowerCase();
  var hit = cacheGet_(cacheKey);
  if (hit) return hit;
  var channel = lookupVideo_(id);
  channel.shorts = loadShorts_(channel);
  channel.source = 'proxy';
  cacheSet_(cacheKey, channel);
  return channel;
}

function parseTarget_(raw) {
  var s = String(raw || '').trim();
  if (/^@[\w.\-]{2,30}$/.test(s)) return { handle: s.slice(1) };
  if (/^UC[\w-]{22}$/.test(s)) return { channelId: s };
  var url = s;
  if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
  var m;
  if ((m = /youtu\.be\/([\w-]{11})/.exec(url))) return { videoId: m[1] };
  if ((m = /\/shorts\/([\w-]{11})/.exec(url))) return { videoId: m[1] };
  if ((m = /[?&]v=([\w-]{11})/.exec(url))) return { videoId: m[1] };
  if ((m = /\/channel\/(UC[\w-]{22})/.exec(url))) return { channelId: m[1] };
  if ((m = /\/@([\w.\-]+)/.exec(url))) return { handle: m[1] };
  if ((m = /\/(?:c|user)\/([\w.\-]+)/.exec(url))) return { username: m[1] };
  if (s) return { handle: s.replace(/^@/, '') };
  throw err_('BAD_INPUT', '채널 주소를 해석하지 못했습니다.');
}

function apiKey_() {
  var key = PROP.getProperty('YT_API_KEY');
  if (!key) {
    throw err_('NO_KEY', '서버에 YouTube API 키가 설정되지 않았습니다.',
      'Apps Script → 프로젝트 설정 → 스크립트 속성에 YT_API_KEY 를 추가하세요.');
  }
  return key;
}

function yt_(path, params) {
  params.key = apiKey_();
  var qs = Object.keys(params).map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
  }).join('&');
  var url = 'https://www.googleapis.com/youtube/v3/' + path + '?' + qs;
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code === 200) {
    try { return JSON.parse(text); } catch (e) { throw err_('BAD_JSON', 'YouTube 응답을 해석하지 못했습니다.'); }
  }
  var reason = '', msg = '';
  try {
    var j = JSON.parse(text);
    reason = (j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || (j.error && j.error.status) || '';
    msg = (j.error && j.error.message) || '';
  } catch (e) { /* ignore */ }
  if (/quota/i.test(reason) || /quota/i.test(msg)) {
    throw err_('QUOTA', 'YouTube API 일일 할당량을 모두 사용했습니다.',
      '무료 할당량은 매일 한국시간 오후 5시경 초기화됩니다.');
  }
  if ((code === 400 || code === 403) && /keyInvalid|API_KEY_INVALID|API key not valid/i.test(reason + msg)) {
    throw err_('KEY_INVALID', '서버의 YouTube API 키가 올바르지 않습니다.', '스크립트 속성 YT_API_KEY 를 확인하세요.');
  }
  if (code === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason + msg)) {
    throw err_('NOT_ENABLED', 'Google Cloud 프로젝트에서 YouTube Data API v3 가 사용 설정되지 않았습니다.');
  }
  if (code === 403 && /commentsDisabled/i.test(reason)) {
    throw err_('COMMENTS_DISABLED', '이 영상은 댓글이 꺼져 있습니다.', '다른 영상으로 확인해 보세요.');
  }
  if (code === 404) throw err_('NOT_FOUND', '채널 또는 영상을 찾을 수 없습니다.');
  throw err_('YT_' + code, 'YouTube 요청이 실패했습니다. (HTTP ' + code + ')' + (msg ? ' ' + msg : ''));
}

function lookupChannel_(ref) {
  var params = { part: 'snippet,statistics,contentDetails' };
  if (ref.channelId) params.id = ref.channelId;
  else if (ref.handle) params.forHandle = '@' + ref.handle;
  else params.forUsername = ref.username;

  var data = yt_('channels', params);
  var items = data.items || [];
  if (!items.length && (ref.handle || ref.username)) {
    var q = ref.handle || ref.username;
    var s = yt_('search', { part: 'snippet', type: 'channel', maxResults: 5, q: q });
    var it = (s.items || [])[0];
    if (it) {
      data = yt_('channels', { part: 'snippet,statistics,contentDetails', id: it.id.channelId || it.snippet.channelId });
      items = data.items || [];
    }
  }
  if (!items.length) throw err_('CHANNEL_NOT_FOUND', '채널을 찾지 못했습니다.', '주소를 확인해 주세요. 비공개·삭제된 채널일 수 있습니다.');
  return mapChannel_(items[0]);
}

function lookupVideo_(videoId) {
  var data = yt_('videos', { part: 'snippet,contentDetails,statistics', id: videoId });
  var it = (data.items || [])[0];
  if (!it) throw err_('VIDEO_NOT_FOUND', '영상을 찾지 못했습니다.', '삭제·비공개 영상이거나 주소가 잘못되었습니다.');
  var ch = yt_('channels', { part: 'snippet,statistics,contentDetails', id: it.snippet.channelId });
  var c = (ch.items || [])[0];
  if (!c) throw err_('CHANNEL_NOT_FOUND', '영상의 채널 정보를 찾지 못했습니다.');
  return mapChannel_(c);
}

function mapChannel_(item) {
  var sn = item.snippet || {}, st = item.statistics || {}, cd = item.contentDetails || {};
  var desc = sn.description || '';
  return {
    id: item.id,
    title: sn.title || '(제목 없음)',
    handle: sn.customUrl || '',
    customUrl: sn.customUrl || '',
    description: desc.slice(0, 1000),
    contact: extractContact_(desc),
    thumbnail: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || '',
    country: sn.country || '',
    subs: st.hiddenSubscriberCount ? 0 : Number(st.subscriberCount || 0),
    totalViews: Number(st.viewCount || 0),
    videoCount: Number(st.videoCount || 0),
    publishedAt: sn.publishedAt || '',
    shorts: []
  };
}

/* 채널 설명에서 공개 이메일·인스타그램 추출 (v2) */
function isHandle_(raw) {
  var h = String(raw || '').toLowerCase().replace(/^@/, '').replace(/[._]+$/, '');
  if (!h || h.length < 2 || h.length > 30) return '';
  if (/^(p|reel|reels|explore|accounts|tv|stories|com|www|http|https|instagram|ig|insta)$/.test(h)) return '';
  if (/^\d+$/.test(h)) return '';
  if (h.indexOf('.') >= 0 && /\.(com|net|kr|co|io|me|ly|org|app|store|shop|link|xyz|dev|ai|so|to|cc|biz|info|cafe|page)$/.test(h)) return '';
  return h;
}

function extractContact_(text) {
  var s = String(text || '');
  var out = { email: '', insta: '', emailAll: [], instaAll: [] };
  var m, emails = [], instas = [];
  var eRe = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,10}/g;
  while ((m = eRe.exec(s))) {
    var e = m[0].replace(/[.,;:)]+$/, '').toLowerCase();
    if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(e)) continue;
    if (emails.indexOf(e) < 0) emails.push(e);
    if (emails.length >= 3) break;
  }
  /* 이메일을 지운 뒤 핸들만 찾는다 (도메인 오인 방지) */
  var cleaned = s.replace(eRe, ' ');
  var push = function (raw) {
    var h = isHandle_(raw);
    if (h && instas.indexOf(h) < 0 && instas.length < 3) instas.push(h);
  };
  var r1 = /instagram\.com\/([A-Za-z0-9._]{2,30})/gi;
  while ((m = r1.exec(cleaned))) push(m[1]);
  var r2 = /(?:인스타(?:그램)?|IG)\s*(?:아이디)?\s*[:：]?\s*@?([A-Za-z0-9._]{2,30})/gi;
  while ((m = r2.exec(cleaned))) push(m[1]);
  if (!instas.length) {
    var r3 = /(?:^|[\s(|,·/])(@[A-Za-z0-9._]{3,30})/g;
    while ((m = r3.exec(cleaned))) push(m[1]);
  }
  out.emailAll = emails;
  out.instaAll = instas;
  out.email = emails[0] || '';
  out.insta = instas[0] || '';
  return out;
}

/* 이미 저장된 발굴채널의 잘못된 연락처를 비운다 (편집기에서 실행) */
function cleanDiscover() {
  var sh = ensureSheet_(getSS_(), SHEET_DISC, HEAD_DISC, W_DISC);
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var rows = sh.getRange(2, 1, last - 1, HEAD_DISC.length).getValues();
  var fixed = 0;
  for (var i = 0; i < rows.length; i++) {
    var email = String(rows[i][5] || '').trim();
    var insta = String(rows[i][6] || '').trim();
    if (email && !isEmail_(email)) { sh.getRange(i + 2, 6).setValue(''); fixed++; }
    if (insta) {
      var ok = isHandle_(insta);
      if (ok !== insta.toLowerCase()) { sh.getRange(i + 2, 7).setValue(ok); fixed++; }
    }
  }
  Logger.log('발굴채널 정리: %s건 수정', fixed);
  return fixed;
}

/* 발굴채널 시트 업서트 (연락처가 있는 채널만 저장) */
function recordDiscovery_(ch, source) {
  var c = (ch && ch.contact) || {};
  if (!ch || !ch.id) return false;
  if (!c.email && !c.insta) return false;
  var sh = ensureSheet_(getSS_(), SHEET_DISC, HEAD_DISC, W_DISC);
  var last = sh.getLastRow();
  var rowIdx = 0, paths = '', first = '';
  if (last >= 2) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]).trim() === String(ch.id)) {
        rowIdx = i + 2;
        paths = String(sh.getRange(rowIdx, 9).getValue() || '');
        first = String(sh.getRange(rowIdx, 10).getValue() || '');
        break;
      }
    }
  }
  var plist = paths ? paths.split(/\s*,\s*/) : [];
  if (source && plist.indexOf(source) < 0 && plist.length < 6) plist.push(source);
  var row = [
    ch.id,
    str_(ch.title, 200),
    str_(ch.customUrl || ch.handle, 60),
    num_(ch.subs),
    num_(ch.videoCount),
    str_(c.email, 200),
    str_(c.insta, 120),
    'https://www.youtube.com/channel/' + ch.id,
    str_(plist.join(', '), 300),
    first || nowStr_(),
    nowStr_(),
    str_(ch.description, 400)
  ];
  if (rowIdx) {
    /* 이미 있는 채널: 연락처가 새로 발견됐으면 채우고, 수집경로·최근수집만 갱신 */
    var cur = sh.getRange(rowIdx, 1, 1, HEAD_DISC.length).getValues()[0];
    if (!String(cur[5] || '').trim() && row[5]) sh.getRange(rowIdx, 6).setValue(row[5]);
    if (!String(cur[6] || '').trim() && row[6]) sh.getRange(rowIdx, 7).setValue(row[6]);
    sh.getRange(rowIdx, 3).setValue(row[2]);
    sh.getRange(rowIdx, 4).setValue(row[3]);
    sh.getRange(rowIdx, 5).setValue(row[4]);
    sh.getRange(rowIdx, 9).setValue(row[8]);
    sh.getRange(rowIdx, 11).setValue(row[10]);
    return 'update';
  }
  sh.appendRow(row);
  return 'insert';
}

function loadShorts_(channel) {
  var uploads = 'UU' + channel.id.slice(2);
  var ids = [];
  var token = '';
  for (var page = 0; page < 2; page++) {          /* 최대 100개까지만 (할당량 보호) */
    var params = { part: 'contentDetails', playlistId: uploads, maxResults: 50 };
    if (token) params.pageToken = token;
    var data = yt_('playlistItems', params);
    (data.items || []).forEach(function (it) {
      var vid = it.contentDetails && it.contentDetails.videoId;
      if (vid) ids.push(vid);
    });
    token = data.nextPageToken || '';
    if (!token) break;
  }
  if (!ids.length) return [];

  var videos = [];
  for (var i = 0; i < ids.length; i += 50) {
    var chunk = ids.slice(i, i + 50);
    var res = yt_('videos', { part: 'snippet,contentDetails,statistics', id: chunk.join(','), maxResults: 50 });
    (res.items || []).forEach(function (v) {
      var sec = isoToSec_(v.contentDetails && v.contentDetails.duration);
      var st = v.statistics || {}, sn = v.snippet || {};
      videos.push({
        id: v.id,
        title: sn.title || '',
        publishedAt: sn.publishedAt || '',
        durationSec: sec,
        views: Number(st.viewCount || 0),
        likes: Number(st.likeCount || 0),
        comments: Number(st.commentCount || 0),
        thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || ''
      });
    });
  }

  var shorts = videos.filter(function (v) { return v.durationSec > 0 && v.durationSec <= SHORT_MAX_SEC; });
  if (shorts.length < 5) {
    shorts = videos.slice().sort(function (a, b) { return a.durationSec - b.durationSec; }).slice(0, 30);
  }
  shorts.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });
  return shorts;
}

function isoToSec_(iso) {
  var m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

/* =====================================================================
   4. v2 · 키워드 떡상 검색
   ---------------------------------------------------------------------
   search.list(100u) + videos.list(1u) + channels.list(1u) = 1회 약 102u
   같은 키워드·기간은 24시간 캐시 → 정렬을 바꿔도 할당량 0
   ===================================================================== */
function daysNorm_(v) {
  var d = parseInt(v, 10);
  return DAYS_ALLOWED.indexOf(d) >= 0 ? d : 30;
}
function orderNorm_(v) {
  v = String(v || 'views');
  return (v === 'outlier' || v === 'reaction' || v === 'views') ? v : 'views';
}

function searchCached_(q, daysRaw, orderRaw) {
  var query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!query) throw err_('BAD_INPUT', '검색어를 입력해 주세요.');
  var days = daysNorm_(daysRaw);
  var order = orderNorm_(orderRaw);
  var cacheKey = 'kw:' + query.toLowerCase() + ':d' + days;

  var payload = cacheGet_(cacheKey);
  var cached = !!payload;
  if (!payload) {
    payload = fetchSearch_(query, days);
    cacheSet_(cacheKey, payload);
  }
  var list = (payload.videos || []).slice();
  list.sort(sorterFor_(order));
  var stats = viewStats_(list);
  return {
    query: query, days: days, order: order,
    total: list.length, videos: list.slice(0, SEARCH_MAX),
    stats: stats, note: payload.note || '',
    fetchedAt: payload.fetchedAt || '', cached: cached
  };
}

function sorterFor_(order) {
  if (order === 'outlier') {
    return function (a, b) { return (b.outlier - a.outlier) || (b.views - a.views); };
  }
  if (order === 'reaction') {
    return function (a, b) { return (b.reaction - a.reaction) || (b.views - a.views); };
  }
  return function (a, b) { return (b.views - a.views); };
}

function pctile_(arr, p) {
  if (!arr.length) return 0;
  var a = arr.slice().sort(function (x, y) { return x - y; });
  var idx = (a.length - 1) * p;
  var lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return Math.round(a[lo]);
  return Math.round(a[lo] + (a[hi] - a[lo]) * (idx - lo));
}

function viewStats_(list) {
  var views = list.map(function (v) { return Number(v.views) || 0; });
  var sum = 0;
  for (var i = 0; i < views.length; i++) sum += views[i];
  return {
    count: views.length,
    p25: pctile_(views, 0.25),
    median: pctile_(views, 0.5),
    p75: pctile_(views, 0.75),
    avg: views.length ? Math.round(sum / views.length) : 0,
    max: views.length ? Math.max.apply(null, views) : 0,
    min: views.length ? Math.min.apply(null, views) : 0
  };
}

function fetchSearch_(query, days) {
  var after = new Date(Date.now() - days * 86400000).toISOString();
  var s = yt_('search', {
    part: 'snippet', type: 'video', videoDuration: 'short',
    order: 'relevance', maxResults: SEARCH_MAX, q: query,
    publishedAfter: after, regionCode: 'KR', relevanceLanguage: 'ko'
  });
  var ids = [];
  (s.items || []).forEach(function (it) {
    if (it.id && it.id.videoId && ids.indexOf(it.id.videoId) < 0) ids.push(it.id.videoId);
  });
  if (!ids.length) {
    return { videos: [], note: '최근 ' + days + '일 안에 "' + query + '" 관련 쇼츠를 찾지 못했습니다.', fetchedAt: new Date().toISOString() };
  }

  var raw = [];
  for (var i = 0; i < ids.length; i += 50) {
    var res = yt_('videos', { part: 'snippet,contentDetails,statistics', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    (res.items || []).forEach(function (v) { raw.push(v); });
  }

  var chIds = [];
  raw.forEach(function (v) {
    var cid = v.snippet && v.snippet.channelId;
    if (cid && chIds.indexOf(cid) < 0) chIds.push(cid);
  });
  var chMap = loadChannelsMap_(chIds);

  var videos = [];
  raw.forEach(function (v) {
    var sec = isoToSec_(v.contentDetails && v.contentDetails.duration);
    if (sec > SHORT_MAX_SEC) return;
    var st = v.statistics || {}, sn = v.snippet || {};
    var cid = sn.channelId || '';
    var ch = chMap[cid] || {};
    var views = Number(st.viewCount || 0);
    var likes = Number(st.likeCount || 0);
    var comm = Number(st.commentCount || 0);
    var subs = Number(ch.subs || 0);
    videos.push({
      id: v.id,
      title: sn.title || '',
      channelId: cid,
      channelTitle: sn.channelTitle || ch.title || '',
      channelHandle: ch.handle || '',
      subs: subs,
      publishedAt: sn.publishedAt || '',
      durationSec: sec,
      views: views,
      likes: likes,
      comments: comm,
      outlier: subs > 0 ? Math.round(views / subs * 100) / 100 : 0,
      reaction: views > 0 ? Math.round((likes + comm) / views * 10000) / 10000 : 0,
      contactEmail: (ch.contact && ch.contact.email) || '',
      contactInsta: (ch.contact && ch.contact.insta) || '',
      thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || ''
    });
  });

  /* 공개 연락처가 있는 채널은 발굴채널에 자동 저장 */
  var saved = 0;
  var seen = {};
  chIds.forEach(function (cid) {
    var ch = chMap[cid];
    if (!ch || seen[cid]) return;
    seen[cid] = 1;
    try { if (recordDiscovery_(ch, '키워드:' + query)) saved++; } catch (e) { /* 시트 오류는 검색을 막지 않는다 */ }
  });

  videos.sort(sorterFor_('views'));
  return {
    videos: videos,
    saved: saved,
    note: videos.length ? '' : '최근 ' + days + '일 안에 "' + query + '" 관련 쇼츠를 찾지 못했습니다.',
    fetchedAt: new Date().toISOString()
  };
}

function loadChannelsMap_(ids) {
  var map = {};
  for (var i = 0; i < ids.length; i += 50) {
    var chunk = ids.slice(i, i + 50);
    if (!chunk.length) continue;
    var res = yt_('channels', { part: 'snippet,statistics', id: chunk.join(',') });
    (res.items || []).forEach(function (c) {
      var sn = c.snippet || {}, st = c.statistics || {};
      map[c.id] = {
        id: c.id,
        title: sn.title || '',
        handle: sn.customUrl || '',
        customUrl: sn.customUrl || '',
        description: (sn.description || '').slice(0, 1000),
        contact: extractContact_(sn.description || ''),
        subs: st.hiddenSubscriberCount ? 0 : Number(st.subscriberCount || 0),
        videoCount: Number(st.videoCount || 0),
        thumbnail: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || ''
      };
    });
  }
  return map;
}

/* =====================================================================
   5. v2 · 베스트 댓글
   ===================================================================== */
function commentsCached_(videoId) {
  var key = 'cm:' + String(videoId).toLowerCase();
  var hit = cacheGet_(key);
  if (hit) return hit;
  var data = yt_('commentThreads', {
    part: 'snippet', videoId: videoId, order: 'relevance', maxResults: 10, textFormat: 'plainText'
  });
  var items = [];
  (data.items || []).forEach(function (t) {
    var top = (t.snippet && t.snippet.topLevelComment && t.snippet.topLevelComment.snippet) || {};
    if (!top.textDisplay) return;
    items.push({
      author: top.authorDisplayName || '',
      text: String(top.textDisplay).replace(/\s+/g, ' ').slice(0, 400),
      likes: Number(top.likeCount || 0),
      publishedAt: top.publishedAt || ''
    });
  });
  var payload = {
    videoId: videoId,
    total: Number((data.pageInfo && data.pageInfo.totalResults) || items.length),
    items: items,
    fetchedAt: new Date().toISOString()
  };
  cacheSet_(key, payload);
  return payload;
}

/* =====================================================================
   6. 캐시 시트 (24시간 TTL)
   ===================================================================== */
function cacheGet_(key) {
  var sh = ensureSheet_(getSS_(), SHEET_CACHE, HEAD_CACHE, W_CACHE);
  var last = sh.getLastRow();
  if (last < 2) return null;
  var finder = sh.getRange(2, 1, last - 1, 1).createTextFinder(key).matchEntireCell(true).findNext();
  if (!finder) return null;
  var row = finder.getRow();
  var vals = sh.getRange(row, 1, 1, 5).getValues()[0];
  var expire = new Date(vals[2]);
  if (isNaN(expire.getTime()) || expire.getTime() < Date.now()) {
    sh.deleteRow(row);
    return null;
  }
  sh.getRange(row, 4).setValue(Number(vals[3] || 0) + 1);
  try { return JSON.parse(vals[4]); } catch (e) { return null; }
}

function cacheSet_(key, obj) {
  var sh = ensureSheet_(getSS_(), SHEET_CACHE, HEAD_CACHE, W_CACHE);
  var json = JSON.stringify(obj);
  if (json.length > 48000) return;          /* 셀 한도 보호 */
  var now = new Date();
  var exp = new Date(now.getTime() + CACHE_TTL_HOURS * 3600 * 1000);
  var last = sh.getLastRow();
  var row = 0;
  if (last >= 2) {
    var f = sh.getRange(2, 1, last - 1, 1).createTextFinder(key).matchEntireCell(true).findNext();
    if (f) row = f.getRow();
  }
  var values = [key, now, exp, 0, json];
  if (row) sh.getRange(row, 1, 1, 5).setValues([values]);
  else sh.appendRow(values);
}

function cleanCache() {
  var sh = ensureSheet_(getSS_(), SHEET_CACHE, HEAD_CACHE, W_CACHE);
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var vals = sh.getRange(2, 3, last - 1, 1).getValues();
  var removed = 0;
  for (var i = vals.length - 1; i >= 0; i--) {
    var d = new Date(vals[i][0]);
    if (isNaN(d.getTime()) || d.getTime() < Date.now()) { sh.deleteRow(i + 2); removed++; }
  }
  return removed;
}

/* =====================================================================
   7. 관리자 조회
   ===================================================================== */
function requireAdmin_(key) {
  var real = PROP.getProperty('ADMIN_KEY');
  if (!real) throw err_('NO_ADMIN', 'ADMIN_KEY 가 설정되지 않았습니다.', 'setup() 을 실행하면 자동 생성됩니다.');
  if (String(key || '') !== real) throw err_('FORBIDDEN', '관리자 키가 올바르지 않습니다.');
}

function getStats_() {
  var ss = getSS_();
  var leads = ss.getSheetByName(SHEET_LEAD);
  var logs = ss.getSheetByName(SHEET_LOG);
  var disc = ss.getSheetByName(SHEET_DISC);
  var nLeads = leads ? Math.max(leads.getLastRow() - 1, 0) : 0;
  var nLogs = logs ? Math.max(logs.getLastRow() - 1, 0) : 0;
  var today = todayStr_();
  var todayLeads = 0, viewCount = 0, unlockCount = 0, ctaCount = 0, searches = 0;
  if (nLeads > 0) {
    var lt = leads.getRange(2, 2, nLeads, 1).getValues();
    for (var i = 0; i < lt.length; i++) if (String(lt[i][0]).indexOf(today) === 0) todayLeads++;
  }
  if (nLogs > 0) {
    var ev = logs.getRange(2, 3, nLogs, 1).getValues();
    for (var k = 0; k < ev.length; k++) {
      var e = String(ev[k][0]);
      if (e === '진단') viewCount++;
      else if (e === '해제') unlockCount++;
      else if (e === 'CTA클릭') ctaCount++;
      else if (e === '검색') searches++;
    }
  }
  return {
    leads: nLeads, todayLeads: todayLeads, logs: nLogs,
    views: viewCount, unlocks: unlockCount, ctaClicks: ctaCount, searches: searches,
    discover: disc ? Math.max(disc.getLastRow() - 1, 0) : 0,
    conversion: viewCount ? Math.round(nLeads / viewCount * 1000) / 10 : 0,
    cacheRows: Math.max(ss.getSheetByName(SHEET_CACHE).getLastRow() - 1, 0)
  };
}

function getLeads_(limit) {
  var sh = ensureSheet_(getSS_(), SHEET_LEAD, HEAD_LEAD, W_LEAD);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - limit + 1);
  var rows = sh.getRange(from, 1, last - from + 1, HEAD_LEAD.length).getValues();
  return rows.reverse().map(function (r) {
    var o = {};
    HEAD_LEAD.forEach(function (h, i) { o[camel_(h)] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : r[i]; });
    return o;
  });
}

function getLogs_(limit) {
  var sh = ensureSheet_(getSS_(), SHEET_LOG, HEAD_LOG, W_LOG);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - limit + 1);
  var rows = sh.getRange(from, 1, last - from + 1, HEAD_LOG.length).getValues();
  return rows.reverse().map(function (r) {
    var o = {};
    HEAD_LOG.forEach(function (h, i) { o[camel_(h)] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : r[i]; });
    return o;
  });
}

function getDiscover_(limit) {
  var sh = ensureSheet_(getSS_(), SHEET_DISC, HEAD_DISC, W_DISC);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - limit + 1);
  var rows = sh.getRange(from, 1, last - from + 1, HEAD_DISC.length).getValues();
  return rows.reverse().map(function (r) {
    var o = {};
    HEAD_DISC.forEach(function (h, i) { o[camel_(h)] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Asia/Seoul', 'yyyy-MM-dd HH:mm') : r[i]; });
    return o;
  });
}

/* 헤더(한글) → 프런트 필드명 */
function camel_(h) {
  var map = {
    '로그ID': 'logId', '리드ID': 'leadId', '일시': 'ts', '이벤트': 'event',
    '채널ID': 'channelId', '채널명': 'channelTitle', '채널URL': 'channelUrl', '구독자': 'subs',
    '점수': 'score', '등급': 'grade', '떡상배율': 'outlier', '주당업로드': 'weekly',
    '참여율': 'engagement', '데이터소스': 'dataSource', '유입ref': 'ref', '세션ID': 'sessionId',
    '페이지': 'page', '이름': 'name', '이메일': 'email', '연락처': 'phone', '운영유형': 'userTypeLabel',
    '마케팅동의': 'consentMarketing', '개인정보동의': 'consentPrivacy', '상태': 'status', '메모': 'memo',
    '핸들': 'handle', '영상수': 'videoCount', '공개이메일': 'publicEmail', '인스타그램': 'instagram',
    '수집경로': 'sources', '최초수집': 'firstSeen', '최근수집': 'lastSeen', '채널설명': 'description'
  };
  return map[h] || h;
}

/* =====================================================================
   8. 유틸
   ===================================================================== */
function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function err_(code, message, hint) {
  var e = new Error(message);
  e.code = code;
  e.hint = hint || '';
  return e;
}
function str_(v, max) {
  var s = v == null ? '' : String(v);
  return s.length > max ? s.slice(0, max) : s;
}
function num_(v) {
  var n = Number(v);
  if (!isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}
function toInt_(v, d) {
  var n = parseInt(v, 10);
  return isNaN(n) ? d : Math.max(0, Math.min(n, 1000));
}
function isEmail_(v) { return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v || '')); }
function nowStr_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}
function todayStr_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

/* 관리자 키 확인용 (편집기에서 실행) */
function showAdminKey() {
  Logger.log('ADMIN_KEY = ' + PROP.getProperty('ADMIN_KEY'));
  Logger.log('SHEET_ID  = ' + PROP.getProperty('SHEET_ID'));
}

/* v2 자체 점검 (편집기에서 실행) — API 키·시트 상태를 로그로 확인 */
function selfTest() {
  var t0 = Date.now();
  var ch = fetchChannelCached_('UCgil4B6Ag7wC9j0nXLPEhpQ');
  var s = searchCached_('남자 머리', 30, 'views');
  var c = commentsCached_(s.videos[0] ? s.videos[0].id : '');
  Logger.log('채널: %s / 쇼츠 %s개 / 연락처 %s', ch.title, (ch.shorts || []).length, JSON.stringify(ch.contact));
  Logger.log('검색: %s개 / p25 %s / 중앙 %s / p75 %s', s.total, s.stats.p25, s.stats.median, s.stats.p75);
  Logger.log('댓글: %s개 / 첫 댓글 %s', c.items.length, c.items[0] ? c.items[0].text.slice(0, 40) : '-');
  Logger.log('발굴채널: %s행', getDiscover_(300).length);
  Logger.log('소요 %sms', Date.now() - t0);
}
