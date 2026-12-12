/* =====================================================================
   데이터 계층 — 3중 구조
     ① Apps Script 프록시 (config.API_BASE 또는 설정값)
     ② 브라우저 직접 YouTube Data API v3 (config/settings API 키)
     ③ 데모(샘플) 채널 3종
   어떤 경로에서도 '한국어 안내 + 복구 동작'을 보장한다.
   ===================================================================== */
(function (root) {
  'use strict';

  var LS = 'sd_settings_v1';
  var API_ROOT = 'https://www.googleapis.com/youtube/v3/';
  var SHORT_MAX = 185; /* 쇼츠 판별: 3분(180초) + 여유 */

  function cfg() { return root.SD_CONFIG || {}; }

  function settings() {
    var d = { apiKey: '', apiBase: '' };
    try {
      var raw = root.localStorage && root.localStorage.getItem(LS);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          d.apiKey = typeof o.apiKey === 'string' ? o.apiKey : '';
          d.apiBase = typeof o.apiBase === 'string' ? o.apiBase : '';
        }
      }
    } catch (e) { /* storage 차단 환경 무시 */ }
    return d;
  }
  function saveSettings(patch) {
    var s = settings();
    if (patch && typeof patch.apiKey === 'string') s.apiKey = patch.apiKey.trim();
    if (patch && typeof patch.apiBase === 'string') s.apiBase = patch.apiBase.trim();
    try { root.localStorage.setItem(LS, JSON.stringify(s)); } catch (e) {}
    return s;
  }
  function apiBase() { return settings().apiBase || String(cfg().API_BASE || '').trim(); }
  function apiKey() { return settings().apiKey || String(cfg().YT_API_KEY || '').trim(); }
  function forcedDemo() {
    try { return new URLSearchParams(root.location.search).get('demo') === '1'; } catch (e) { return false; }
  }
  function mode() {
    if (forcedDemo()) return 'demo';
    if (apiBase()) return 'proxy';
    if (apiKey()) return 'api';
    return 'demo';
  }
  function modeLabel(m) {
    return m === 'proxy' ? '실시간 (서버 프록시)' : m === 'api' ? '실시간 (YouTube API)' : '샘플 데이터';
  }

  /* ------------------------------ 오류 ------------------------------ */
  function ApiError(code, message, hint, retry) {
    this.name = 'ApiError';
    this.code = code;
    this.message = message;
    this.hint = hint || '';
    this.retry = retry !== false;
  }
  ApiError.prototype = Object.create(Error.prototype);

  function mapHttpError(status, body) {
    var reason = '', gmsg = '';
    try {
      var j = typeof body === 'string' ? JSON.parse(body) : body;
      if (j && j.error) {
        reason = (j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status || '';
        gmsg = j.error.message || '';
      }
    } catch (e) { reason = ''; }
    if (/API key not valid|invalid api key|api key expired|API 키/i.test(gmsg)) reason = reason + ' keyInvalid';
    if (/quota/i.test(gmsg)) reason = reason + ' quotaExceeded';

    if ((status === 400 || status === 403) && /keyInvalid|API_KEY_INVALID|keyExpired|API_KEY_EXPIRED|API_KEY_SERVICE_BLOCKED/i.test(reason)) {
      return new ApiError('KEY_INVALID', 'API 키가 올바르지 않습니다.',
        '설정에서 키를 다시 확인해 주세요. Google Cloud Console → 사용자 인증 정보에서 새 키를 복사할 수 있습니다.');
    }
    if (status === 403 && /quotaExceeded|dailyLimitExceeded/i.test(reason)) {
      return new ApiError('QUOTA', '오늘의 YouTube API 할당량을 모두 사용했습니다.',
        '무료 할당량은 매일 한국시간 오후 5시경(태평양 자정)에 초기화됩니다. 그때까지는 데모 채널로 화면을 확인할 수 있습니다.');
    }
    if (status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(reason)) {
      return new ApiError('NOT_ENABLED', 'YouTube Data API v3가 사용 설정되지 않은 프로젝트입니다.',
        'Google Cloud Console → API 라이브러리 → "YouTube Data API v3" → 사용 설정을 눌러 주세요.');
    }
    if (status === 403 && /ipRefererBlocked|forbidden|API_KEY_HTTP_REFERRER_BLOCKED|API_KEY_IP_ADDRESS_BLOCKED/i.test(reason)) {
      return new ApiError('KEY_RESTRICTED', '이 주소에서는 사용할 수 없는 API 키입니다.',
        '키 제한에 현재 사이트 주소가 포함되어 있는지 확인해 주세요. (HTTP 리퍼러 제한)');
    }
    if (status === 404) {
      return new ApiError('NOT_FOUND', '채널을 찾을 수 없습니다.', '주소가 정확한지, 채널이 삭제·비공개 상태는 아닌지 확인해 주세요.');
    }
    if (status === 429) {
      return new ApiError('RATE', '요청이 잠시 몰렸습니다.', '10초 뒤 다시 시도해 주세요.');
    }
    if (status >= 500) {
      return new ApiError('SERVER', '유튜브 서버가 응답하지 않습니다.', '잠시 후 다시 시도해 주세요.');
    }
    return new ApiError('HTTP_' + status, '진단 중 오류가 발생했습니다. (HTTP ' + status + ')',
      '잠시 후 다시 시도해 주세요. 계속되면 설정에서 연결 상태를 확인해 주세요.');
  }

  /* ------------------------------ HTTP ------------------------------ */
  function fetchJson(url, opts) {
    opts = opts || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, opts.timeout || 15000) : null;
    var p = (root.fetch ? root.fetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: ctrl ? ctrl.signal : undefined,
      mode: 'cors',
      cache: 'no-store'
    }) : Promise.reject(new Error('fetch unavailable')));

    return p.then(function (res) {
      return res.text().then(function (text) {
        if (timer) clearTimeout(timer);
        if (!res.ok) throw mapHttpError(res.status, text);
        try { return JSON.parse(text); }
        catch (e) { throw new ApiError('BAD_JSON', '서버 응답을 해석하지 못했습니다.', '잠시 후 다시 시도해 주세요.'); }
      });
    }, function (err) {
      if (timer) clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new ApiError('TIMEOUT', '응답이 너무 늦습니다.', '네트워크 상태를 확인하고 다시 시도해 주세요.');
      }
      throw new ApiError('NETWORK', '네트워크에 연결하지 못했습니다.',
        '인터넷 연결을 확인해 주세요. 브라우저 확장프로그램(광고 차단)이 요청을 막는 경우도 있습니다.');
    });
  }

  /* --------------------- YouTube 직접 호출 (②) --------------------- */
  function yt(path, params) {
    var key = apiKey();
    if (!key) throw new ApiError('NO_KEY', 'API 키가 없습니다.', '설정에서 키를 넣거나 데모 채널을 선택해 주세요.');
    var qs = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
    }).join('&');
    return fetchJson(API_ROOT + path + '?' + qs + '&key=' + encodeURIComponent(key), { timeout: 15000 });
  }

  function mapChannel(item) {
    var sn = item.snippet || {}, st = item.statistics || {}, cd = item.contentDetails || {};
    return {
      id: item.id,
      title: sn.title || '(제목 없음)',
      handle: sn.customUrl || '',
      customUrl: sn.customUrl || '',
      description: sn.description || '',
      thumbnail: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || '',
      country: sn.country || '',
      subs: st.hiddenSubscriberCount ? 0 : Number(st.subscriberCount || 0),
      totalViews: Number(st.viewCount || 0),
      videoCount: Number(st.videoCount || 0),
      publishedAt: sn.publishedAt || '',
      uploads: cd.relatedPlaylists && cd.relatedPlaylists.uploads || '',
      shorts: [],
      source: 'api'
    };
  }

  function resolveChannelApi(ref) {
    var p;
    if (ref.channelId) p = yt('channels', { part: 'snippet,statistics,contentDetails', id: ref.channelId });
    else if (ref.handle) p = yt('channels', { part: 'snippet,statistics,contentDetails', forHandle: '@' + ref.handle });
    else p = yt('channels', { part: 'snippet,statistics,contentDetails', forUsername: ref.username });

    return p.then(function (data) {
      var items = (data && data.items) || [];
      if (items.length) return mapChannel(items[0]);
      /* 핸들·사용자명 미일치 → 검색으로 한 번 더 시도 */
      var q = ref.handle || ref.username || ref.channelId;
      return yt('search', { part: 'snippet', type: 'channel', maxResults: 5, q: q }).then(function (s) {
        var it = ((s && s.items) || [])[0];
        if (!it) throw new ApiError('CHANNEL_NOT_FOUND', '채널을 찾지 못했습니다.',
          '주소를 확인해 주세요. 비공개·삭제된 채널이거나, 핸들이 최근에 바뀌었을 수 있습니다.');
        return yt('channels', { part: 'snippet,statistics,contentDetails', id: it.id.channelId || it.snippet.channelId })
          .then(function (d2) { return mapChannel((d2.items || [])[0] || {}); });
      });
    });
  }

  function videoMeta(ids, out) {
    if (!ids.length) return Promise.resolve(out);
    var chunk = ids.slice(0, 50);
    return yt('videos', { part: 'snippet,contentDetails,statistics', id: chunk.join(','), maxResults: 50 })
      .then(function (data) {
        ((data && data.items) || []).forEach(function (v) {
          var sec = root.SD ? root.SD.parseDuration(v.contentDetails && v.contentDetails.duration) : 0;
          var st = v.statistics || {}, sn = v.snippet || {};
          out.push({
            id: v.id,
            title: sn.title || '',
            publishedAt: sn.publishedAt || '',
            durationSec: sec,
            views: Number(st.viewCount || 0),
            likes: Number(st.likeCount || 0),
            comments: Number(st.commentCount || 0),
            thumb: (sn.thumbnails && (sn.thumbnails.medium || sn.thumbnails.default) || {}).url || '',
            isShort: sec > 0 && sec <= SHORT_MAX
          });
        });
        return videoMeta(ids.slice(50), out);
      });
  }

  function loadShortsApi(channel, max) {
    if (!channel.uploads) return Promise.resolve(channel);
    var playlistId = 'UU' + channel.id.slice(2);
    function page(token, acc) {
      var params = { part: 'contentDetails', playlistId: playlistId, maxResults: 50 };
      if (token) params.pageToken = token;
      return yt('playlistItems', params).then(function (data) {
        ((data && data.items) || []).forEach(function (it) {
          var vid = it.contentDetails && it.contentDetails.videoId;
          if (vid) acc.ids.push(vid);
        });
        var next = data && data.nextPageToken;
        if (next && acc.ids.length < (max || 100)) return page(next, acc);
        return acc.ids;
      });
    }
    return page('', { ids: [] }).then(function (ids) {
      if (!ids.length) return channel;
      return videoMeta(ids.slice(0, max || 100), []).then(function (vids) {
        var shorts = vids.filter(function (v) { return v.isShort; });
        /* 쇼츠 판별이 어려운 채널(전부 3분 초과)이면 최단 영상 상위 30개로 대체 진단 */
        if (shorts.length < 5) {
          shorts = vids.slice().sort(function (a, b) { return a.durationSec - b.durationSec; }).slice(0, 30);
        }
        shorts.sort(function (a, b) { return new Date(b.publishedAt) - new Date(a.publishedAt); });
        channel.shorts = shorts;
        return channel;
      });
    });
  }

  function resolveVideoApi(videoId) {
    return yt('videos', { part: 'snippet,contentDetails,statistics', id: videoId }).then(function (data) {
      var it = ((data && data.items) || [])[0];
      if (!it) throw new ApiError('VIDEO_NOT_FOUND', '영상를 찾지 못했습니다.',
        '삭제·비공개 영상이거나 주소가 잘못되었습니다. 채널 주소로 진단해 보세요.');
      return resolveChannelApi({ channelId: it.snippet.channelId });
    });
  }

  /* --------------------- Apps Script 프록시 (①) --------------------- */
  function proxyJson(qs, timeout) {
    var base = apiBase();
    if (!base) {
      return Promise.reject(new ApiError('NO_SERVER', '떡상 검색·댓글은 서버 연결이 필요합니다.',
        '설정에서 Apps Script 웹앱 주소를 넣어 주세요.'));
    }
    if (forcedDemo()) {
      return Promise.reject(new ApiError('DEMO_SEARCH', '샘플 모드에서는 실제 검색을 할 수 없습니다.',
        '설정에서 서버 주소를 확인하거나 ?demo=1 을 빼고 열어 주세요.'));
    }
    return fetchJson(base + qs, { timeout: timeout || 30000 }).then(function (data) {
      if (!data || data.ok !== true) {
        var e = (data && data.error) || {};
        throw new ApiError(e.code || 'PROXY', e.message || '서버가 결과를 보내지 않았습니다.',
          e.hint || '설정에서 서버 연결 상태를 확인해 주세요.');
      }
      return data;
    });
  }

  /* ---- v2: 키워드 떡상 검색 ---- */
  function search(q, days, order) {
    var query = String(q || '').replace(/\s+/g, ' ').trim();
    if (!query) return Promise.reject(new ApiError('BAD_INPUT', '검색어를 입력해 주세요.',
      '예) 남자 머리, 자취 요리, 다이어트', false));
    var qs = '?action=search&q=' + encodeURIComponent(query) +
      '&days=' + encodeURIComponent(days || 30) +
      '&order=' + encodeURIComponent(order || 'views');
    return proxyJson(qs, 40000).then(function (d) { return d.search; });
  }

  /* ---- v5: 채널 인사이트 (기존 channel 액션 재사용 — Apps Script 재배포 불필요) ---- */
  function channelInfo(channelId) {
    var id = String(channelId || '').trim();
    if (!id) return Promise.reject(new ApiError('BAD_INPUT', '채널 ID가 없습니다.', '', false));
    var q = /^UC[\w-]{22}$/.test(id) ? id : ('https://www.youtube.com/channel/' + id);
    return proxyJson('?action=channel&q=' + encodeURIComponent(q), 45000).then(function (d) {
      var ch = d.channel;
      if (!ch) throw new ApiError('PROXY', '채널 정보를 보내지 않았습니다.', '잠시 후 다시 시도해 주세요.');
      ch.source = 'proxy';
      ch.shorts = (ch.shorts || []).map(function (v) {
        return {
          id: v.id, title: v.title, publishedAt: v.publishedAt, durationSec: Number(v.durationSec || 0),
          views: Number(v.views || 0), likes: Number(v.likes || 0), comments: Number(v.comments || 0),
          thumb: v.thumb || ''
        };
      });
      return ch;
    });
  }

  /* ---- v2: 베스트 댓글 ---- */
  function comments(videoId) {
    if (!videoId) return Promise.reject(new ApiError('BAD_INPUT', '영상 ID가 없습니다.', '', false));
    return proxyJson('?action=comments&id=' + encodeURIComponent(videoId), 30000)
      .then(function (d) { return d.comments; });
  }

  /* ---- v3: 롱폼 → 쇼츠 3컷 ---- */
  function repurpose(url) {
    var v = String(url || '').trim();
    if (!v) {
      return Promise.reject(new ApiError('BAD_INPUT', '롱폼 영상 주소를 입력해 주세요.',
        '예) youtube.com/watch?v=… · youtu.be/…', false));
    }
    if (!apiBase()) {
      return Promise.reject(new ApiError('NO_SERVER', '롱폼→쇼츠 3컷은 서버 연결이 필요합니다.',
        '설정에서 Apps Script 웹앱 주소를 넣어 주세요.'));
    }
    return proxyJson('?action=repurpose&v=' + encodeURIComponent(v), 60000)
      .then(function (d) { return d.repurpose; });
  }

  /* ---- v3.5: 컷편집·자막 대행 신청 접수 ---- */
  function agency(payload) {
    var base = apiBase();
    if (!base) {
      return Promise.reject(new ApiError('NO_SERVER', '대행 신청은 서버 연결이 필요합니다.',
        '설정에서 Apps Script 웹앱 주소를 넣어 주세요.'));
    }
    var body = payload || {};
    body.type = 'agency';
    /* text/plain 으로 보내야 preflight(OPTIONS) 없이 Apps Script doPost 에 닿는다 */
    return fetchJson(base, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      timeout: 25000
    }).then(function (d) {
      if (!d || d.ok !== true || !d.agency) {
        var e = (d && d.error) || {};
        throw new ApiError(e.code || 'PROXY', e.message || '접수를 저장하지 못했습니다.',
          e.hint || '잠시 후 다시 시도해 주세요.');
      }
      return d.agency;
    });
  }

  /* ---- v3.5: 대행문의 목록 [관리자] ---- */
  function agencies(key, limit) {
    return proxyJson('?action=agencies&key=' + encodeURIComponent(key || '') +
      '&limit=' + encodeURIComponent(limit || 300), 30000).then(function (d) { return d.agencies || []; });
  }

  /* ---- v2: 발굴채널(공개 연락처) 관리자 조회 ---- */
  function discover(key, limit) {
    return proxyJson('?action=discover&key=' + encodeURIComponent(key || '') +
      '&limit=' + encodeURIComponent(limit || 300), 30000).then(function (d) { return d.discover || []; });
  }

  function resolveProxy(ref, raw) {
    var base = apiBase();
    if (!/^https?:\/\//i.test(base)) {
      throw new ApiError('BAD_BASE', '서버 주소 형식이 올바르지 않습니다.', '설정에서 https://script.google.com/... 주소를 확인해 주세요.');
    }
    var qs = '?action=channel&q=' + encodeURIComponent(raw);
    if (ref.videoId) qs = '?action=video&id=' + encodeURIComponent(ref.videoId);
    return fetchJson(base + qs, { timeout: 25000 }).then(function (data) {
      if (!data || data.ok !== true || !data.channel) {
        var err = (data && data.error) || {};
        throw new ApiError(err.code || 'PROXY', err.message || '서버가 진단 결과를 보내지 않았습니다.',
          err.hint || '설정에서 서버 연결 상태를 확인해 주세요.');
      }
      var ch = data.channel;
      ch.source = 'proxy';
      ch.shorts = (ch.shorts || []).map(function (v) {
        return {
          id: v.id, title: v.title, publishedAt: v.publishedAt, durationSec: Number(v.durationSec || 0),
          views: Number(v.views || 0), likes: Number(v.likes || 0), comments: Number(v.comments || 0),
          thumb: v.thumb || ''
        };
      });
      return ch;
    });
  }

  /* ------------------------------ 데모 (③) ------------------------------ */
  function resolveDemo(ref, raw) {
    var ch = null;
    if (ref.videoId) {
      var hit = root.SD_SAMPLES.findByVideoId(ref.videoId);
      if (hit) ch = hit.channel;
    } else {
      ch = root.SD_SAMPLES.findByQuery(ref.handle || ref.channelId || ref.username);
    }
    if (!ch) {
      var e = new ApiError('DEMO_MISS', '샘플 모드에는 3개 채널만 있습니다.',
        '아래 샘플 채널 중 하나를 눌러 보시거나, 설정에서 API 키를 넣으면 실제 채널을 바로 진단합니다.');
      e.samples = true;
      throw e;
    }
    var copy = JSON.parse(JSON.stringify(ch));
    copy.source = 'demo';
    return copy;
  }

  /* ------------------------------ 공개 API ------------------------------ */
  function diagnose(raw) {
    var parsed = root.SD.parseInput(raw);
    if (!parsed.ok) {
      return Promise.reject(new ApiError(parsed.reason.toUpperCase(), parsed.message,
        '예) youtube.com/@채널명 · youtube.com/shorts/영상ID · @핸들', false));
    }
    var m = mode();
    var work;
    try {
      if (m === 'demo') work = Promise.resolve(resolveDemo(parsed, raw));
      else if (m === 'proxy') work = resolveProxy(parsed, raw);
      else work = (parsed.kind === 'video' ? resolveVideoApi(parsed.videoId) : resolveChannelApi(parsed))
        .then(function (ch) { return loadShortsApi(ch, (cfg().MAX_SHORTS || 50) + 50); });
    } catch (e) {
      work = Promise.reject(e);
    }
    return work.then(function (channel) {
      channel.resolvedFrom = parsed;
      channel.mode = m;
      return channel;
    }).catch(function (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError('UNKNOWN', '진단을 완료하지 못했습니다.',
        (err && err.message ? '(' + err.message + ') ' : '') + '잠시 후 다시 시도해 주세요.');
    });
  }

  root.SD_API = {
    diagnose: diagnose, mode: mode, modeLabel: modeLabel,
    settings: settings, saveSettings: saveSettings, apiBase: apiBase, apiKey: apiKey,
    search: search, comments: comments, discover: discover, repurpose: repurpose,
    channelInfo: channelInfo,
    agency: agency, agencies: agencies,
    ApiError: ApiError, fetchJson: fetchJson, SHORT_MAX: SHORT_MAX
  };
})(typeof window !== 'undefined' ? window : globalThis);
