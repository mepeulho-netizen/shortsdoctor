/* =====================================================================
   쇼츠닥터 · 나레이션 목소리 (설치·요금·서버 없음)
   ---------------------------------------------------------------------
   Supertonic 음성 모델을 이 브라우저에서 직접 돌린다. 대본은 어디에도 보내지 않는다.
   모델은 처음 한 번만 받고(브라우저 저장소에 보관) 다음부터는 바로 쓴다.
   모델: Supertone Supertonic (OpenRAIL-M, 사용 제한 조항 포함) · 실행: onnxruntime-web (MIT)
   ===================================================================== */
(function (root) {
  'use strict';
  var ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  var SRC = ['https://huggingface.co/Supertone/supertonic-3/resolve/main/', 'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46/'];
  var STORE = 'sd-voice-3', LICENSE = 'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE';
  var FILES = [['onnx/duration_predictor.onnx', 3700147], ['onnx/text_encoder.onnx', 36416150], ['onnx/vector_estimator.onnx', 256534781], ['onnx/vocoder.onnx', 101424195]];
  var TOTAL = FILES.reduce(function (a, f) { return a + f[1]; }, 0), RATE = 44100, CHUNK = 512 * 6, DIM = 24 * 6;
  var ready = null, noGpu = false, ort = null, S = {}, index = null, styles = {}, stop = false;

  function halt() { if (stop) throw new Error('취소했습니다.'); }
  async function box() { try { return await root.caches.open(STORE); } catch (e) { return null; } }
  /* 파일 하나 받기: 저장해 둔 것 → 원본 → 예비 주소 */
  async function grab(path, size, on) {
    var c = await box(), key = SRC[0] + path, hit = c && await c.match(key);
    if (hit) { var old = await hit.arrayBuffer(); if (!size || old.byteLength === size) { if (on) on(old.byteLength); return old; } await c.delete(key); }
    for (var i = 0; i < SRC.length; i++) {
      try {
        var r = await fetch(SRC[i] + path); if (!r.ok) throw new Error('HTTP ' + r.status);
        var rd = r.body.getReader(), parts = [], n = 0, q;
        while (!(q = await rd.read()).done) { if (stop) { rd.cancel(); halt(); } parts.push(q.value); n += q.value.length; if (on) on(n); }
        if (size && n !== size) throw new Error('크기가 다름');
        var b = await new Blob(parts).arrayBuffer(); parts = null;
        if (c) try { await c.put(key, new Response(b.slice(0))); } catch (e) {}      // 저장 공간이 모자라면 이번에만 쓴다
        return b;
      } catch (e) { halt(); if (i === SRC.length - 1) throw new Error('목소리 부품을 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    }
  }
  function json(b) { return JSON.parse(new TextDecoder().decode(b)); }

  async function open(on) {
    var gpu = false; try { gpu = !noGpu && !!(root.navigator.gpu && await root.navigator.gpu.requestAdapter()); } catch (e) {}
    ort = await import(ORT + (gpu ? 'ort.webgpu.bundle.min.mjs' : 'ort.wasm.bundle.min.mjs')).catch(function () { throw new Error('목소리 부품을 내려받지 못했습니다. 인터넷 연결을 확인해 주세요.'); });
    ort.env.wasm.wasmPaths = ORT; ort.env.logLevel = 'error'; if (!gpu) ort.env.wasm.proxy = true;
    index = json(await grab('onnx/unicode_indexer.json'));
    var done = 0, names = ['dp', 'te', 've', 'vo'];
    for (var i = 0; i < FILES.length; i++) {
      var f = FILES[i], buf = await grab(f[0], f[1], function (n) { on((done + n) / TOTAL * 0.95, '목소리 준비 중… ' + Math.round((done + n) / 1048576) + '/' + Math.round(TOTAL / 1048576) + 'MB (처음 한 번만)'); }); halt();
      done += f[1]; S[names[i]] = await ort.InferenceSession.create(buf, { executionProviders: gpu && i > 1 ? ['webgpu', 'wasm'] : ['wasm'], graphOptimizationLevel: 'all' });
    }
    api.engine = gpu ? 'webgpu' : 'wasm';
  }
  function load(on) { stop = false; return ready || (ready = open(on || function () {}).catch(function (e) { ready = null; S = {}; throw e; })); }
  async function style(id) {
    if (styles[id]) return styles[id];
    var j = json(await grab('voice_styles/' + id + '.json'));
    function t(o) { return new ort.Tensor('float32', Float32Array.from(o.data.flat(Infinity)), o.dims); }
    return (styles[id] = { ttl: t(j.style_ttl), dp: t(j.style_dp) });
  }

  /* 글 다듬기: 모델이 읽을 수 있는 글자로 */
  function clean(s) {
    s = String(s).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/[–‑—~]/g, '-').replace(/[“”]/g, '"').replace(/[‘’´`]/g, "'").replace(/[_\[\]|\/#→←♥☆♡©\\]/g, ' ')
      .replace(/(\d)\s*%/g, '$1 퍼센트').replace(/\s+([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim().normalize('NFKD');
    if (!/[.!?;:,'")\]…]$/.test(s)) s += '.';
    return '<ko>' + s + '</ko>';
  }
  function noise(n, seed) { var a = new Float32Array(n), x = seed || 7; function r() { x |= 0; x = x + 0x6D2B79F5 | 0; var t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; } for (var i = 0; i < n; i++) a[i] = Math.sqrt(-2 * Math.log(Math.max(1e-4, r()))) * Math.cos(6.283185307 * r()); return a; }
  /* 별도 일꾼으로 넘긴 값은 비워지므로 매번 새로 복사해서 준다 */
  function run(k, o) { var f = {}; Object.keys(o).forEach(function (n) { f[n] = new ort.Tensor(o[n].type, o[n].data.slice(), o[n].dims); }); return S[k].run(f); }
  /* 그래픽 장치에서 실패하면 느리지만 확실한 방식으로 한 번 더 */
  async function say(text, o) {
    try { return await speak(text, o); } catch (e) {
      if (stop || api.engine !== 'webgpu') throw e; if (root.console) console.warn('[voice] 다시', e);
      noGpu = true; ready = null; S = {}; styles = {}; await load(); return speak(text, o);
    }
  }
  /* 한 문장 → Float32Array (44.1kHz, 앞뒤 무음 제거) */
  async function speak(text, o) {
    halt(); var t = clean(text), n = t.length, ids = new BigInt64Array(n), k, F = function (d, s) { return new ort.Tensor('float32', d, s); };
    for (k = 0; k < n; k++) { var v = index[t.charCodeAt(k)]; ids[k] = BigInt(v == null ? -1 : v); }
    var st = await style(o.voice), id = new ort.Tensor('int64', ids, [1, n]), tm = F(new Float32Array(n).fill(1), [1, 1, n]);
    var dur = (await run('dp', { text_ids: id, style_dp: st.dp, text_mask: tm })).duration.data[0] / (o.speed || 1.05);
    var emb = (await run('te', { text_ids: id, style_ttl: st.ttl, text_mask: tm })).text_emb;
    var L = Math.max(1, Math.ceil(Math.floor(dur * RATE) / CHUNK)), x = noise(DIM * L, o.seed), lm = F(new Float32Array(L).fill(1), [1, 1, L]), steps = o.steps || 8;
    for (k = 0; k < steps; k++) { halt(); x = Float32Array.from((await run('ve', { noisy_latent: F(x, [1, DIM, L]), text_emb: emb, style_ttl: st.ttl, latent_mask: lm, text_mask: tm, current_step: F(new Float32Array([k]), [1]), total_step: F(new Float32Array([steps]), [1]) })).denoised_latent.data); }
    var w = (await run('vo', { latent: F(x, [1, DIM, L]) })).wav_tts.data; w = w.subarray(0, Math.min(w.length, Math.floor(dur * RATE)));
    return trim(Float32Array.from(w), RATE);
  }
  function trim(a, sr) {
    var h = Math.round(sr * 0.01), n = Math.floor(a.length / h), e = [], pk = 0, i, k; for (i = 0; i < n; i++) { var s = 0; for (k = i * h; k < i * h + h; k++) s += a[k] * a[k]; e.push(Math.sqrt(s / h)); pk = Math.max(pk, e[i]); }
    var th = pk * 0.03, p = 0, q = n - 1; while (p < q && e[p] < th) p++; while (q > p && e[q] < th) q--;
    a = a.slice(Math.max(0, (p - 2) * h), Math.min(a.length, (q + 5) * h)); var f = Math.min(a.length >> 1, h); for (i = 0; i < f; i++) { a[i] *= i / f; a[a.length - 1 - i] *= i / f; } return a;
  }
  async function has() { var c = await box(); return !!(c && await c.match(SRC[0] + FILES[2][0])); }

  var api = root.SD_VOICE = { RATE: RATE, MB: Math.round(TOTAL / 1048576), LICENSE: LICENSE, LIST: [['M1', '남자 · 밝게'], ['M4', '남자 · 또렷하게'], ['M3', '남자 · 단단하게'], ['M2', '남자 · 낮게'], ['F2', '여자 · 밝게'], ['F4', '여자 · 또렷하게'], ['F1', '여자 · 차분하게'], ['F3', '여자 · 낮게']], load: load, say: say, trim: trim, has: has, cancel: function () { stop = true; }, begin: function () { stop = false; } };
})(window);
