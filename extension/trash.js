/* PRO SECURITY v1.6.7 — trash hardening + metallic UI */
// ---- Unified Trash: Password Vault + Notes, organized as two folders you
// open to browse - matching the same folder pattern as the Notes app's own
// sidebar. Vault items stay encrypted the whole time - this page never
// sees their plaintext unless the vault happens to already be unlocked
// elsewhere, and even then only through background.js's message handlers,
// never by reading the encrypted blob directly. ----

const ICONS = {
  key: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="7.5" cy="14.5" r="3.3" stroke="currentColor" stroke-width="1.6"/><path d="M9.7 12.3L17.5 4.5M17.5 4.5H14M17.5 4.5V8M15 7L16.5 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M3 10h18" stroke="currentColor" stroke-width="1.6"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  folderKey: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  folderNote: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  chevronRight: '<svg class="tr-folder-chevron" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const VAULT_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let currentFolder = null; // 'vault' | 'notes' | null (top-level)

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}
function daysLeft(deletedAt, retentionMs) {
  return Math.max(0, Math.ceil((retentionMs - (Date.now() - (deletedAt || 0))) / 86400000));
}
async function safeTrashAction(action) {
  try {
    await action();
    return true;
  } catch (err) {
    console.error("PRO SECURITY Trash action failed:", err);
    try { await pvlAlert(err?.message || "Trash action failed. Please unlock the vault and try again."); } catch (_) {}
    return false;
  }
}
function itemRow(icon, title, meta, onRestore, onForget) {
  const row = document.createElement("div");
  row.className = "tr-item";
  row.innerHTML = `
    <div class="tr-item-icon">${icon}</div>
    <div class="tr-item-main">
      <div class="tr-item-title">${escapeHtml(title)}</div>
      <div class="tr-item-meta">${escapeHtml(meta)}</div>
    </div>
    <div class="tr-item-actions">
      <button class="restore">Restore</button>
      <button class="forget">Delete Forever</button>
    </div>`;
  row.querySelector(".restore").addEventListener("click", () => safeTrashAction(onRestore));
  row.querySelector(".forget").addEventListener("click", () => safeTrashAction(onForget));
  return row;
}

// ---- Theme ----
function applyTheme(name) {
  const valid = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];
  document.documentElement.setAttribute("data-theme", valid.includes(name) ? name : "lightgold");
}
chrome.storage.local.get(["dashboardTheme"], (r) => applyTheme(r.dashboardTheme));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.dashboardTheme) applyTheme(changes.dashboardTheme.newValue);
});

// ---- Data fetchers (each returns {locked?, items: [...]}) ----
async function fetchVaultTrash() {
  const res = await new Promise((resolve) => chrome.runtime.sendMessage({ action: "GET_VAULT_TRASH" }, resolve));
  if (!res || res.error || !res.isUnlocked) return { locked: true, items: [] };
  return { locked: false, items: Array.isArray(res.trash) ? res.trash : [] };
}
async function fetchNotesTrash() {
  try {
    const items = await NotesManager.getTrash();
    return { locked: false, items: Array.isArray(items) ? items : [] };
  } catch (err) {
    if (err && err.name === "NotesLockedError") return { locked: true, items: [] };
    throw err;
  }
}

// ---- Top-level folder grid ----
async function renderFolderGrid() {
  document.getElementById("folderGrid").classList.remove("hidden");
  document.getElementById("folderContents").classList.add("hidden");
  document.getElementById("trashHeaderTitle").textContent = "Trash";
  document.getElementById("trashIntro").classList.remove("hidden");
  currentFolder = null;

  const [vault, notes] = await Promise.all([fetchVaultTrash(), fetchNotesTrash()]);

  const folders = [
    { id: "vault", name: "Password Vault", icon: ICONS.folderKey, data: vault },
    { id: "notes", name: "Notes", icon: ICONS.folderNote, data: notes },
  ];

  const grid = document.getElementById("folderGrid");
  grid.innerHTML = "";
  folders.forEach((f) => {
    const meta = f.data.locked
      ? "Locked - unlock to view"
      : f.data.items.length === 0
        ? "Empty"
        : `${f.data.items.length} item${f.data.items.length === 1 ? "" : "s"}`;
    const btn = document.createElement("button");
    btn.className = "tr-folder";
    btn.innerHTML = `
      <div class="tr-folder-icon">${f.icon}</div>
      <div class="tr-folder-main">
        <div class="tr-folder-name">${f.name}</div>
        <div class="tr-folder-meta">${meta}</div>
      </div>
      ${ICONS.chevronRight}
    `;
    btn.addEventListener("click", () => openFolder(f.id));
    grid.appendChild(btn);
  });

  updateEmptyAllState(vault, notes);
}

function updateEmptyAllState(vault, notes) {
  const total = (vault.locked ? 0 : vault.items.length) + notes.items.length;
  document.getElementById("emptyAllBtn").disabled = total === 0;
}

// ---- Inside a folder ----
async function openFolder(folderId) {
  currentFolder = folderId;
  document.getElementById("folderGrid").classList.add("hidden");
  document.getElementById("folderContents").classList.remove("hidden");
  document.getElementById("trashIntro").classList.add("hidden");
  const titles = { vault: "Password Vault", notes: "Notes" };
  document.getElementById("trashHeaderTitle").textContent = "Trash — " + titles[folderId];
  await renderFolderItems();
}

async function renderFolderItems() {
  const container = document.getElementById("folderItemList");
  container.innerHTML = "";

  if (currentFolder === "vault") {
    const { locked, items } = await fetchVaultTrash();
    if (locked) {
      container.innerHTML = '<div class="tr-locked">Unlock the Password Vault to view or restore its trashed items.</div>';
      return;
    }
    if (items.length === 0) {
      container.innerHTML = '<div class="tr-empty-state">Nothing here.</div>';
      return;
    }
    items.forEach((item) => {
      const icon = item.__type === "login" ? ICONS.key : item.__type === "card" ? ICONS.card : ICONS.note;
      const left = daysLeft(item.deletedAt, VAULT_TRASH_RETENTION_MS);
      const typeLabel = item.__type === "login" ? "Login" : item.__type === "card" ? "Card" : "Secure note";
      container.appendChild(itemRow(
        icon, item.title || "Untitled", `${typeLabel} · ${left} day${left === 1 ? "" : "s"} left`,
        async () => {
          await new Promise((r) => chrome.runtime.sendMessage({ action: "RESTORE_VAULT_TRASH_ITEM", itemId: item.id }, r));
          renderFolderItems();
        },
        async () => {
          const ok = await pvlConfirm(`Permanently delete "${item.title || "this item"}"? This can't be undone.`, { danger: true, okLabel: "Delete Forever" });
          if (!ok) return;
          await new Promise((r) => chrome.runtime.sendMessage({ action: "DELETE_VAULT_TRASH_ITEM", itemId: item.id }, r));
          renderFolderItems();
        }
      ));
    });
    return;
  }

  if (currentFolder === "notes") {
    const { locked, items } = await fetchNotesTrash();
    if (locked) {
      container.innerHTML = '<div class="tr-locked">Unlock the Password Vault to view or restore trashed notes - they\'re encrypted with the same key.</div>';
      return;
    }
    const trash = [...items].sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
    if (trash.length === 0) {
      container.innerHTML = '<div class="tr-empty-state">Nothing here.</div>';
      return;
    }
    trash.forEach((note) => {
      const left = daysLeft(note.deletedAt, NotesManager.TRASH_RETENTION_MS);
      container.appendChild(itemRow(
        ICONS.note, note.title || "Untitled note", `Note · ${left} day${left === 1 ? "" : "s"} left`,
        async () => {
          try {
            await NotesManager.restoreFromTrash(note.id);
            renderFolderItems();
          } catch (err) {
            if (err && err.name === "NotesLockedError") { renderFolderItems(); return; }
            throw err;
          }
        },
        async () => {
          const ok = await pvlConfirm(`Permanently delete "${note.title || "this note"}"? This can't be undone.`, { danger: true, okLabel: "Delete Forever" });
          if (!ok) return;
          try {
            await NotesManager.permanentlyDelete(note.id);
            renderFolderItems();
          } catch (err) {
            if (err && err.name === "NotesLockedError") { renderFolderItems(); return; }
            throw err;
          }
        }
      ));
    });
    return;
  }
}

document.getElementById("backToFoldersBtn").addEventListener("click", renderFolderGrid);

document.getElementById("emptyAllBtn").addEventListener("click", async () => {
  const ok = await pvlConfirm("Permanently empty ALL trash — Password Vault and Notes? This can't be undone.", { danger: true, okLabel: "Delete All" });
  if (!ok) return;
  await new Promise((resolve) => chrome.runtime.sendMessage({ action: "EMPTY_VAULT_TRASH" }, () => resolve()));
  try {
    await NotesManager.emptyTrash();
  } catch (err) {
    if (!(err && err.name === "NotesLockedError")) throw err;
    // Notes trash is encrypted and the vault is locked - Vault trash still
    // got emptied above; Notes trash will need the vault unlocked first.
  }
  if (currentFolder) renderFolderItems();
  safeTrashAction(renderFolderGrid);
});

safeTrashAction(renderFolderGrid);
