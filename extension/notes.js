/* PRO SECURITY v1.6.5 — Notes create bug fix */
// ---- PRO NOTES: page-view logic ----
// Mirrors vault.html's iframe pattern: this page lives inside dashboard.html
// and receives theme updates via postMessage, same as vault.js does.

const PN_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  if (e.data && e.data.type === "PVL_THEME") {
    document.documentElement.setAttribute("data-theme", PN_VALID_THEMES.includes(e.data.theme) ? e.data.theme : "lightgold");
  }
});

// Read the theme directly on every load, standalone tab or iframe alike -
// don't rely solely on the parent dashboard's postMessage. If this page is
// still loading when the dashboard fires its one-time theme broadcast (a
// real race, since dashboard.html's iframes all start loading immediately
// but don't finish at the same time), that message is silently lost and
// this would otherwise be stuck on the default theme instead of whatever
// the user actually picked.
chrome.storage.local.get(["dashboardTheme"], (stored) => {
  document.documentElement.setAttribute("data-theme", PN_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
});

const EMOJI_SET = ["😀","😂","😍","👍","🙏","🎉","🔥","💡","✅","❌","⭐","❤️","😢","😮","🤔","🚀","📌","📎","⏰","💰","📅","🔒","⚠️","👀"];

let notesCache = [];
let activeNoteId = null;
let activeFilter = "all";
let activeFolder = "__all__"; // "__all__" | "__none__" (uncategorized) | folder name
let saveTimer = null;
let saveInFlight = Promise.resolve();
let saveGeneration = 0;
let selectMode = false;
let selectedIds = new Set();

const els = {
  list: document.getElementById("notesList"),
  search: document.getElementById("searchInput"),
  filterTabs: document.getElementById("filterTabs"),
  folderItems: document.getElementById("folderItems"),
  newFolderBtn: document.getElementById("newFolderBtn"),
  folderToggleBtn: document.getElementById("folderToggleBtn"),
  folderRow: document.getElementById("folderRow"),
  tagToggleBtn: document.getElementById("tagToggleBtn"),
  tagsRow: document.getElementById("tagsRow"),
  folderSelect: document.getElementById("folderSelect"),
  tagChips: document.getElementById("tagChips"),
  tagInput: document.getElementById("tagInput"),
  newStickyBtn: document.getElementById("newStickyBtn"),
  newFullBtn: document.getElementById("newFullBtn"),
  pnFab: document.getElementById("pnFab"),
  fabMainBtn: document.getElementById("fabMainBtn"),
  selectModeBtn: document.getElementById("selectModeBtn"),
  bulkBar: document.getElementById("bulkBar"),
  bulkCount: document.getElementById("bulkCount"),
  bulkFolderSelect: document.getElementById("bulkFolderSelect"),
  bulkDeleteBtn: document.getElementById("bulkDeleteBtn"),
  bulkCancelBtn: document.getElementById("bulkCancelBtn"),
  placeholder: document.getElementById("editorPlaceholder"),
  editorActive: document.getElementById("editorActive"),
  titleInput: document.getElementById("titleInput"),
  body: document.getElementById("noteBody"),
  colorRow: document.getElementById("colorRow"),
  swatches: document.getElementById("swatches"),
  tempRow: document.getElementById("tempRow"),
  tempToggle: document.getElementById("tempToggle"),
  floatBtn: document.getElementById("floatBtn"),
  richToolbar: document.getElementById("richToolbar"),
  pinBtn: document.getElementById("pinBtn"),
  convertBtn: document.getElementById("convertBtn"),
  exportBtn: document.getElementById("exportBtn"),
  exportMenu: document.getElementById("exportMenu"),
  exportTxtBtn: document.getElementById("exportTxtBtn"),
  exportDocxBtn: document.getElementById("exportDocxBtn"),
  deleteBtn: document.getElementById("deleteBtn"),
  closeNoteBtn: document.getElementById("closeNoteBtn"),
  saveStatus: document.getElementById("saveStatus"),
  manualSaveBtn: document.getElementById("manualSaveBtn"),
  fmtBlock: document.getElementById("fmtBlock"),
  fontFamily: document.getElementById("fontFamily"),
  setDefaultFontBtn: document.getElementById("setDefaultFontBtn"),
  fontSizeDownBtn: document.getElementById("fontSizeDownBtn"),
  fontSizeUpBtn: document.getElementById("fontSizeUpBtn"),
  textColor: document.getElementById("textColor"),
  textColorBtn: document.getElementById("textColorBtn"),

  highlightColor: document.getElementById("highlightColor"),
  highlightBtn: document.getElementById("highlightBtn"),

  undoBtn: document.getElementById("undoBtn"),
  redoBtn: document.getElementById("redoBtn"),
  indentBtn: document.getElementById("indentBtn"),
  outdentBtn: document.getElementById("outdentBtn"),
  emojiToggle: document.getElementById("emojiToggle"),
  emojiPop: document.getElementById("emojiPop"),
  maskBtn: document.getElementById("maskBtn"),
  clearFormatBtn: document.getElementById("clearFormatBtn"),
  imageBtn: document.getElementById("imageBtn"),
  imageFileInput: document.getElementById("imageFileInput"),
  quoteBtn: document.getElementById("quoteBtn"),
  linkBtn: document.getElementById("linkBtn"),
  unlinkBtn: document.getElementById("unlinkBtn"),
  hrBtn: document.getElementById("hrBtn"),
};

// Notes formatting preferences
const NOTES_DEFAULT_FONT_KEY = "proSecurity.notes.defaultFont";
const DEFAULT_NOTE_FONT = localStorage.getItem(NOTES_DEFAULT_FONT_KEY) || "Inter";
if (els.fontFamily) els.fontFamily.value = DEFAULT_NOTE_FONT;
if (els.setDefaultFontBtn && localStorage.getItem(NOTES_DEFAULT_FONT_KEY)) els.setDefaultFontBtn.classList.add("active");

function applyDefaultFontToEditor() {
  if (!els.body) return;
  const defaultFont = localStorage.getItem(NOTES_DEFAULT_FONT_KEY) || "Inter";
  els.body.style.fontFamily = defaultFont;
  if (els.fontFamily) els.fontFamily.value = defaultFont;
}

// ---------------------------------------------------------------------
// List rendering
// ---------------------------------------------------------------------

// Shown whenever a NotesManager call reports the vault is locked (saved
// notes are encrypted with the vault key - see notes-lib.js). Temporary/
// session notes never trigger this since they're never encrypted.
function showNotesLockedOverlay(locked) {
  document.getElementById("pnLockedOverlay").classList.toggle("hidden", !locked);
}

async function refreshList() {
  let notes;
  try {
    const q = els.search.value.trim();
    notes = q ? await NotesManager.search(q) : await NotesManager.getAll();
    showNotesLockedOverlay(false);
  } catch (err) {
    if (err && err.name === "NotesLockedError") {
      showNotesLockedOverlay(true);
      return;
    }
    throw err;
  }

  if (activeFilter === "pinned") notes = notes.filter((n) => n.pinned);

  if (activeFolder === "__none__") notes = notes.filter((n) => !n.folder);
  else if (activeFolder !== "__all__") notes = notes.filter((n) => n.folder === activeFolder);

  notes = NotesManager.sortForDisplay(notes);
  notesCache = notes;
  renderList(notes);
  await refreshFolderSidebar();
}

async function refreshFolderSidebar() {
  let folderNames, allNotes;
  try {
    [folderNames, allNotes] = await Promise.all([NotesManager.getFolderNames(), NotesManager.getAll()]);
  } catch (err) {
    if (err && err.name === "NotesLockedError") { showNotesLockedOverlay(true); return; }
    throw err;
  }
  const counts = {};
  let uncategorized = 0;
  allNotes.forEach((n) => {
    if (n.folder) counts[n.folder] = (counts[n.folder] || 0) + 1;
    else uncategorized++;
  });
  // Include any folder names actually in use even if not in the stored list
  // (defensive - keeps things consistent if storage ever drifts).
  Object.keys(counts).forEach((f) => { if (!folderNames.includes(f)) folderNames.push(f); });

  els.folderItems.innerHTML = "";
  const makeItem = (label, value, count) => {
    const item = document.createElement("div");
    item.className = "pn-folder-item" + (activeFolder === value ? " active" : "");
    item.innerHTML = `<span class="pn-folder-name"><span class="material-symbols-rounded" style="font-size:13px;vertical-align:-2px;">${PVL_ICON.folder}</span> ${escapeHtml(label)}</span><span class="pn-folder-count">${count}</span>`;
    item.addEventListener("click", () => {
      activeFolder = value;
      refreshList();
    });
    return item;
  };
  els.folderItems.appendChild(makeItem("All Notes", "__all__", allNotes.length));
  folderNames.forEach((f) => els.folderItems.appendChild(makeItem(f, f, counts[f] || 0)));
  els.folderItems.appendChild(makeItem("Uncategorized", "__none__", uncategorized));

  // Keep the editor's folder <select> in sync too.
  const currentSelectValue = els.folderSelect.value;
  els.folderSelect.innerHTML = '<option value="">No folder</option>' +
    folderNames.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join("");
  if (folderNames.includes(currentSelectValue)) els.folderSelect.value = currentSelectValue;

  // Keep the bulk-action "Move to…" dropdown in sync too.
  els.bulkFolderSelect.innerHTML = '<option value="" selected disabled>Move to…</option>' +
    '<option value="__none__">Uncategorized</option>' +
    folderNames.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join("");
}

function stripHtml(html) {
  const tmp = document.createElement("div");
  tmp.innerHTML = html || "";
  return tmp.textContent || "";
}

const PN_TYPE_ICON = {
  sticky: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6.5 4.5h11a2 2 0 0 1 2 2v6.2L13.7 19H6.5a2 2 0 0 1-2-2v-10.5a2 2 0 0 1 2-2z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M13.7 19v-4.5a1.5 1.5 0 0 1 1.5-1.5h4.3" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  full: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M7 3.5H14.5L18.5 7.5V19.5C18.5 20.05 18.05 20.5 17.5 20.5H7C6.45 20.5 6 20.05 6 19.5V4.5C6 3.95 6.45 3.5 7 3.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M14.5 3.5V7.5H18.5" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8.5 12H15.5M8.5 15H15.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
};

function renderList(notes) {
  els.list.classList.toggle("select-mode", selectMode);
  if (!notes.length) {
    els.list.innerHTML = `<p class="pn-empty muted">No notes yet — create your first one. Agar search ki hai to search clear karke dekho.</p>`;
    return;
  }
  els.list.innerHTML = "";
  notes.forEach((n) => {
    const isSticky = false; // sticky UI removed; data preserved
    const card = document.createElement("div");
    card.className = "pn-note-card" + (isSticky ? " pn-sticky-card" : " pn-full-card") + (n.id === activeNoteId ? " active" : "") + (selectedIds.has(n.id) ? " selected" : "");
    card.dataset.type = n.type;
    if (isSticky) card.style.setProperty("--card-color", n.color);
    const preview = escapeHtml(stripHtml(String(n.content||'').replace(/<[^>]*class="[^"]*pn-mask[^"]*"[^>]*>[\s\S]*?<\/[^>]+>/gi, '••••••'))).slice(0, 140) || "No additional text";
    card.innerHTML = `
      <input type="checkbox" class="pn-card-checkbox" ${selectedIds.has(n.id) ? "checked" : ""}>
      <div class="pn-card-body">
        ${n.pinned ? `<span class="pn-card-pin"><span class="material-symbols-rounded" style="font-size:11px;">${PVL_ICON.pin}</span></span>` : ""}
        <div class="pn-card-type"><span class="pn-card-type-icon">${PN_TYPE_ICON[isSticky ? "sticky" : "full"]}</span><span class="pn-card-type-title">${escapeHtml(n.title) || "(untitled)"}</span>${n.temporary ? '<span class="pn-card-badge">Temp</span>' : ""}</div>
        <div class="pn-card-meta"><span class="pn-card-date">${formatTime(n.updatedAt)}</span><span class="pn-card-preview">${preview}</span></div>
      </div>
    `;
    const checkbox = card.querySelector(".pn-card-checkbox");
    checkbox.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSelect(n.id, checkbox.checked);
    });
    card.addEventListener("click", () => {
      if (selectMode) {
        checkbox.checked = !checkbox.checked;
        toggleSelect(n.id, checkbox.checked);
      } else {
        selectNote(n.id);
      }
    });
    card.addEventListener("contextmenu", (e) => {
      pvlContextMenu(e, [
        {
          label: "Open",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
          onClick: () => selectNote(n.id),
        },
        {
          label: n.pinned ? "Unpin" : "Pin",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 2.5l2 5 5 .8-3.6 3.5.9 5-4.3-2.3-4.3 2.3.9-5L5 8.3l5-.8z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
          onClick: async () => { await NotesManager.togglePin(n.id); refreshList(); },
        },
        null,
        {
          label: "Duplicate",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="8" y="8" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.6"/></svg>',
          onClick: async () => { await NotesManager.duplicate(n.id); refreshList(); },
        },
        {
          label: "Export as Text (.txt)",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 15V4M12 4L8 8M12 4l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 15v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
          onClick: () => exportNoteAsText(n),
        },
        null,
        {
          label: "Move to Trash",
          danger: true,
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 7h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M9 7v11.5a1.3 1.3 0 0 0 1.3 1.3h3.4A1.3 1.3 0 0 0 15 18.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
          onClick: async () => {
            const ok = await pvlConfirm("Move this note to Trash? You can restore it from the Trash tab within 30 days.", { danger: true, okLabel: "Move to Trash" });
            if (!ok) return;
            await NotesManager.moveToTrash(n.id);
            if (n.id === activeNoteId) closeEditor();
            refreshList();
          },
        },
      ]);
    });
    els.list.appendChild(card);
  });
}

function toggleSelect(id, isSelected) {
  if (isSelected) selectedIds.add(id);
  else selectedIds.delete(id);
  updateBulkBar();
  renderList(notesCache);
}

function updateBulkBar() {
  els.bulkCount.textContent = `${selectedIds.size} selected`;
  els.bulkBar.classList.toggle("hidden", !selectMode);
}

els.selectModeBtn.addEventListener("click", () => {
  selectMode = !selectMode;
  els.selectModeBtn.classList.toggle("active", selectMode);
  if (!selectMode) selectedIds.clear();
  updateBulkBar();
  renderList(notesCache);
});

els.bulkCancelBtn.addEventListener("click", () => {
  selectMode = false;
  selectedIds.clear();
  els.selectModeBtn.classList.remove("active");
  updateBulkBar();
  renderList(notesCache);
});

els.bulkDeleteBtn.addEventListener("click", async () => {
  if (!selectedIds.size) return;
  const count = selectedIds.size;
  const ok = await pvlConfirm(`Move ${count} selected note${count > 1 ? "s" : ""} to Trash?`, { danger: true, okLabel: "Move to Trash" });
  if (!ok) return;
  for (const id of selectedIds) {
    await NotesManager.moveToTrash(id);
    if (id === activeNoteId) closeEditor();
  }
  selectedIds.clear();
  updateBulkBar();
  await refreshList();
});

els.bulkFolderSelect.addEventListener("change", async () => {
  const value = els.bulkFolderSelect.value;
  if (!value || !selectedIds.size) return;
  const folder = value === "__none__" ? null : value;
  for (const id of selectedIds) {
    await NotesManager.setFolder(id, folder);
  }
  els.bulkFolderSelect.value = "";
  await refreshList();
});

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str || "";
  return d.innerHTML;
}

// Closes whichever note is open and returns to the placeholder state.
// Used by the explicit Close button, and also after Delete, so the FAB
// and empty-state placeholder come back the same way in both cases.
function closeEditor() {
  reMaskAll();
  closeFolderPopover();
  closeTagPopover();
  activeNoteId = null;
  els.editorActive.classList.add("hidden");
  els.placeholder.classList.remove("hidden");
  els.pnFab.classList.remove("hidden");
  renderList(notesCache);
}

// ---------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------
async function selectNote(id) {
  if (activeNoteId && activeNoteId !== id) await flushPendingSave();
  reMaskAll();
  closeFolderPopover();
  closeTagPopover();
  activeNoteId = id;
  const note = await NotesManager.getById(id);
  if (!note) return;

  els.placeholder.classList.add("hidden");
  els.editorActive.classList.remove("hidden");
  els.pnFab.classList.add("hidden");

  const isSticky = false; // sticky UI removed v2.5.9; old notes open as normal notes
  els.editorActive.classList.toggle("sticky-mode", isSticky);
  els.colorRow.classList.toggle("hidden", !isSticky);
  els.tempRow.classList.toggle("hidden", !isSticky);
  els.floatBtn.classList.toggle("hidden", !isSticky);
  els.richToolbar.classList.toggle("hidden", isSticky);
  els.convertBtn.classList.toggle("hidden", !isSticky);

  els.titleInput.value = note.title || "";
  els.body.innerHTML = sanitizeRichHtml(note.content || "");
  applyDefaultFontToEditor();
  els.tempToggle.checked = !!note.temporary;
  if (isSticky) {
    els.body.style.setProperty("--card-color", note.color);
  }
  els.pinBtn.classList.toggle("active", !!note.pinned);
  renderSwatches(note);
  await refreshFolderSidebar(); // ensures folderSelect options are current before we set its value
  els.folderSelect.value = note.folder || "";
  els.folderToggleBtn.classList.toggle("has-value", !!note.folder);
  renderTagChips(note);
  refreshList();
}

function renderTagChips(note) {
  els.tagChips.innerHTML = "";
  els.tagToggleBtn.classList.toggle("has-value", !!(note.tags && note.tags.length));
  (note.tags || []).forEach((tag) => {
    const chip = document.createElement("span");
    chip.className = "pn-tag-chip removable";
    chip.innerHTML = `${escapeHtml(tag)} <span class="pn-tag-x material-symbols-rounded" style="font-size:11px;" title="Remove tag">${PVL_ICON.close}</span>`;
    chip.querySelector(".pn-tag-x").addEventListener("click", async () => {
      await NotesManager.removeTag(note.id, tag);
      const updated = await NotesManager.getById(note.id);
      renderTagChips(updated);
      refreshList();
    });
    els.tagChips.appendChild(chip);
  });
}

function renderSwatches(note) {
  els.swatches.innerHTML = "";
  const isPreset = NotesManager.STICKY_COLORS.includes(note.color);
  NotesManager.STICKY_COLORS.forEach((c) => {
    const dot = document.createElement("div");
    dot.className = "pn-swatch" + (note.color === c ? " active" : "");
    dot.style.background = c;
    dot.addEventListener("click", async () => {
      await NotesManager.update(note.id, { color: c });
      note.color = c;
      els.body.style.setProperty("--card-color", c);
      renderSwatches(note);
      refreshList();
    });
    els.swatches.appendChild(dot);
  });

  // Custom color: rainbow dot opens the native color picker, for any
  // color beyond the 6 presets above.
  const customWrap = document.createElement("div");
  customWrap.className = "pn-swatch-custom-wrap";
  const customDot = document.createElement("div");
  customDot.className = "pn-swatch-custom" + (!isPreset ? " active" : "");
  if (!isPreset) customDot.style.background = note.color;
  const customInput = document.createElement("input");
  customInput.type = "color";
  customInput.className = "pn-swatch-custom-input";
  customInput.value = isPreset ? "#000000" : note.color;
  customInput.title = "Custom color";
  customInput.addEventListener("input", () => {
    const c = customInput.value;
    note.color = c;
    els.body.style.setProperty("--card-color", c);
    customDot.style.background = c;
  });
  customInput.addEventListener("change", async () => {
    const c = customInput.value;
    await NotesManager.update(note.id, { color: c });
    note.color = c;
    els.body.style.setProperty("--card-color", c);
    renderSwatches(note);
    refreshList();
  });
  customWrap.appendChild(customDot);
  customWrap.appendChild(customInput);
  els.swatches.appendChild(customWrap);
}

function getEditorContentForSave() {
  const rawHtml = String(els.body.innerHTML ?? "");
  const plainText = String(els.body.innerText ?? els.body.textContent ?? "");
  let content = "";
  try {
    content = typeof sanitizeRichHtml === "function" ? sanitizeRichHtml(rawHtml) : rawHtml;
  } catch (err) {
    console.warn("Notes normalization failed; saving fallback", err);
    content = rawHtml;
  }
  if (!String(content).trim() && plainText.trim()) {
    content = plainText.split(/\n/).map(line => `<div>${escapeHtml(line)}</div>`).join("");
  }
  return String(content);
}
function scheduleSave() {
  // Keep the save timer tied to the note that actually changed. This prevents a
  // delayed autosave from ever crossing into another note during rapid switching.
  const scheduledNoteId = activeNoteId;
  if (!scheduledNoteId) return;
  els.saveStatus.textContent = "Unsaved — auto-saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (activeNoteId === scheduledNoteId) doSave().catch(() => {});
  }, 500);
}

async function doSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const noteId = activeNoteId;
  if (!noteId) return false;
  const payload = {
    title: els.titleInput.value,
    content: getEditorContentForSave(),
  };
  const generation = ++saveGeneration;
  saveInFlight = saveInFlight.catch(() => {}).then(async () => {
    try {
      const updated = await NotesManager.update(noteId, payload);
      if (!updated) throw new Error("Note no longer exists");
      const verified = await NotesManager.getById(noteId);
      if (!verified) throw new Error("Saved note could not be reloaded");
      if (payload.content.trim() && !String(verified.content || "").trim()) {
        throw new Error("Note content was not persisted");
      }
      const cacheIndex = notesCache.findIndex(n => n.id === noteId);
      if (cacheIndex >= 0) notesCache[cacheIndex] = verified;
      if (activeNoteId === noteId && generation === saveGeneration) els.saveStatus.textContent = "Saved";
      refreshList().catch(() => {});
      return true;
    } catch (err) {
      if (err && err.name === "NotesLockedError") {
        if (activeNoteId === noteId) {
          els.saveStatus.textContent = "Vault locked — not saved";
          showNotesLockedOverlay(true);
        }
        return false;
      }
      if (activeNoteId === noteId) els.saveStatus.textContent = "Save failed — try again";
      console.error("PRO Notes save failed", err);
      return false;
    }
  });
  return saveInFlight;
}

async function flushPendingSave() {
  if (saveTimer) clearTimeout(saveTimer);
  return doSave();
}

els.titleInput.addEventListener("input", scheduleSave);
els.body.addEventListener("input", scheduleSave);
els.body.addEventListener("paste", () => setTimeout(scheduleSave, 0));
els.manualSaveBtn.addEventListener("click", async () => {
  els.saveStatus.textContent = "Saving…";
  els.manualSaveBtn.disabled = true;
  try { await doSave(); } finally { els.manualSaveBtn.disabled = false; }
});
window.addEventListener("pagehide", () => {
  if (saveTimer) { clearTimeout(saveTimer); doSave().catch(() => {}); }
});


els.pinBtn.addEventListener("click", async () => {
  if (!activeNoteId) return;
  const updated = await NotesManager.togglePin(activeNoteId);
  els.pinBtn.classList.toggle("active", !!updated.pinned);
  refreshList();
});

els.folderSelect.addEventListener("change", async () => {
  if (!activeNoteId) return;
  await NotesManager.setFolder(activeNoteId, els.folderSelect.value || null);
  els.folderToggleBtn.classList.toggle("has-value", !!els.folderSelect.value);
  els.folderRow.classList.add("hidden");
  els.folderToggleBtn.classList.remove("active");
  refreshList();
});

els.tagInput.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (!activeNoteId || !els.tagInput.value.trim()) return;
  const updated = await NotesManager.addTag(activeNoteId, els.tagInput.value);
  els.tagInput.value = "";
  if (updated) renderTagChips(updated);
  refreshList();
});

// ---------------------------------------------------------------------
// Folder / Tag popovers - compact toggles in the top action bar instead
// of permanent full-width rows. Same open/close pattern as the emoji
// picker: click the icon to open, click elsewhere (or the icon again)
// to close; only one popover open at a time.
// ---------------------------------------------------------------------
function closeFolderPopover() { els.folderRow.classList.add("hidden"); els.folderToggleBtn.classList.remove("active"); }
function closeTagPopover() { els.tagsRow.classList.add("hidden"); els.tagToggleBtn.classList.remove("active"); }

els.folderToggleBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  closeTagPopover();
  const opening = els.folderRow.classList.contains("hidden");
  els.folderRow.classList.toggle("hidden", !opening);
  els.folderToggleBtn.classList.toggle("active", opening);
});

els.tagToggleBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  closeFolderPopover();
  const opening = els.tagsRow.classList.contains("hidden");
  els.tagsRow.classList.toggle("hidden", !opening);
  els.tagToggleBtn.classList.toggle("active", opening);
  if (opening) els.tagInput.focus();
});

document.addEventListener("click", (e) => {
  if (!els.folderRow.contains(e.target) && e.target !== els.folderToggleBtn && !els.folderToggleBtn.contains(e.target)) closeFolderPopover();
  if (!els.tagsRow.contains(e.target) && e.target !== els.tagToggleBtn && !els.tagToggleBtn.contains(e.target)) closeTagPopover();
});

els.newFolderBtn.addEventListener("click", async () => {
  const name = await pvlPrompt("New folder name:", { inputType: "text", inputPlaceholder: "Folder name", okLabel: "Create" });
  if (!name || !name.trim()) return;
  await NotesManager.createFolder(name);
  refreshList();
});

els.convertBtn.addEventListener("click", async () => {
  if (!activeNoteId) return;
  await NotesManager.convertToFull(activeNoteId);
  selectNote(activeNoteId);
});

els.tempToggle.addEventListener("change", async () => {
  if (!activeNoteId) return;
  await NotesManager.setTemporary(activeNoteId, els.tempToggle.checked);
  refreshList();
});

els.floatBtn.addEventListener("click", () => {
  if (!activeNoteId) return;
  chrome.runtime.sendMessage({ action: "STICKY_OPEN", noteId: activeNoteId });
});


// Microsoft Word .docx export. This creates a standards-compliant OOXML
// package locally, so the extension does not need an external library or
// internet access. Basic headings, lists, bold/italic/underline/strike,
// text color, highlight and font families are preserved.
function xmlEscape(v) {
  return String(v ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[c]));
}
function safeFileName(title) { return (title || "note").replace(/[\\/:*?"<>|]/g, "_").slice(0,80) || "note"; }
function hexToWordColor(v) { const m = String(v || "").match(/#?([0-9a-f]{6})/i); return m ? m[1].toUpperCase() : null; }
function cssColorToHex(v) {
  if (!v) return null;
  const direct = hexToWordColor(v); if (direct) return direct;
  const m = String(v).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  return m ? [m[1],m[2],m[3]].map(n => Number(n).toString(16).padStart(2,"0")).join("").toUpperCase() : null;
}
function crc32(bytes) {
  let c = -1;
  for (let i=0;i<bytes.length;i++) { c ^= bytes[i]; for(let k=0;k<8;k++) c=(c>>>1)^((c&1)?0xEDB88320:0); }
  return (c ^ -1) >>> 0;
}
function makeZip(files) {
  const enc = new TextEncoder(), parts=[], central=[]; let offset=0;
  const u16=n=>[n&255,(n>>>8)&255], u32=n=>[n&255,(n>>>8)&255,(n>>>16)&255,(n>>>24)&255];
  for (const [name, data] of Object.entries(files)) {
    const nameBytes=enc.encode(name), bytes=data instanceof Uint8Array?data:enc.encode(data), crc=crc32(bytes), size=bytes.length;
    const local=Uint8Array.from([...u32(0x04034b50),...u16(20),...u16(0),...u16(0),...u16(0),...u16(0),...u32(crc),...u32(size),...u32(size),...u16(nameBytes.length),...u16(0),...nameBytes,...bytes]);
    parts.push(local);
    central.push(Uint8Array.from([...u32(0x02014b50),...u16(20),...u16(20),...u16(0),...u16(0),...u16(0),...u16(0),...u32(crc),...u32(size),...u32(size),...u16(nameBytes.length),...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(offset),...nameBytes]));
    offset += local.length;
  }
  const centralSize=central.reduce((n,a)=>n+a.length,0), end=Uint8Array.from([...u32(0x06054b50),...u16(0),...u16(0),...u16(files && Object.keys(files).length),...u16(Object.keys(files).length),...u32(centralSize),...u32(offset),...u16(0)]);
  return new Blob([...parts,...central,end], {type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
}
function exportNoteAsDocx(note) {
  const holder=document.createElement("div"); holder.innerHTML=note.content||"";
  const runXml=(node, fmt={})=>{
    if(node.nodeType===Node.TEXT_NODE){ const t=node.nodeValue.replace(/\r?\n/g," "); if(!t) return ""; let r=""; if(fmt.bold)r+="<w:b/>"; if(fmt.italic)r+="<w:i/>"; if(fmt.underline)r+='<w:u w:val="single"/>'; if(fmt.strike)r+="<w:strike/>"; if(fmt.color)r+=`<w:color w:val="${fmt.color}"/>`; if(fmt.highlight)r+=`<w:shd w:val="clear" w:fill="${fmt.highlight}"/>`; if(fmt.font)r+=`<w:rFonts w:ascii="${xmlEscape(fmt.font)}" w:hAnsi="${xmlEscape(fmt.font)}"/>`; if(fmt.size)r+=`<w:sz w:val="${fmt.size}"/><w:szCs w:val="${fmt.size}"/>`; return `<w:r>${r?`<w:rPr>${r}</w:rPr>`:""}<w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r>`; }
    if(node.nodeType!==Node.ELEMENT_NODE) return "";
    const tag=node.tagName.toLowerCase(), st=getComputedStyle(node), next={...fmt};
    if(["b","strong"].includes(tag)||parseInt(st.fontWeight)>=600)next.bold=true; if(["i","em"].includes(tag)||st.fontStyle==="italic")next.italic=true; if(tag==="u"||st.textDecorationLine.includes("underline"))next.underline=true; if(["s","strike","del"].includes(tag)||st.textDecorationLine.includes("line-through"))next.strike=true;
    next.color=cssColorToHex(node.style.color)||fmt.color; next.highlight=cssColorToHex(node.style.backgroundColor)||fmt.highlight; next.font=node.style.fontFamily ? node.style.fontFamily.replace(/["']/g,"").split(",")[0].trim() : fmt.font;
    // Preserve the A-/A+ font-size the user applied in the editor (Chrome's
    // increaseFontSize/decreaseFontSize wraps text in <font size> tags, which
    // getComputedStyle resolves to an actual px value here) - convert px to
    // OOXML half-points (1pt = 20 twips, but w:sz is in half-points: pt*2).
    const px = parseFloat(st.fontSize); if (px) { const halfPt = Math.round(px * 1.5); if (halfPt !== 22) next.size = halfPt; }
    if(tag==="br") return "<w:r><w:br/></w:r>";
    return Array.from(node.childNodes).map(n=>runXml(n,next)).join("");
  };
  const paras=[];
  const HEADING_SPACING = { H1: 150, H2: 120, H3: 90 }; // twips, matches .pn-body h1/h2/h3 CSS margins (10px/8px/6px ≈ 150/120/90 twips)
  const pushPara=(el, style="", num="")=>{ const runs=Array.from(el.childNodes).map(n=>runXml(n)).join("") || "<w:r><w:t></w:t></w:r>"; const sp=HEADING_SPACING[style]; const spacingXml = sp ? `<w:spacing w:before="${sp}" w:after="${sp}"/>` : ""; const pPr=(style?`<w:pStyle w:val="${style}"/>`:"")+spacingXml+(num?`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>`:"")+(el.style.textIndent?`<w:ind w:firstLine="${Math.round(parseFloat(el.style.textIndent)*15)}"/>`:""); paras.push(`<w:p>${pPr?`<w:pPr>${pPr}</w:pPr>`:""}${runs}</w:p>`); };
  const walk=(node)=>{ if(node.nodeType!==Node.ELEMENT_NODE)return; const tag=node.tagName.toLowerCase(); if(/^h[1-3]$/.test(tag)){pushPara(node,tag.toUpperCase());return;} if(["p","div","blockquote"].includes(tag)){pushPara(node);return;} if(tag==="ul"||tag==="ol"){Array.from(node.children).filter(x=>x.tagName==="LI").forEach(li=>pushPara(li,"",tag==="ol"?2:1));return;} Array.from(node.children).forEach(walk); };
  Array.from(holder.children).forEach(walk); if(!paras.length) pushPara(holder);
  const title=note.title||"Untitled note", now=new Date().toISOString();
  const files={
    "[Content_Types].xml":'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    "_rels/.rels":'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    "docProps/core.xml":`<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(title)}</dc:title><dc:creator>PRO SECURITY</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`,
    "word/_rels/document.xml.rels":'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>',
    "word/numbering.xml":'<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    "word/styles.xml":'<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Inter" w:hAnsi="Inter" w:cs="Inter"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="396" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="396" w:lineRule="auto"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="H1"><w:name w:val="Heading 1"/><w:pPr><w:spacing w:before="150" w:after="150" w:line="396" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="H2"><w:name w:val="Heading 2"/><w:pPr><w:spacing w:before="120" w:after="120" w:line="396" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="H3"><w:name w:val="Heading 3"/><w:pPr><w:spacing w:before="90" w:after="90" w:line="396" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style></w:styles>',
    "word/document.xml":`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="H1"/><w:spacing w:before="0" w:after="150"/></w:pPr><w:r><w:rPr><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>${xmlEscape(title)}</w:t></w:r></w:p>${paras.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
  };
  const blob=makeZip(files), url=URL.createObjectURL(blob), a=document.createElement("a"); a.href=url; a.download=`${safeFileName(title)}.docx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),5000);
}

// Exports a note as a plain .txt file - strips HTML formatting down to
// readable text (paragraphs/line breaks preserved, everything else - bold,
// colors, images - dropped, since a .txt file can't carry any of that
// anyway). Shared by the editor toolbar button and the right-click menu.
function exportNoteAsText(note) {
  const holder = document.createElement("div");
  holder.innerHTML = note.content || "";
  holder.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  holder.querySelectorAll("div, p").forEach((el) => el.append("\n"));
  const plainText = (holder.textContent || "").replace(/\n{3,}/g, "\n\n").trim();

  const title = note.title || "Untitled note";
  const blob = new Blob([`${title}\n${"=".repeat(title.length)}\n\n${plainText}`], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const safeName = title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "note";
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function closeExportMenu() {
  els.exportMenu.classList.add("hidden");
  els.exportBtn.setAttribute("aria-expanded", "false");
}
els.exportBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const isOpen = !els.exportMenu.classList.contains("hidden");
  els.exportMenu.classList.toggle("hidden", isOpen);
  els.exportBtn.setAttribute("aria-expanded", String(!isOpen));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".pn-export-wrap")) closeExportMenu();
});
els.exportTxtBtn.addEventListener("click", async () => {
  if (!activeNoteId) return;
  const note = await NotesManager.getById(activeNoteId);
  if (note) exportNoteAsText(note);
  closeExportMenu();
});
els.exportDocxBtn.addEventListener("click", async () => {
  if (!activeNoteId) return;
  const note = await NotesManager.getById(activeNoteId);
  if (note) exportNoteAsDocx(note);
  closeExportMenu();
});

els.deleteBtn.addEventListener("click", async () => {
  if (!activeNoteId) return;
  if (!(await pvlConfirm("Move this note to Trash? You can restore it from the Trash tab within 30 days.", { danger: true, okLabel: "Move to Trash" }))) return;
  await NotesManager.moveToTrash(activeNoteId);
  closeEditor();
  refreshList();
});

els.closeNoteBtn.addEventListener("click", async () => {
  await flushPendingSave();
  closeEditor();
});

// ---------------------------------------------------------------------
// New note buttons
// ---------------------------------------------------------------------
els.newStickyBtn && els.newStickyBtn.addEventListener("click", async () => {
  try {
    if (!(await NotesManager.isUnlocked())) { showNotesLockedOverlay(true); return; }
    const note = await NotesManager.create({ type: "full", title: "" });
    activeFilter = "all";
    syncFilterTabs();
    await refreshList();
    await selectNote(note.id);
    els.pnFab.classList.remove("open");
  } catch (err) {
    if (err && err.name === "NotesLockedError") { showNotesLockedOverlay(true); return; }
    await pvlAlert("Couldn't create the note: " + (err && err.message ? err.message : "unknown error"));
  }
});

els.newFullBtn.addEventListener("click", async () => {
  try {
    if (!(await NotesManager.isUnlocked())) { showNotesLockedOverlay(true); return; }
    const note = await NotesManager.create({ type: "full", title: "" });
    activeFilter = "all";
    syncFilterTabs();
    await refreshList();
    await selectNote(note.id);
    els.pnFab.classList.remove("open");
  } catch (err) {
    if (err && err.name === "NotesLockedError") { showNotesLockedOverlay(true); return; }
    await pvlAlert("Couldn't create the note: " + (err && err.message ? err.message : "unknown error"));
  }
});

// Floating "new" button: click toggles the speed-dial open (also opens on
// opens only on explicit click; clicking outside closes it.
els.fabMainBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  els.pnFab.classList.toggle("open");
});
document.addEventListener("click", (e) => {
  if (els.pnFab.classList.contains("open") && !els.pnFab.contains(e.target)) {
    els.pnFab.classList.remove("open");
  }
});

// ---------------------------------------------------------------------
// Search + filters
// ---------------------------------------------------------------------
let searchDebounce = null;
els.search.addEventListener("input", () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(refreshList, 200);
});

function syncFilterTabs() {
  els.filterTabs.querySelectorAll(".pn-filter-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.filter === activeFilter);
  });
}
els.filterTabs.querySelectorAll(".pn-filter-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeFilter = btn.dataset.filter;
    syncFilterTabs();
    refreshList();
  });
});

// ---------------------------------------------------------------------
// Rich text toolbar (execCommand-based - no external editor library,
// keeps local features available without cloud services)
//
// SELECTION PRESERVATION: clicking a toolbar button, opening the format/
// font <select>, or opening a native color picker all move browser focus
// off the contenteditable #noteBody. The moment that happens the real
// text selection the user made is lost/collapsed, so by the time the
// command actually runs it's acting on the wrong range (often "nothing
// selected" or "start of the note") - this is why indent could jump to
// the first paragraph instead of the one the cursor was in, and why font
// family/color/highlight/mask silently did nothing on the selected text.
// We continuously track the last real selection made inside the body and
// explicitly restore it immediately before every command runs.
// ---------------------------------------------------------------------
let savedRange = null;
document.addEventListener("selectionchange", () => {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  if (document.activeElement !== els.body) return;
  if (!els.body.contains(sel.anchorNode)) return;
  savedRange = sel.getRangeAt(0).cloneRange();
});
function restoreBodySelection() {
  els.body.focus();
  if (!savedRange) return;
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedRange);
}

function refreshToolbarStates() {
  document.querySelectorAll(".pn-tb-btn[data-cmd]").forEach(btn => {
    const cmd = btn.dataset.cmd;
    let active = false;
    try { active = document.queryCommandState(cmd); } catch (_) {}
    btn.classList.toggle("active", !!active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

document.querySelectorAll(".pn-tb-btn[data-cmd]").forEach((btn) => {
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", () => {
    restoreBodySelection();
    document.execCommand(btn.dataset.cmd, false, null);
    savedRange = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).cloneRange() : savedRange;
    refreshToolbarStates();
    scheduleSave();
  });
});
els.body.addEventListener("keyup", refreshToolbarStates);
els.body.addEventListener("mouseup", refreshToolbarStates);
els.body.addEventListener("focus", refreshToolbarStates);

// Extra Office-style editing tools.
[els.quoteBtn, els.unlinkBtn, els.hrBtn].forEach(btn => btn && btn.addEventListener("mousedown", e => e.preventDefault()));
els.quoteBtn && els.quoteBtn.addEventListener("click", () => { restoreBodySelection(); document.execCommand("formatBlock", false, "BLOCKQUOTE"); scheduleSave(); });
els.unlinkBtn && els.unlinkBtn.addEventListener("click", () => { restoreBodySelection(); document.execCommand("unlink", false, null); scheduleSave(); });
els.hrBtn && els.hrBtn.addEventListener("click", () => { restoreBodySelection(); document.execCommand("insertHorizontalRule", false, null); scheduleSave(); });
els.linkBtn && els.linkBtn.addEventListener("mousedown", e => e.preventDefault());
els.linkBtn && els.linkBtn.addEventListener("click", async () => {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) {
    await pvlAlert("Select text first.");
    return;
  }
  const url = await pvlPrompt("Paste link URL:", {
    inputType: "url",
    inputPlaceholder: "https://example.com",
    inputValue: "https://",
    okLabel: "Add link",
    cancelLabel: "Cancel"
  });
  if (!url || url.trim() === "https://") return;
  const normalizedUrl = normalizeNoteLink(url);
  if (!normalizedUrl) {
    await pvlAlert("Please enter a valid http(s), mailto, or tel link.");
    return;
  }
  restoreBodySelection();
  document.execCommand("createLink", false, normalizedUrl);
  scheduleSave();
});

function normalizeNoteLink(value) {
  let raw = String(value || "").trim();
  if (!raw) return null;
  // Convenience: a pasted domain such as example.com becomes https://example.com.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;
  try {
    const parsed = new URL(raw);
    const allowed = new Set(["http:", "https:", "mailto:", "tel:"]);
    if (!allowed.has(parsed.protocol)) return null;
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.hostname) return null;
    return parsed.href;
  } catch (_) {
    return null;
  }
}

function getSelectedBlocks() {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return [];
  const range = sel.getRangeAt(0);
  const root = els.body;
  const blocks = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (!/^(P|DIV|LI|H1|H2|H3|BLOCKQUOTE)$/i.test(node.tagName)) return NodeFilter.FILTER_SKIP;
      try { return range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP; }
      catch { return NodeFilter.FILTER_SKIP; }
    }
  });
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!blocks.some(b => b.contains(node) || node.contains(b))) blocks.push(node);
  }
  if (!blocks.length) {
    let node = sel.anchorNode;
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    const block = node && node.closest ? node.closest("p,div,li,h1,h2,h3,blockquote") : null;
    if (block && root.contains(block)) blocks.push(block);
  }
  return blocks;
}

// Browser execCommand('indent') indents the entire block. These controls are
// intentionally first-line indent controls, so only the current/selected row's
// first line moves and the rest of the paragraph stays in place.
function changeFirstLineIndent(direction) {
  const blocks = getSelectedBlocks();
  if (!blocks.length) return;
  blocks.forEach(block => {
    const current = parseFloat(block.style.textIndent || getComputedStyle(block).textIndent) || 0;
    const next = Math.max(0, current + direction * 24);
    block.style.textIndent = next ? `${next}px` : "";
  });
  scheduleSave();
}
els.indentBtn.addEventListener("mousedown", e => e.preventDefault());
els.outdentBtn.addEventListener("mousedown", e => e.preventDefault());
els.indentBtn.addEventListener("click", () => changeFirstLineIndent(1));
els.outdentBtn.addEventListener("click", () => changeFirstLineIndent(-1));

els.fmtBlock.addEventListener("change", () => {
  restoreBodySelection();
  document.execCommand("formatBlock", false, els.fmtBlock.value);
  scheduleSave();
});

els.fontFamily.addEventListener("mousedown", () => { if (window.getSelection().rangeCount) savedRange = window.getSelection().getRangeAt(0).cloneRange(); });
els.fontFamily.addEventListener("change", () => {
  restoreBodySelection();
  document.execCommand("fontName", false, els.fontFamily.value);
  scheduleSave();
});

// Save the current font as the default for newly opened notes. Clicking the
// star again resets the default back to Inter, so the control follows the same
// one-click apply / second-click remove pattern as the other formatting tools.
els.setDefaultFontBtn.addEventListener("mousedown", e => e.preventDefault());
els.setDefaultFontBtn.addEventListener("click", () => {
  const current = els.fontFamily.value || "Inter";
  const stored = localStorage.getItem(NOTES_DEFAULT_FONT_KEY) || "Inter";
  if (stored === current && current !== "Inter") {
    localStorage.removeItem(NOTES_DEFAULT_FONT_KEY);
    els.setDefaultFontBtn.classList.remove("active");
    els.setDefaultFontBtn.title = "Default font reset to Inter";
    els.fontFamily.value = "Inter";
  } else {
    localStorage.setItem(NOTES_DEFAULT_FONT_KEY, current);
    els.setDefaultFontBtn.classList.add("active");
    els.setDefaultFontBtn.title = `Default font: ${current}. Click again to reset.`;
  }
  applyDefaultFontToEditor();
  scheduleSave();
});

function changeFontSize(delta) {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) { pvlAlert("Select the text first."); return; }
  // Native relative stepping gives the familiar Office-style A− / A+ behavior.
  document.execCommand(delta > 0 ? "increaseFontSize" : "decreaseFontSize", false, null);
  scheduleSave();
}
[els.fontSizeDownBtn, els.fontSizeUpBtn].forEach(btn => btn.addEventListener("mousedown", e => e.preventDefault()));
els.fontSizeDownBtn.addEventListener("click", () => changeFontSize(-1));
els.fontSizeUpBtn.addEventListener("click", () => changeFontSize(1));

function applyTextColor() {
  restoreBodySelection();
  document.execCommand("styleWithCSS", false, true);
  document.execCommand("foreColor", false, els.textColor.value);
  els.textColorBtn.classList.add("active");
  els.textColorBtn.setAttribute("aria-pressed", "true");
  scheduleSave();
}
function applyHighlightColor() {
  restoreBodySelection();
  document.execCommand("styleWithCSS", false, true);
  document.execCommand("hiliteColor", false, els.highlightColor.value);
  els.highlightBtn.classList.add("active");
  els.highlightBtn.setAttribute("aria-pressed", "true");
  scheduleSave();
}
function removeInlineStyle(kind) {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) { pvlAlert("Select the text first."); return false; }
  document.execCommand("styleWithCSS", false, true);
  if (kind === "color") {
    document.execCommand("foreColor", false, "inherit");
    els.textColorBtn.classList.remove("active");
    els.textColorBtn.setAttribute("aria-pressed", "false");
  } else {
    document.execCommand("hiliteColor", false, "transparent");
    els.highlightBtn.classList.remove("active");
    els.highlightBtn.setAttribute("aria-pressed", "false");
  }
  scheduleSave();
  return true;
}
[els.textColorBtn, els.highlightBtn].forEach(btn => btn.addEventListener("mousedown", e => e.preventDefault()));
els.textColorBtn.addEventListener("click", () => {
  if (els.textColorBtn.classList.contains("active")) removeInlineStyle("color");
  else applyTextColor();
});
els.highlightBtn.addEventListener("click", () => {
  if (els.highlightBtn.classList.contains("active")) removeInlineStyle("highlight");
  else applyHighlightColor();
});
[els.undoBtn, els.redoBtn].forEach(btn=>btn.addEventListener("mousedown",e=>e.preventDefault()));
els.undoBtn.addEventListener("click",()=>{restoreBodySelection();document.execCommand("undo",false,null);scheduleSave();});
els.redoBtn.addEventListener("click",()=>{restoreBodySelection();document.execCommand("redo",false,null);scheduleSave();});
// Keep the exact range before the native color dialog takes focus, then apply
// live while the user moves the picker. The Apply button remains available too.
[els.textColor, els.highlightColor].forEach(input => {
  input.addEventListener("pointerdown", () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && els.body.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
  });
});
els.textColor.addEventListener("input", applyTextColor);
els.textColor.addEventListener("change", applyTextColor);
els.highlightColor.addEventListener("input", applyHighlightColor);
els.highlightColor.addEventListener("change", applyHighlightColor);

// Clear formatting - strips bold/italic/underline/color/highlight/etc from
// the current selection (or the whole note if nothing is selected), and
// also lifts any bullet/numbered list back to plain paragraphs since
// removeFormat alone doesn't touch list structure.
els.clearFormatBtn.addEventListener("mousedown", (e) => e.preventDefault());
els.clearFormatBtn.addEventListener("click", () => {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    const range = document.createRange();
    range.selectNodeContents(els.body);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  document.execCommand("removeFormat", false, null);
  if (document.queryCommandState("insertUnorderedList")) document.execCommand("insertUnorderedList", false, null);
  if (document.queryCommandState("insertOrderedList")) document.execCommand("insertOrderedList", false, null);
  scheduleSave();
});

// Emoji picker
function buildEmojiPop() {
  els.emojiPop.innerHTML = "";
  EMOJI_SET.forEach((em) => {
    const span = document.createElement("span");
    span.textContent = em;
    span.addEventListener("mousedown", (e) => e.preventDefault());
    span.addEventListener("click", () => {
      restoreBodySelection();
      document.execCommand("insertText", false, em);
      els.emojiPop.classList.add("hidden");
      scheduleSave();
    });
    els.emojiPop.appendChild(span);
  });
}
buildEmojiPop();
function positionEmojiPop() {
  const rect = els.emojiToggle.getBoundingClientRect();
  const gap = 6;
  const popWidth = Math.min(260, Math.max(180, window.innerWidth - 16));
  const popHeight = Math.min(300, els.emojiPop.scrollHeight || 220);
  let left = rect.left;
  let top = rect.bottom + gap;
  if (left + popWidth > window.innerWidth - 8) left = window.innerWidth - popWidth - 8;
  left = Math.max(8, left);
  // Open upward when there is not enough room below the toolbar.
  if (top + popHeight > window.innerHeight - 8 && rect.top - gap - popHeight >= 8) {
    top = rect.top - gap - popHeight;
  }
  top = Math.max(8, Math.min(top, window.innerHeight - 8));
  els.emojiPop.style.setProperty("--emoji-pop-width", `${popWidth}px`);
  els.emojiPop.style.setProperty("--emoji-pop-left", `${left}px`);
  els.emojiPop.style.setProperty("--emoji-pop-top", `${top}px`);
}

els.emojiToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  const willOpen = els.emojiPop.classList.contains("hidden");
  if (willOpen) {
    positionEmojiPop();
    els.emojiPop.classList.remove("hidden");
  } else {
    els.emojiPop.classList.add("hidden");
  }
});
window.addEventListener("resize", () => {
  if (!els.emojiPop.classList.contains("hidden")) positionEmojiPop();
});
window.addEventListener("scroll", () => {
  if (!els.emojiPop.classList.contains("hidden")) positionEmojiPop();
}, true);
document.addEventListener("click", (e) => {
  if (!els.emojiPop.contains(e.target) && e.target !== els.emojiToggle && !els.emojiToggle.contains(e.target)) {
    els.emojiPop.classList.add("hidden");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.emojiPop.classList.contains("hidden")) {
    els.emojiPop.classList.add("hidden");
    els.emojiToggle.focus();
  }
});
els.richToolbar.addEventListener("scroll", () => els.emojiPop.classList.add("hidden"), { passive: true });

// "Hide like a password" mask - wraps the current selection in a blurred
// span; clicking a masked span later toggles it revealed. Purely visual
// (CSS filter), not encryption - it's for shoulder-surfing, not secrecy
// against someone who can read the note's raw data.
//
// mousedown preventDefault + restoreBodySelection() fixes the same
// selection-loss bug as the rest of the toolbar: clicking maskBtn used to
// move focus to the button first, so by the time the click handler ran,
// window.getSelection() no longer pointed at the text the user had
// actually selected, and the mask silently did nothing.
els.maskBtn.addEventListener("mousedown", (e) => e.preventDefault());

function updateMaskState(mask, revealed) {
  mask.classList.toggle("revealed", !!revealed);
  mask.title = revealed ? "Click to hide; press Enter/Space to toggle" : "Click to reveal; press Enter/Space to toggle";
  mask.setAttribute("aria-label", revealed ? "Revealed text. Activate to hide" : "Hidden text. Activate to reveal");
}

function makeMask(textNode) {
  if (!textNode || !textNode.parentNode || !textNode.nodeValue) return null;
  const span = document.createElement("span");
  span.className = "pn-mask";
  span.tabIndex = 0;
  span.setAttribute("role", "button");
  updateMaskState(span, false);
  textNode.parentNode.replaceChild(span, textNode);
  span.appendChild(textNode);
  return span;
}

// Wrap only the actual selected text nodes. This is more reliable than
// Range.extractContents(), which can fail or produce broken markup when a
// selection crosses paragraphs, lists, or differently formatted elements.
function maskCurrentSelection() {
  restoreBodySelection();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!els.body.contains(range.commonAncestorContainer)) return false;

  const walker = document.createTreeWalker(
    els.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && node.parentElement.closest(".pn-mask")) return NodeFilter.FILTER_REJECT;
        return range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    }
  );

  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  if (!nodes.length) return false;

  // Work from the end so splitting boundary text nodes never invalidates the
  // offsets needed for nodes earlier in the selection.
  for (let i = nodes.length - 1; i >= 0; i--) {
    let node = nodes[i];
    let from = 0;
    let to = node.nodeValue.length;
    if (node === range.startContainer && node.nodeType === Node.TEXT_NODE) from = range.startOffset;
    if (node === range.endContainer && node.nodeType === Node.TEXT_NODE) to = range.endOffset;
    if (to <= from) continue;

    if (to < node.nodeValue.length) node.splitText(to);
    if (from > 0) node = node.splitText(from);
    makeMask(node);
  }

  sel.removeAllRanges();
  savedRange = null;
  scheduleSave();
  return true;
}

els.maskBtn.addEventListener("click", () => {
  if (!maskCurrentSelection()) {
    pvlAlert("Select the text you want to hide, then click the Hide icon.");
  }
});

// Click to toggle reveal/hide; right-click to permanently remove a mask
// and leave the plain text behind (Clear Formatting alone won't undo this
// since the mask is a custom wrapper, not a native formatting command).
els.body.addEventListener("click", (e) => {
  const mask = e.target.closest(".pn-mask");
  if (!mask) return;
  const revealed = mask.classList.toggle("revealed");
  mask.title = revealed ? "Click to hide; press Enter/Space to toggle" : "Click to reveal; press Enter/Space to toggle";
  mask.setAttribute("aria-label", revealed ? "Revealed text. Activate to hide" : "Hidden text. Activate to reveal");
  scheduleSave();
});
els.body.addEventListener("keydown", (e) => {
  const mask = e.target.closest && e.target.closest(".pn-mask");
  if (!mask || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  mask.click();
});
els.body.addEventListener("contextmenu", (e) => {
  const mask = e.target.closest(".pn-mask");
  if (!mask) return;
  pvlContextMenu(e, [
    {
      label: mask.classList.contains("revealed") ? "Hide again" : "Reveal",
      icon: PVL_ICON.eye || "",
      onClick: () => {
        const revealed = mask.classList.toggle("revealed");
        mask.title = revealed ? "Click to hide; press Enter/Space to toggle" : "Click to reveal; press Enter/Space to toggle";
        mask.setAttribute("aria-label", revealed ? "Revealed text. Activate to hide" : "Hidden text. Activate to reveal");
        scheduleSave();
      },
    },
    {
      label: "Remove mask (unhide permanently)",
      danger: true,
      icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
      onClick: () => {
        const parent = mask.parentNode;
        while (mask.firstChild) parent.insertBefore(mask.firstChild, mask);
        parent.removeChild(mask);
        scheduleSave();
      },
    },
  ]);
});

// Re-hide any revealed masks when leaving the note, so masked content
// doesn't stay visible next time the note (or a different one) is opened.
function reMaskAll() {
  if (!els.body) return;
  els.body.querySelectorAll(".pn-mask.revealed").forEach((m) => {
    m.classList.remove("revealed");
    m.title = "Click to reveal; press Enter/Space to toggle";
    m.setAttribute("aria-label", "Hidden text. Activate to reveal");
  });
}

// Insert image (from device)
els.imageBtn.addEventListener("click", () => els.imageFileInput.click());
els.imageFileInput.addEventListener("change", () => {
  const file = els.imageFileInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    els.body.focus();
    document.execCommand("insertImage", false, reader.result);
    scheduleSave();
  };
  reader.readAsDataURL(file);
  els.imageFileInput.value = "";
});

// ---------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------
document.getElementById("pnUnlockRedirectBtn").addEventListener("click", () => {
  const url = chrome.runtime.getURL("dashboard.html#vault");
  if (window.top !== window.self) {
    // Embedded inside dashboard.html's own iframe grid - just switch the
    // parent's panel instead of opening a whole new tab on top of it.
    window.top.postMessage({ type: "PVL_SWITCH_PANEL", panel: "vault" }, location.origin);
  } else {
    window.location.href = url;
  }
});

refreshList();
