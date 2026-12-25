// IMPORTANT: navigator.clipboard.writeText() requires the document to have
// focus. Offscreen documents are never focused/visible (that's the whole
// point of them), so calling it here throws "NotAllowedError: Document is
// not focused". The documented, working approach for offscreen documents is
// the older document.execCommand('copy') with a hidden textarea, which does
// NOT have a focus requirement. Sticking with that.
//
// THE ACTUAL CLEAR BUG: execCommand('copy') only overwrites the clipboard
// when there's a real (non-empty) selection. setSelectionRange(0, 0) on an
// empty textarea selects nothing, so Chrome just no-ops the copy - the
// timer fires, "cleared securely" logs, but the old secret is still
// sitting in the clipboard. Using a zero-width space instead of "" for the
// clear case gives execCommand something real to select, so the copy
// actually goes through and overwrites the previous value.

let clearTimer = null;
const EMPTY_PLACEHOLDER = "\u200B"; // zero-width space - invisible, but a real character to select/copy

function writeToClipboard(text) {
  const valueToWrite = text === "" ? EMPTY_PLACEHOLDER : text;
  const textarea = document.createElement("textarea");
  textarea.value = valueToWrite;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.setSelectionRange(0, valueToWrite.length);
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  return ok;
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "WRITE_CLIPBOARD") {
    if (clearTimer) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }

    writeToClipboard(request.text);

    const delayMs = (request.delaySeconds || 30) * 1000;
    clearTimer = setTimeout(() => {
      const ok = writeToClipboard("");
      console.log(ok ? "Clipboard cleared securely." : "Clipboard clear may have failed.");
      clearTimer = null;
    }, delayMs);
  }

  if (request.action === "LOCAL_BACKUP_WRITE") {
    writeLocalBackupFile(request.payload).then(sendResponse);
    return true; // async response
  }
});

// Writes (or overwrites) the single backup file inside the folder the user
// picked from the dashboard. Always the SAME file (LOCAL_BACKUP_FILENAME) -
// no timestamped copies are ever created, matching the Drive backup's
// "update the same file" behavior.
//
// Runs here (in the offscreen document) rather than in background.js
// because the File System Access API's handle methods need a real
// Window/document context; service workers can't use it directly. The
// FileSystemDirectoryHandle itself was granted permission once, when the
// user picked the folder from dashboard.html - it's read back from
// IndexedDB (LocalBackupFS), which persists across browser restarts, so no
// picker/gesture is needed for these background writes as long as
// queryPermission() still reports "granted".
const LOCAL_BACKUP_FILENAME = "pro-security-vault-backup.json";

async function writeLocalBackupFile(payload) {
  try {
    const dirHandle = await LocalBackupFS.getDirHandle();
    if (!dirHandle) {
      return { status: "ERROR", code: "NO_HANDLE", message: "No local backup folder connected." };
    }

    // queryPermission never requires a user gesture, so this is safe to
    // call from a timer-triggered background sync. requestPermission()
    // DOES require a gesture and would silently no-op here if the grant
    // had been revoked - in that case we report it clearly so the user
    // knows to reconnect the folder from the Backup panel, rather than
    // failing silently.
    let perm;
    try {
      perm = await dirHandle.queryPermission({ mode: "readwrite" });
    } catch (e) {
      perm = "denied";
    }
    if (perm !== "granted") {
      return {
        status: "ERROR",
        code: "PERMISSION_DENIED",
        message: "Local backup folder access was lost - reconnect it from the Backup panel."
      };
    }

    const fileHandle = await dirHandle.getFileHandle(LOCAL_BACKUP_FILENAME, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(payload));
    await writable.close();

    return { status: "OK" };
  } catch (err) {
    return { status: "ERROR", message: (err && err.message) || "Local backup write failed." };
  }
}
