export class BookWorkerClient {
  #worker;
  #pending = new Map();
  #sequence = 0;
  #generation = 0;
  #progress = () => {};

  constructor() { this.#spawn(); }
  #spawn() {
    this.#worker = new Worker(new URL('./polyglot-worker.js', import.meta.url), { type: 'module', name: 'caissa-polyglot-reader' });
    this.#worker.onmessage = event => {
      const message = event.data;
      if (message.type === 'progress') return this.#progress(message.payload);
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      message.ok ? pending.resolve(message.payload) : pending.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    };
    this.#worker.onerror = event => this.#rejectAll(Object.assign(new Error(event.message || 'Worker error'), { code: 'WORKER_ERROR' }));
  }
  set onProgress(listener) { this.#progress = typeof listener === 'function' ? listener : () => {}; }
  request(type, payload = {}) {
    const id = ++this.#sequence;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, type, generation: this.#generation, payload });
    });
  }
  async open(file) { this.#generation += 1; this.cancel(); return this.request('open', { file }); }
  validate(options) { return this.request('validate', options); }
  query(fen) { return this.request('query', { fen }); }
  enumerateLines(fen, options = {}) { return this.request('enumerate-lines', { fen, ...options }); }
  cancelLineEnumeration() { this.#worker?.postMessage({ type: 'cancel-line-enumeration', generation: this.#generation }); }
  cancel() { this.#worker?.postMessage({ type: 'cancel', generation: this.#generation }); }
  reset() { this.#generation += 1; this.cancel(); return this.request('reset'); }
  destroy() { this.#rejectAll(Object.assign(new Error('Worker disposed'), { code: 'WORKER_DISPOSED' })); this.#worker.terminate(); }
  #rejectAll(error) { for (const pending of this.#pending.values()) pending.reject(error); this.#pending.clear(); }
}
