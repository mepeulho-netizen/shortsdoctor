/* =====================================================================
   쇼츠닥터 v5 · 레퍼런스 쇼츠 스타일 학습 (익명)
   ---------------------------------------------------------------------
   좋아하는 인기 쇼츠 링크 1~5개(+선택 MP4)로 편집 리듬을 뽑아
   '스타일 프로파일'로 만듭니다. 채널명·계정·원본 URL은 결과에 쓰지 않습니다.

   · 링크 분석  : YouTube IFrame API 로 길이·제목만 읽고 편집 리듬 프리셋에 매칭
                  (+ 기존 댓글 액션으로 반응 신호) → '추정'임을 UI에 명시
   · MP4 분석   : 브라우저에서 오디오 파형을 직접 계산해 온셋(컷) 밀도·
                  무음 비율·밝기를 뽑아 실제 컷 템포에 가깝게 산출
   ===================================================================== */
(function (root) {
  'use strict';

  var doc = root.document;
  var CFG = root.SD_CONFIG || {};
  var ECFG = CFG.EDIT || {};
  var BGM_TRACKS = ECFG.bgmTracks || [];

  var state = {
    urls: [],
    file: null,
    fileMeta: null,
    profile: null,
    seq: 0,
    busy: false
  };

  function $(id) { return doc.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }
  function mean(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; }

  /* ------------------------------------------------------------------ */
  /* 1. 링크 → 영상 메타데이터 (YouTube IFrame API)                     */
  /* ------------------------------------------------------------------ */
  var ytReady = null;
  function loadYT() {
    if (root.YT && root.YT.Player) return Promise.resolve(true);
    if (ytReady) return ytReady;
    ytReady = new Promise(function (resolve, reject) {
      var prev = root.onYouTubeIframeAPIReady;
      root.onYouTubeIframeAPIReady = function () {
        if (typeof prev === 'function') { try { prev(); } catch (e) {} }
        resolve(true);
      };
      var s = doc.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = function () { reject(new Error('YouTube 플레이어를 불러오지 못했습니다. 네트워크·광고차단을 확인해 주세요.')); };
      doc.head.appendChild(s);
      root.setTimeout(function () {
        if (root.YT && root.YT.Player) resolve(true);
      }, 9000);
    });
    return ytReady;
  }

  function host() {
    var h = $('stYtHost');
    if (!h) {
      h = doc.createElement('div');
      h.id = 'stYtHost';
      h.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
      doc.body.appendChild(h);
    }
    return h;
  }

  function metaFor(videoId) {
    return loadYT().then(function () {
      return new Promise(function (resolve) {
        var div = doc.createElement('div');
        div.id = 'styt_' + videoId + '_' + Date.now();
        host().appendChild(div);
        var done = false, player = null, tries = 0, timer = null;

        function finish(val) {
          if (done) return;
          done = true;
          if (timer) clearTimeout(timer);
          try { if (player && player.destroy) player.destroy(); } catch (e) {}
          try { div.remove(); } catch (e) {}
          resolve(val);
        }
        timer = root.setTimeout(function () { finish(null); }, 9000);

        function grab() {
          var d = 0, title = '';
          try { d = Number(player.getDuration()) || 0; } catch (e) {}
          try { title = ((player.getVideoData() || {}).title) || ''; } catch (e) {}
          if (d > 0) { finish({ id: videoId, durationSec: d, title: title }); return; }
          if (++tries <= 8) root.setTimeout(grab, 450);
          else finish(title ? { id: videoId, durationSec: 0, title: title } : null);
        }

        try {
          player = new root.YT.Player(div, {
            width: '2', height: '2', videoId: videoId,
            playerVars: {
              autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, rel: 0, mute: 1,
              origin: root.location.origin || undefined
            },
            events: {
              onReady: function (ev) {
                player = ev.target;
                try { ev.target.mute(); } catch (e) {}
                grab();
              },
              onError: function () { finish(null); }
            }
          });
        } catch (e) { finish(null); }
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 2. 링크만 있을 때: 메타 → 리듬 프리셋 매칭                          */
  /* ------------------------------------------------------------------ */
  function paramsFromMeta(m) {
    var d = Number(m.durationSec) || 0;
    var title = String(m.title || '');
    var emoji = (title.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF]/gu) || []).length;
    var tags = (title.match(/#/g) || []).length;
    var numbers = (title.match(/\d/g) || []).length;
    var question = /[?？]|까요|나요|뭐|왜|어떻게/.test(title);
    var comments = Number(m.commentsTotal) || 0;

    /* 빠른 템포 신호: 22초 이하 / 제목에 숫자·해시태그·이모지가 많음 / 질문형 */
    var fastScore = 0;
    if (d > 0 && d <= 22) fastScore += 2;
    else if (d > 0 && d <= 32) fastScore += 1;
    if (numbers >= 2) fastScore += 1;
    if (tags >= 2) fastScore += 1;
    if (emoji >= 1) fastScore += 1;
    if (question) fastScore += 1;

    var tier = fastScore >= 4 ? 2 : fastScore >= 2 ? 1 : 0;   /* 2 = 빠름, 1 = 보통, 0 = 여유 */
    var p = {
      tier: tier,
      tempo: tier === 2 ? 1.2 : tier === 1 ? 1.1 : 1.0,
      zoomEvery: tier === 2 ? 2.5 : tier === 1 ? 3.0 : 4.0,
      zoomLevel: tier === 2 ? 1.08 : tier === 1 ? 1.07 : 1.05,
      jumpSilence: tier === 2 ? 0.25 : tier === 1 ? 0.35 : 0.45,
      subtitleStyle: tier === 2 ? 'highlighter' : tier === 1 ? 'box' : 'outline',
      subtitleSize: tier === 2 ? 1.1 : 1.0,
      subtitleFont: tier === 2 ? 'black' : 'pretendard',
      bgm: tier === 2 ? 'tension' : tier === 1 ? 'acoustic' : 'lofi',
      bgmVolume: tier === 2 ? 0.22 : 0.25,
      estCutsPerMin: tier === 2 ? 26 : tier === 1 ? 18 : 12,
      durationSec: d,
      source: 'meta'
    };
    p.why = [];
    if (d > 0) p.why.push('레퍼런스 길이 <b>' + round1(d) + '초</b>');
    if (numbers >= 2) p.why.push('제목에 숫자 ' + numbers + '개(리스트형 후킹)');
    if (tags >= 2) p.why.push('해시태그 ' + tags + '개');
    if (emoji) p.why.push('이모지 ' + emoji + '개(감정 자극형)');
    if (question) p.why.push('질문형 제목(궁금증 유발)');
    if (comments >= 100) p.why.push('댓글 ' + comments.toLocaleString('ko-KR') + '개(반응 활발)');
    return p;
  }

  /* ------------------------------------------------------------------ */
  /* 3. MP4 → 오디오 파형 분석 (실제 컷 템포에 가장 가까움)              */
  /* ------------------------------------------------------------------ */
  function decodeAudio(file) {
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return Promise.reject(new Error('이 브라우저는 오디오 분석을 지원하지 않습니다.'));
    var ac;
    try { ac = new AC(); } catch (e) { return Promise.reject(e); }
    return file.arrayBuffer().then(function (buf) {
      return new Promise(function (resolve, reject) {
        var done = false;
        var ok = function (b) { if (!done) { done = true; resolve(b); } };
        var no = function () { if (!done) { done = true; reject(new Error('이 파일의 오디오를 읽지 못했습니다. MP3/M4A/WAV로 변환해 다시 시도해 주세요.')); } };
        try {
          var r = ac.decodeAudioData(buf, ok, no);
          if (r && r.then) r.then(ok, no);
        } catch (e) { no(); }
      });
    }).then(function (audio) {
      var ch = audio.getChannelData(0);
      /* 16kHz로 다운샘플 (에너지 분석에는 충분) */
      var step = Math.max(1, Math.round(audio.sampleRate / 16000));
      var n = Math.floor(ch.length / step);
      var mono = new Float32Array(n);
      for (var i = 0; i < n; i++) mono[i] = ch[i * step];
      return { data: mono, rate: audio.sampleRate / step, duration: audio.duration };
    });
  }

  function analyzeAudio(pcm) {
    var data = pcm.data, rate = pcm.rate || 16000, dur = pcm.duration;
    var BLK = Math.max(1, Math.round(rate * 0.02));      /* 20ms */
    var nb = Math.floor(data.length / BLK);
    var rms = new Float32Array(nb);
    var zcr = new Float32Array(nb);
    var i, j;
    for (i = 0; i < nb; i++) {
      var s = 0, z = 0, base = i * BLK, prev = 0;
      for (j = 0; j < BLK; j++) {
        var v = data[base + j] || 0;
        s += v * v;
        if (j && ((v >= 0) !== (prev >= 0))) z++;
        prev = v;
      }
      rms[i] = Math.sqrt(s / BLK);
      zcr[i] = z / BLK;
    }
    var sorted = Array.prototype.slice.call(rms).sort(function (a, b) { return a - b; });
    var q = function (pc) { return sorted[clamp(Math.floor(sorted.length * pc), 0, sorted.length - 1)] || 0; };
    var noise = q(0.08), loud = q(0.95);
    var thr = Math.max(0.004, Math.min(0.03, noise * 2.6 + 0.0015));

    /* 온셋(타격·컷 후보): 직전 8블록 평균보다 35% 이상 튀고, 임계값 이상 */
    var onsets = [];
    for (i = 8; i < nb; i++) {
      var win = 0;
      for (j = i - 8; j < i; j++) win += rms[j];
      win /= 8;
      if (rms[i] >= thr && rms[i] > win * 1.35 && rms[i] > loud * 0.18) onsets.push(i * 0.02);
    }
    /* 0.18초 이내 중복 제거 */
    var clean = [];
    onsets.forEach(function (t) {
      if (!clean.length || t - clean[clean.length - 1] >= 0.18) clean.push(t);
    });
    var gaps = [];
    for (i = 1; i < clean.length; i++) gaps.push(clean[i] - clean[i - 1]);
    gaps.sort(function (a, b) { return a - b; });
    var medGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;

    var silent = 0;
    for (i = 0; i < nb; i++) if (rms[i] < thr) silent++;
    var silenceRatio = nb ? silent / nb : 0;
    var brightness = mean(Array.prototype.slice.call(zcr));

    return {
      duration: dur,
      cutPerMin: dur > 0 ? clean.length / (dur / 60) : 0,
      medianShot: medGap,
      silenceRatio: silenceRatio,
      brightness: brightness,
      loudness: loud
    };
  }

  function paramsFromAudio(a) {
    var perMin = a.cutPerMin || 0;
    var tier = perMin >= 22 ? 2 : perMin >= 13 ? 1 : 0;
    var p = {
      tier: tier,
      tempo: tier === 2 ? 1.2 : tier === 1 ? 1.12 : 1.05,
      zoomEvery: clamp(a.medianShot || (tier === 2 ? 2.2 : 3.2), 1.8, 5),
      zoomLevel: tier === 2 ? 1.08 : 1.06,
      jumpSilence: clamp(a.silenceRatio > 0.35 ? 0.28 : a.silenceRatio > 0.2 ? 0.34 : 0.42, 0.22, 0.5),
      subtitleStyle: tier === 2 ? 'highlighter' : tier === 1 ? 'twoline' : 'outline',
      subtitleSize: tier === 2 ? 1.1 : 1.0,
      subtitleFont: tier === 2 ? 'black' : 'pretendard',
      bgm: a.brightness > 0.09 ? 'tension' : a.brightness > 0.05 ? 'news' : 'lofi',
      bgmVolume: tier === 2 ? 0.2 : 0.26,
      estCutsPerMin: perMin,
      durationSec: a.duration,
      source: 'audio'
    };
    p.why = [
      '오디오 온셋 <b>분당 ' + Math.round(perMin) + '회</b> (평균 컷 간격 ' + round1(a.medianShot || 0) + '초)',
      '무음 비율 <b>' + Math.round(a.silenceRatio * 100) + '%</b> → 점프컷 임계값 ' + p.jumpSilence + '초',
      '고역 성분 ' + Math.round(a.brightness * 100) + '% → BGM 무드 <b>' + bgmName(p.bgm) + '</b>'
    ];
    return p;
  }

  function bgmName(key) {
    var hit = BGM_TRACKS.filter(function (t) { return t.key === key; })[0];
    return hit ? hit.name : key;
  }

  /* ------------------------------------------------------------------ */
  /* 4. 여러 레퍼런스 합치기                                             */
  /* ------------------------------------------------------------------ */
  function merge(list) {
    if (!list.length) return null;
    var audioOnes = list.filter(function (p) { return p.source === 'audio'; });
    var use = audioOnes.length ? audioOnes : list;
    var out = {
      tempo: mean(use.map(function (p) { return p.tempo; })),
      zoomEvery: mean(use.map(function (p) { return p.zoomEvery; })),
      zoomLevel: mean(use.map(function (p) { return p.zoomLevel; })),
      jumpSilence: mean(use.map(function (p) { return p.jumpSilence; })),
      subtitleSize: mean(use.map(function (p) { return p.subtitleSize; })),
      bgmVolume: mean(use.map(function (p) { return p.bgmVolume; })),
      estCutsPerMin: mean(use.map(function (p) { return p.estCutsPerMin; })),
      subtitleStyle: mode(use.map(function (p) { return p.subtitleStyle; })),
      subtitleFont: mode(use.map(function (p) { return p.subtitleFont; })),
      bgm: mode(use.map(function (p) { return p.bgm; })),
      durationSec: mean(use.map(function (p) { return p.durationSec || 0; })),
      source: audioOnes.length ? 'audio' : 'meta',
      refs: list.length,
      audioRefs: audioOnes.length,
      why: []
    };
    out.tempo = Math.round(out.tempo * 100) / 100;
    out.zoomEvery = Math.round(out.zoomEvery * 10) / 10;
    out.zoomLevel = Math.round(out.zoomLevel * 1000) / 1000;
    out.jumpSilence = Math.round(out.jumpSilence * 100) / 100;
    out.subtitleSize = Math.round(out.subtitleSize * 100) / 100;
    out.bgmVolume = Math.round(out.bgmVolume * 100) / 100;
    list.forEach(function (p) { (p.why || []).forEach(function (w) { out.why.push(w); }); });
    out.why = out.why.slice(0, 6);
    return out;
  }
  function mode(arr) {
    var c = {}, best = arr[0], bn = 0;
    arr.forEach(function (v) { c[v] = (c[v] || 0) + 1; if (c[v] > bn) { bn = c[v]; best = v; } });
    return best;
  }

  /* ------------------------------------------------------------------ */
  /* 5. 렌더                                                            */
  /* ------------------------------------------------------------------ */
  function profileHtml(p) {
    var styleName = { outline: '깔끔 외곽선', box: '반투명 검정 박스', highlighter: '형광 강조 박스', twoline: '2줄 하이라이트' }[p.subtitleStyle] || p.subtitleStyle;
    var fontName = ((ECFG.fonts || {})[p.subtitleFont] || {}).label || p.subtitleFont;
    var srcLabel = p.source === 'audio'
      ? 'MP4 오디오 파형 분석 ' + p.audioRefs + '건' + (p.refs > p.audioRefs ? ' + 링크 ' + (p.refs - p.audioRefs) + '건' : '')
      : '유튜브 링크 ' + p.refs + '건의 길이·제목·반응 기반 추정';
    return '' +
      '<div class="st-profile">' +
        '<div class="st-profile-head">' +
          '<span class="st-profile-no">스타일 프로파일 #' + p.no + '</span>' +
          '<h4>이런 리듬으로 편집합니다</h4>' +
        '</div>' +
        '<div class="st-params">' +
          '<div class="st-param"><span>컷 전환 템포</span><b>분당 약 ' + Math.round(p.estCutsPerMin) + '컷</b></div>' +
          '<div class="st-param"><span>무음 점프컷 임계값</span><b>' + p.jumpSilence.toFixed(2) + '초</b></div>' +
          '<div class="st-param"><span>펀치 줌</span><b>' + p.zoomEvery.toFixed(1) + '초마다 ×' + p.zoomLevel.toFixed(2) + '</b></div>' +
          '<div class="st-param"><span>재생 배속</span><b>' + p.tempo.toFixed(2) + 'x</b></div>' +
          '<div class="st-param"><span>자막 스타일</span><b>' + esc(fontName) + ' · ' + esc(styleName) + '</b></div>' +
          '<div class="st-param"><span>BGM</span><b>' + esc(bgmName(p.bgm)) + ' · ' + Math.round(p.bgmVolume * 100) + '%</b></div>' +
        '</div>' +
        (p.why.length ? '<p class="st-why"><b>왜 이렇게 뽑았나</b> · ' + p.why.join(' · ') + '</p>' : '') +
        '<p class="st-src">근거: ' + esc(srcLabel) + ' · 채널명·계정·원본 링크는 저장하지 않습니다</p>' +
        '<div class="st-apply">' +
          '<button type="button" class="btn btn-primary sm" data-st-apply="1">이 편집 스타일 자동편집에 적용</button>' +
          '<span class="st-applied hidden" id="stApplied">적용됨 — 아래 자막·BGM·점프컷·배속을 확인하세요</span>' +
        '</div>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* 6. 실행                                                            */
  /* ------------------------------------------------------------------ */
  function parseIds(text) {
    var ids = [], bad = [];
    String(text || '').split(/[\s,]+/).forEach(function (tok) {
      tok = tok.trim();
      if (!tok) return;
      var sd = root.SD && root.SD.parseInput ? root.SD.parseInput(tok) : null;
      if (sd && sd.ok && sd.kind === 'video' && sd.videoId) {
        if (ids.indexOf(sd.videoId) < 0) ids.push(sd.videoId);
      } else {
        bad.push(tok);
      }
    });
    return { ids: ids.slice(0, 5), bad: bad };
  }

  function setBusy(on) {
    state.busy = !!on;
    var b = $('stAnalyze');
    if (b) { b.disabled = !!on; b.textContent = on ? '분석 중…' : '스타일 분석하기'; }
  }

  function renderMsg(html) {
    var box = $('stResult');
    if (box) box.innerHTML = html;
  }

  function analyze() {
    if (state.busy) return;
    var box = $('stResult');
    var ids = parseIds($('stUrls') ? $('stUrls').value : '');
    if (!ids.ids.length && !state.file) {
      renderMsg('<p class="st-err">쇼츠 링크를 1개 이상 넣거나 레퍼런스 MP4를 올려 주세요.' +
        (ids.bad.length ? ' (인식하지 못한 입력: ' + esc(ids.bad[0].slice(0, 40)) + ')' : '') + '</p>');
      return;
    }
    setBusy(true);
    renderMsg('<div class="st-loading-row"><span class="spinner sm"></span> 레퍼런스 ' +
      (ids.ids.length + (state.file ? 1 : 0)) + '건을 분석하고 있습니다… (길이·제목·오디오 리듬)</div>');

    var jobs = ids.ids.map(function (id) {
      return metaFor(id).then(function (m) {
        if (!m) return null;
        return root.SD_API.comments(id).then(function (c) {
          m.commentsTotal = (c && c.total) || 0;
        }, function () { m.commentsTotal = 0; }).then(function () {
          return paramsFromMeta(m);
        });
      }, function () { return null; });
    });

    if (state.file) {
      jobs.push(decodeAudio(state.file).then(function (pcm) {
        var a = analyzeAudio(pcm);
        state.fileMeta = a;
        return paramsFromAudio(a);
      }).catch(function (e) {
        state.fileError = e.message || 'MP4 분석 실패';
        return null;
      }));
    }

    Promise.all(jobs).then(function (list) {
      setBusy(false);
      var ok = list.filter(Boolean);
      if (!ok.length) {
        renderMsg('<p class="st-err">레퍼런스를 분석하지 못했습니다. ' +
          (state.fileError ? esc(state.fileError) + ' ' : '') +
          '링크를 확인하거나 MP4 파일로 다시 시도해 주세요.</p>');
        return;
      }
      var merged = merge(ok);
      state.seq += 1;
      merged.no = state.seq;
      state.profile = merged;
      renderMsg(profileHtml(merged) +
        (state.fileError ? '<p class="st-err">MP4 오디오는 읽지 못해 링크 추정만 사용했습니다. (' + esc(state.fileError) + ')</p>' : '') +
        (ok.length < ids.ids.length ? '<p class="st-src">' + (ids.ids.length - ok.length) + '개 링크는 길이를 확인하지 못해 제외했습니다.</p>' : ''));
      var btn = box.querySelector('[data-st-apply]');
      if (btn) btn.addEventListener('click', function () { apply(); });
    });
  }

  function apply() {
    var p = state.profile;
    if (!p) return;
    if (root.SD_EDITOR && root.SD_EDITOR.setStyleProfile) root.SD_EDITOR.setStyleProfile(p);
    var done = $('stApplied');
    if (done) done.classList.remove('hidden');
    if (root.SD_UI && root.SD_UI.toast) root.SD_UI.toast('스타일 프로파일 #' + p.no + '을 편집 설정에 적용했습니다.', 'ok');
  }

  function clear() {
    if ($('stUrls')) $('stUrls').value = '';
    state.file = null;
    state.fileError = '';
    state.profile = null;
    if ($('stFile')) $('stFile').value = '';
    if ($('stFileMeta')) $('stFileMeta').innerHTML = 'MP4를 올리면 오디오 에너지로 <b>실제 컷 템포</b>를 계산합니다 (가장 정확)';
    renderMsg('');
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    var btn = $('stAnalyze');
    if (btn) btn.addEventListener('click', analyze);
    var clr = $('stClear');
    if (clr) clr.addEventListener('click', clear);
    var pick = $('stFilePick');
    var input = $('stFile');
    if (pick && input) {
      pick.addEventListener('click', function () { input.click(); });
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        if (!f) return;
        state.file = f;
        if ($('stFileMeta')) $('stFileMeta').innerHTML = '<b>' + esc(f.name) + '</b> · ' +
          (f.size / 1048576).toFixed(1) + 'MB · 분석 시 오디오 리듬을 계산합니다';
      });
    }
  }

  root.SD_STYLE = {
    bind: bind, analyze: analyze, apply: apply, clear: clear,
    state: state,
    _paramsFromMeta: paramsFromMeta,
    _paramsFromAudio: paramsFromAudio,
    _analyzeAudio: analyzeAudio,
    _merge: merge
  };
})(typeof window !== 'undefined' ? window : globalThis);
