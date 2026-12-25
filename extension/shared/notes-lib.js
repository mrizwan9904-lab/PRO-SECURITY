/**
 * Pro Notes - Notes Data Manager
 * Handles local storage CRUD for both note types:
 *   - "sticky" : short quick notes, optionally pinned to a specific URL
 *   - "full"   : long-form rich text notes with full formatting
 *
 * Each note is also either SAVED (persists forever, chrome.storage.local)
 * or TEMPORARY (note.temporary = true, lives in chrome.storage.session -
 * same session-only area background.js already uses for the unlocked vault
 * key - so it survives service worker restarts but clears when the browser
 * fully closes, with no extra permission needed).
 *
 * ENCRYPTION: SAVED notes (and the Notes trash, and folder names) are
 * encrypted at rest with the same AES-256-GCM vault key used by the
 * Password Vault, via the same in-session key stored in
 * chrome.storage.session ("sessionVaultKeyRaw" - see background.js /
 * vault.js pushSessionKey). This ties Notes to the Vault's unlock state
 * rather than adding a second password: whenever the vault is unlocked
 * this browser session, Notes read/write transparently; whenever it's
 * locked, persistent notes are inaccessible and any method that needs
 * to read/write them throws NotesLockedError so callers can show an
 * "unlock the vault" screen (see notes.js / trash.js).
 *
 * TEMPORARY notes are the deliberate exception: chrome.storage.session is
 * memory-only (never written to disk, cleared when the browser fully
 * closes) so the risk profile is already low, and keeping them unencrypted
 * is what lets "Quick Sticky Note" from the toolbar popup work instantly
 * with no unlock prompt. If the vault happens to be unlocked already,
 * quick notes are still saved as encrypted+permanent - see
 * popup-mini.js:quickStickyNote().
 *
 * Storage schema (per note object, in either area):
 *      {
 *        id            : string (unique)
 *        type          : "sticky" | "full"
 *        title         : string
 *        content       : string (HTML for full notes, plain/short HTML for sticky)
 *        color         : string (sticky note background color)
 *        tags          : string[]
 *        folder        : string | null (organizes notes into folders, e.g. "Work")
 *        pinnedUrl     : string | null (sticky note attached to a specific page)
 *        locked        : boolean (per-note "hide like password" mask, content-level)
 *        pinned        : boolean (pinned to top of list)
 *        temporary     : boolean (true = chrome.storage.session, false/undefined = chrome.storage.local)
 *        createdAt     : number (ms)
 *        updatedAt     : number (ms)
 *      }
 *
 * Local-first storage. Google Drive backup
 * (background.js) syncs chrome.storage.local, so only SAVED notes ride
 * along with the existing Vault + Browser Lock backup (still encrypted,
 * riding the same ciphertext blob) - temporary notes are intentionally
 * excluded, same as the vault's session-only unlock key.
 *
 * Deleting a note moves it to a local Trash (proNotesTrash) instead of
 * erasing it immediately - restorable for 30 days, same retention window
 * as the Password Vault's own trash, then auto-purged. The unified Trash
 * tab (trash.html) is what actually presents this to the user.
 */

class NotesLockedError extends Error {
  constructor() {
    super("Notes are encrypted with the Password Vault key - unlock the vault first.");
    this.name = "NotesLockedError";
  }
}

const NotesManager = {
  LOCAL_KEY: "proNotes",
  SESSION_KEY: "proNotesTemp",
  FOLDERS_KEY: "proNoteFolders", // string[] of folder names, chrome.storage.local (so empty/unused folders still show up and ride along with backup)
  TRASH_KEY: "proNotesTrash",
  TRASH_RETENTION_MS: 30 * 24 * 60 * 60 * 1000, // 30 days, matches the Vault's own trash retention
  STICKY_COLORS: ["#F4D35E", "#F27878", "#7FD1AE", "#8AB4F8", "#C89BF5", "#F5A96B"],

  _uid() {
    return "n_" + Date.now().toString(36) + "_" + crypto.getRandomValues(new Uint32Array(2)).join('');
  },

  _area(temporary) {
    return temporary ? chrome.storage.session : chrome.storage.local;
  },

  // The same unwrapped vault key vault.js/background.js already cache in
  // chrome.storage.session after a successful unlock (see pushSessionKey).
  // Re-imported fresh each call rather than cached locally - cheap, and
  // guarantees we never act on a stale key after a lock/re-unlock.
  async _getVaultKey() {
    const res = await new Promise((resolve) => chrome.storage.session.get(["sessionVaultKeyRaw"], resolve));
    if (!res.sessionVaultKeyRaw) return null;
    try {
      return await CryptoEngine.importKeyRaw(res.sessionVaultKeyRaw);
    } catch (e) {
      return null;
    }
  },

  async isUnlocked() {
    return !!(await this._getVaultKey());
  },

  // Reads + decrypts one persistent (chrome.storage.local) key. Transparently
  // migrates old plain-array data (from before notes were encrypted) into
  // the new encrypted format the first time it's read with the vault
  // unlocked. Throws NotesLockedError if the vault is locked and there's
  // encrypted (or not-yet-migrated) data to read.
  async _readEncrypted(storageKey) {
    const stored = await new Promise((resolve) => {
      chrome.storage.local.get([storageKey], (r) => resolve(r[storageKey]));
    });
    if (stored === undefined) return [];

    const key = await this._getVaultKey();

    if (Array.isArray(stored)) {
      // Pre-encryption plaintext data. Only ever migrate under an unlocked
      // session so the write-back is itself encrypted immediately.
      if (!key) throw new NotesLockedError();
      if (stored.length > 0) {
        const encrypted = await CryptoEngine.encrypt(stored, key);
        await new Promise((resolve) => chrome.storage.local.set({ [storageKey]: encrypted }, resolve));
      }
      return stored;
    }

    // New format: an encrypted base64 blob (string).
    if (!key) throw new NotesLockedError();
    return await CryptoEngine.decrypt(stored, key);
  },

  async _writeEncrypted(storageKey, value) {
    const key = await this._getVaultKey();
    if (!key) throw new NotesLockedError();
    const encrypted = await CryptoEngine.encrypt(value, key);
    return new Promise((resolve, reject) => {
      chrome.storage.local.set({ [storageKey]: encrypted }, () => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) { reject(new Error(err.message || "Failed to save encrypted notes")); return; }
        resolve(value);
      });
    });
  },

  async _getRaw(temporary) {
    if (temporary) {
      return new Promise((resolve) => {
        chrome.storage.session.get([this.SESSION_KEY], (result) => {
          resolve(Array.isArray(result[this.SESSION_KEY]) ? result[this.SESSION_KEY] : []);
        });
      });
    }
    return this._readEncrypted(this.LOCAL_KEY);
  },

  async _saveRaw(temporary, notes) {
    if (temporary) {
      return new Promise((resolve, reject) => {
        chrome.storage.session.set({ [this.SESSION_KEY]: notes }, () => {
          const err = chrome.runtime && chrome.runtime.lastError;
          if (err) { reject(new Error(err.message || "Failed to save temporary note")); return; }
          resolve(notes);
        });
      });
    }
    return this._writeEncrypted(this.LOCAL_KEY, notes);
  },

  async getAll() {
    const [local, session] = await Promise.all([this._getRaw(false), this._getRaw(true)]);
    return [...local, ...session];
  },

  // Finds which storage area a note lives in. Returns null if not found.
  async _locate(id) {
    const local = await this._getRaw(false);
    if (local.some((n) => n.id === id)) return { temporary: false, notes: local };
    const session = await this._getRaw(true);
    if (session.some((n) => n.id === id)) return { temporary: true, notes: session };
    return null;
  },

  async getById(id) {
    const loc = await this._locate(id);
    if (!loc) return null;
    return loc.notes.find((n) => n.id === id) || null;
  },

  async create({ type = "full", title = "", content = "", color = null, folder = null, pinnedUrl = null, temporary = false } = {}) {
    const rawExisting = await this._getRaw(temporary);
    // Storage corruption or a legacy malformed value must never turn the
    // New Note action into a null/array exception. Treat a non-array value
    // as an empty note collection and let the next encrypted write repair it.
    const existing = Array.isArray(rawExisting) ? rawExisting : [];
    const allNotes = await this.getAll();
    const stickyCount = (Array.isArray(allNotes) ? allNotes : []).filter((n) => n && n.type === "sticky").length;
    const note = {
      id: this._uid(),
      type,
      title: title || (type === "sticky" ? "" : "Untitled note"),
      content: typeof sanitizeRichHtml === "function" ? sanitizeRichHtml(content) : String(content || ""),
      color: color || this.STICKY_COLORS[stickyCount % this.STICKY_COLORS.length],
      tags: [],
      folder: folder || null,
      pinnedUrl: pinnedUrl || null,
      locked: false,
      pinned: false,
      temporary: !!temporary,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    existing.unshift(note);
    await this._saveRaw(temporary, existing);
    return note;
  },

  async update(id, patch) {
    const loc = await this._locate(id);
    if (!loc) return null;

    // Switching temporary <-> saved moves the note between storage areas.
    if (typeof patch.temporary === "boolean" && patch.temporary !== loc.temporary) {
      const note = loc.notes.find((n) => n.id === id);
      const updated = { ...note, ...patch, id: note.id, updatedAt: Date.now() };
      const remaining = loc.notes.filter((n) => n.id !== id);
      await this._saveRaw(loc.temporary, remaining);
      const target = await this._getRaw(patch.temporary);
      target.unshift(updated);
      await this._saveRaw(patch.temporary, target);
      return updated;
    }

    const idx = loc.notes.findIndex((n) => n.id === id);
    // Preserve the editor's already-normalized snapshot. A second sanitizer
    // pass here could strip content in some extension contexts.
    const safePatch = { ...patch };
    if (Object.prototype.hasOwnProperty.call(safePatch, "content")) {
      safePatch.content = String(safePatch.content ?? "");
    }
    loc.notes[idx] = { ...loc.notes[idx], ...safePatch, id: loc.notes[idx].id, updatedAt: Date.now() };
    await this._saveRaw(loc.temporary, loc.notes);
    return loc.notes[idx];
  },

  async remove(id) {
    const loc = await this._locate(id);
    if (!loc) return null;
    const filtered = loc.notes.filter((n) => n.id !== id);
    await this._saveRaw(loc.temporary, filtered);
    return filtered;
  },

  // ---------------- Trash ----------------
  async _getTrashRaw() {
    const trash = await this._readEncrypted(this.TRASH_KEY);
    return Array.isArray(trash) ? trash : [];
  },
  async _saveTrashRaw(trash) {
    return this._writeEncrypted(this.TRASH_KEY, trash);
  },

  // Moves a note out of its active list and into Trash, rather than
  // deleting it outright. Temporary (session-only) notes go to trash too -
  // trash itself always lives in chrome.storage.local (encrypted) so a
  // trashed note survives a browser restart even if it started out
  // temporary.
  async moveToTrash(id) {
    const loc = await this._locate(id);
    if (!loc) return null;
    const note = loc.notes.find((n) => n.id === id);
    if (!note) return null;
    const remaining = loc.notes.filter((n) => n.id !== id);
    await this._saveRaw(loc.temporary, remaining);
    const trash = await this._getTrashRaw();
    trash.push({ ...note, deletedAt: Date.now() });
    await this._saveTrashRaw(trash);
    return note;
  },

  async getTrash() {
    let trash = await this._getTrashRaw();
    const before = trash.length;
    trash = trash.filter((n) => (Date.now() - (n.deletedAt || 0)) < this.TRASH_RETENTION_MS);
    if (trash.length !== before) await this._saveTrashRaw(trash);
    return trash;
  },

  async restoreFromTrash(id) {
    const trash = await this._getTrashRaw();
    const note = trash.find((n) => n.id === id);
    if (!note) return null;
    await this._saveTrashRaw(trash.filter((n) => n.id !== id));
    const { deletedAt, ...clean } = note;
    const target = await this._getRaw(clean.temporary);
    target.unshift(clean);
    await this._saveRaw(clean.temporary, target);
    return clean;
  },

  async permanentlyDelete(id) {
    const trash = await this._getTrashRaw();
    await this._saveTrashRaw(trash.filter((n) => n.id !== id));
  },

  async emptyTrash() {
    await this._saveTrashRaw([]);
  },

  // ---------------- Folders ----------------
  // Stored as an explicit name list (not just derived from notes) so an
  // empty folder someone just created still shows up before any note is
  // filed into it. Encrypted along with everything else - folder names
  // ("Banking", "Medical", etc.) can themselves be sensitive.
  async getFolderNames() {
    return this._readEncrypted(this.FOLDERS_KEY);
  },

  async createFolder(name) {
    const clean = (name || "").trim();
    if (!clean) return null;
    const folders = await this.getFolderNames();
    if (!folders.includes(clean)) {
      folders.push(clean);
      await this._writeEncrypted(this.FOLDERS_KEY, folders);
    }
    return clean;
  },

  async renameFolder(oldName, newName) {
    const clean = (newName || "").trim();
    if (!clean || clean === oldName) return;
    const folders = (await this.getFolderNames()).map((f) => (f === oldName ? clean : f));
    await this._writeEncrypted(this.FOLDERS_KEY, [...new Set(folders)]);

    // Re-file every note (local + session) that was in the old folder.
    for (const temporary of [false, true]) {
      const notes = await this._getRaw(temporary);
      let changed = false;
      notes.forEach((n) => {
        if (n.folder === oldName) { n.folder = clean; changed = true; }
      });
      if (changed) await this._saveRaw(temporary, notes);
    }
  },

  // Deletes the folder itself; notes that were in it become Uncategorized
  // (folder: null) rather than being deleted.
  async deleteFolder(name) {
    const folders = (await this.getFolderNames()).filter((f) => f !== name);
    await this._writeEncrypted(this.FOLDERS_KEY, folders);
    for (const temporary of [false, true]) {
      const notes = await this._getRaw(temporary);
      let changed = false;
      notes.forEach((n) => {
        if (n.folder === name) { n.folder = null; changed = true; }
      });
      if (changed) await this._saveRaw(temporary, notes);
    }
  },

  async setFolder(id, folder) {
    return this.update(id, { folder: folder || null });
  },

  // ---------------- Tags ----------------
  async addTag(id, tag) {
    const clean = (tag || "").trim();
    if (!clean) return null;
    const note = await this.getById(id);
    if (!note) return null;
    const tags = Array.isArray(note.tags) ? note.tags.slice() : [];
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) tags.push(clean);
    return this.update(id, { tags });
  },

  async removeTag(id, tag) {
    const note = await this.getById(id);
    if (!note) return null;
    const tags = (note.tags || []).filter((t) => t !== tag);
    return this.update(id, { tags });
  },

  async togglePin(id) {
    const note = await this.getById(id);
    if (!note) return null;
    return this.update(id, { pinned: !note.pinned });
  },

  // Creates a fresh copy right next to the original - matches how
  // "Duplicate" works for a Vault login elsewhere in this extension.
  async duplicate(id) {
    const note = await this.getById(id);
    if (!note) return null;
    const copy = await this.create({
      type: note.type,
      title: (note.title || "Untitled") + " (copy)",
      content: note.content,
      color: note.color,
      folder: note.folder,
      temporary: note.temporary,
    });
    if (note.tags && note.tags.length) {
      await this.update(copy.id, { tags: [...note.tags] });
    }
    return this.getById(copy.id);
  },

  async convertToFull(id) {
    return this.update(id, { type: "full" });
  },

  // Moves a note between "Temporary" (session-only) and "Saved" (permanent).
  async setTemporary(id, temporary) {
    return this.update(id, { temporary: !!temporary });
  },

  async search(query, { type = null } = {}) {
    const notes = await this.getAll();
    const q = (query || "").trim().toLowerCase();
    return notes.filter((n) => {
      if (type && n.type !== type) return false;
      if (!q) return true;
      const hay = (n.title + " " + n.content + " " + (n.tags || []).join(" ")).toLowerCase();
      return hay.includes(q);
    });
  },

  async getForCurrentPage(url) {
    if (!url) return [];
    const notes = await this.getAll();
    return notes.filter((n) => n.type === "sticky" && n.pinnedUrl === url);
  },

  // Sort helper: pinned first, then most recently updated
  sortForDisplay(notes) {
    return [...notes].sort((a, b) => {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      return b.updatedAt - a.updatedAt;
    });
  },
};
