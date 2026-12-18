// Local world persistence in IndexedDB. Older saves in localStorage are
// migrated once, then removed from localStorage.

const DB_NAME = 'minecraft-js';
const DB_VERSION = 1;
const STORE_NAME = 'saves';
const SAVE_KEY = 'world';
const LEGACY_STORAGE_KEY = 'minecraft-js.save.v1';

export interface SavedPlayer {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  pitch?: number;
  flying?: boolean;
}

export interface SavedGame {
  version?: number;
  seed?: number;
  edits?: Record<string, number>;
  player?: SavedPlayer;
  hotbar?: number[];
  selected?: number;
  time?: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (dbPromise === opening) dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Could not open IndexedDB'));
    };
  });
  dbPromise = opening;
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null;
  });
  return opening;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseSavedGame(value: unknown): SavedGame | null {
  if (!isRecord(value)) return null;
  const save: SavedGame = {};
  if (finiteNumber(value.version)) save.version = value.version;
  if (finiteNumber(value.seed)) save.seed = value.seed;
  if (finiteNumber(value.time)) save.time = value.time;
  if (finiteNumber(value.selected)) save.selected = value.selected;
  if (isRecord(value.edits)) {
    const edits: Record<string, number> = {};
    for (const [key, id] of Object.entries(value.edits)) {
      if (finiteNumber(id) && Number.isInteger(id)) edits[key] = id;
    }
    save.edits = edits;
  }
  if (isRecord(value.player)) {
    const raw = value.player;
    if (finiteNumber(raw.x) && finiteNumber(raw.y) && finiteNumber(raw.z)) {
      const player: SavedPlayer = { x: raw.x, y: raw.y, z: raw.z };
      if (finiteNumber(raw.yaw)) player.yaw = raw.yaw;
      if (finiteNumber(raw.pitch)) player.pitch = raw.pitch;
      if (typeof raw.flying === 'boolean') player.flying = raw.flying;
      save.player = player;
    }
  }
  if (Array.isArray(value.hotbar)) {
    save.hotbar = value.hotbar.map((id) =>
      typeof id === 'number' && Number.isInteger(id) ? id : 0);
  }
  return save;
}

async function readStoredGame(): Promise<SavedGame | null> {
  const db = await openDatabase();
  const value = await new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(SAVE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not read world'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB read aborted'));
  });
  return parseSavedGame(value);
}

function legacyStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readLegacyGame(): SavedGame | null {
  const storage = legacyStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    return parseSavedGame(data);
  } catch {
    return null;
  }
}

function removeLegacyGame(): void {
  const storage = legacyStorage();
  if (!storage) return;
  try {
    storage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export async function loadGame(): Promise<SavedGame | null> {
  try {
    const stored = await readStoredGame();
    if (stored) return stored;
  } catch (error) {
    console.warn('Could not load world', error);
  }

  const legacy = readLegacyGame();
  if (!legacy) return null;
  if (await saveGame(legacy)) removeLegacyGame();
  return legacy;
}

export async function saveGame(data: SavedGame): Promise<boolean> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
      tx.objectStore(STORE_NAME).put(data, SAVE_KEY);
    });
    return true;
  } catch (error) {
    console.warn('Could not save world', error);
    return false;
  }
}

export async function clearGame(): Promise<void> {
  removeLegacyGame();
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
      tx.objectStore(STORE_NAME).delete(SAVE_KEY);
    });
  } catch {
    /* ignore */
  }
}
