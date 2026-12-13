/**
 * =====================================================================
 *  쇼츠닥터 (ShortsDoctor) · Google Apps Script 백엔드  v3.5.0
 * ---------------------------------------------------------------------
 *  하는 일
 *   1) doGet  : YouTube Data API v3 프록시 + 시트 24시간 캐싱 + 관리자 조회
 *               · action=channel   채널 진단 (채널 + 쇼츠 50개)
 *               · action=video     영상 1개 → 소속 채널 진단
 *               · action=search    키워드 '떡상 쇼츠' 검색 (기간·정렬·기대 조회수 범위)
 *               · action=comments  터진 영상 베스트 댓글 10개
 *               · action=repurpose 롱폼 1편 → 쇼츠 3컷(구간·제목·첫3초·근거)
 *               · action=agency    컷편집·자막 대행 신청 접수 (GET/POST)
 *               · action=discover  발굴채널(공개 연락처) 조회 [관리자]
 *               · action=agencies  대행문의 목록 [관리자]
 *               · action=admin     관리자 통합 조회(통계·리드·로그·발굴채널·대행문의) [관리자]
 *               · action=stats / leads / logs [관리자]
 *   2) doPost : 진단로그 / 리드DB / 대행문의 자동 저장 (중복 체크 포함)
 *   3) 시트   : 진단로그 · 리드DB · API캐시 · 발굴채널 · 대행문의 5개 자동 생성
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
var SHEET_AGENCY = '대행문의';
var SS_NAME = '쇼츠닥터_DB';
var VERSION = '6.0.0';

var HEAD_LOG = ['로그ID', '일시', '이벤트', '채널ID', '채널명', '채널URL', '구독자', '점수', '등급',
  '떡상배율', '주당업로드', '참여율', '데이터소스', 'utm_source', 'utm_medium', 'utm_campaign',
  '유입ref', '세션ID', '페이지'];
var HEAD_LEAD = ['리드ID', '일시', '이름', '이메일', '연락처', '운영유형', '마케팅동의', '개인정보동의',
  '채널ID', '채널명', '채널URL', '구독자', '점수', '등급', '데이터소스',
  'utm_source', 'utm_medium', 'utm_campaign', '유입ref', '상태', '메모'];
var HEAD_CACHE = ['캐시키', '저장시각', '만료시각', '호출수', '데이터(JSON)'];
var HEAD_DISC = ['채널ID', '채널명', '핸들', '구독자', '영상수', '공개이메일', '인스타그램',
  '채널URL', '수집경로', '최초수집', '최근수집', '채널설명'];
/* v3.5 · 컷편집·자막 대행 신청 (마지막 열 '개인정보동의'는 동의 이력 보관용) */
var HEAD_AGENCY = ['접수일시', '문의ID', '이름', '연락처', '패키지', '자막스타일', '롱폼URL', '영상제목',
  '추출3컷요약', '요청사항', '상태', '개인정보동의'];
var AGENCY_FIELDS = ['ts', 'agencyId', 'name', 'contact', 'package', 'captionStyle', 'videoUrl', 'videoTitle',
  'cutSummary', 'memo', 'status', 'consent'];

var W_LOG = [150, 150, 90, 210, 200, 250, 90, 70, 60, 80, 80, 80, 90, 120, 120, 140, 180, 180, 120];
var W_LEAD = [150, 150, 110, 220, 130, 160, 90, 90, 210, 200, 250, 90, 70, 60, 90, 120, 120, 140, 180, 90, 200];
var W_CACHE = [260, 150, 150, 70, 600];
var W_DISC = [210, 200, 140, 90, 80, 230, 170, 260, 280, 150, 150, 420];
var W_AGENCY = [150, 175, 110, 160, 190, 140, 300, 300, 340, 320, 90, 90];

var CACHE_TTL_HOURS = 24;
var SHORT_MAX_SEC = 185;
var STATUS = ['신규', '연락완료', '자료발송', '상담', '계약', '종결'];
var AGENCY_STATUS = ['신규', '상담중', '완료'];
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
  var agency = ensureSheet_(ss, SHEET_AGENCY, HEAD_AGENCY, W_AGENCY);

  var lead = ss.getSheetByName(SHEET_LEAD);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUS, true).build();
  lead.getRange(2, 20, Math.max(lead.getMaxRows() - 1, 1), 1).setDataValidation(rule);

  /* 대행문의 상태 드롭다운 (신규 / 상담중 / 완료) */
  var arule = SpreadsheetApp.newDataValidation().requireValueInList(AGENCY_STATUS, true).build();
  agency.getRange(2, 11, Math.max(agency.getMaxRows() - 1, 1), 1).setDataValidation(arule);

  if (!PROP.getProperty('ADMIN_KEY')) {
    var key = newAdminKey_();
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
        features: ['channel', 'video', 'search', 'comments', 'repurpose', 'agency', 'discover', 'agencies', 'admin', 'stats', 'leads', 'logs', 'transcribe', 'sttquota'],
        stt: !!PROP.getProperty('GROQ_API_KEY'),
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
    if (action === 'repurpose') {
      var tv = p.v || p.id || p.q;
      if (!tv) throw err_('BAD_INPUT', '롱폼 영상 주소(v)가 비어 있습니다.');
      return out_({ ok: true, repurpose: repurposeCached_(String(tv)) });
    }
    if (action === 'pageprobe') {
      var pid = String(p.id || '');
      var html = fetchText_('https://www.youtube.com/watch?v=' + pid + '&hl=ko&gl=KR');
      var trs = null;
      try { trs = jsonArrayAfter_(html, '"captionTracks":'); } catch (e2) { trs = null; }
      var ht = null;
      try { ht = jsonArrayAfter_(html, '"heatMarkers":'); } catch (e3) { ht = null; }
      return out_({ ok: true, probe: {
        bytes: html.length,
        status: fetchStatus_,
        hasCaptionKey: html.indexOf('captionTracks') >= 0,
        tracks: trs ? trs.length : 0,
        heat: ht ? ht.length : 0,
        hasPlayer: html.indexOf('ytInitialPlayerResponse') >= 0,
        consent: html.indexOf('consent') >= 0,
        err: fetchError_,
        head: str_(html.replace(/\s+/g, ' '), 400)
      } });
    }
    if (action === 'agency') {
      return out_(saveAgency_(p));
    }
    if (action === 'sttquota') {
      return out_(sttQuota_(String(p.cid || '')));
    }
    if (action === 'agencies') {
      requireAdmin_(p.key);
      return out_({ ok: true, agencies: getAgencies_(toInt_(p.limit, 300)) });
    }
    if (action === 'admin') {
      requireAdmin_(p.key);
      var lim = toInt_(p.limit, 300);
      var adminStats = getStats_();
      return out_({ ok: true, admin: {
        version: VERSION,
        stats: adminStats,
        leads: getLeads_(lim),
        logs: getLogs_(lim),
        discover: getDiscover_(lim),
        agencies: getAgencies_(lim),
        agencyCount: adminStats.agencies
      } });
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
    if (type === 'transcribe') return out_(transcribe_(body));
    if (e.postData.contents.length > 20000) throw err_('TOO_BIG', '요청 본문이 너무 큽니다.');
    if (type === 'lead') return out_(saveLead_(body));
    if (type === 'agency') return out_(saveAgency_(body));
    return out_(saveLog_(body));
  } catch (err) {
    return out_({ ok: false, error: { code: err.code || 'ERROR', message: err.message || String(err) } });
  }
}

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) throw err_('BAD_INPUT', '요청 본문이 비어 있습니다.');
  var text = e.postData.contents;
  /* 자막 인식(transcribe)은 오디오(base64)가 실려 오므로 12MB 까지 허용, 나머지는 doPost 에서 20KB 로 제한 */
  if (text.length > 12000000) throw err_('TOO_BIG', '요청 본문이 너무 큽니다.');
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
   2-1. v3.5 · 컷편집·자막 대행 신청 접수 (대행문의 시트)
   ---------------------------------------------------------------------
   · 프런트(모달)에서 POST(type=agency) 또는 GET(action=agency)으로 들어온다.
   · 이름·연락처(휴대폰 또는 카톡ID)·개인정보동의는 필수, 나머지는 기본값을 채운다.
   · 같은 사람이 같은 영상으로 두 번 누른 경우 새 행을 만들지 않고 기존 접수번호를 돌려준다.
   ===================================================================== */
function saveAgency_(b) {
  b = b || {};
  var name = str_(b.name, 40).replace(/^\s+|\s+$/g, '');
  var contact = str_(b.contact || b.phone, 60).replace(/^\s+|\s+$/g, '');
  var pkg = str_(b.package || b.packageLabel, 80).replace(/^\s+|\s+$/g, '');
  var style = str_(b.captionStyle, 40).replace(/^\s+|\s+$/g, '');
  var url = str_(b.videoUrl || b.url, 300).replace(/^\s+|\s+$/g, '');
  var title = str_(b.videoTitle || b.videoTitleText, 200).replace(/^\s+|\s+$/g, '');
  var cuts = str_(b.cutSummary || b.cuts, 1000).replace(/^\s+|\s+$/g, '');
  var memo = str_(b.memo || b.message, 1000).replace(/^\s+|\s+$/g, '');
  var consent = (b.consentPrivacy === true || b.consentPrivacy === 'Y' || b.consentPrivacy === 'y') ? 'Y' : 'N';

  if (!name) throw err_('BAD_INPUT', '이름을 입력해 주세요.');
  if (name.length < 2) throw err_('BAD_INPUT', '이름은 2자 이상으로 입력해 주세요.');
  if (!contact) throw err_('BAD_INPUT', '연락처(휴대폰 번호 또는 카카오톡 ID)를 입력해 주세요.');
  if (!isContact_(contact)) {
    throw err_('BAD_INPUT', '연락처 형식이 올바르지 않습니다.', '휴대폰 번호(010-0000-0000) 또는 카카오톡 ID를 넣어 주세요.');
  }
  if (consent !== 'Y') throw err_('NO_CONSENT', '개인정보 수집·이용 동의가 필요합니다.', '동의 체크 후 다시 신청해 주세요.');

  if (!pkg) pkg = '3컷 전부 편집 상담';
  if (!style) style = '깔끔 정보형';

  var sh = ensureSheet_(getSS_(), SHEET_AGENCY, HEAD_AGENCY, W_AGENCY);
  var last = sh.getLastRow();

  /* 중복 접수 방지 — 최근 30행 안에 같은 연락처·같은 영상이 있으면 기존 접수번호 반환 */
  if (last >= 2) {
    var from = Math.max(2, last - 29);
    var rows = sh.getRange(from, 1, last - from + 1, HEAD_AGENCY.length).getValues();
    var ck = contactKey_(contact);
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (contactKey_(r[3]) !== ck) continue;
      if (String(r[6] || '') !== url) continue;
      if (String(r[7] || '') !== title) continue;
      return { ok: true, agency: {
        id: String(r[1] || ''), ts: String(r[0] || ''), name: String(r[2] || ''),
        package: String(r[4] || ''), status: String(r[10] || '신규'), duplicate: true, saved: true
      } };
    }
  }

  var id = agencyId_();
  var ts = nowStr_();
  var row = [ts, id, name, contact, pkg, style, url, title, cuts, memo, '신규', consent];
  sh.appendRow(row);

  /* 진단로그에도 이벤트='대행문의' 1행 (실패해도 접수는 유지) */
  try {
    saveLog_({
      logId: id, event: '대행문의',
      channelId: (url ? parseVideoId_(url) : ''), channelTitle: title, channelUrl: url,
      dataSource: 'agency', page: '컷편집·자막 대행', ref: id,
      utm: b.utm || {}
    });
  } catch (e) { /* 로그 실패는 무시 */ }

  return { ok: true, agency: { id: id, ts: ts, name: name, package: pkg, status: '신규', duplicate: false, saved: true } };
}

/* 연락처 판별 — 휴대폰(숫자 9~11자리) 또는 카카오톡 ID(영문·숫자·._- 3자 이상) */
function isContact_(v) {
  var s = String(v || '').trim();
  if (s.length < 3 || s.length > 60) return false;
  var digits = s.replace(/[^0-9]/g, '');
  if (/^[0-9+\-\s()]+$/.test(s)) return digits.length >= 9 && digits.length <= 11;
  if (/[a-z]/i.test(s)) return /^[a-z0-9._\-]{3,40}$/i.test(s) || isEmail_(s);
  return false;
}
function contactKey_(v) {
  return String(v || '').replace(/[^0-9a-z]/gi, '').toLowerCase();
}
function agencyId_() {
  var t = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss');
  var r = String(Math.floor(Math.random() * 900) + 100);
  return 'AG-' + t + '-' + r;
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
  var agen = ss.getSheetByName(SHEET_AGENCY);
  var nAgencies = agen ? Math.max(agen.getLastRow() - 1, 0) : 0;
  var todayAgencies = 0, newAgencies = 0;
  if (nAgencies > 0) {
    var at = agen.getRange(2, 1, nAgencies, 2).getValues();
    for (var a = 0; a < at.length; a++) {
      var tsA = String(at[a][0]);
      if (tsA.indexOf(today) === 0) todayAgencies++;
      if (String(at[a][1] || '').indexOf('AG-') === 0) newAgencies++;
    }
  }
  return {
    leads: nLeads, todayLeads: todayLeads, logs: nLogs,
    views: viewCount, unlocks: unlockCount, ctaClicks: ctaCount, searches: searches,
    agencies: nAgencies, todayAgencies: todayAgencies,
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

function getAgencies_(limit) {
  var sh = ensureSheet_(getSS_(), SHEET_AGENCY, HEAD_AGENCY, W_AGENCY);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - limit + 1);
  var rows = sh.getRange(from, 1, last - from + 1, HEAD_AGENCY.length).getValues();
  return rows.reverse().map(function (r) {
    var o = {};
    AGENCY_FIELDS.forEach(function (f, i) {
      o[f] = r[i] instanceof Date ? Utilities.formatDate(r[i], 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : r[i];
    });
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

/* =====================================================================
   9. 자동 자막 (음성 인식) — Groq Whisper 프록시 + 무료 사용량 보호
   ---------------------------------------------------------------------
   · 키: 스크립트 속성 GROQ_API_KEY (console.groq.com 에서 발급). 코드·저장소에 적지 않는다.
   · 한도(스크립트 속성으로 조정 가능, 없으면 기본값)
       STT_PER_DAY     : 브라우저(사용자) 1곳당 하루 횟수 (기본 5)
       STT_GLOBAL_DAY  : 사이트 전체 하루 횟수 (기본 300)
       STT_GLOBAL_SEC  : 사이트 전체 하루 오디오 초 (기본 18000 = 5시간)
   · 결제(멤버십)가 붙으면 여기서 등급별 한도만 바꾸면 된다.
   ===================================================================== */
var STT_MAX_SEC = 100;
var STT_MODEL = 'whisper-large-v3-turbo';

function sttLimits_() {
  return {
    perDay: toInt_(PROP.getProperty('STT_PER_DAY'), 5) || 5,
    globalDay: toInt_(PROP.getProperty('STT_GLOBAL_DAY'), 300) || 300,
    globalSec: Number(PROP.getProperty('STT_GLOBAL_SEC')) || 18000
  };
}

function sttDayKey_() { return 'stt:' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd'); }

function sttLoad_() {
  var raw = PROP.getProperty(sttDayKey_());
  var st = null;
  try { st = raw ? JSON.parse(raw) : null; } catch (e) { st = null; }
  return st || { n: 0, sec: 0, u: {} };
}

function sttSave_(st) {
  var key = sttDayKey_();
  PROP.setProperty(key, JSON.stringify(st));
  /* 지난 날짜 기록 정리 */
  var all = PROP.getKeys();
  for (var i = 0; i < all.length; i++) {
    if (all[i].indexOf('stt:') === 0 && all[i] !== key) PROP.deleteProperty(all[i]);
  }
}

function sttCid_(cid) {
  var c = String(cid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
  if (c.length < 8) throw err_('BAD_INPUT', '사용자 식별값이 올바르지 않습니다.');
  return c;
}

function sttQuota_(cid) {
  var c = sttCid_(cid);
  var lim = sttLimits_();
  var st = sttLoad_();
  var used = st.u[c] || 0;
  var globalLeft = Math.max(0, lim.globalDay - st.n);
  return {
    ok: true,
    enabled: !!PROP.getProperty('GROQ_API_KEY'),
    perDay: lim.perDay,
    used: used,
    left: Math.max(0, Math.min(lim.perDay - used, globalLeft)),
    maxSec: STT_MAX_SEC
  };
}

function transcribe_(b) {
  var key = PROP.getProperty('GROQ_API_KEY');
  if (!key) throw err_('STT_OFF', '자동 자막 서버가 아직 설정되지 않았습니다.', '관리자가 GROQ_API_KEY 를 등록하면 사용할 수 있습니다.');
  var cid = sttCid_(b.cid);
  var sec = Number(b.sec) || 0;
  if (!(sec > 0.3)) throw err_('BAD_INPUT', '오디오 길이가 올바르지 않습니다.');
  if (sec > STT_MAX_SEC) throw err_('TOO_LONG', '자동 자막은 한 번에 ' + STT_MAX_SEC + '초까지 만들 수 있습니다.');
  var audio = String(b.audio || '');
  if (audio.length < 100) throw err_('BAD_INPUT', '오디오가 비어 있습니다.');
  var mime = /^audio\/(flac|wav|x-wav|mpeg|mp4|ogg|webm)$/.test(String(b.mime || '')) ? String(b.mime) : 'audio/flac';
  var ext = mime.split('/')[1].replace('x-', '').replace('mpeg', 'mp3').replace('mp4', 'm4a');

  /* 한도 확인 + 선차감 (동시 요청 대비 잠금) */
  var lim = sttLimits_();
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  var st;
  try {
    st = sttLoad_();
    var used = st.u[cid] || 0;
    if (used >= lim.perDay) throw err_('QUOTA_USER', '오늘 무료 자동 자막 ' + lim.perDay + '회를 모두 썼습니다.', '내일 다시 이용해 주세요.');
    if (st.n >= lim.globalDay || st.sec + sec > lim.globalSec) {
      throw err_('QUOTA_GLOBAL', '오늘 사이트 전체 무료 자동 자막 한도가 찼습니다.', '내일 다시 이용해 주세요.');
    }
    st.u[cid] = used + 1;
    st.n += 1;
    st.sec = Math.round((st.sec + sec) * 10) / 10;
    sttSave_(st);
  } finally {
    lock.releaseLock();
  }

  var refund = function () {
    var l2 = LockService.getScriptLock();
    try {
      l2.waitLock(15000);
      var s2 = sttLoad_();
      s2.u[cid] = Math.max(0, (s2.u[cid] || 1) - 1);
      s2.n = Math.max(0, s2.n - 1);
      s2.sec = Math.max(0, Math.round((s2.sec - sec) * 10) / 10);
      sttSave_(s2);
    } catch (e) { /* 환급 실패는 무시 */ } finally { try { l2.releaseLock(); } catch (e2) {} }
  };

  var res;
  try {
    var blob = Utilities.newBlob(Utilities.base64Decode(audio), mime, 'audio.' + ext);
    res = UrlFetchApp.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'post',
      headers: { Authorization: 'Bearer ' + key },
      payload: {
        file: blob,
        model: STT_MODEL,
        language: 'ko',
        temperature: '0',
        response_format: 'verbose_json',
        'timestamp_granularities[]': 'word'
      },
      muteHttpExceptions: true
    });
  } catch (e) {
    refund();
    throw err_('STT_FAIL', '음성 인식 서버에 연결하지 못했습니다.', '잠시 후 다시 시도해 주세요.');
  }

  var code = res.getResponseCode();
  if (code !== 200) {
    refund();
    if (code === 429) throw err_('STT_BUSY', '음성 인식 서버 무료 사용량이 잠시 찼습니다.', '1~2분 뒤 다시 시도해 주세요.');
    throw err_('STT_FAIL', '음성 인식에 실패했습니다. (HTTP ' + code + ')', str_(res.getContentText(), 200));
  }

  var data = JSON.parse(res.getContentText());
  var words = (data.words || []).map(function (w) {
    return { w: String(w.word || '').trim(), s: Math.round(Number(w.start) * 1000) / 1000, e: Math.round(Number(w.end) * 1000) / 1000 };
  }).filter(function (w) { return w.w; });

  /* 단어 시각이 없으면 문장(segment) 시각을 글자 수로 나눠 만든다 */
  if (!words.length && data.segments && data.segments.length) {
    data.segments.forEach(function (sg) {
      var parts = String(sg.text || '').trim().split(/\s+/).filter(String);
      var total = 0;
      parts.forEach(function (p) { total += p.length; });
      var t = Number(sg.start) || 0, span = Math.max(0.1, (Number(sg.end) || t) - t);
      parts.forEach(function (p) {
        var d = span * p.length / Math.max(1, total);
        words.push({ w: p, s: Math.round(t * 1000) / 1000, e: Math.round((t + d) * 1000) / 1000 });
        t += d;
      });
    });
  }

  try {
    saveLog_({ event: '자막인식', sessionId: cid, page: '편집 스튜디오', ref: sec.toFixed(1) + '초 · 단어 ' + words.length + '개' });
  } catch (e) { /* 로그 실패는 무시 */ }

  var after = sttQuota_(cid);
  return { ok: true, text: str_(data.text, 5000), words: words.slice(0, 2000), left: after.left, perDay: after.perDay };
}

/* 자막 서버 점검 (편집기에서 실행) — 키 등록 여부와 오늘 사용량을 로그로 확인 */
function sttStatus() {
  var lim = sttLimits_();
  var st = sttLoad_();
  Logger.log('GROQ_API_KEY 등록: %s', PROP.getProperty('GROQ_API_KEY') ? '예' : '아니오');
  Logger.log('오늘 사용: %s회 / %s초 (한도 %s회 · %s초 · 1인 %s회)', st.n, st.sec, lim.globalDay, lim.globalSec, lim.perDay);
}

/* 관리자 키 교체 (편집기에서 실행) — 기존 키는 즉시 무효가 된다.
   새 키는 실행 로그에만 한 번 표시되니 비밀번호 관리자 등에 따로 보관할 것.
   키 값은 저장소·문서·config.js 에 절대 적지 않는다. */
function rotateAdminKey() {
  var key = newAdminKey_();
  PROP.setProperty('ADMIN_KEY', key);
  Logger.log('새 관리자 키: ' + key + '  (이전 키는 더 이상 동작하지 않습니다)');
  return '교체 완료 — 실행 로그에서 새 키를 확인하세요.';
}
function newAdminKey_() {
  return 'sd-' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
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

/* =====================================================================
   9. v3 · 롱폼 → 쇼츠 3컷 추출 (action=repurpose)
   ---------------------------------------------------------------------
   · 유료 LLM·GPU 인코딩 없이 videos.list(1u) + channels.list(1u) +
     commentThreads.list(1u) = 3유닛, 그리고 공개 페이지의 자막 타임코드와
     '다시 본 구간(heatmap)' 만 사용한다.
   · 세 신호를 점수화한다.
       ① 댓글이 직접 찍은 타임스탬프 + 좋아요(반응)
       ② 설명란 챕터 전환점 / 다시 본 구간(있으면)
       ③ 자막 내 후킹·반전·숫자·질문 밀도
   · 자막·챕터·댓글이 모두 막혀도 영상 길이 균등 분할 + 제목 기반 제안으로
     반드시 3컷을 만든다(빈 화면·오류 없음).
   ===================================================================== */
var CUT_MIN_SEC = 25;
var CUT_MAX_SEC = 55;
var CUT_TARGETS = [28, 35, 42, 50];
var CUT_WEIGHTS = { comment: 30, heat: 25, hook: 20, chapter: 15, fit: 10 };
var CUT_HOOKS = ['근데', '그런데', '하지만', '사실', '진짜', '결국', '문제는', '이유는', '때문에',
  '비밀', '핵심', '중요한', '실수', '잘못', '절대', '무조건', '모르면', '대부분', '반대로',
  '방법', '순서', '차이', '포인트', '주의', '경고', '공식', '꿀팁', '정답', '오답', '정리',
  '처음', '마지막', '이게', '이거', '여기서'];
var CUT_NUM_RE = /(\d+)\s*(가지|개|명|번|초|분|원|만원|퍼센트|%|배|년|개월|일|주|시간|회)/g;
var CUT_COUNT_RE = /(\d+)\s*(가지|개|명|단계|번|회|%|퍼센트|배)/;
var CUT_STOP = {
  '그리고': 1, '그래서': 1, '그러면': 1, '이제': 1, '좀': 1, '잘': 1, '너무': 1, '진짜': 1,
  '완전': 1, '그냥': 1, '이거': 1, '저거': 1, '그거': 1, '여러분': 1, '우리': 1, '제가': 1,
  '저는': 1, '제가': 1, '이런': 1, '저런': 1, '그런': 1, '합니다': 1, '있습니다': 1,
  '없습니다': 1, '됩니다': 1, '하는데': 1, '있어요': 1, '없어요': 1, '같아요': 1, '보세요': 1,
  '영상': 1, '구독': 1, '좋아요': 1, '댓글': 1, '알림': 1, '유튜브': 1, '채널': 1,
  '오늘': 1, '지금': 1, '다음': 1, '다시': 1, '정말': 1, '아니': 1, '그게': 1, '그건': 1,
  '이건': 1, '저는': 1, '하면': 1, '해서': 1, '있고': 1, '없고': 1, '같은': 1, '다른': 1,
  '번째': 1, '번째는': 1, '번째로': 1, '첫': 1, '두': 1, '세': 1, '네': 1, '한': 1, '거의': 1
};

/* ---------------- 9-1. 입력 해석 · 시간 표기 ---------------- */
function parseVideoId_(raw) {
  var s = String(raw || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  var m;
  if ((m = /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(s))) return m[1];
  if ((m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(s))) return m[1];
  if ((m = /\/live\/([A-Za-z0-9_-]{11})/.exec(s))) return m[1];
  if ((m = /\/(?:shorts|embed|v)\/([A-Za-z0-9_-]{11})/.exec(s))) return m[1];
  throw err_('BAD_INPUT', '유튜브 영상 주소를 해석하지 못했습니다.',
    'youtube.com/watch?v=… · youtu.be/… · youtube.com/live/… 형식으로 넣어 주세요.');
}

function clock_(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  return h > 0 ? h + ':' + two(m) + ':' + two(s) : two(m) + ':' + two(s);
}
function clamp01_(v) {
  v = Number(v) || 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function comma_(n) {
  var s = String(Math.round(Number(n) || 0));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/* ---------------- 9-2. 공개 페이지에서 자막 · 다시 본 구간 ---------------- */
function fetchText_(url, referer) {
  var heads = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7'
  };
  if (referer) heads.Referer = referer;
  fetchStatus_ = 0;
  fetchError_ = '';
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: heads });
    fetchStatus_ = res.getResponseCode();
    if (fetchStatus_ >= 400) {
      fetchError_ = str_(res.getContentText() || '', 160);
      return '';
    }
    return res.getContentText() || '';
  } catch (e) {
    fetchStatus_ = -1;
    fetchError_ = str_(e.message || String(e), 160);
    return '';
  }
}
var fetchStatus_ = 0;
var fetchError_ = '';

/* "key":[ ... ] 형태의 JSON 배열만 안전하게 잘라낸다 (따옴표·중첩 고려) */
function jsonArrayAfter_(text, key) {
  var i = text.indexOf(key);
  if (i < 0) return null;
  var s = text.indexOf('[', i + key.length);
  if (s < 0) return null;
  var depth = 0, inStr = false, esc = false;
  for (var j = s; j < text.length; j++) {
    var c = text.charAt(j);
    if (inStr) {
      if (esc) { esc = false; }
      else if (c === '\\') { esc = true; }
      else if (c === '"') { inStr = false; }
      continue;
    }
    if (c === '"') { inStr = true; }
    else if (c === '[' || c === '{') { depth++; }
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(text.slice(s, j + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

function pickCaptionTrack_(tracks) {
  if (!tracks || !tracks.length) return null;
  var best = null, bestScore = -1;
  for (var i = 0; i < tracks.length; i++) {
    var t = tracks[i] || {};
    var lang = String(t.languageCode || '').toLowerCase();
    var score = 0;
    if (lang === 'ko') score += 10;
    else if (lang.indexOf('ko-') === 0) score += 8;
    else if (lang.indexOf('en') === 0) score += 2;
    if (t.kind !== 'asr') score += 3;           /* 사람이 단 자막 우선 */
    if (t.isTranslatable) score += 0;
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}

function segmentsFromJson3_(txt) {
  var out = [];
  if (!txt) return out;
  var j = null;
  try { j = JSON.parse(txt); } catch (e) { return out; }
  (j.events || []).forEach(function (e) {
    if (!e || !e.segs) return;
    var t = '';
    (e.segs).forEach(function (s) { t += (s && s.utf8) || ''; });
    t = t.replace(/\s+/g, ' ').trim();
    if (!t) return;
    out.push({ t: Math.round((Number(e.tStartMs) || 0) / 1000), d: Math.round((Number(e.dDurationMs) || 0) / 1000), text: t });
  });
  return out;
}

function segmentsFromXml_(txt) {
  var out = [];
  if (!txt) return out;
  var re = /<text[^>]*\bstart="([\d.]+)"[^>]*?(?:\bdur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  var m;
  while ((m = re.exec(txt))) {
    var t = String(m[3] || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!t) continue;
    out.push({ t: Math.round(Number(m[1]) || 0), d: Math.round(Number(m[2]) || 0), text: t });
  }
  return out;
}

/* 자막 큐를 문장 단위로 묶는다 (구두점 최대 140자) */
function toSentences_(segs) {
  var out = [], cur = null;
  (segs || []).forEach(function (s) {
    if (!s.text) return;
    if (!cur) {
      cur = { start: s.t, end: s.t + Math.max(s.d, 1), text: s.text };
    } else {
      cur.text += (/[.?!,]$/.test(cur.text) ? ' ' : ' ') + s.text;
      cur.end = Math.max(cur.end, s.t + Math.max(s.d, 1));
    }
    if (/[.?!]$/.test(cur.text) || cur.text.length >= 140) {
      out.push(cur);
      cur = null;
    }
  });
  if (cur) out.push(cur);
  return out.map(function (x) {
    return { start: x.start, end: Math.max(x.end, x.start + 1), text: x.text.replace(/\s+/g, ' ').trim() };
  });
}

function fetchPageSignals_(videoId) {
  var out = {
    transcript: [], sentences: [], source: '', lang: '', tracks: 0,
    heat: [], pageBytes: 0
  };
  var html = fetchText_('https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&hl=ko&gl=KR');
  if (!html) return out;
  out.pageBytes = html.length;

  /* 다시 본 구간(most replayed) 히트맵 — 있으면 최고의 인기 신호 */
  try {
    var heat = jsonArrayAfter_(html, '"heatMarkers":');
    if (heat && heat.length) {
      out.heat = heat.map(function (o) {
        var r = (o && (o.heatMarkerRenderer || o)) || {};
        return {
          start: Math.round((Number(r.timeRangeStartMillis) || 0) / 1000),
          dur: Math.max(1, Math.round((Number(r.markerDurationMillis) || 0) / 1000)),
          score: clamp01_(Number(r.intensityScoreNormalized) || 0)
        };
      });
    }
  } catch (e) { /* 히트맵 없음 */ }

  /* 자막 트랙 */
  var tracks = null;
  try { tracks = jsonArrayAfter_(html, '"captionTracks":'); } catch (e) { tracks = null; }
  if (!tracks || !tracks.length) return out;
  out.tracks = tracks.length;

  var tr = pickCaptionTrack_(tracks);
  if (!tr || !tr.baseUrl) return out;
  out.lang = tr.languageCode || '';

  var segs = [];
  var urls = [
    tr.baseUrl + '&fmt=json3',
    tr.baseUrl,
    'https://www.youtube.com/api/timedtext?lang=' + encodeURIComponent(tr.languageCode || 'ko') + '&v=' + videoId + '&fmt=json3',
    'https://video.google.com/timedtext?lang=' + encodeURIComponent(tr.languageCode || 'ko') + '&v=' + videoId
  ];
  for (var i = 0; i < urls.length && !segs.length; i++) {
    var body = fetchText_(urls[i], 'https://www.youtube.com/watch?v=' + videoId);
    if (!body) continue;
    segs = /^\s*\{/.test(body) ? segmentsFromJson3_(body) : segmentsFromXml_(body);
    if (segs.length) out.source = (i === 0 ? 'timedtext-json3' : i === 1 ? 'timedtext-xml' : 'timedtext-fallback');
  }
  if (!segs.length) return out;
  out.transcript = segs;
  out.sentences = toSentences_(segs);
  return out;
}

/* ---------------- 9-3. 설명란 챕터 · 댓글 타임스탬프 ---------------- */
function parseChapters_(desc, durationSec) {
  var lines = String(desc || '').split(/\r?\n/);
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var m = /^\s*(?:[-•*·]\s*)?[(\[]?(\d{1,2}):([0-5]\d)(?::([0-5]\d))?[)\]]?\s*[-–—:.)·]?\s*(.+)$/.exec(lines[i]);
    if (!m) continue;
    var h = m[3] != null ? Number(m[1]) : 0;
    var mi = m[3] != null ? Number(m[2]) : Number(m[1]);
    var se = m[3] != null ? Number(m[3]) : Number(m[2]);
    var sec = h * 3600 + mi * 60 + se;
    if (sec > durationSec + 5) continue;
    var label = String(m[4] || '').replace(/^[\s\-–—:.)·]+/, '').replace(/\s+/g, ' ').trim();
    if (!label || label.length < 2) continue;
    if (out.length && sec <= out[out.length - 1].start) continue;
    out.push({ start: sec, label: str_(label, 80) });
  }
  return out.length >= 2 ? out : [];
}

function parseStamps_(comments) {
  var out = [];
  (comments || []).forEach(function (c) {
    var re = /(?:^|[^\d:])(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?![\d])/g, m;
    while ((m = re.exec(c.text))) {
      var h = m[3] != null ? Number(m[1]) : 0;
      var mi = m[3] != null ? Number(m[2]) : Number(m[1]);
      var se = m[3] != null ? Number(m[3]) : Number(m[2]);
      var sec = h * 3600 + mi * 60 + se;
      if (sec < 1) continue;
      out.push({ sec: sec, likes: Number(c.likes) || 0, author: c.author || '', text: str_(c.text, 300) });
    }
  });
  return out;
}

function commentsForCuts_(videoId) {
  var key = 'cm30:' + String(videoId).toLowerCase();
  var hit = cacheGet_(key);
  if (hit) return hit;
  var data = yt_('commentThreads', {
    part: 'snippet', videoId: videoId, order: 'relevance', maxResults: 30, textFormat: 'plainText'
  });
  var items = [];
  (data.items || []).forEach(function (t) {
    var top = (t.snippet && t.snippet.topLevelComment && t.snippet.topLevelComment.snippet) || {};
    var text = String(top.textDisplay || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    items.push({
      author: top.authorDisplayName || '',
      text: text.slice(0, 400),
      likes: Number(top.likeCount || 0),
      publishedAt: top.publishedAt || ''
    });
  });
  var payload = { videoId: videoId, total: Number((data.pageInfo && data.pageInfo.totalResults) || items.length), items: items, fetchedAt: new Date().toISOString() };
  cacheSet_(key, payload);
  return payload;
}

/* ---------------- 9-4. 구간 점수화 ---------------- */
function textInRange_(sentences, start, end) {
  var parts = [];
  (sentences || []).forEach(function (s) {
    if (s.end <= start || s.start >= end) return;
    parts.push(s.text);
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function countWords_(text, words) {
  var n = 0;
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    var idx = 0;
    while ((idx = text.indexOf(w, idx)) >= 0) { n++; idx += w.length; }
  }
  return n;
}

function topKeywords_(text, limit) {
  var count = {}, order = [];
  String(text || '').toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^0-9a-z\uAC00-\uD7A3\s]/g, ' ')
    .split(/\s+/).forEach(function (w) {
      if (!w || w.length < 2) return;
      if (/^[0-9]+$/.test(w)) return;
      if (CUT_STOP[w]) return;
      if (count[w] == null) { count[w] = 0; order.push(w); }
      count[w]++;
    });
  return order.map(function (w) { return { word: w, count: count[w] }; })
    .filter(function (x) { return x.count >= 2; })
    .sort(function (a, b) { return (b.count - a.count) || (b.word.length - a.word.length); })
    .slice(0, limit || 5);
}

function firstNumPhrase_(text) {
  var m = CUT_COUNT_RE.exec(String(text || ''));
  if (!m) return '';
  return m[1] + m[2];
}

/* 단어 중간에서 잘리지 않게 줄인다 */
function shorten_(text, max) {
  var s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  var cut = s.slice(0, max);
  var sp = cut.lastIndexOf(' ');
  if (sp > max * 0.5) cut = cut.slice(0, sp);
  return cut.replace(/[,.\-·]+$/, '').trim();
}

function firstSentence_(text) {
  var s = String(text || '').trim();
  if (!s) return '';
  var m = /^(.{8,90}?[.?!])\s/.exec(s);
  if (m) return m[1];
  var cut = s.slice(0, 46);
  var sp = cut.lastIndexOf(' ');
  return (sp > 12 ? cut.slice(0, sp) : cut).trim();
}

function chapterAt_(chapters, sec) {
  var out = null;
  (chapters || []).forEach(function (c) { if (c.start <= sec + 1) out = c; });
  return out;
}

function candidateStarts_(ctx) {
  var map = {}, list = [];
  var add = function (sec, tag) {
    sec = Math.round(sec);
    if (sec < 0 || sec > ctx.durationSec - CUT_MIN_SEC) return;
    if (map[sec] == null) { map[sec] = { sec: sec, tags: [] }; list.push(map[sec]); }
    if (map[sec].tags.indexOf(tag) < 0) map[sec].tags.push(tag);
  };
  ctx.chapters.forEach(function (c) { add(c.start, 'chapter'); });
  ctx.stamps.forEach(function (s) { add(s.sec - 1, 'comment'); add(s.sec, 'comment'); });
  ctx.heat.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, 8)
    .forEach(function (h) { add(h.start, 'heat'); });
  if (ctx.sentences.length) {
    ctx.sentences.forEach(function (s) { add(s.start, 'sentence'); });
  }
  var step = Math.max(10, Math.round(ctx.durationSec / 14));
  for (var t = Math.round(ctx.durationSec * 0.04); t < ctx.durationSec - CUT_MIN_SEC; t += step) add(t, 'grid');
  return list;
}

function evalWindow_(ctx, start, dur) {
  var end = start + dur;
  var w = { start: start, end: end, dur: dur, parts: {}, tags: [] };

  /* ① 댓글 타임스탬프 */
  if (ctx.stamps.length) {
    var wsum = 0, cnt = 0, likes = 0;
    ctx.stamps.forEach(function (x) {
      if (x.sec >= start - 3 && x.sec <= end) {
        wsum += Math.log(1 + x.likes);
        likes += x.likes;
        cnt++;
        if (!w.stamp) w.stamp = x;
      }
    });
    w.parts.comment = clamp01_(0.55 * Math.min(1, wsum / 5) + 0.45 * Math.min(1, cnt / 3));
    w.commentN = cnt;
    w.commentLikes = likes;
  }

  /* ② 다시 본 구간 */
  if (ctx.heat.length) {
    var hs = 0, ov = 0;
    ctx.heat.forEach(function (h) {
      var he = h.start + h.dur;
      var o = Math.min(he, end) - Math.max(h.start, start);
      if (o > 0) { hs += h.score * o; ov += o; }
    });
    w.heatAvg = ov ? hs / ov : 0;
    w.parts.heat = ov ? clamp01_(w.heatAvg / Math.max(ctx.heatMax, 0.01)) : 0;
  }

  /* ③ 자막 */
  var text = ctx.sentences.length ? textInRange_(ctx.sentences, start, end) : '';
  w.text = text;
  if (ctx.sentences.length) {
    var hooks = countWords_(text, CUT_HOOKS);
    var nums = (text.match(CUT_NUM_RE) || []).length;
    var qs = (text.match(/[?？]/g) || []).length;
    var density = (hooks + nums * 1.4 + qs * 1.2) / Math.max(1, dur / 10);
    w.parts.hook = text.length < 20 ? 0 : clamp01_(density / 3.2);
    w.hookCounts = { hooks: hooks, nums: nums, qs: qs };
  }

  /* ④ 챕터 */
  var chStart = null;
  ctx.chapters.forEach(function (c) {
    if (Math.abs(c.start - start) <= 3 && (!chStart || Math.abs(c.start - start) < Math.abs(chStart.start - start))) chStart = c;
  });
  var chIn = chapterAt_(ctx.chapters, start);
  w.chapter = chStart;
  w.chapterIn = chIn;
  if (ctx.chapters.length) {
    var lb = chIn ? String(chIn.label) : '';
    var info = 0;
    if (lb) {
      info = 0.5 * clamp01_(lb.length / 18);
      if (/\d/.test(lb)) info += 0.3;
      if (countWords_(lb, CUT_HOOKS) > 0) info += 0.2;
      if (/인트로|아웃트로|마무리|구독|광고|홍보|오늘의|시작/.test(lb)) info -= 0.25;
    }
    w.parts.chapter = clamp01_((chStart ? 0.55 : 0.1) + 0.45 * clamp01_(info));
  }

  /* ⑤ 구간 적합도 (인트로·아웃트로 회피) */
  var fit = 1;
  if (start < 6) fit = 0.4;
  else if (start < 12) fit = 0.75;
  if (end > ctx.durationSec - 12) fit = Math.min(fit, 0.55);
  w.parts.fit = fit;

  /* 사용 가능한 신호만으로 가중 평균 (없는 신호는 비중 재분배) */
  var total = 0, wsum2 = 0;
  Object.keys(CUT_WEIGHTS).forEach(function (k) {
    if (w.parts[k] == null) return;
    total += w.parts[k] * CUT_WEIGHTS[k];
    wsum2 += CUT_WEIGHTS[k];
  });
  w.score = wsum2 ? total / wsum2 : 0;
  /* 28~50초 중 35~42초를 살짝 선호(시청 유지·쇼츠 알고리즘의 검증 구간) */
  var pref = { 28: 0.95, 35: 1, 42: 1, 50: 0.97 };
  if (pref[dur] != null) w.score *= pref[dur];
  w.tags = [];
  return w;
}

function pickCuts_(cands, ctx) {
  var sorted = cands.slice().sort(function (a, b) { return b.score - a.score; });
  var picked = [];
  var baseGap = Math.max(6, Math.min(45, Math.round(ctx.durationSec / 12)));
  var tryPick = function (minGap) {
    picked = [];
    sorted.forEach(function (c) {
      if (picked.length >= 3) return;
      for (var i = 0; i < picked.length; i++) {
        var p = picked[i];
        if (Math.abs(c.start - p.start) < minGap) return;
        if (c.start < p.end && c.end > p.start) return;
      }
      picked.push(c);
    });
  };
  tryPick(baseGap);
  if (picked.length < 3) tryPick(Math.round(baseGap / 3));
  if (picked.length < 3) tryPick(0);
  picked.sort(function (a, b) { return a.start - b.start; });
  return picked.slice(0, 3);
}

/* ---------------- 9-5. 컷 문구 생성 ---------------- */
function cutTitle_(ctx, w, i) {
  var text = w.text || '';
  var num = firstNumPhrase_(text);
  var kws = topKeywords_(text, 3);
  var kw = kws.length ? kws[0].word : (topKeywords_(ctx.title, 2)[0] || {}).word || '';
  var base = (w.chapter && w.chapter.label) || (w.chapterIn && w.chapterIn.label) || '';
  base = String(base).replace(/^[\s\d.)\-–—]+/, '').replace(/[|｜/]+/g, ' ').trim();
  var idx = (i || 0) % 3;
  var tail = ['35초 핵심', '이건 알고 가야 합니다', '35초 정리'][idx];
  if (w.dur) tail = tail.replace('35', String(Math.round(w.dur)));
  var t;
  if (base && base.length <= 22) t = base + ' · ' + tail;
  else if (num && kw) t = kw + ' ' + num + ', 마지막이 핵심';
  else if (kw) t = kw + ' 하나로 ' + Math.round(w.dur) + '초 정리';
  else t = shorten_(ctx.title, 20) + ' · ' + clock_(w.start) + ' 구간 핵심';
  return str_(t.replace(/\s+/g, ' ').trim(), 44);
}

function cutHook_(ctx, w, i) {
  var first = firstSentence_(w.text);
  if (first && first.length >= 8) {
    return { line: str_(first.replace(/^[\s"'“”]+|[\s"'“”]+$/g, ''), 60), source: '자막 실제 문장' };
  }
  if (w.stamp && w.stamp.text) {
    return { line: '여기 많이들 다시 봅니다 — “' + str_(w.stamp.text.replace(/^[\d:\s]+/, ''), 34) + '”', source: '댓글 반응' };
  }
  var idx = (i || 0) % 3;
  if (w.chapter) {
    var lb = w.chapter.label;
    var lines = [lb + ' — 여기서 갈립니다.',
      '지금부터 ' + Math.round(w.dur) + '초, ' + lb + '만 보세요.',
      lb + ', 이 한 구간으로 정리합니다.'];
    return { line: lines[idx], source: '챕터' };
  }
  var kw = (topKeywords_(ctx.title, 2)[0] || {}).word || '';
  if (kw) {
    var t2 = ['지금부터 ' + Math.round(w.dur) + '초, ' + kw + ' 하나만 보세요.',
      kw + ' — 이 장면만 남기세요.',
      '이 ' + Math.round(w.dur) + '초에 ' + kw + '가 다 있습니다.'];
    return { line: t2[idx], source: '제목 기반 제안' };
  }
  return { line: '지금부터 ' + Math.round(w.dur) + '초, 이 장면만 보세요.', source: '기본 제안' };
}

/* 고른 3컷이 한쪽에 몰리면 비어 있는 구역의 좋은 후보와 바꾼다 */
function spreadCuts_(picked, cands, ctx) {
  if (picked.length < 3) return picked;
  var dur = ctx.durationSec;
  var zoneOf = function (w) { return Math.min(2, Math.floor(w.start / dur * 3)); };
  var overlap = function (w) {
    for (var i = 0; i < picked.length; i++) {
      var p = picked[i];
      if (p === w) continue;
      if (w.start < p.end + 2 && w.end > p.start - 2) return true;
    }
    return false;
  };
  for (var round = 0; round < 2; round++) {
    var z = [0, 0, 0];
    picked.forEach(function (w) { z[zoneOf(w)]++; });
    var empty = z.indexOf(0);
    if (empty < 0) break;
    var zs = dur * empty / 3, ze = dur * (empty + 1) / 3;
    var best = null;
    cands.forEach(function (c) {
      if (c.start < zs || c.end > ze) return;
      if (!best || c.score > best.score) best = c;
    });
    if (!best || overlap(best)) break;
    var worst = null, wi = -1;
    picked.forEach(function (p, i) { if (!worst || p.score < worst.score) { worst = p; wi = i; } });
    if (!worst || best.score < worst.score * 0.7) break;
    picked[wi] = best;
  }
  return picked;
}

function cutReason_(ctx, w) {
  var parts = [];
  if (w.commentN) {
    parts.push('댓글 타임스탬프 ' + w.commentN + '건(좋아요 ' + comma_(w.commentLikes) + ')');
  }
  if (w.parts.heat != null && w.parts.heat >= 0.35) {
    parts.push('다시 본 구간 집중도 ' + Math.round(w.parts.heat * 100) + '%');
  }
  if (w.chapter) {
    parts.push('설명란 챕터 “' + w.chapter.label + '” 시작점');
  }
  if (w.hookCounts && (w.hookCounts.hooks + w.hookCounts.nums + w.hookCounts.qs) > 0) {
    parts.push('자막 후킹어 ' + w.hookCounts.hooks + '회·숫자 ' + w.hookCounts.nums + '회·질문 ' + w.hookCounts.qs + '회');
  }
  if (!parts.length) {
    parts.push(ctx.sentences.length ? '자막 흐름과 영상 길이를 기준으로 고른 구간'
      : '영상 길이를 균등 분할한 구간(자막·챕터 없음)');
  }
  return parts.join(' · ');
}

function cutExcerpt_(ctx, w) {
  if (w.text) return str_(w.text, 180) + (w.text.length > 180 ? '…' : '');
  if (w.stamp) return str_(w.stamp.text, 160);
  if (w.chapter) {
    var next = null;
    (ctx.chapters || []).forEach(function (c) {
      if (c.start > w.start + 1 && (!next || c.start < next.start)) next = c;
    });
    return '“' + w.chapter.label + '” 구간' + (next ? ' → 다음 전환점 “' + next.label + '”' : ' (마지막 챕터)');
  }
  return '자막이 막힌 영상이라 ' + clock_(w.start) + '부터 ' + Math.round(w.dur) + '초 구간을 제안합니다.';
}

/* ---------------- 9-6. 메인 ---------------- */
function buildRepurpose_(raw) {
  var vid = parseVideoId_(raw);
  var vres = yt_('videos', { part: 'snippet,contentDetails,statistics', id: vid });
  var v = (vres.items || [])[0];
  if (!v) throw err_('VIDEO_NOT_FOUND', '영상을 찾지 못했습니다.', '삭제·비공개 영상이거나 주소가 잘못되었습니다.');

  var sn = v.snippet || {}, st = v.statistics || {};
  var dur = isoToSec_(v.contentDetails && v.contentDetails.duration);
  if (!dur || dur < 30) throw err_('TOO_SHORT', '30초 미만 영상은 쇼츠로 나눌 구간이 없습니다.', '1분 이상 롱폼 영상으로 시도해 주세요.');

  var channel = null;
  try {
    var cres = yt_('channels', { part: 'snippet,statistics', id: sn.channelId });
    channel = mapChannel_((cres.items || [])[0] || {});
  } catch (e) {
    channel = { id: sn.channelId, title: sn.channelTitle || '', subs: 0, contact: {}, customUrl: '' };
  }
  if (channel && channel.contact && (channel.contact.email || channel.contact.insta)) {
    try { recordDiscovery_(channel, '롱폼3컷'); } catch (e) { /* 시트 오류는 무시 */ }
  }

  var notices = [];
  var comments = [];
  var commentsTotal = 0;
  try {
    var cpack = commentsForCuts_(vid);
    comments = cpack.items || [];
    commentsTotal = Number(cpack.total || comments.length);
  } catch (e) {
    notices.push(e.code === 'COMMENTS_DISABLED'
      ? '이 영상은 댓글이 꺼져 있어 댓글 반응 신호를 건너뛰었습니다.'
      : '댓글을 불러오지 못해 자막·챕터 신호만 사용했습니다.');
  }

  var page = fetchPageSignals_(vid);
  if (!page.sentences.length) {
    notices.push('자막을 가져오지 못해 챕터·댓글·길이 기준으로 구간을 잡았습니다. (영상에 자막이 없거나 공개 자막이 막힌 경우)');
  }

  var chapters = parseChapters_(sn.description || '', dur);
  var stamps = parseStamps_(comments);
  if (stamps.length) stamps.sort(function (a, b) { return b.likes - a.likes; });
  if (stamps.length > 40) stamps = stamps.slice(0, 40);

  var ctx = {
    id: vid, durationSec: dur, title: sn.title || '', description: sn.description || '',
    chapters: chapters, stamps: stamps, sentences: page.sentences,
    heat: page.heat, heatMax: 0
  };
  page.heat.forEach(function (h) { if (h.score > ctx.heatMax) ctx.heatMax = h.score; });

  if (dur < 150) notices.push('영상이 ' + clock_(dur) + '로 짧아 만들 수 있는 컷이 1~2개입니다.');

  var cands = [];
  candidateStarts_(ctx).forEach(function (c) {
    CUT_TARGETS.forEach(function (d) {
      if (c.sec + d > dur - 2) return;
      var w = evalWindow_(ctx, c.sec, d);
      cands.push(w);
    });
  });
  if (!cands.length) throw err_('NO_SEGMENT', '구간을 계산하지 못했습니다.', '영상 길이를 확인해 주세요.');

  var picked = pickCuts_(cands, ctx);
  if (!picked.length) throw err_('NO_SEGMENT', '구간을 계산하지 못했습니다.', '영상 길이를 확인해 주세요.');
  picked = spreadCuts_(picked, cands, ctx);
  picked.sort(function (a, b) { return a.start - b.start; });

  /* 시작을 실제 문장 시작에 맞춘다(±2초) */
  picked.forEach(function (w) {
    if (!ctx.sentences.length) return;
    var best = null;
    ctx.sentences.forEach(function (s) {
      if (Math.abs(s.start - w.start) <= 2 && (!best || Math.abs(s.start - w.start) < Math.abs(best - w.start))) best = s.start;
    });
    if (best != null && best !== w.start) {
      var shifted = evalWindow_(ctx, best, Math.min(CUT_MAX_SEC, Math.max(CUT_MIN_SEC, w.dur)));
      shifted.pinned = true;
      w.start = shifted.start; w.end = shifted.end; w.dur = shifted.dur;
      w.text = shifted.text; w.parts = shifted.parts; w.score = shifted.score;
    }
  });

  var cuts = picked.map(function (w, i) {
    var hook = cutHook_(ctx, w, i);
    return {
      no: i + 1,
      startSec: w.start,
      endSec: w.end,
      durationSec: w.end - w.start,
      timeRange: clock_(w.start) + ' ~ ' + clock_(w.end),
      youtubeJumpUrl: 'https://youtu.be/' + vid + '?t=' + w.start,
      suggestedTitle: cutTitle_(ctx, w, i),
      hookLine: hook.line,
      hookSource: hook.source,
      reason: cutReason_(ctx, w),
      excerpt: cutExcerpt_(ctx, w),
      score: Math.round(w.score * 100)
    };
  });

  var vmeta = {
    id: vid,
    title: sn.title || '',
    channelId: sn.channelId || '',
    channelTitle: sn.channelTitle || (channel && channel.title) || '',
    handle: (channel && channel.customUrl) || '',
    thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.high || sn.thumbnails.default) || {}).url || '',
    durationSec: dur,
    durationLabel: dur >= 3600 ? Math.floor(dur / 3600) + '시간 ' + Math.round((dur % 3600) / 60) + '분'
      : Math.round(dur / 60) + '분 ' + (dur % 60 ? (dur % 60) + '초' : ''),
    views: Number(st.viewCount || 0),
    likes: Number(st.likeCount || 0),
    comments: Number(st.commentCount || 0),
    publishedAt: sn.publishedAt || '',
    url: 'https://www.youtube.com/watch?v=' + vid
  };

  var payload = {
    video: vmeta,
    cuts: cuts,
    signals: {
      transcript: page.sentences.length > 0,
      transcriptSource: page.source || '',
      transcriptLang: page.lang || '',
      transcriptSentences: page.sentences.length,
      captionTracks: page.tracks,
      chapters: chapters.length,
      commentStamps: stamps.length,
      comments: comments.length,
      commentsTotal: commentsTotal,
      heatmap: page.heat.length,
      heatmapMax: Math.round(ctx.heatMax * 100)
    },
    notices: notices,
    version: VERSION,
    fetchedAt: new Date().toISOString()
  };
  return payload;
}

function repurposeCached_(raw) {
  var vid = parseVideoId_(raw);
  var key = 'rp5:' + vid;
  var hit = cacheGet_(key);
  if (hit) { hit.cached = true; return hit; }

  var payload = buildRepurpose_(raw);
  cacheSet_(key, payload);

  try {
    saveLog_({
      event: '리퍼포징', logId: 'RP-' + Date.now(),
      channelId: payload.video.channelId, channelTitle: payload.video.channelTitle,
      channelUrl: payload.video.url, subs: 0, score: payload.cuts.length, grade: '',
      outlier: 0, weekly: 0, engagement: 0, dataSource: 'proxy',
      ref: payload.video.id, page: '롱폼→쇼츠 3컷'
    });
  } catch (e) { /* 로그 실패가 결과를 막지 않는다 */ }
  return payload;
}
