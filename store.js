// IndexedDB plus a serialized write queue.
// `saved` holds only what the database has confirmed. Unconfirmed edits stay in `inflight` / `dirty`.
// A later release that needs a new shape must raise DB_VERSION and migrate, never delete these stores.
const DB_NAME = 'gym-checklist-upper-core';
const DB_VERSION = 1;
const STORES = { sets: 'id', notes: 'week', meta: 'id' };

const saved = { sets: new Map(), notes: new Map(), meta: new Map() };
let dirty = new Map();
let inflight = new Map();
let db = null;
let chain = Promise.resolve();
let onChange = () => {};

export const setListener = fn => { onChange = fn; };

function enqueue(work) {
  const result = chain.then(work);
  chain = result.catch(() => {});
  return result;
}

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath });
      }
    };
    request.onsuccess = () => {
      const opened = request.result;
      const drop = () => { if (db === opened) db = null; };
      opened.onclose = drop;
      opened.onversionchange = () => { opened.close(); drop(); };
      resolve(opened);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Runs `work(tx)` in one transaction and resolves only once it has committed. */
function transact(mode, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(Object.keys(STORES), mode, { durability: 'strict' });
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    try { result = work(tx); } catch (error) { try { tx.abort(); } catch {} reject(error); }
  });
}

async function load() {
  if (!db) db = await open();
  const requests = await transact('readonly', tx =>
    Object.keys(STORES).map(name => [name, tx.objectStore(name).getAll()]));
  for (const [name, request] of requests) {
    saved[name] = new Map(request.result.map(r => [r[STORES[name]], r]));
  }
}

async function flush() {
  if (!dirty.size) return;
  inflight = dirty;
  dirty = new Map();
  try {
    if (!db) await load();
    const written = await transact('readwrite', tx => {
      const out = [];
      for (const { store, key, base, patch } of inflight.values()) {
        const os = tx.objectStore(store);
        const get = os.get(key);
        // Merge only the edited fields, so an older view can never overwrite the others.
        get.onsuccess = () => {
          const record = { ...base, ...get.result, ...patch };
          os.put(record);
          out.push([store, key, record]);
        };
      }
      return out;
    });
    for (const [store, key, record] of written) saved[store].set(key, record);
    inflight = new Map();
    onChange({ failed: false, logged: written.some(([store]) => store !== 'meta') });
  } catch (error) {
    console.error('Save failed', error);
    for (const [k, entry] of dirty) {
      const older = inflight.get(k);
      inflight.set(k, older ? { ...entry, patch: { ...older.patch, ...entry.patch } } : entry);
    }
    dirty = inflight;
    inflight = new Map();
    onChange({ failed: true });
  }
}

/** Queue a change. `base` supplies the identity and blank fields for a record that does not exist yet. */
export function save(store, key, base, patch) {
  const k = `${store}:${key}`;
  dirty.set(k, { store, key, base, patch: { ...dirty.get(k)?.patch, ...patch } });
  enqueue(flush);
}

export const retry = () => enqueue(flush);
export const refresh = () => enqueue(load);

/** What the screen should show, including edits not yet confirmed. */
export function current(store, key) {
  const k = `${store}:${key}`;
  const a = saved[store].get(key), b = inflight.get(k), c = dirty.get(k);
  if (!a && !b && !c) return undefined;
  return { ...(b || c)?.base, ...a, ...b?.patch, ...c?.patch };
}

/** Only what the database has confirmed. Progress and completion use this. */
export const confirmed = (store, key) => saved[store].get(key);

export function all(store) {
  const keys = new Set(saved[store].keys());
  for (const map of [inflight, dirty]) for (const e of map.values()) if (e.store === store) keys.add(e.key);
  return [...keys].map(key => current(store, key));
}

/** Replace everything in one transaction. On failure the old data is untouched. */
export function replaceAll(sets, notes, selection) {
  return enqueue(async () => {
    if (!db) db = await open();
    await transact('readwrite', tx => {
      for (const name of Object.keys(STORES)) tx.objectStore(name).clear();
      for (const r of sets) tx.objectStore('sets').put(r);
      for (const n of notes) tx.objectStore('notes').put(n);
      tx.objectStore('meta').put({ id: 'selection', ...selection });
    });
    dirty = new Map();
    saved.sets = new Map(sets.map(r => [r.id, r]));
    saved.notes = new Map(notes.map(n => [n.week, n]));
    saved.meta = new Map([['selection', { id: 'selection', ...selection }]]);
    onChange({ failed: false });
  });
}
