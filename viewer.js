// PDF Resume — viewer page
import * as pdfjsLib from "./pdfjs/build/pdf.min.mjs";

globalThis.pdfjsLib = pdfjsLib; // pdf_viewer.mjs reads the library from here
const { EventBus, PDFLinkService, PDFViewer, LinkTarget } = await import("./pdfjs/web/pdf_viewer.mjs");

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("pdfjs/build/pdf.worker.min.mjs", location.href).href;

const $ = (id) => document.getElementById(id);
const asset = (p) => new URL(p, location.href).href;

// ---------- Which PDF? ----------
function getFileUrl() {
  const idx = location.href.indexOf("?file=");
  if (idx === -1) return null;
  let raw = location.href.slice(idx + 6).split("#")[0];
  if (/^(https?|file|ftp)%3A/i.test(raw)) raw = decodeURIComponent(raw);
  return raw;
}

const fileUrl = getFileUrl();
const fileName = (() => {
  try {
    const name = decodeURIComponent(new URL(fileUrl).pathname.split("/").pop() || "");
    return name || "document.pdf";
  } catch { return "document.pdf"; }
})();

// ---------- Viewer setup ----------
const container = $("viewerContainer");
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK });
const pdfViewer = new PDFViewer({ container, eventBus, linkService });
linkService.setViewer(pdfViewer);

let pdfDoc = null;
let storageKey = null;
let docTitle = fileName;

// ---------- Saving ----------
let saveTimer = null;
let lastLocation = null;
let restoring = true; // don't overwrite the saved page while we jump to it

function save() {
  if (!storageKey || !lastLocation || restoring) return;
  const entry = {
    url: fileUrl,
    title: docTitle,
    page: lastLocation.pageNumber,
    pages: pdfDoc.numPages,
    hash: lastLocation.pdfOpenParams.slice(1),
    updated: Date.now()
  };
  chrome.storage.local.set({ [storageKey]: entry });
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

window.addEventListener("pagehide", save);
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

// ---------- UI helpers ----------
let toastTimer = null;
function toast(text, actionLabel, onAction, ms = 6000) {
  $("toastText").textContent = text;
  const btn = $("toastAction");
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || "";
  btn.onclick = () => { onAction?.(); $("toast").hidden = true; };
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), ms);
}

function showError(title, lines) {
  const box = $("error");
  box.replaceChildren();
  const h = document.createElement("h2");
  h.textContent = title;
  box.append(h);
  for (const line of lines) {
    const p = document.createElement("p");
    if (line instanceof Node) p.append(line); else p.textContent = line;
    box.append(p);
  }
  box.hidden = false;
  $("title").textContent = "Couldn't open PDF";
}

function updateScaleSelect(presetValue, scale) {
  const sel = $("scaleSelect");
  const custom = sel.querySelector('option[value="custom"]');
  const match = [...sel.options].find((o) =>
    o.value !== "custom" && (o.value === String(presetValue) || Number(o.value) === scale));
  if (match) {
    sel.value = match.value;
    custom.hidden = true;
  } else {
    custom.textContent = Math.round(scale * 100) + "%";
    custom.hidden = false;
    sel.value = "custom";
  }
}

// ---------- Events ----------
eventBus.on("pagechanging", ({ pageNumber }) => {
  $("pageNumber").value = pageNumber;
  $("prev").disabled = pageNumber <= 1;
  $("next").disabled = pageNumber >= (pdfDoc?.numPages ?? 1);
});

eventBus.on("scalechanging", ({ scale, presetValue }) => updateScaleSelect(presetValue, scale));

eventBus.on("updateviewarea", ({ location }) => {
  lastLocation = location;
  scheduleSave();
});

eventBus.on("pagesinit", async () => {
  const fromHash = location.hash.length > 1 ? location.hash.slice(1) : "";
  const saved = storageKey ? (await chrome.storage.local.get(storageKey))[storageKey] : null;

  if (/(^|&)(page|nameddest)=/.test(fromHash)) {
    pdfViewer.currentScaleValue = "auto";
    linkService.setHash(fromHash);
  } else if (saved && saved.page > 1 && saved.page <= pdfDoc.numPages) {
    pdfViewer.currentScaleValue = "auto";
    linkService.setHash(saved.hash || `page=${saved.page}`);
    toast(`Resumed on page ${saved.page} of ${pdfDoc.numPages}`, "Start from page 1", () => {
      pdfViewer.currentPageNumber = 1;
    });
  } else {
    pdfViewer.currentScaleValue = "auto";
  }
  // Let the jump settle before we start recording position again.
  setTimeout(() => { restoring = false; scheduleSave(); }, 600);
});

// ---------- Controls ----------
$("prev").onclick = () => pdfViewer.previousPage();
$("next").onclick = () => pdfViewer.nextPage();
$("pageNumber").addEventListener("change", (e) => {
  const n = Math.min(Math.max(1, parseInt(e.target.value, 10) || 1), pdfDoc?.numPages ?? 1);
  pdfViewer.currentPageNumber = n;
  e.target.value = n;
});
$("pageNumber").addEventListener("focus", (e) => e.target.select());

$("zoomIn").onclick = () => pdfViewer.increaseScale();
$("zoomOut").onclick = () => pdfViewer.decreaseScale();
$("scaleSelect").addEventListener("change", (e) => {
  if (e.target.value !== "custom") pdfViewer.currentScaleValue = e.target.value;
});

$("download").onclick = async () => {
  if (!pdfDoc) return;
  const data = await pdfDoc.getData();
  const url = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: fileName });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

async function openNative() {
  save();
  await chrome.runtime.sendMessage({ type: "bypass", url: fileUrl });
  location.href = fileUrl + (lastLocation ? `#page=${lastLocation.pageNumber}` : "");
}
$("native").onclick = openNative;

document.addEventListener("keydown", (e) => {
  const typing = e.target.closest?.("input, select, textarea, [contenteditable]");
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === "=" || e.key === "+") { e.preventDefault(); pdfViewer.increaseScale(); }
    else if (e.key === "-") { e.preventDefault(); pdfViewer.decreaseScale(); }
    else if (e.key === "0") { e.preventDefault(); pdfViewer.currentScaleValue = "auto"; }
    return;
  }
  if (typing || e.altKey) return;
  if (e.key === "n" || e.key === "j") { pdfViewer.nextPage(); e.preventDefault(); }
  else if (e.key === "p" || e.key === "k") { pdfViewer.previousPage(); e.preventDefault(); }
  else if (e.key === "Home" && !e.shiftKey) { pdfViewer.currentPageNumber = 1; e.preventDefault(); }
  else if (e.key === "End" && !e.shiftKey) { pdfViewer.currentPageNumber = pdfDoc?.numPages ?? 1; e.preventDefault(); }
});

container.addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  e.deltaY < 0 ? pdfViewer.increaseScale() : pdfViewer.decreaseScale();
}, { passive: false });

// ---------- Load ----------
async function open() {
  if (!fileUrl) {
    showError("No PDF to show", ["Open a PDF link and PDF Resume will pick it up automatically."]);
    return;
  }

  const loadingTask = pdfjsLib.getDocument({
    url: fileUrl,
    withCredentials: true,
    cMapUrl: asset("pdfjs/cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: asset("pdfjs/standard_fonts/"),
    wasmUrl: asset("pdfjs/wasm/"),
    iccUrl: asset("pdfjs/iccs/")
  });
  loadingTask.onPassword = (update, reason) => {
    const msg = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
      ? "Wrong password. Try again:" : "This PDF is password-protected. Enter the password:";
    const pw = prompt(msg);
    if (pw === null) loadingTask.destroy(); else update(pw);
  };

  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    console.error(err);
    const link = document.createElement("code");
    link.textContent = fileUrl;
    const lines = [link, err?.message || String(err)];
    if (fileUrl.startsWith("file:")) {
      lines.push("For files on your computer, go to chrome://extensions → PDF Resume → Details and turn on “Allow access to file URLs”.");
    }
    const btn = document.createElement("button");
    btn.textContent = "Open in Chrome's viewer instead";
    btn.style.cssText = "color: var(--accent); padding: 0; font-weight: 600";
    btn.onclick = openNative;
    lines.push(btn);
    showError("Couldn't open this PDF", lines);
    return;
  }

  storageKey = "doc:" + (pdfDoc.fingerprints?.[0] || fileUrl);
  $("pageCount").textContent = "/ " + pdfDoc.numPages;
  $("pageNumber").max = pdfDoc.numPages;

  try {
    const { info } = await pdfDoc.getMetadata();
    const t = info?.Title?.trim();
    if (t && !/^untitled/i.test(t)) docTitle = t;
  } catch {}
  $("title").textContent = docTitle;
  $("title").title = fileUrl;
  document.title = docTitle;

  pdfViewer.setDocument(pdfDoc);
  linkService.setDocument(pdfDoc, null);
}

open();
