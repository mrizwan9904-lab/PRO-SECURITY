// ---- Floating sticky note window ----
// Opened by background.js via chrome.windows.create as a small "popup"
// type window (no tabs/toolbar) - this is what gives it the toast/sticky
// note feel instead of looking like a normal browser tab.

// This window has no parent to postMessage a theme (unlike notes.html
// inside the Dashboard iframe), so read the stored preference directly -
// same pattern notes.js uses for its own standalone-tab case. Without
// this, --accent (and the golden notepad icon) would always fall back to
// the default gold theme instead of following the user's actual choice.
const PN_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];
chrome.storage.local.get(["dashboardTheme"], (stored) => {
  document.documentElement.setAttribute("data-theme", PN_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
});


const params = new URLSearchParams(location.search);
const noteId = params.get("id");

const els = {
  shell: document.getElementById("spShell"),
  body: document.getElementById("body"),
  swatches: document.getElementById("swatches"),
  pinBtn: document.getElementById("pinBtn"),
  tempToggle: document.getElementById("tempToggle"),
  closeBtn: document.getElementById("closeBtn"),
  saveStatus: document.getElementById("saveStatus"),
  pinHint: document.getElementById("pinHint"),
  newBtn: document.getElementById("newBtn"),
  moreBtn: document.getElementById("moreBtn"),
  moreMenu: document.getElementById("moreMenu"),
  notesListBtn: document.getElementById("notesListBtn"),
  deleteNoteBtn: document.getElementById("deleteNoteBtn"),
  toolbar: document.getElementById("toolbar"),
  spImageBtn: document.getElementById("spImageBtn"),
  spImageFileInput: document.getElementById("spImageFileInput"),
  spClearFormatBtn: document.getElementById("spClearFormatBtn"),
};

let currentNote = null;
let isPinned = false;
let saveTimer = null;
let myWindowId = null;

async function init() {
  const win = await chrome.windows.getCurrent();
  myWindowId = win.id;

  if (!noteId) {
    els.body.textContent = "No note found.";
    return;
  }
  try {
    currentNote = await NotesManager.getById(noteId);
  } catch (err) {
    if (err && err.name === "NotesLockedError") {
      els.body.textContent = "This note is encrypted - unlock the Password Vault to view it.";
      els.body.contentEditable = "false";
      return;
    }
    throw err;
  }
  if (!currentNote) {
    els.body.textContent = "This note was deleted.";
    return;
  }

  els.body.innerHTML = sanitizeRichHtml(currentNote.content || "");
  els.tempToggle.checked = !!currentNote.temporary;
  applyColor(currentNote.color);
  renderSwatches();
}

function applyColor(color) {
  els.shell.style.setProperty("--card-color", color);
}

function renderSwatches() {
  els.swatches.innerHTML = "";
  const isPreset = NotesManager.STICKY_COLORS.includes(currentNote.color);
  NotesManager.STICKY_COLORS.forEach((c) => {
    const dot = document.createElement("div");
    dot.className = "sp-swatch" + (currentNote.color === c ? " active" : "");
    dot.style.background = c;
    dot.addEventListener("click", async () => {
      currentNote.color = c;
      applyColor(c);
      renderSwatches();
      await NotesManager.update(noteId, { color: c });
    });
    els.swatches.appendChild(dot);
  });

  // Custom color swatch: rainbow dot that opens the native color picker,
  // so the note isn't limited to the 6 presets above.
  const customWrap = document.createElement("div");
  customWrap.className = "sp-swatch-custom-wrap";
  const customDot = document.createElement("div");
  customDot.className = "sp-swatch-custom" + (!isPreset ? " active" : "");
  if (!isPreset) customDot.style.background = currentNote.color;
  const customInput = document.createElement("input");
  customInput.type = "color";
  customInput.className = "sp-swatch-custom-input";
  customInput.value = isPreset ? "#000000" : currentNote.color;
  customInput.title = "Custom color";
  // 'input' fires continuously while the user drags inside the native
  // picker - only live-update the preview here, never touch the DOM
  // (rebuilding the <input> mid-drag closes/breaks the open picker).
  customInput.addEventListener("input", () => {
    const c = customInput.value;
    currentNote.color = c;
    applyColor(c);
    customDot.style.background = c;
  });
  // 'change' fires once the user commits a color (closes the picker) -
  // safe to persist and fully re-render the swatches now.
  customInput.addEventListener("change", async () => {
    const c = customInput.value;
    currentNote.color = c;
    applyColor(c);
    await NotesManager.update(noteId, { color: c });
    renderSwatches();
  });
  customWrap.appendChild(customDot);
  customWrap.appendChild(customInput);
  els.swatches.appendChild(customWrap);
}

function scheduleSave() {
  els.saveStatus.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(doSave, 500);
}

async function doSave() {
  if (!noteId) return;
  try {
    await NotesManager.update(noteId, { content: sanitizeRichHtml(els.body.innerHTML) });
    els.saveStatus.textContent = "Saved";
  } catch (err) {
    if (err && err.name === "NotesLockedError") {
      els.saveStatus.textContent = "Vault locked — not saved";
      return;
    }
    throw err;
  }
}

els.body.addEventListener("input", scheduleSave);

els.tempToggle.addEventListener("change", async () => {
  try {
    await NotesManager.setTemporary(noteId, els.tempToggle.checked);
  } catch (err) {
    if (err && err.name === "NotesLockedError") {
      els.tempToggle.checked = !els.tempToggle.checked; // revert the toggle - the change didn't take
      return;
    }
    throw err;
  }
});

els.closeBtn.addEventListener("click", () => window.close());

els.pinBtn.addEventListener("click", async () => {
  isPinned = !isPinned;
  els.pinBtn.classList.toggle("active", isPinned);
  chrome.runtime.sendMessage({
    action: isPinned ? "STICKY_PIN" : "STICKY_UNPIN",
    windowId: myWindowId,
  });
  // Honest about the limit: this keeps the note above your OTHER Chrome
  // windows/tabs, not above non-Chrome apps - the browser has no API for
  // true OS-level always-on-top.
  els.pinHint.textContent = isPinned ? "Pinned above Chrome windows" : "";
});

// "+" - create a brand new sticky note in its own floating window, same
// temporary/saved state as the one currently open.
els.newBtn.addEventListener("click", async () => {
  const fresh = await NotesManager.create({
    type: "sticky",
    temporary: !!(currentNote && currentNote.temporary),
  });
  chrome.runtime.sendMessage({ action: "STICKY_OPEN", noteId: fresh.id });
});

// "⋯" more menu
els.moreBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  els.moreMenu.classList.toggle("hidden");
});
document.addEventListener("click", (e) => {
  if (!els.moreMenu.contains(e.target) && e.target !== els.moreBtn) {
    els.moreMenu.classList.add("hidden");
  }
});

// "Notes list" - opens the full Pro Notes dashboard in a normal tab so the
// person can browse/manage every note, not just this one.
els.notesListBtn.addEventListener("click", () => {
  els.moreMenu.classList.add("hidden");
  chrome.tabs.create({ url: chrome.runtime.getURL("notes.html") });
});

// "Delete note" - previously the only way to delete a sticky note was from
// the full dashboard; this lets it happen right from the floating window.
 els.deleteNoteBtn.addEventListener("click", async () => {
  els.moreMenu.classList.add("hidden");
  if (!noteId) return;
  const ok = await pvlConfirm("Move this note to Trash?", { danger: true, okLabel: "Move to Trash" });
  if (!ok) return;
  await NotesManager.moveToTrash(noteId);
  window.close();
});

// Mini rich-text toolbar (execCommand-based, mirrors the full editor's
// toolbar so sticky notes can have basic formatting too, not just plain text).
els.toolbar.querySelectorAll(".sp-tb-btn[data-cmd]").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.body.focus();
    document.execCommand(btn.dataset.cmd, false, null);
    scheduleSave();
  });
});

els.spImageBtn.addEventListener("click", () => els.spImageFileInput.click());
els.spImageFileInput.addEventListener("change", () => {
  const file = els.spImageFileInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    els.body.focus();
    document.execCommand("insertImage", false, reader.result);
    scheduleSave();
  };
  reader.readAsDataURL(file);
  els.spImageFileInput.value = "";
});

// Clear formatting - strips bold/italic/underline/strike/color etc from the
// current selection (or the whole note if nothing is selected), and also
// lifts any bullet list back to a plain paragraph since removeFormat alone
// doesn't touch list structure.
els.spClearFormatBtn.addEventListener("click", () => {
  els.body.focus();
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    const range = document.createRange();
    range.selectNodeContents(els.body);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  document.execCommand("removeFormat", false, null);
  if (document.queryCommandState("insertUnorderedList")) {
    document.execCommand("insertUnorderedList", false, null);
  }
  scheduleSave();
});

init();
