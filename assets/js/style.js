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
      title: title,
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

    /* 리포트 차트용: 파형 에너지를 240칸으로 줄이고, 칸마다 무음 여부를 기록 */
    var BUCKETS = 240;
    var env = [], sil = [];
    var per = Math.max(1, Math.floor(nb / BUCKETS));
    for (i = 0; i < nb; i += per) {
      var mx = 0, sc = 0, cnt = 0;
      for (j = i; j < Math.min(nb, i + per); j++) {
        if (rms[j] > mx) mx = rms[j];
        if (rms[j] < thr) sc++;
        cnt++;
      }
      env.push(loud > 0 ? Math.min(1, mx / loud) : 0);
      sil.push(cnt ? sc / cnt > 0.6 : false);
    }

    return {
      duration: dur,
      cutPerMin: dur > 0 ? clean.length / (dur / 60) : 0,
      medianShot: medGap,
      silenceRatio: silenceRatio,
      brightness: brightness,
      loudness: loud,
      frames: nb,
      onsets: clean,
      env: env,
      sil: sil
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
      silenceRatio: a.silenceRatio,
      medianShot: a.medianShot,
      source: 'audio',
      audio: a
    };
    p.why = [
      '오디오 온셋 <b>분당 ' + Math.round(perMin) + '회</b> (평균 컷 간격 ' + round1(a.medianShot || 0) + '초)',
      '무음 비율 <b>' + Math.round(a.silenceRatio * 100) + '%</b> → 점프컷 기준 ' + p.jumpSilence + '초',
      '고역 성분 ' + Math.round(a.brightness * 100) + '% → BGM 에너지 판단에 반영'
    ];
    return p;
  }

  function bgmName(key) {
    if (root.SD_BGM && root.SD_BGM.byKey(key)) return root.SD_BGM.byKey(key).name;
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
      items: list.map(function (p, i) {
        return { no: i + 1, source: p.source, dur: p.durationSec || 0, cpm: p.estCutsPerMin || 0, tier: p.tier, title: p.title || '' };
      }),
      audio: audioOnes.length ? audioOnes[0].audio : null,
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
  /* 리포트 점수(0~100): 실제 계산값(분당 컷·줌·무음 기준·자막·BGM 에너지)을 눈금으로 옮긴 것 */
  function scores(p) {
    var cpm = p.estCutsPerMin || 0;
    var styleW = { outline: 35, box: 55, twoline: 70, highlighter: 88 }[p.subtitleStyle] || 50;
    var energy = cpm >= 22 ? 4.5 : cpm >= 13 ? 3.5 : 2.2;
    return {
      tempo: clamp(Math.round((cpm - 6) / 24 * 100), 5, 99),
      zoom: clamp(Math.round(((p.zoomLevel - 1) / 0.08) * 60 + ((4.5 - p.zoomEvery) / 3) * 40), 5, 99),
      cut: clamp(Math.round((0.5 - p.jumpSilence) / 0.28 * 100), 5, 99),
      sub: clamp(Math.round(styleW * (p.subtitleSize || 1)), 5, 99),
      bgm: clamp(Math.round(energy * 20), 5, 99),
      energy: energy
    };
  }
  function tempoWord(v) { return v >= 75 ? '매우 빠름' : v >= 55 ? '빠름' : v >= 35 ? '보통' : '여유'; }
  function confidence(p) {
    if (p.audioRefs) return { cls: 'hi', label: '신뢰도 높음', why: 'MP4 파형을 직접 측정' };
    if (p.refs >= 3) return { cls: 'mid', label: '신뢰도 보통', why: '링크 ' + p.refs + '개 교차 추정' };
    return { cls: 'lo', label: '신뢰도 참고용', why: '링크 ' + p.refs + '개 추정 · MP4를 넣으면 정확해집니다' };
  }

  function profileHtml(p) {
    var styleName = { outline: '깔끔 외곽선', box: '반투명 검정 박스', highlighter: '형광 강조 박스', twoline: '2줄 하이라이트' }[p.subtitleStyle] || p.subtitleStyle;
    var fontName = ((ECFG.fonts || {})[p.subtitleFont] || {}).label || p.subtitleFont;
    var sc = scores(p);
    var cf = confidence(p);
    var shot = p.estCutsPerMin > 0 ? 60 / p.estCutsPerMin : 0;
    var srcLabel = p.source === 'audio'
      ? 'MP4 오디오 파형 분석 ' + p.audioRefs + '건' + (p.refs > p.audioRefs ? ' + 링크 ' + (p.refs - p.audioRefs) + '건' : '')
      : '유튜브 링크 ' + p.refs + '건의 길이·제목·반응 기반 추정';
    var bar = function (label, v, note) {
      return '<div class="st-dna-row"><span>' + label + '</span><div class="st-dna-bar"><i style="width:' + v + '%"></i></div><b>' + v + '</b>' +
        (note ? '<em>' + note + '</em>' : '') + '</div>';
    };
    var bgmRecs = (p.bgmRecs || []).map(function (r, i) {
      return '<span class="st-bgm-chip' + (i === 0 ? ' top' : '') + '">' + (i === 0 ? '1순위 · ' : '') + esc(r.track.name) +
        ' <i>' + esc(root.SD_BGM ? root.SD_BGM.genreLabel(r.track.genre) : '') + ' · ' + r.track.bpm + ' BPM</i></span>';
    }).join('');
    var refsHtml = (p.items || []).map(function (it) {
      var w = clamp(Math.round(it.cpm / 32 * 100), 4, 100);
      return '<div class="st-ref"><span>레퍼런스 ' + it.no + (it.source === 'audio' ? ' <i class="st-tag-hi">MP4 측정</i>' : ' <i>링크 추정</i>') + '</span>' +
        '<div class="st-ref-bar"><i style="width:' + w + '%"></i></div>' +
        '<b>분당 ' + Math.round(it.cpm) + '컷</b><em>' + (it.dur ? round1(it.dur) + '초' : '길이 미확인') + '</em></div>';
    }).join('');

    return '' +
      '<div class="st-profile st-report">' +
        '<div class="st-report-head">' +
          '<div><span class="st-profile-no">스타일 프로파일 #' + p.no + '</span>' +
          '<h4>편집 리듬 분석 리포트</h4></div>' +
          '<span class="st-conf ' + cf.cls + '" title="' + esc(cf.why) + '">' + cf.label + '<i>' + esc(cf.why) + '</i></span>' +
        '</div>' +

        '<div class="st-kpis">' +
          '<div class="st-kpi"><span>편집 템포</span><b>' + sc.tempo + '<small>/100</small></b><em>' + tempoWord(sc.tempo) + '</em></div>' +
          '<div class="st-kpi"><span>분당 컷</span><b>' + Math.round(p.estCutsPerMin) + '<small>컷</small></b><em>평균 ' + round1(shot) + '초마다 전환</em></div>' +
          '<div class="st-kpi"><span>무음 컷 기준</span><b>' + p.jumpSilence.toFixed(2) + '<small>초</small></b><em>이보다 긴 침묵은 삭제</em></div>' +
          '<div class="st-kpi"><span>재생 배속</span><b>' + p.tempo.toFixed(2) + '<small>x</small></b><em>' + (p.durationSec ? '레퍼런스 평균 ' + Math.round(p.durationSec) + '초' : '') + '</em></div>' +
        '</div>' +

        (p.audio
          ? '<div class="st-chart"><div class="st-chart-head"><b>오디오 리듬 지도</b><span><i class="lg-on"></i>컷 후보(온셋) ' + (p.audio.onsets || []).length + '개 <i class="lg-sil"></i>무음 구간</span></div>' +
            '<canvas id="stChart" width="720" height="150" aria-label="오디오 에너지와 컷 위치 차트"></canvas>' +
            '<p class="st-chart-foot">' + round1(p.audio.duration) + '초 오디오를 20ms 단위 ' + (p.audio.frames || 0).toLocaleString('ko-KR') + '프레임으로 쪼개 에너지를 측정했습니다.</p></div>'
          : '<div class="st-chart"><div class="st-chart-head"><b>예상 컷 타이밍 (30초 기준)</b><span>평균 컷 간격 ' + round1(shot) + '초</span></div>' +
            '<canvas id="stChart" width="720" height="110" aria-label="예상 컷 타이밍"></canvas>' +
            '<p class="st-chart-foot">링크 분석은 실제 컷 위치가 아니라 평균 간격으로 그린 <b>예상도</b>입니다.</p></div>') +

        '<div class="st-two">' +
          '<div class="st-dna"><b class="st-sub">스타일 DNA</b>' +
            bar('컷 템포', sc.tempo) + bar('줌 강도', sc.zoom) + bar('무음 컷', sc.cut) + bar('자막 강도', sc.sub) + bar('BGM 에너지', sc.bgm) +
          '</div>' +
          '<div class="st-refs"><b class="st-sub">레퍼런스별 비교</b>' + refsHtml + '</div>' +
        '</div>' +

        '<div class="st-params">' +
          '<div class="st-param"><span>펀치 줌</span><b>' + p.zoomEvery.toFixed(1) + '초마다 ×' + p.zoomLevel.toFixed(2) + '</b></div>' +
          '<div class="st-param"><span>자막</span><b>' + esc(fontName) + ' · ' + esc(styleName) + '</b></div>' +
          '<div class="st-param"><span>BGM 볼륨</span><b>' + Math.round(p.bgmVolume * 100) + '%</b></div>' +
        '</div>' +
        (bgmRecs ? '<div class="st-bgm"><b class="st-sub">이 리듬에 맞는 BGM</b><div>' + bgmRecs + '</div></div>' : '') +
        (p.why.length ? '<ul class="st-why-list">' + p.why.map(function (w) { return '<li>' + w + '</li>'; }).join('') + '</ul>' : '') +
        '<p class="st-src">근거: ' + esc(srcLabel) + ' · 채널명·계정·원본 링크는 저장하지 않습니다</p>' +
        '<div class="st-apply">' +
          '<button type="button" class="btn btn-primary sm" data-st-apply="1">이 편집 스타일 내 영상에 적용</button>' +
          '<span class="st-applied hidden" id="stApplied">적용됨 — 아래 자막·BGM·점프컷·배속에 반영했습니다</span>' +
        '</div>' +
      '</div>';
  }

  function drawChart(p) {
    var cv = $('stChart');
    if (!cv || !cv.getContext) return;
    var c = cv.getContext('2d');
    var W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    var padB = 18, top = 10, ih = H - padB - top;
    if (p.audio && p.audio.env && p.audio.env.length) {
      var a = p.audio, n = a.env.length, bw = W / n;
      for (var i = 0; i < n; i++) {
        if (a.sil[i]) { c.fillStyle = 'rgba(148,163,184,0.18)'; c.fillRect(i * bw, top, Math.ceil(bw), ih); }
      }
      c.fillStyle = '#1E293B';
      for (i = 0; i < n; i++) {
        var h = Math.max(1, a.env[i] * ih * 0.92);
        c.fillStyle = a.sil[i] ? '#CBD5E1' : '#334155';
        c.fillRect(i * bw + 0.5, top + ih - h, Math.max(1, bw - 1), h);
      }
      c.fillStyle = '#FF2E5B';
      (a.onsets || []).forEach(function (t) {
        var x = t / Math.max(0.1, a.duration) * W;
        c.fillRect(x - 1, top - 6, 2, 10);
      });
      axis(c, W, H, a.duration);
    } else {
      var shot = p.estCutsPerMin > 0 ? 60 / p.estCutsPerMin : 3;
      var D = 30;
      c.fillStyle = '#F1F5F9';
      c.fillRect(0, top + 14, W, ih - 28);
      var k = 0;
      for (var t = 0; t < D; t += shot) {
        var x0 = t / D * W, x1 = Math.min(W, (t + shot) / D * W);
        c.fillStyle = k % 2 ? '#E2E8F0' : '#CBD5E1';
        c.fillRect(x0, top + 14, x1 - x0, ih - 28);
        c.fillStyle = '#FF2E5B';
        c.fillRect(x0 - 1, top + 6, 2, ih - 12);
        k++;
      }
      axis(c, W, H, D);
    }
  }
  function axis(c, W, H, D) {
    c.fillStyle = '#94A3B8';
    c.font = '600 11px Pretendard, sans-serif';
    c.textAlign = 'center';
    var step = D > 40 ? 10 : 5;
    for (var t = 0; t <= D + 0.01; t += step) {
      var x = Math.min(W - 12, Math.max(12, t / D * W));
      c.fillText(Math.round(t) + '초', x, H - 4);
    }
  }

  /* ---------------- 분석 진행 단계 (실제로 끝난 작업만 체크) ---------------- */
  var pipe = [];
  function pipeHtml() {
    return '<div class="st-pipe">' + pipe.map(function (s) {
      return '<div class="st-pstep ' + s.st + '"><i></i><div><b>' + esc(s.label) + '</b>' + (s.note ? '<span>' + s.note + '</span>' : '') + '</div></div>';
    }).join('') + '</div>';
  }
  function setStep(key, st, note) {
    pipe.forEach(function (s) { if (s.key === key) { s.st = st; if (note != null) s.note = note; } });
    renderMsg(pipeHtml());
  }
  function wait(ms) { return new Promise(function (r) { root.setTimeout(r, ms); }); }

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
    state.fileError = '';
    var nLinks = ids.ids.length;
    pipe = [];
    if (nLinks) {
      pipe.push({ key: 'meta', label: '링크 ' + nLinks + '개 영상 정보 읽기', note: '길이 · 제목 패턴', st: 'run' });
      pipe.push({ key: 'react', label: '댓글 반응 수집', note: '시청자 반응 강도', st: 'run' });
    }
    if (state.file) {
      pipe.push({ key: 'decode', label: 'MP4 오디오 디코딩', note: '브라우저 안에서만 처리', st: 'run' });
      pipe.push({ key: 'wave', label: '20ms 단위 파형 에너지 측정', note: '', st: 'wait' });
      pipe.push({ key: 'onset', label: '컷 후보(온셋)·무음 구간 검출', note: '', st: 'wait' });
    }
    pipe.push({ key: 'merge', label: '편집 리듬 → 스타일 프로파일 합성', note: '', st: 'wait' });
    pipe.push({ key: 'bgm', label: 'BGM ' + (root.SD_BGM ? root.SD_BGM.count() + '곡' : '') + ' 중 리듬에 맞는 곡 찾기', note: '', st: 'wait' });
    renderMsg(pipeHtml());

    var metaDone = 0, metaOk = 0, reactSum = 0, durSum = 0;
    var jobs = ids.ids.map(function (id) {
      return metaFor(id).then(function (m) {
        metaDone++;
        if (!m) { if (metaDone === nLinks) setStep('meta', metaOk ? 'done' : 'fail', metaOk + '/' + nLinks + '개 확인'); return null; }
        metaOk++;
        durSum += m.durationSec || 0;
        if (metaDone === nLinks) setStep('meta', 'done', metaOk + '/' + nLinks + '개 확인 · 평균 ' + round1(durSum / Math.max(1, metaOk)) + '초');
        return root.SD_API.comments(id).then(function (c) {
          m.commentsTotal = (c && c.total) || 0;
        }, function () { m.commentsTotal = 0; }).then(function () {
          reactSum += m.commentsTotal;
          return paramsFromMeta(m);
        });
      }, function () { metaDone++; return null; });
    });
    var linksDone = Promise.all(jobs).then(function (r) {
      if (nLinks) setStep('react', 'done', reactSum ? '댓글 ' + reactSum.toLocaleString('ko-KR') + '개 반응 반영' : '공개 댓글 없음 · 길이·제목으로 판단');
      return r;
    });

    var fileJob = Promise.resolve(null);
    if (state.file) {
      fileJob = decodeAudio(state.file).then(function (pcm) {
        setStep('decode', 'done', round1(pcm.duration) + '초 · ' + Math.round(pcm.rate / 1000) + 'kHz 모노');
        setStep('wave', 'run');
        return wait(250).then(function () {
          var a = analyzeAudio(pcm);
          state.fileMeta = a;
          setStep('wave', 'done', a.frames.toLocaleString('ko-KR') + '프레임 측정');
          setStep('onset', 'run');
          return wait(250).then(function () {
            setStep('onset', 'done', '컷 후보 ' + a.onsets.length + '개 · 무음 ' + Math.round(a.silenceRatio * 100) + '%');
            return paramsFromAudio(a);
          });
        });
      }).catch(function (e) {
        state.fileError = e.message || 'MP4 분석 실패';
        setStep('decode', 'fail', state.fileError);
        setStep('wave', 'fail', '');
        setStep('onset', 'fail', '');
        return null;
      });
    }

    Promise.all([linksDone, fileJob]).then(function (res) {
      var list = (res[0] || []).concat(res[1] ? [res[1]] : []);
      var ok = list.filter(Boolean);
      if (!ok.length) {
        setBusy(false);
        renderMsg(pipeHtml() + '<p class="st-err">레퍼런스를 분석하지 못했습니다. ' +
          (state.fileError ? esc(state.fileError) + ' ' : '') +
          '링크를 확인하거나 MP4 파일로 다시 시도해 주세요.</p>');
        return;
      }
      setStep('merge', 'run');
      return wait(300).then(function () {
        var merged = merge(ok);
        state.seq += 1;
        merged.no = state.seq;
        var sc = scores(merged);
        setStep('merge', 'done', '템포 지수 ' + sc.tempo + ' · 분당 ' + Math.round(merged.estCutsPerMin) + '컷');
        setStep('bgm', 'run');
        return wait(250).then(function () {
          if (root.SD_BGM) {
            var text = (merged.items || []).map(function (it) { return it.title; }).join(' ');
            merged.bgmRecs = root.SD_BGM.recommend({ text: text, energy: sc.energy }, 3);
            merged.bgmKey = merged.bgmRecs[0] ? merged.bgmRecs[0].track.key : merged.bgm;
          }
          setStep('bgm', 'done', merged.bgmRecs && merged.bgmRecs[0] ? '1순위 ‘' + merged.bgmRecs[0].track.name + '’' : '');
          state.profile = merged;
          setBusy(false);
          renderMsg('<details class="st-pipe-done"><summary>분석 과정 ' + pipe.length + '단계 완료 · 자세히</summary>' + pipeHtml() + '</details>' +
            profileHtml(merged) +
            (state.fileError ? '<p class="st-err">MP4 오디오는 읽지 못해 링크 추정만 사용했습니다. (' + esc(state.fileError) + ')</p>' : '') +
            (ok.length < nLinks + (state.file && !state.fileError ? 1 : 0) ? '<p class="st-src">일부 링크는 길이를 확인하지 못해 제외했습니다.</p>' : ''));
          drawChart(merged);
          var btn = box.querySelector('[data-st-apply]');
          if (btn) btn.addEventListener('click', function () { apply(); });
        });
      });
    }).catch(function (e) {
      setBusy(false);
      renderMsg('<p class="st-err">분석 중 문제가 생겼습니다: ' + esc((e && e.message) || e) + '</p>');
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
