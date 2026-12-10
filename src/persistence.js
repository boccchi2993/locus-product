// ============================================================
//  LOCUS BROWSER-LOCAL PERSISTENCE
//
//  IndexedDB is the canonical metadata/history store. OPFS is the durable
//  byte store for the local machine (/home/locus and /mnt/plugins).
//  Product storage implementation: database, migrations, records and the
//  data format live here; the replay-checkpoint SEMANTICS (the two
//  validators) are Harness-owned and imported through the product
//  harness API below — never a second copy of the algorithm.
// ============================================================

// M3c: the replay validators come from the Harness public entry (they
// were one-way delegates over the deleted __LOCUS_HARNESS_REPLAY_VALIDATION__
// global table before the switch). `createCredentialIdentity` replaces the
// typeof-guarded read of the classic lexical chain — the delegate-less,
// single-implementation form of the same call.
import {
  validateReplayPrefix as harnessValidateReplayPrefix,
  validateNormalizedPrefix as harnessValidateNormalizedPrefix,
  createCredentialIdentity,
} from './product/harness-api.js';

export const PERSISTENCE_SCHEMA_VERSION = 4;
export const PERSISTENCE_DB_NAME = 'locus';

// One canonical home layout.  The VFS consumes the same value when it
// creates its memory provider, while OPFS consumes it after mount/clear/reset.
export const LOCUS_HOME_SKELETON = [
  '.skills',
  '.config/locus/mcp',
  '.cache/locus',
  // C4 §2.4: one JSON import report per import attempt, readable by the
  // model over bash (the newest 20 are kept).
  'capability-imports',
];

export const PERSISTENCE_STORES = [
  'conversations', 'presentationEvents', 'providerSessions',
  'providerFrames', 'normalizedMessages', 'settings', 'secrets',
  'workspaceHandles', 'meta', 'attachments', 'capabilities',
  'capabilityPackages',
];

function persistenceUuid(prefix) {
  var c = typeof crypto !== 'undefined' && crypto.randomUUID;
  return (c ? crypto.randomUUID() : prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
}

export function persistenceClone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  // The supported browser path has structuredClone.  This fallback is only
  // for older test/runtime hosts; keep the same supported semantic types
  // instead of silently converting them to JSON.
  return persistenceCloneFallback(value, new Map());
}

function persistenceCloneFallback(value, seen) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function') throw persistenceSerializationError('functions are not persistable');
    return value;
  }
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) {
    var array = []; seen.set(value, array);
    for (var ai = 0; ai < value.length; ai++) array[ai] = persistenceCloneFallback(value[ai], seen);
    return array;
  }
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView) return new DataView(persistenceCloneFallback(value.buffer, seen), value.byteOffset, value.byteLength);
    return new value.constructor(value);
  }
  if (value instanceof Map) {
    var map = new Map(); seen.set(value, map);
    value.forEach(function (v, k) { map.set(persistenceCloneFallback(k, seen), persistenceCloneFallback(v, seen)); });
    return map;
  }
  if (value instanceof Set) {
    var set = new Set(); seen.set(value, set);
    value.forEach(function (v) { set.add(persistenceCloneFallback(v, seen)); });
    return set;
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value.slice(0, value.size, value.type);
  if (typeof value === 'function' || value.nodeType || value === globalThis) {
    throw persistenceSerializationError('unsupported non-cloneable value');
  }
  var out = Object.create(Object.getPrototypeOf(value) === null ? null : Object.prototype);
  seen.set(value, out);
  Object.keys(value).forEach(function (key) { out[key] = persistenceCloneFallback(value[key], seen); });
  return out;
}

function persistenceSerializationError(message, cause) {
  var e = new Error(message);
  e.name = 'PersistenceSerializationError';
  e.code = 'persistence_serialization_failed';
  if (cause) e.cause = cause;
  return e;
}

function persistenceError(message, cause) {
  var e = new Error(message);
  e.name = 'PersistenceError';
  e.code = 'persistence_write_failed';
  if (cause) e.cause = cause;
  return e;
}

function storageClearError(paths, cause) {
  var e = new Error('storage clear partially failed for: ' + paths.join(', '));
  e.name = 'StorageClearError';
  e.code = 'storage_clear_failed';
  e.failedPaths = paths.slice();
  e.partial = true;
  if (cause) e.cause = cause;
  return e;
}

function persistenceNow() { return new Date().toISOString(); }

function persistenceMemoryStores() {
  var out = {};
  for (var i = 0; i < PERSISTENCE_STORES.length; i++) out[PERSISTENCE_STORES[i]] = new Map();
  return out;
}

function persistenceUpgrade(db, oldVersion, newVersion, tx) {
  // The explicit migration path is intentionally boring. Future schema
  // versions must add a branch here rather than infer old shapes at read time.
  if (oldVersion < 1) {
    db.createObjectStore('conversations', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
    var events = db.createObjectStore('presentationEvents', { keyPath: 'id' });
    events.createIndex('conversationSequence', ['conversationId', 'sequence'], { unique: true });
    events.createIndex('conversationId', 'conversationId');
    var sessions = db.createObjectStore('providerSessions', { keyPath: 'id' });
    sessions.createIndex('conversationId', 'conversationId');
    var frames = db.createObjectStore('providerFrames', { keyPath: 'id' });
    frames.createIndex('sessionSequence', ['sessionId', 'sequence'], { unique: true });
    frames.createIndex('sessionId', 'sessionId');
    frames.createIndex('conversationId', 'conversationId');
    var normalized = db.createObjectStore('normalizedMessages', { keyPath: 'id' });
    normalized.createIndex('conversationSequence', ['conversationId', 'sequence'], { unique: true });
    normalized.createIndex('conversationId', 'conversationId');
    db.createObjectStore('settings', { keyPath: 'key' });
    db.createObjectStore('secrets', { keyPath: 'key' });
    db.createObjectStore('workspaceHandles', { keyPath: 'key' });
    db.createObjectStore('meta', { keyPath: 'key' });
  }
  if (oldVersion < 2) {
    var providerFrames = tx.objectStore('providerFrames');
    if (!providerFrames.indexNames.contains('conversationId')) {
      providerFrames.createIndex('conversationId', 'conversationId');
    }
    // v1's global apiKey has no destination identity.  Never guess where it
    // belongs; migration deliberately removes it and asks the user again.
    var secrets = tx.objectStore('secrets');
    secrets.delete('apiKey');
  }
  if (oldVersion < 3) {
    // Image Feedback v1: durable attachment metadata + the Harness-owned
    // model capability registry. Attachment BYTES live in OPFS, never here.
    db.createObjectStore('attachments', { keyPath: 'id' }).createIndex('sha256', 'sha256', { unique: false });
    db.createObjectStore('capabilities', { keyPath: 'key' });
  }
  if (oldVersion < 4) {
    // Capability packages (docs/CAPABILITY-INSTALL.md §5): one record per
    // installed capability id. The package BYTES live in OPFS under
    // capability-packages/ — a directory that is NEVER mounted into the VFS.
    db.createObjectStore('capabilityPackages', { keyPath: 'id' });
  }
}

function persistenceRequest(request) {
  return new Promise(function (resolve, reject) {
    request.onsuccess = function () { resolve(request.result); };
    request.onerror = function () { reject(request.error || new Error('IndexedDB request failed')); };
  });
}

function persistenceTx(tx) {
  return new Promise(function (resolve, reject) {
    tx.oncomplete = function () { resolve(); };
    tx.onerror = function () { reject(tx.error || new Error('IndexedDB transaction failed')); };
    tx.onabort = function () { reject(tx.error || new Error('IndexedDB transaction aborted')); };
  });
}

function persistenceSafeString(value) {
  return typeof value === 'string' ? value : String(value == null ? '' : value);
}

// Review round F3, closed at M3c: the durable-prefix validation ALGORITHMS
// are Harness-owned (src/harness/replay-validation.js in the package; ONE
// implementation). The old one-way delegates over the published
// __LOCUS_HARNESS_REPLAY_VALIDATION__ global table are gone — this module
// one-way re-exports the REAL entry validators under the same names for
// existing consumers. No wrapper, no second copy of the algorithm.
export {
  validateReplayPrefix,
  validateNormalizedPrefix,
} from './product/harness-api.js';

export class PersistenceService {
  constructor(opts) {
    this.name = (opts && opts.name) || PERSISTENCE_DB_NAME;
    this.version = PERSISTENCE_SCHEMA_VERSION;
    this.db = null;
    this.mode = 'memory';
    this.memory = persistenceMemoryStores();
    this.opfsRoot = null;
    this.opfsAvailable = false;
    this.initializationError = null;
    this.secrets = new Set();
    // C3: values the page holds in memory but deliberately does NOT store
    // (capability-credential keys without "remember"). Kept in a separate
    // set so _loadSecrets() can re-union them after every store reload
    // instead of silently dropping them from the redaction set.
    this.volatileSecrets = new Set();
    // Memory-mode backing for content-addressed attachment bytes (the OPFS
    // path is unavailable). Keyed by storageKey (sha256 hex).
    this.memoryAttachmentBytes = new Map();
    // Memory-mode backing for .locus package bytes (no OPFS). Keyed by
    // id + '/' + digest — mirrors the OPFS capability-packages/<id>/ layout.
    this.memoryCapabilityPackageBytes = new Map();
    this.persistenceHealth = 'healthy'; // healthy | degraded | unavailable
    this.lastPersistenceError = null;
    this.ready = this.init();
  }

  _recordPersistenceError(error, operation) {
    var e = error instanceof Error ? error : new Error(String(error));
    this.persistenceHealth = this.mode === 'memory' && this.initializationError
      ? 'unavailable' : 'degraded';
    this.lastPersistenceError = {
      operation: operation || 'persistence',
      name: e.name || 'Error',
      message: e.message || String(e),
      code: e.code || null,
      at: persistenceNow(),
    };
    return e;
  }

  notePersistenceError(error, operation) { return this._recordPersistenceError(error, operation); }

  _throwPersistenceError(error, operation) {
    var recorded = this._recordPersistenceError(error, operation);
    if (recorded.name === 'PersistenceError' || recorded.name === 'PersistenceSerializationError' || recorded.name === 'StorageClearError') throw recorded;
    throw persistenceError((operation || 'persistence') + ' failed: ' + recorded.message, recorded);
  }

  async init() {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable');
      this.db = await new Promise(function (resolve, reject) {
        var req = indexedDB.open(PERSISTENCE_DB_NAME, PERSISTENCE_SCHEMA_VERSION);
        req.onupgradeneeded = function (event) {
          persistenceUpgrade(req.result, event.oldVersion, event.newVersion, req.transaction);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
        req.onblocked = function () { reject(new Error('IndexedDB open blocked')); };
      });
      this.db.onversionchange = function () { try { this.close(); } catch (e) {} };
      this.mode = 'indexeddb';
      await this._loadSecrets();
    } catch (e) {
      this.initializationError = e;
      this.mode = 'memory';
      this.db = null;
      this.persistenceHealth = 'unavailable';
      this.lastPersistenceError = {
        operation: 'init', name: e.name || 'Error', message: e.message || String(e),
        code: 'persistence_unavailable', at: persistenceNow(),
      };
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.getDirectory) {
        this.opfsRoot = await navigator.storage.getDirectory();
        this.opfsAvailable = !!this.opfsRoot;
      }
    } catch (e) {
      this.opfsRoot = null;
      this.opfsAvailable = false;
    }
    return this;
  }

  _store(name) {
    if (!PERSISTENCE_STORES.includes(name)) throw new Error('Unknown persistence store: ' + name);
    return this.db.transaction(name, 'readwrite').objectStore(name);
  }

  async get(storeName, key) {
    await this.ready;
    try {
      if (this.db) return await persistenceRequest(this.db.transaction(storeName, 'readonly').objectStore(storeName).get(key));
      var value = this.memory[storeName].get(key);
      return value === undefined ? null : persistenceClone(value);
    } catch (e) { this._throwPersistenceError(e, 'get ' + storeName); }
  }

  async all(storeName) {
    await this.ready;
    try {
      if (this.db) return await persistenceRequest(this.db.transaction(storeName, 'readonly').objectStore(storeName).getAll());
      return Array.from(this.memory[storeName].values()).map(persistenceClone);
    } catch (e) { this._throwPersistenceError(e, 'all ' + storeName); }
  }

  async put(storeName, value) {
    await this.ready;
    try {
      var copy = persistenceClone(value);
      var key = copy && copy.id !== undefined ? copy.id : copy && copy.key;
      if (key === undefined) throw persistenceSerializationError('persisted record has no id/key for ' + storeName);
      if (this.db) {
        var tx = this.db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(copy);
        await persistenceTx(tx);
      } else {
        this.memory[storeName].set(key, copy);
      }
      return copy;
    } catch (e) { this._throwPersistenceError(e, 'put ' + storeName); }
  }

  async delete(storeName, key) {
    await this.ready;
    try {
      if (this.db) {
        var tx = this.db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        await persistenceTx(tx);
      } else this.memory[storeName].delete(key);
    } catch (e) { this._throwPersistenceError(e, 'delete ' + storeName); }
  }

  async clear(storeName) {
    await this.ready;
    try {
      if (this.db) {
        var tx = this.db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        await persistenceTx(tx);
      } else this.memory[storeName].clear();
    } catch (e) { this._throwPersistenceError(e, 'clear ' + storeName); }
  }

  async _byIndex(storeName, indexName, query) {
    await this.ready;
    try {
      if (!this.db) {
        var values = Array.from(this.memory[storeName].values());
        return values.filter(function (v) {
          if (indexName === 'conversationId') return v.conversationId === query;
          if (indexName === 'sessionId') return v.sessionId === query;
          if (indexName === 'conversationSequence') return v.conversationId === query[0];
          if (indexName === 'sessionSequence') return v.sessionId === query[0];
          return false;
        }).sort(function (a, b) { return (a.sequence || 0) - (b.sequence || 0); }).map(persistenceClone);
      }
      var tx = this.db.transaction(storeName, 'readonly');
      var index = tx.objectStore(storeName).index(indexName);
      var range = Array.isArray(query) ? IDBKeyRange.bound(query, query) : IDBKeyRange.only(query);
      return await persistenceRequest(index.getAll(range));
    } catch (e) { this._throwPersistenceError(e, 'index ' + storeName + '/' + indexName); }
  }

  _redact(value) {
    var self = this;
    var seen = typeof WeakMap !== 'undefined' ? new WeakMap() : new Map();
    function redact(v) {
      if (typeof v === 'function') throw persistenceSerializationError('functions are not persistable');
      if (typeof v === 'string') {
        var out = v;
        self.secrets.forEach(function (secret) { if (secret) out = out.split(secret).join('[REDACTED]'); });
        return out;
      }
      if (v === null || typeof v !== 'object') return v;
      if (seen.has(v)) return seen.get(v);

      // These are the structured-clone semantic types that the old
      // object-rebuild implementation silently destroyed.
      if (Array.isArray(v)) {
        var array = []; seen.set(v, array);
        for (var ai = 0; ai < v.length; ai++) array[ai] = redact(v[ai]);
        return array;
      }
      if (v instanceof Date) return new Date(v.getTime());
      if (v instanceof ArrayBuffer) return v.slice(0);
      if (ArrayBuffer.isView(v)) {
        if (v instanceof DataView) return new DataView(v.buffer.slice(0), v.byteOffset, v.byteLength);
        return new v.constructor(v);
      }
      if (v instanceof Map) {
        var map = new Map(); seen.set(v, map);
        v.forEach(function (mv, mk) { map.set(redact(mk), redact(mv)); });
        return map;
      }
      if (v instanceof Set) {
        var set = new Set(); seen.set(v, set);
        v.forEach(function (sv) { set.add(redact(sv)); });
        return set;
      }
      if (typeof Blob !== 'undefined' && v instanceof Blob) return v.slice(0, v.size, v.type);
      if (v.nodeType || v === globalThis) throw persistenceSerializationError('unsupported non-cloneable object');

      var proto = Object.getPrototypeOf(v);
      // Custom class instances are not reliably structured-cloned across
      // browsers. Preserve their enumerable data, then let the final clone
      // reject anything the platform cannot store; never JSON-coerce it.
      var obj = Object.create(proto === null ? null : Object.prototype);
      seen.set(v, obj);
      Object.keys(v).forEach(function (k) { obj[k] = redact(v[k]); });
      return obj;
    }
    return redact(value);
  }

  async _loadSecrets() {
    var rows = this.db
      ? await persistenceRequest(this.db.transaction('secrets', 'readonly').objectStore('secrets').getAll())
      : Array.from(this.memory.secrets.values());
    this.secrets = new Set(rows.map(function (r) { return r.value; }).filter(function (v) { return typeof v === 'string' && v; }));
    // C3: memory-held (volatile) values survive the reload of the store —
    // they stay redacted in conversations/records for this page session.
    var self = this;
    this.volatileSecrets.forEach(function (v) { if (v) self.secrets.add(v); });
  }

  // C3: register/unregister a memory-only secret value in the redaction
  // set. Idempotent; removing an absent value is a no-op. Unregistering
  // leaves the value in the redaction set until the next _loadSecrets()
  // rebuilds it from the store — conservative on purpose: redacting a
  // value that no longer occurs anywhere is invisible, while dropping a
  // value another still-live row (or race) holds is not.
  addVolatileSecret(v) {
    if (typeof v !== 'string' || !v) return;
    this.volatileSecrets.add(v);
    this.secrets.add(v);
  }

  removeVolatileSecret(v) {
    if (typeof v !== 'string' || !v) return;
    this.volatileSecrets.delete(v);
  }

  async saveSettings(settings) {
    // D12: rememberApiKey ('1'/'0') persists the model key's remember
    // choice itself — '0' is an explicit opt-out, absent means default on.
    var keys = ['apiBase', 'model', 'proxy', 'dialect', 'maxTokens', 'contextWindow', 'maxToolCalls', 'toolResultMaxChars', 'limitRenewals', 'maxRenewals', 'rememberApiKey'];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      await this.put('settings', { key: key, value: persistenceSafeString(settings[key]) });
    }
  }

  async loadSettings(config) {
    var rows = await this.all('settings');
    var out = {};
    rows.forEach(function (r) { out[r.key] = r.value; });
    if (config) {
      var remembered = await this.loadRememberedApiKey(config);
      if (remembered) out.apiKey = remembered;
      out.remember = !!remembered;
    } else {
      out.remember = false;
    }
    return out;
  }

  _credentialIdentity(config) {
    // M3c: the Harness identity helper is a real import now (the classic
    // typeof-guarded fallback branch is gone with the lexical chain).
    // The null-config guard keeps its exact pre-switch failure.
    if (!config) throw persistenceSerializationError('credential destination identity is required');
    return createCredentialIdentity(config);
  }

  _credentialKey(identity) {
    return 'credential:' + encodeURIComponent([
      identity.provider, identity.adapterId, identity.dialect, identity.endpointIdentity,
    ].join('|'));
  }

  async loadRememberedApiKey(config) {
    var identity;
    try { identity = this._credentialIdentity(config); } catch (e) { return null; }
    var row = await this.get('secrets', this._credentialKey(identity));
    return row && typeof row.value === 'string' && row.value ? row.value : null;
  }

  async setRememberedApiKey(value, remember, config) {
    var identity = this._credentialIdentity(config);
    var key = this._credentialKey(identity);
    var secret = persistenceSafeString(value || '').trim();
    if (!remember || !secret) {
      await this.delete('secrets', key);
      await this._loadSecrets();
      return;
    }
    var old = await this.get('secrets', key);
    await this.put('secrets', {
      key: key, id: key, value: secret,
      provider: identity.provider, adapterId: identity.adapterId,
      dialect: identity.dialect, endpointIdentity: identity.endpointIdentity,
      createdAt: old && old.createdAt || persistenceNow(), updatedAt: persistenceNow(),
    });
    await this._loadSecrets();
  }

  async forgetApiKeys() {
    await this.clear('secrets');
    this.secrets.clear();
    this.volatileSecrets.clear();
  }

  // ---------- C3 persistent approvals (meta key approvalPersistentGrants) ----------
  // One sorted, de-duplicated string array of policyKeys. Consumed through
  // the approval controller's persistentGrants port; "Reset all data"
  // clears it with the rest of `meta`.
  async loadApprovalGrants() {
    var row = await this.get('meta', 'approvalPersistentGrants');
    return row && Array.isArray(row.keys)
      ? row.keys.filter(function (k) { return typeof k === 'string' && k; })
      : [];
  }

  async saveApprovalGrants(keys) {
    var seen = new Set();
    var clean = [];
    (Array.isArray(keys) ? keys : []).forEach(function (k) {
      if (typeof k === 'string' && k && !seen.has(k)) { seen.add(k); clean.push(k); }
    });
    clean.sort();
    await this.put('meta', { key: 'approvalPersistentGrants', keys: clean });
    return clean;
  }

  // Bytes-per-token calibration (CONTEXT-MANAGEMENT.md §3.2): ONE record,
  // tagged with the model identity it was measured on (D5).
  async saveTokenCalibration(modelKey, samples) {
    return this.put('meta', { key: 'tokenCalibration', modelKey: String(modelKey), samples: samples.slice() });
  }
  async loadTokenCalibration() {
    return this.get('meta', 'tokenCalibration');
  }

  async saveConversation(record) {
    return this.put('conversations', this._redact(record));
  }

  async loadConversations() {
    var rows = await this.all('conversations');
    return rows.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); });
  }

  async deleteConversation(conversationId) {
    await this.ready;
    try {
      if (!this.db) {
        var had = this.memory.conversations.has(conversationId);
        var names = ['presentationEvents', 'providerSessions', 'providerFrames', 'normalizedMessages'];
        for (var mi = 0; mi < names.length; mi++) {
          var mem = this.memory[names[mi]];
          for (var mk of Array.from(mem.values())) {
            if (mk.conversationId === conversationId) mem.delete(mk.id !== undefined ? mk.id : mk.key);
          }
        }
        this.memory.conversations.delete(conversationId);
        return had;
      }

      // All five stores share one atomic transaction.  In particular,
      // providerFrames are selected by conversationId, so an orphan frame
      // cannot survive merely because its providerSession row is missing.
      var tx = this.db.transaction([
        'conversations', 'presentationEvents', 'providerSessions',
        'providerFrames', 'normalizedMessages',
      ], 'readwrite');
      var stores = ['presentationEvents', 'providerSessions', 'providerFrames', 'normalizedMessages'];
      for (var i = 0; i < stores.length; i++) {
        var objectStore = tx.objectStore(stores[i]);
        var request = objectStore.index('conversationId').getAll(IDBKeyRange.only(conversationId));
        request.onsuccess = (function (targetStore, event) {
          var rows = event.target.result || [];
          for (var j = 0; j < rows.length; j++) targetStore.delete(rows[j].id);
        }).bind(null, objectStore);
      }
      var found = null;
      var convRequest = tx.objectStore('conversations').get(conversationId);
      convRequest.onsuccess = function () {
        found = convRequest.result || null;
        tx.objectStore('conversations').delete(conversationId);
      };
      await persistenceTx(tx);
      return !!found;
    } catch (e) { this._throwPersistenceError(e, 'delete conversation ' + conversationId); }
  }

  async appendPresentationEvent(conversationId, sequence, event) {
    var row = {
      id: persistenceUuid('event'), conversationId: conversationId, sequence: sequence,
      event: this._redact(event), createdAt: persistenceNow(), schemaVersion: this.version,
    };
    return this.put('presentationEvents', row);
  }

  async saveProviderSession(row) { return this.put('providerSessions', this._redact(row)); }

  async loadProviderSession(conversationId) {
    var rows = await this._byIndex('providerSessions', 'conversationId', conversationId);
    return rows.sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); })[0] || null;
  }

  async appendProviderFrame(row) {
    var frame = Object.assign({ id: persistenceUuid('frame'), createdAt: persistenceNow(), schemaVersion: this.version }, row);
    return this.put('providerFrames', this._redact(frame));
  }

  async loadProviderFrames(sessionId, maxSequence) {
    var rows = await this._byIndex('providerFrames', 'sessionId', sessionId);
    return rows.filter(function (r) { return maxSequence == null || r.sequence <= maxSequence; })
      .sort(function (a, b) { return a.sequence - b.sequence; });
  }

  async saveNormalizedMessage(row) {
    var message = Object.assign({ id: persistenceUuid('message'), createdAt: persistenceNow(), schemaVersion: this.version }, row);
    return this.put('normalizedMessages', this._redact(message));
  }

  async loadNormalizedMessages(conversationId) {
    return (await this._byIndex('normalizedMessages', 'conversationId', conversationId))
      .sort(function (a, b) { return a.sequence - b.sequence; });
  }

  async saveWorkspaceHandle(handle) {
    if (!handle) return;
    await this.put('workspaceHandles', { key: 'externalWorkspace', handle: handle, updatedAt: persistenceNow() });
  }

  async loadWorkspaceHandle() {
    var row = await this.get('workspaceHandles', 'externalWorkspace');
    return row && row.handle ? row.handle : null;
  }

  async forgetWorkspaceHandle() { await this.delete('workspaceHandles', 'externalWorkspace'); }

  async opfsDirectory(parts, create) {
    await this.ready;
    try {
      if (!this.opfsRoot) throw new Error('OPFS unavailable');
      var dir = this.opfsRoot;
      for (var i = 0; i < (parts || []).length; i++) dir = await dir.getDirectoryHandle(parts[i], { create: create !== false });
      return dir;
    } catch (e) { this._throwPersistenceError(e, 'OPFS directory ' + (parts || []).join('/')); }
  }

  async storageStatus() {
    var estimate = null;
    var persistent = null;
    try { if (navigator.storage && navigator.storage.estimate) estimate = await navigator.storage.estimate(); } catch (e) {}
    try { if (navigator.storage && navigator.storage.persisted) persistent = await navigator.storage.persisted(); } catch (e) {}
    return {
      mode: this.mode, dbName: this.name, schemaVersion: this.version,
      opfs: this.opfsAvailable, persistent: persistent,
      usage: estimate && typeof estimate.usage === 'number' ? estimate.usage : null,
      quota: estimate && typeof estimate.quota === 'number' ? estimate.quota : null,
      error: this.initializationError ? String(this.initializationError.message || this.initializationError) : null,
      persistenceHealth: this.persistenceHealth,
      lastPersistenceError: this.lastPersistenceError,
    };
  }

  async requestPersistentStorage() {
    if (!navigator.storage || !navigator.storage.persist) return false;
    return !!(await navigator.storage.persist());
  }

  async clearConversations() {
    await this.ready;
    try {
      var names = ['conversations', 'presentationEvents', 'providerSessions', 'providerFrames', 'normalizedMessages'];
      if (this.db) {
        var tx = this.db.transaction(names, 'readwrite');
        for (var i = 0; i < names.length; i++) tx.objectStore(names[i]).clear();
        await persistenceTx(tx);
      } else {
        for (var j = 0; j < names.length; j++) this.memory[names[j]].clear();
      }
      // Durable attachment snapshots exist only to serve conversations —
      // clearing conversations clears their bytes too. The capability
      // registry is Harness control-plane state and is deliberately kept.
      await this.clearAttachments();
    } catch (e) { this._throwPersistenceError(e, 'clear conversations'); }
  }

  async _clearOpfsDir(parts) {
    var dir;
    try { dir = await this.opfsDirectory(parts, false); }
    catch (e) {
      if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) return;
      this._throwPersistenceError(e, 'open OPFS ' + parts.join('/'));
    }
    var entries = [];
    try {
      for await (var pair of dir.entries()) entries.push(pair);
    } catch (e) {
      throw storageClearError([parts.join('/')], e);
    }
    var failures = [];
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i][0];
      var handle = entries[i][1];
      var target = parts.join('/') + '/' + name;
      try {
        if (handle.kind === 'directory') await this._clearOpfsEntry(handle, target, failures);
        await dir.removeEntry(name, { recursive: handle.kind === 'directory' });
      } catch (e) { failures.push({ path: target, error: e }); }
    }
    if (failures.length) throw storageClearError(failures.map(function (f) { return f.path; }), failures[0].error);
  }

  async _clearOpfsEntry(dir, path, failures) {
    var entries = [];
    try {
      for await (var pair of dir.entries()) entries.push(pair);
    } catch (e) {
      failures.push({ path: path, error: e });
      return;
    }
    for (var i = 0; i < entries.length; i++) {
      var name = entries[i][0];
      var handle = entries[i][1];
      var target = path + '/' + name;
      try {
        if (handle.kind === 'directory') await this._clearOpfsEntry(handle, target, failures);
        await dir.removeEntry(name, { recursive: handle.kind === 'directory' });
      } catch (e) { failures.push({ path: target, error: e }); }
    }
  }

  async ensureHomeSkeleton() {
    if (!this.opfsRoot) return false; // memory-only mode has the VFS skeleton
    for (var i = 0; i < LOCUS_HOME_SKELETON.length; i++) {
      var parts = ['home', 'locus'].concat(LOCUS_HOME_SKELETON[i].split('/'));
      await this.opfsDirectory(parts, true);
    }
  }

  async clearHome() {
    if (!this.opfsRoot) return false;
    try {
      await this._clearOpfsDir(['home', 'locus']);
      await this.ensureHomeSkeleton();
    } catch (e) {
      if (e && e.name === 'StorageClearError') this._recordPersistenceError(e, 'clear home');
      else this._recordPersistenceError(e, 'clear home');
      throw e;
    }
  }
  async clearPlugins() {
    if (!this.opfsRoot) return false;
    try { await this._clearOpfsDir(['mnt', 'plugins']); }
    catch (e) { this._recordPersistenceError(e, 'clear plugins'); throw e; }
  }

  // Privileged plugin installation seam. The normal agent-facing VFS mounts
  // /mnt/plugins with system-read-only authority; only an explicit host
  // integration may call this method.
  async writePlugin(path, data) {
    try {
      var rel = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel.split('/').some(function (part) { return !part || part === '..' || part.includes(':'); })) throw new Error('invalid plugin path');
      var parts = rel.split('/');
      var file = parts.pop();
      var dir = await this.opfsDirectory(['mnt', 'plugins'].concat(parts), true);
      var writable = await (await dir.getFileHandle(file, { create: true })).createWritable();
      if (typeof data === 'string') await writable.write(data);
      else {
        var bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        await writable.write(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      }
      await writable.close();
    } catch (e) { this._throwPersistenceError(e, 'write plugin'); }
  }

  async readPlugin(path) {
    var rel = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    var parts = rel.split('/');
    var file = parts.pop();
    var dir = await this.opfsDirectory(['mnt', 'plugins'].concat(parts), false);
    var f = await (await dir.getFileHandle(file, { create: false })).getFile();
    return new Uint8Array(await f.arrayBuffer());
  }

  // ---------- attachments (Image Feedback v1) ----------
  // Metadata lives in the 'attachments' IDB store; exact bytes live in
  // content-addressed OPFS files attachments/<h2>/<rest-of-sha256>. Records
  // are small plain objects (id/sha256/mimeType/size/storageKey/…) — never
  // base64 payloads. Memory mode keeps bytes in a Map with identical
  // semantics so the abstraction is testable without OPFS.

  async saveAttachmentMeta(record) {
    return this.put('attachments', record);
  }

  async getAttachmentMeta(id) {
    return this.get('attachments', id);
  }

  async findAttachmentMetaBySha256(sha256) {
    await this.ready;
    try {
      if (this.db) {
        var tx = this.db.transaction('attachments', 'readonly');
        var req = tx.objectStore('attachments').index('sha256').get(sha256);
        return await persistenceRequest(req);
      }
      for (var value of this.memory.attachments.values()) {
        if (value && value.sha256 === sha256) return persistenceClone(value);
      }
      return null;
    } catch (e) { this._throwPersistenceError(e, 'find attachment by sha256'); }
  }

  async allAttachmentMetas() {
    return this.all('attachments');
  }

  async writeAttachmentBytes(storageKey, bytes) {
    await this.ready;
    var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      if (!this.opfsRoot) {
        this.memoryAttachmentBytes.set(storageKey, data.slice());
        return;
      }
      var dir = await this.opfsDirectory(['attachments', String(storageKey).slice(0, 2)], true);
      var writable = await (await dir.getFileHandle(String(storageKey), { create: true })).createWritable();
      await writable.write(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      await writable.close();
    } catch (e) { this._throwPersistenceError(e, 'write attachment bytes'); }
  }

  async readAttachmentBytes(storageKey) {
    await this.ready;
    try {
      if (!this.opfsRoot) {
        var cached = this.memoryAttachmentBytes.get(storageKey);
        if (!cached) throw new Error('attachment bytes not found: ' + storageKey);
        return cached.slice();
      }
      var dir = await this.opfsDirectory(['attachments', String(storageKey).slice(0, 2)], false);
      var f = await (await dir.getFileHandle(String(storageKey), { create: false })).getFile();
      return new Uint8Array(await f.arrayBuffer());
    } catch (e) { this._throwPersistenceError(e, 'read attachment bytes'); }
  }

  async hasAttachmentBytes(storageKey) {
    await this.ready;
    try {
      if (!this.opfsRoot) return this.memoryAttachmentBytes.has(storageKey);
      var dir = await this.opfsDirectory(['attachments', String(storageKey).slice(0, 2)], false);
      await dir.getFileHandle(String(storageKey), { create: false });
      return true;
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) return false;
      this._throwPersistenceError(e, 'has attachment bytes');
    }
  }

  // Used ONLY by AttachmentStore orphan rollback (F-I02): remove a blob
  // that THIS ingest just created after its metadata write failed.
  // Callers must never point this at a pre-existing (shared) blob. A
  // NotFoundError means the bytes are already gone — deletion succeeded
  // in every sense that matters.
  async deleteAttachmentBytes(storageKey) {
    await this.ready;
    this.memoryAttachmentBytes.delete(storageKey);
    if (!this.opfsRoot) return;
    try {
      var dir = await this.opfsDirectory(['attachments', String(storageKey).slice(0, 2)], false);
      await dir.removeEntry(String(storageKey));
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) return;
      this._throwPersistenceError(e, 'delete attachment bytes');
    }
  }

  async clearAttachments() {
    await this.ready;
    try {
      await this.clear('attachments');
      if (this.opfsRoot) await this._clearOpfsDir(['attachments']);
      this.memoryAttachmentBytes.clear();
    } catch (e) { this._throwPersistenceError(e, 'clear attachments'); }
  }

  // ---------- capability packages (docs/CAPABILITY-INSTALL.md §5) ----------
  // Records in the 'capabilityPackages' IDB store; the .locus archive bytes
  // in OPFS capability-packages/<id>/<digest>.locus. That OPFS directory is
  // not mounted anywhere in the VFS: the model can neither read nor write it.

  _validateCapabilityPackageId(id) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(id)) {
      throw new Error('invalid capability package id: ' + String(id));
    }
  }

  _validateCapabilityPackageDigest(digest) {
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
      throw new Error('invalid capability package digest: ' + String(digest));
    }
  }

  async saveCapabilityPackage(record) { return this.put('capabilityPackages', record); }

  async loadCapabilityPackages() { return this.all('capabilityPackages'); }

  async deleteCapabilityPackage(id) { return this.delete('capabilityPackages', id); }

  async writeCapabilityPackageBytes(id, digest, bytes) {
    await this.ready;
    this._validateCapabilityPackageId(id);
    this._validateCapabilityPackageDigest(digest);
    var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      if (!this.opfsRoot) {
        this.memoryCapabilityPackageBytes.set(id + '/' + digest, data.slice());
        return;
      }
      var dir = await this.opfsDirectory(['capability-packages', id], true);
      var writable = await (await dir.getFileHandle(digest + '.locus', { create: true })).createWritable();
      await writable.write(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      await writable.close();
    } catch (e) { this._throwPersistenceError(e, 'write capability package bytes'); }
  }

  async readCapabilityPackageBytes(id, digest) {
    await this.ready;
    this._validateCapabilityPackageId(id);
    this._validateCapabilityPackageDigest(digest);
    try {
      if (!this.opfsRoot) {
        var cached = this.memoryCapabilityPackageBytes.get(id + '/' + digest);
        if (!cached) {
          var missing = new Error('capability package bytes not found: ' + id + '/' + digest);
          missing.name = 'NotFoundError';
          throw missing;
        }
        return cached.slice();
      }
      var dir = await this.opfsDirectory(['capability-packages', id], false);
      var f = await (await dir.getFileHandle(digest + '.locus', { create: false })).getFile();
      return new Uint8Array(await f.arrayBuffer());
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) {
        if (e.name === 'NotFoundError') throw e;
        var notFound = new Error('capability package bytes not found: ' + id + '/' + digest);
        notFound.name = 'NotFoundError';
        throw notFound;
      }
      this._throwPersistenceError(e, 'read capability package bytes');
    }
  }

  async deleteCapabilityPackageBytes(id, digest) {
    await this.ready;
    this._validateCapabilityPackageId(id);
    if (digest === null) {
      // Uninstall: remove the whole capability-packages/<id> directory.
      // A missing directory is already in the requested state — silent.
      if (!this.opfsRoot) {
        var prefix = id + '/';
        for (var key of Array.from(this.memoryCapabilityPackageBytes.keys())) {
          if (key.startsWith(prefix)) this.memoryCapabilityPackageBytes.delete(key);
        }
        return;
      }
      try {
        var root = await this.opfsDirectory(['capability-packages'], false);
        await root.removeEntry(id, { recursive: true });
      } catch (e) {
        if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) return;
        this._throwPersistenceError(e, 'delete capability package bytes');
      }
      return;
    }
    this._validateCapabilityPackageDigest(digest);
    try {
      if (!this.opfsRoot) {
        this.memoryCapabilityPackageBytes.delete(id + '/' + digest);
        return;
      }
      var dir = await this.opfsDirectory(['capability-packages', id], false);
      await dir.removeEntry(digest + '.locus');
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.cause && e.cause.name === 'NotFoundError')) return;
      this._throwPersistenceError(e, 'delete capability package bytes');
    }
  }

  async reset() {
    await this.clearConversations();
    await this.clear('settings');
    await this.clear('secrets');
    await this.clear('workspaceHandles');
    await this.clear('meta');
    // Full wipe includes the durable attachment snapshots (they only exist
    // to serve conversations) and the Harness capability registry.
    await this.clearAttachments();
    await this.clear('capabilities');
    // Full wipe also removes every installed capability package: the
    // records, the OPFS archive bytes and the memory-mode byte cache.
    await this.clear('capabilityPackages');
    if (this.opfsRoot) await this._clearOpfsDir(['capability-packages']);
    this.memoryCapabilityPackageBytes.clear();
    this.secrets.clear();
    this.volatileSecrets.clear();
    await this.clearHome();
    await this.clearPlugins();
  }
}

var locusPersistence = new PersistenceService();
// The canonical page instance. Classic consumers read this as a page
// global today; ESM consumers import the same name from this module.
export var PersistenceServiceInstance = locusPersistence;
