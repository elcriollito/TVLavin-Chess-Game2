import { decodeRecord, RECORD_BYTES } from './record-codec.js';

function normalizeKey(key) {
  if (typeof key === 'bigint') return key;
  if (typeof key === 'string' && /^(?:0x)?[0-9a-f]{1,16}$/i.test(key)) return BigInt(key.startsWith('0x') ? key : `0x${key}`);
  throw new TypeError('key must be a uint64 BigInt or hexadecimal string');
}

export class BlobBook {
  #blob;
  #pageBytes;
  #maxPages;
  #pages = new Map();
  #ordering = 'unknown';
  #metrics = { readOperations: 0, bytesRead: 0, maxSliceBytes: 0, cacheHits: 0 };

  constructor(blob, options = {}) {
    if (!blob || typeof blob.slice !== 'function' || !Number.isFinite(blob.size)) throw new TypeError('A File/Blob-like object is required');
    this.#blob = blob;
    const requested = options.pageBytes ?? 64 * 1024;
    this.#pageBytes = Math.max(RECORD_BYTES, Math.floor(requested / RECORD_BYTES) * RECORD_BYTES);
    this.#maxPages = Math.max(1, options.maxPages ?? 64);
  }

  get size() { return this.#blob.size; }
  get recordCount() { return Math.floor(this.#blob.size / RECORD_BYTES); }
  get trailingBytes() { return this.#blob.size % RECORD_BYTES; }
  get ordering() { return this.#ordering; }
  setOrdering(value) {
    if (!['unknown', 'sorted', 'unsorted'].includes(value)) throw new TypeError('invalid ordering state');
    this.#ordering = value;
  }
  metrics() { return Object.freeze({ ...this.#metrics, cachedPages: this.#pages.size, pageBytes: this.#pageBytes }); }
  clearCache() { this.#pages.clear(); }

  async #readPage(pageIndex) {
    if (this.#pages.has(pageIndex)) {
      const hit = this.#pages.get(pageIndex);
      this.#pages.delete(pageIndex);
      this.#pages.set(pageIndex, hit);
      this.#metrics.cacheHits += 1;
      return hit;
    }
    const start = pageIndex * this.#pageBytes;
    const end = Math.min(this.#blob.size, start + this.#pageBytes);
    const bytes = new Uint8Array(await this.#blob.slice(start, end).arrayBuffer());
    this.#metrics.readOperations += 1;
    this.#metrics.bytesRead += bytes.byteLength;
    this.#metrics.maxSliceBytes = Math.max(this.#metrics.maxSliceBytes, bytes.byteLength);
    this.#pages.set(pageIndex, bytes);
    while (this.#pages.size > this.#maxPages) this.#pages.delete(this.#pages.keys().next().value);
    return bytes;
  }

  async readRecord(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.recordCount) throw new RangeError('record index out of range');
    const byteOffset = index * RECORD_BYTES;
    const pageIndex = Math.floor(byteOffset / this.#pageBytes);
    const pageOffset = byteOffset - pageIndex * this.#pageBytes;
    const page = await this.#readPage(pageIndex);
    if (pageOffset + RECORD_BYTES <= page.byteLength) return decodeRecord(page, pageOffset, index);
    const bytes = new Uint8Array(await this.#blob.slice(byteOffset, byteOffset + RECORD_BYTES).arrayBuffer());
    this.#metrics.readOperations += 1;
    this.#metrics.bytesRead += bytes.byteLength;
    this.#metrics.maxSliceBytes = Math.max(this.#metrics.maxSliceBytes, bytes.byteLength);
    return decodeRecord(bytes, 0, index);
  }

  async lowerBound(keyLike) {
    const key = normalizeKey(keyLike);
    let low = 0;
    let high = this.recordCount;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      const record = await this.readRecord(mid);
      if (record.key < key) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  async upperBound(keyLike) {
    const key = normalizeKey(keyLike);
    let low = 0;
    let high = this.recordCount;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      const record = await this.readRecord(mid);
      if (record.key <= key) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  async queryKey(keyLike, options = {}) {
    if (this.#ordering === 'unsorted') {
      const error = new Error('Binary search is disabled for an unsorted book.');
      error.code = 'UNSORTED_BOOK';
      throw error;
    }
    const key = normalizeKey(keyLike);
    const first = await this.lowerBound(key);
    const after = await this.upperBound(key);
    const count = after - first;
    const maxEntries = options.maxEntries ?? 65_536;
    if (count > maxEntries) {
      const error = new Error(`Position has ${count} entries, exceeding the configured limit.`);
      error.code = 'POSITION_ENTRY_LIMIT';
      throw error;
    }
    const entries = [];
    for (let index = first; index < after; index += 1) entries.push(await this.readRecord(index));
    return Object.freeze({ key, keyHex: key.toString(16).padStart(16, '0'), firstIndex: first, afterIndex: after, entries: Object.freeze(entries) });
  }
}
