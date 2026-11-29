// The FREE drawing is kept on this device, so leaving the game doesn't lose it.
// IndexedDB rather than localStorage: a picture is too big for localStorage.

import { Bg, cleanBg } from './paint';

const DB = 'fruit_arcade_draw';
const STORE = 'free';
const KEY = 'last';

export interface FreeSave {
  image: Blob;
  bg: Bg;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadFree(): Promise<FreeSave | null> {
  try {
    const db = await open();
    const v = await new Promise<unknown>((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    db.close();
    const s = v as Partial<FreeSave> | null;
    return s && s.image instanceof Blob ? { image: s.image, bg: cleanBg(s.bg) } : null;
  } catch {
    return null;
  }
}

export async function saveFree(save: FreeSave | null): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      if (save) store.put(save, KEY);
      else store.delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    db.close();
  } catch {
    // private windows can refuse storage: the drawing just isn't kept
  }
}
