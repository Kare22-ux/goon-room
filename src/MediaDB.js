const DB_NAME = 'roomsim-media';
const DB_VERSION = 1;
const STORE = 'files';

/**
 * Minimal IndexedDB wrapper for user media blobs. Every method degrades gracefully
 * (resolving to null/false) when storage is blocked or the quota is exceeded.
 */
export class MediaDB {
  constructor() {
    this._dbPromise = null;
    this.available = typeof indexedDB !== 'undefined';
  }

  _open() {
    if (!this.available) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    return this._dbPromise;
  }

  async _tx(mode, job) {
    const db = await this._open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result;
        const request = job(store);
        if (request) request.onsuccess = () => (result = request.result);
        tx.oncomplete = () => resolve(result ?? true);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async putFile(record) {
    const result = await this._tx('readwrite', (store) => store.put(record, record.id));
    return result !== null;
  }

  async getFile(id) {
    return (await this._tx('readonly', (store) => store.get(id))) || null;
  }

  async deleteFile(id) {
    await this._tx('readwrite', (store) => store.delete(id));
  }

  async clearAll() {
    await this._tx('readwrite', (store) => store.clear());
  }
}
