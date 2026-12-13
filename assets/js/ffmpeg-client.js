/* =====================================================================
   쇼츠닥터 v4 · ffmpeg.wasm 클라이언트 (SharedArrayBuffer 없이 동작)
   ---------------------------------------------------------------------
   - 같은 출처 워커(assets/js/ffworker.js) + @ffmpeg/core 0.12 단일스레드 빌드
   - CDN 여러 곳을 순서대로 시도 (unpkg → jsdelivr)
   - 진행률(%) · 로그 · 오류를 그대로 콜백으로 전달
   ===================================================================== */
(function (root) {
  'use strict';

  var CDN_LIST = [
    {
      name: 'unpkg',
      lib: 'https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/umd/ffmpeg.js',
      core: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js',
      wasm: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm',
      cworker: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.worker.js'
    },
    {
      name: 'jsdelivr',
      lib: 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd/ffmpeg.js',
      core: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js',
      wasm: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm',
      cworker: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.worker.js'
    }
  ];

  function Client(workerURL) {
    this.workerURL = workerURL;
    this.worker = null;
    this.seq = 0;
    this.pending = {};
    this.onProgress = null;
    this.onLog = null;
    this.loaded = false;
    this.cdn = null;
  }

  Client.prototype._boot = function () {
    var self = this;
    this.worker = new Worker(this.workerURL);
    this.worker.onmessage = function (ev) {
      var m = ev.data || {};
      if (m.type === 'log') { if (self.onLog) self.onLog(m.data); return; }
      if (m.type === 'progress') { if (self.onProgress) self.onProgress(m.data); return; }
      var p = self.pending[m.id];
      if (!p) return;
      delete self.pending[m.id];
      if (m.type === 'error') p.reject(new Error(m.data));
      else p.resolve(m.data);
    };
    this.worker.onerror = function (e) {
      var msg = (e && e.message) || 'worker error';
      Object.keys(self.pending).forEach(function (k) {
        self.pending[k].reject(new Error(msg));
        delete self.pending[k];
      });
      if (self.onLog) self.onLog('worker: ' + msg);
    };
  };

  Client.prototype._send = function (msg, transfer) {
    var self = this;
    if (!this.worker) this._boot();
    var id = ++this.seq;
    msg.id = id;
    return new Promise(function (resolve, reject) {
      self.pending[id] = { resolve: resolve, reject: reject };
      try {
        self.worker.postMessage(msg, transfer || []);
      } catch (e) {
        delete self.pending[id];
        reject(e);
      }
    });
  };

  /**
   * 코어 로드. CDN 후보를 순서대로 시도하고, 모두 실패하면 마지막 오류를 던진다.
   * @param {function} onStage  단계 설명 콜백 (문자열)
   */
  Client.prototype.load = async function (onStage) {
    if (this.loaded) return true;
    var lastErr = null;
    for (var i = 0; i < CDN_LIST.length; i++) {
      var c = CDN_LIST[i];
      try {
        if (onStage) onStage(c.name + ' CDN에서 변환 엔진을 내려받는 중…');
        await this._send({
          type: 'load',
          coreURL: c.core,
          wasmURL: c.wasm,
          workerURL: c.cworker
        });
        this.loaded = true;
        this.cdn = c.name;
        return true;
      } catch (e) {
        lastErr = e;
        if (onStage) onStage(c.name + ' CDN 실패 → 다음 CDN 시도');
        // 워커가 깨졌으면 새로 만든다
        this.terminateWorker();
      }
    }
    throw new Error('FFMPEG_LOAD_FAILED: ' + ((lastErr && lastErr.message) || 'unknown'));
  };

  Client.prototype.writeFile = function (path, data) {
    var buf = data instanceof Uint8Array ? data : new Uint8Array(data);
    return this._send({ type: 'write', path: path, data: buf }, [buf.buffer]);
  };

  /** File/Blob 을 복사 없이 워커 파일시스템에 연결하고, ffmpeg 에서 쓸 경로를 돌려준다. */
  Client.prototype.mountFile = function (file) {
    return this._send({ type: 'mount', file: file });
  };

  Client.prototype.unmountFile = function () {
    return this._send({ type: 'unmount' });
  };

  Client.prototype.readFile = function (path) {
    return this._send({ type: 'read', path: path });
  };

  Client.prototype.unlink = function (path) {
    return this._send({ type: 'unlink', path: path });
  };

  Client.prototype.exec = async function (args) {
    var r = await this._send({ type: 'exec', args: args });
    if (r && r.ret !== 0) throw new Error('FFMPEG_EXIT_' + r.ret);
    return r;
  };

  Client.prototype.terminateWorker = function () {
    if (this.worker) { try { this.worker.terminate(); } catch (e) {} }
    this.worker = null;
    this.loaded = false;
    Object.keys(this.pending).forEach(function (k) {
      this.pending[k].reject(new Error('worker terminated'));
    }, this);
    this.pending = {};
  };

  root.SD_FF = {
    Client: Client,
    CDN_LIST: CDN_LIST
  };
})(typeof window !== 'undefined' ? window : globalThis);
