/**
 * LocalBackupFS - tiny IndexedDB wrapper that persists the user's chosen
 * FileSystemDirectoryHandle (from window.showDirectoryPicker) across
 * sessions. FileSystemHandle objects are structured-cloneable, so they can
 * be stored in IndexedDB directly and read back later - including from the
 * offscreen document, which shares the same extension origin
 * (chrome-extension://<id>/) as dashboard.html.
 *
 * This file intentionally has zero dependencies so it can be loaded as a
 * plain <script> in both dashboard.html and offscreen.html.
 */
const LocalBackupFS = (() => {
  const DB_NAME = "ProSecurityLocalBackup";
  const DB_VERSION = 1;
  const STORE_NAME = "handles";
  const HANDLE_KEY = "backupDir";

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
  }

  async function getDirHandle() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error("IndexedDB read failed"));
    });
  }

  async function setDirHandle(handle) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed"));
    });
  }

  async function clearDirHandle() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB delete failed"));
    });
  }

  return { getDirHandle, setDirHandle, clearDirHandle };
})();
