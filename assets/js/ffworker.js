/* =====================================================================
   쇼츠닥터 v4 · ffmpeg.wasm 단일스레드 워커 (자체 구현)
   ---------------------------------------------------------------------
   GitHub Pages 처럼 COOP/COEP 헤더가 없는 환경에서는 SharedArrayBuffer 가
   없어서 @ffmpeg/ffmpeg 0.11·멀티스레드 코어를 쓸 수 없습니다.
   이 워커는 같은 출처(same-origin) 클래식 워커에서 @ffmpeg/core (단일스레드)
   UMD 빌드를 importScripts 로 불러오고, 메시지로만 제어합니다.
   → SharedArrayBuffer 0개, 서버비 0원, 정적 호스팅 그대로 동작.
   ===================================================================== */
/* eslint-disable no-undef */
var core = null;

function post(msg) { self.postMessage(msg); }

self.onmessage = async function (ev) {
  var m = ev.data || {};
  var id = m.id;
  try {
    if (m.type === 'load') {
      var t0 = Date.now();
      importScripts(m.coreURL);
      var cfg = {};
      if (m.wasmURL) {
        cfg.mainScriptUrlOrBlob = m.coreURL + '#' + btoa(JSON.stringify({
          wasmURL: m.wasmURL,
          workerURL: m.workerURL || ''
        }));
      }
      core = await self.createFFmpegCore(cfg);
      core.setLogger(function (l) { post({ type: 'log', data: l }); });
      core.setProgress(function (p) { post({ type: 'progress', data: p }); });
      configLoaded();
      post({ id: id, type: 'ok', data: { ms: Date.now() - t0 } });

    } else if (m.type === 'exec') {
      if (!core) throw new Error('ffmpeg core is not loaded');
      core.setTimeout(-1);
      var args = m.args || [];
      core.exec.apply(null, args);
      var ret = core.ret;
      core.reset();
      post({ id: id, type: 'ok', data: { ret: ret } });

    } else if (m.type === 'write') {
      if (!core) throw new Error('ffmpeg core is not loaded');
      core.FS.writeFile(m.path, m.data);
      post({ id: id, type: 'ok', data: true });

    } else if (m.type === 'mount') {
      /* 대용량 원본: 파일을 wasm 메모리로 복사하지 않고 WORKERFS 로 '빌려 읽기'.
         ffmpeg 가 필요한 바이트만 File 에서 직접 읽으므로 수 GB 원본도 열 수 있다. */
      if (!core) throw new Error('ffmpeg core is not loaded');
      var FS = core.FS;
      if (!FS.filesystems || !FS.filesystems.WORKERFS) throw new Error('WORKERFS_UNAVAILABLE');
      var mp = '/src';
      try { FS.unmount(mp); } catch (e) { /* 처음이면 무시 */ }
      try { FS.mkdir(mp); } catch (e) { /* 이미 있으면 무시 */ }
      FS.mount(FS.filesystems.WORKERFS, { files: [m.file] }, mp);
      post({ id: id, type: 'ok', data: mp + '/' + m.file.name });

    } else if (m.type === 'unmount') {
      if (core) { try { core.FS.unmount('/src'); } catch (e) { /* 없으면 무시 */ } }
      post({ id: id, type: 'ok', data: true });

    } else if (m.type === 'read') {
      if (!core) throw new Error('ffmpeg core is not loaded');
      var out = core.FS.readFile(m.path, m.encoding ? { encoding: m.encoding } : undefined);
      post({ id: id, type: 'ok', data: out });

    } else if (m.type === 'unlink') {
      if (core) { try { core.FS.unlink(m.path); } catch (e) { /* 없으면 무시 */ } }
      post({ id: id, type: 'ok', data: true });

    } else if (m.type === 'version') {
      var v = '';
      try { v = core.version ? core.version() : ''; } catch (e) { v = ''; }
      post({ id: id, type: 'ok', data: v });

    } else {
      throw new Error('unknown message type: ' + m.type);
    }
  } catch (err) {
    post({ id: id, type: 'error', data: String((err && err.stack) || err) });
  }
};

function configLoaded() {
  /* 코어가 wasm 을 로드하며 남기는 콘솔 경고를 조용히 정리 */
  if (core && core.setLogger) {
    core.setLogger(function (l) { post({ type: 'log', data: l }); });
  }
}
