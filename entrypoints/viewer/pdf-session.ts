// Owns pdf.js for one open PDF: loading it, tracking and saving the position,
// and resuming. React reads its state through subscribe/getState.
import * as pdfjsLib from "pdfjs-dist"; // must come first: pdf_viewer reads globalThis.pdfjsLib
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { browser } from "wxt/browser";
import type { BypassMessage } from "@/lib/messages";
import {
  addImported, docKey, drawingsKey, getDoc, loadBookmarks, loadDrawings, loadHighlights, loadImported,
  saveBookmarks, saveDoc, saveDrawings, saveHighlights, type Highlight,
} from "@/lib/storage";
import { getFileName } from "@/lib/viewer-url";
import { Annotator, initialAnnotatorState, type AnnotatorState } from "./annotator";
import { addNotes, hasNotes, readNotes, TAIL_LENGTH, type EmbeddedNotes } from "./embedded-notes";
import { Highlighter } from "./highlighter";
import { TextExtractor } from "./text-extractor";

const asset = (path: string) => new URL(`/pdfjs/${path}`, location.href).href;

pdfjsLib.GlobalWorkerOptions.workerSrc = asset("build/pdf.worker.min.mjs");

// The same steps as Chrome's PDF viewer.
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const DOCUMENT_OPTIONS = {
  cMapUrl: asset("cmaps/"),
  cMapPacked: true,
  standardFontDataUrl: asset("standard_fonts/"),
  wasmUrl: asset("wasm/"),
  iccUrl: asset("iccs/"),
};

const SAVE_DELAY_MS = 400;
const RESTORE_SETTLE_MS = 600;

/** "annotated" has text and drawings for any viewer; "notes" also has everything PDF Resume needs to restore the sidebar. */
export type DownloadVersion = "original" | "annotated" | "notes";

export type OutlineItem = Awaited<ReturnType<pdfjsLib.PDFDocumentProxy["getOutline"]>>[number];

export interface SessionState {
  /** Identifies the PDF in storage. Null until it has loaded. */
  docId: string | null;
  /** The PDF's own table of contents. Null while loading. */
  outline: OutlineItem[] | null;
  annotator: AnnotatorState;
  highlights: Highlight[];
  /** True while reading the text of the first scanned page. */
  extractingText: boolean;
  title: string;
  page: number;
  /** 0 until the PDF has loaded. */
  pages: number;
  scale: number;
  /** A preset such as "auto", or the scale as a string. */
  scaleValue: string;
  /** The page we jumped back to, if any. */
  resumedPage: number | null;
  error: string | null;
}

interface ViewLocation {
  pageNumber: number;
  pdfOpenParams: string;
}

export class PdfSession {
  private state: SessionState;
  private listeners = new Set<() => void>();
  private abort = new AbortController();

  private eventBus = new EventBus();
  readonly annotator: Annotator;
  readonly highlighter: Highlighter;
  private textExtractor: TextExtractor;
  private linkService = new PDFLinkService({ eventBus: this.eventBus, externalLinkTarget: LinkTarget.BLANK });
  private viewer: PDFViewer;
  private loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
  private doc: pdfjsLib.PDFDocumentProxy | null = null;

  private password: string | undefined;
  private originalLength = 0;

  private storageKey: string | null = null;
  private lastLocation: ViewLocation | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private restoring = true; // don't overwrite the saved page while we jump to it

  constructor(private readonly fileUrl: string, container: HTMLDivElement) {
    this.state = {
      docId: null,
      outline: null,
      annotator: initialAnnotatorState,
      highlights: [],
      extractingText: false,
      title: "Loading…",
      page: 1,
      pages: 0,
      scale: 1,
      scaleValue: "auto",
      resumedPage: null,
      error: null,
    };
    this.viewer = new PDFViewer({
      container,
      eventBus: this.eventBus,
      linkService: this.linkService,
      abortSignal: this.abort.signal, // supported, but missing from the types
    } as ConstructorParameters<typeof PDFViewer>[0]);
    this.linkService.setViewer(this.viewer);
    this.annotator = new Annotator(this.viewer, container, this.eventBus, this.abort.signal, (annotator) => this.update({ annotator }));
    this.highlighter = new Highlighter(
      this.viewer,
      this.eventBus,
      this.abort.signal,
      (cmd, undo, mustExec) => this.annotator.addUndoStep(cmd, undo, mustExec),
      (highlights) => this.update({ highlights }),
    );
    this.textExtractor = new TextExtractor(this.viewer, this.eventBus, this.abort.signal, (extractingText) => this.update({ extractingText }));

    this.eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => this.update({ page: pageNumber }));
    this.eventBus.on("scalechanging", ({ scale, presetValue }: { scale: number; presetValue?: string }) =>
      this.update({ scale, scaleValue: String(presetValue ?? scale) }));
    // Rotating changes page heights, so scroll back to the page being read.
    this.eventBus.on("rotationchanging", ({ pageNumber }: { pageNumber: number }) => {
      this.viewer.currentPageNumber = pageNumber;
    });
    this.eventBus.on("updateviewarea", ({ location }: { location: ViewLocation }) => {
      this.lastLocation = location;
      this.scheduleSave();
    });
    this.eventBus.on("pagesinit", () => void this.restore());

    const { signal } = this.abort;
    window.addEventListener("pagehide", this.saveAll, { signal });
    window.addEventListener("resize", this.refit, { signal });
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.saveAll(); }, { signal });

    void this.open();
  }

  // ---------- State for React ----------
  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(patch: Partial<SessionState>) {
    if (this.abort.signal.aborted) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  // ---------- Controls ----------
  nextPage = () => void this.viewer.nextPage();
  previousPage = () => void this.viewer.previousPage();
  zoomIn = () => this.zoomTo(ZOOM_STEPS.find((step) => step > this.viewer.currentScale + 0.005));
  zoomOut = () => this.zoomTo(ZOOM_STEPS.findLast((step) => step < this.viewer.currentScale - 0.005));

  /** Sets the zoom, kept within the smallest and largest step. */
  zoomToPercent = (percent: number) =>
    this.zoomTo(Math.min(Math.max(percent / 100, ZOOM_STEPS[0]!), ZOOM_STEPS.at(-1)!));

  private zoomTo(step: number | undefined) {
    if (step !== undefined) this.setScale(String(step));
  }

  setScale(value: string) {
    if (this.doc) this.viewer.currentScaleValue = value;
  }

  /** Fits the page again after the window or sidebar changes size. A fixed zoom stays as it is. */
  refit = () => {
    const value = this.viewer.currentScaleValue;
    if (value === "auto" || value === "page-fit" || value === "page-width") this.setScale(value);
  };

  /** Turns every page by a multiple of 90 degrees; positive is clockwise. */
  rotate(degrees: number) {
    if (!this.doc) return;
    this.viewer.pagesRotation = (this.viewer.pagesRotation + degrees + 360) % 360;
    this.scheduleSave();
  }

  /** Goes to a page, clamped to the document, and returns the page used. */
  goToPage(page: number): number {
    if (!this.doc) return 1;
    const target = Math.min(Math.max(1, page || 1), this.doc.numPages);
    this.viewer.currentPageNumber = target;
    return target;
  }

  openOutlineItem(item: OutlineItem) {
    if (item.url) window.open(item.url, "_blank", "noopener");
    else if (item.dest) void this.linkService.goToDestination(item.dest);
  }

  async hasNotes() {
    const { docId, highlights } = this.state;
    return this.annotator.hasDrawings || highlights.length > 0 || (docId !== null && (await loadBookmarks(docId)).length > 0);
  }

  async download(version: DownloadVersion) {
    if (!this.doc) return;
    const data = await (version === "notes" ? this.saveWithNotes()
      : version === "annotated" ? this.doc.saveDocument() : this.doc.getData());
    const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
    Object.assign(document.createElement("a"), { href: url, download: getFileName(this.fileUrl) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private async saveWithNotes() {
    const docId = this.state.docId!;
    const { drawings, others } = this.annotator.getChanges();
    const notes: Omit<EmbeddedNotes, "baseLength"> = {
      id: crypto.randomUUID(),
      originalLength: this.originalLength,
      place: this.lastLocation && {
        page: this.lastLocation.pageNumber,
        hash: this.lastLocation.pdfOpenParams.slice(1),
        rotation: this.viewer.pagesRotation,
      },
      bookmarks: await loadBookmarks(docId),
      highlights: this.state.highlights,
      drawings: this.annotator.saved,
    };
    // pdf.js adds changes at the end, so the drawings can be cut off again later.
    const base = await this.applyChanges(await this.doc!.getData(), others);
    const full = await this.applyChanges(base, drawings);
    await addImported(docId, notes.id); // they're from here
    return addNotes(full, { ...notes, baseLength: base.length });
  }

  private async applyChanges(pdf: Uint8Array, changes: [key: string, value: object][]) {
    if (!changes.length) return pdf;
    const task = pdfjsLib.getDocument({ ...DOCUMENT_OPTIONS, data: pdf.slice(), password: this.password });
    try {
      const doc = await task.promise;
      for (const [key, value] of changes) doc.annotationStorage.setValue(key, value);
      return await doc.saveDocument();
    } finally {
      void task.destroy();
    }
  }

  /** Like a link: "new-tab" opens in the background, next to this tab. */
  async openInChromeViewer(target: "same-tab" | "new-tab") {
    this.saveAll();
    const message: BypassMessage = { type: "bypass", url: this.fileUrl };
    await browser.runtime.sendMessage(message);
    const url = this.fileUrl + (this.lastLocation ? `#page=${this.lastLocation.pageNumber}` : "");
    if (target === "same-tab") {
      location.href = url;
      return;
    }
    const current = await browser.tabs.getCurrent();
    await browser.tabs.create({
      url,
      active: false,
      index: current && current.index + 1,
      openerTabId: current?.id,
    });
  }

  destroy() {
    this.saveAll();
    clearTimeout(this.saveTimer);
    this.abort.abort();
    this.viewer.setDocument(null as never);
    this.linkService.setDocument(null);
    void this.loadingTask?.destroy();
  }

  // ---------- Loading ----------
  private async open() {
    const task = pdfjsLib.getDocument({
      url: this.fileUrl,
      withCredentials: true,
      ...DOCUMENT_OPTIONS,
    });
    const mayHaveNotes = this.mayHaveNotes();
    this.loadingTask = task;
    task.onPassword = (submit: (password: string) => void, reason: number) => {
      const password = prompt(
        reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
          ? "Wrong password. Try again:"
          : "This PDF is password-protected. Enter the password:",
      );
      if (password === null) void task.destroy();
      else {
        this.password = password;
        submit(password);
      }
    };

    let doc: pdfjsLib.PDFDocumentProxy;
    try {
      doc = await task.promise;
    } catch (err) {
      if (this.abort.signal.aborted) return;
      console.error(err);
      this.update({ title: "Couldn't open PDF", error: err instanceof Error ? err.message : String(err) });
      return;
    }

    let notes: EmbeddedNotes | null = null;
    try {
      const withNotes = (await mayHaveNotes) ? await this.openWithNotes(doc) : null;
      if (withNotes) ({ doc, notes } = withNotes);
    } catch (err) {
      console.error("Couldn't read the notes in this PDF", err); // it still opens as a normal PDF
    }

    let title = getFileName(this.fileUrl);
    try {
      const info = (await doc.getMetadata()).info as { Title?: string };
      const metaTitle = info.Title?.trim();
      if (metaTitle && !/^untitled/i.test(metaTitle)) title = metaTitle;
    } catch { /* keep the file name */ }
    if (this.abort.signal.aborted) return;

    this.doc = doc;
    // The fingerprint identifies the file itself, so changed links still resume.
    const docId = doc.fingerprints[0] || this.fileUrl;
    this.storageKey = docKey(docId);
    this.originalLength = notes?.originalLength ?? (await doc.getDownloadInfo()).length;
    if (notes) await this.importNotes(docId, title, doc.numPages, notes).catch(console.error);
    if (this.abort.signal.aborted) return;
    this.update({ title, docId, pages: doc.numPages });
    this.textExtractor.start(docId);
    this.viewer.setDocument(doc);
    this.linkService.setDocument(doc, null);
    this.annotator.load(doc, this.originalLength).catch(console.error);
    this.highlighter.load(docId).catch(console.error);
    doc.getOutline().then(
      (outline) => this.update({ outline: outline ?? [] }),
      () => this.update({ outline: [] }),
    );
  }

  /** Looks at the end of a web PDF, so a large one doesn't have to load completely first. */
  private async mayHaveNotes() {
    if (!/^https?:/.test(this.fileUrl)) return true;
    try {
      const response = await fetch(this.fileUrl, {
        headers: { Range: `bytes=-${TAIL_LENGTH}` },
        credentials: "include",
        signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(3000)]),
      });
      if (response.status === 206) return hasNotes(new Uint8Array(await response.arrayBuffer()));
      void response.body?.cancel();
      return response.ok; // can't load parts, so pdf.js has the whole file already
    } catch {
      return false;
    }
  }

  /** If there are notes in the PDF, opens it again without the drawings, which are then restored as editable ones. */
  private async openWithNotes(doc: pdfjsLib.PDFDocumentProxy) {
    const data = await doc.getData();
    const notes = readNotes(data);
    if (!notes || this.abort.signal.aborted) return null;
    const task = pdfjsLib.getDocument({ ...DOCUMENT_OPTIONS, data: data.slice(0, notes.baseLength), password: this.password });
    const base = await task.promise;
    void this.loadingTask?.destroy();
    this.loadingTask = task;
    if (this.abort.signal.aborted) void task.destroy();
    return { doc: base, notes };
  }

  /** Adds the notes from a downloaded PDF to the ones saved here. */
  private async importNotes(docId: string, title: string, pages: number, notes: EmbeddedNotes) {
    // Only once, or notes deleted here would come back every time.
    if ((await loadImported(docId)).includes(notes.id)) return;

    const bookmarks = await loadBookmarks(docId);
    const newBookmarks = notes.bookmarks.filter((b) => b.page <= pages && !bookmarks.some((own) => own.page === b.page));
    await saveBookmarks(docId, [...bookmarks, ...newBookmarks].sort((a, b) => a.page - b.page));

    const highlights = await loadHighlights(docId);
    const newHighlights = notes.highlights.filter((h) =>
      h.parts.every((part) => part.page <= pages) && !highlights.some((own) => own.id === h.id));
    await saveHighlights(docId, [...highlights, ...newHighlights]);

    const key = drawingsKey(docId, notes.originalLength);
    const drawings = await loadDrawings(key);
    const newDrawings = notes.drawings.filter((d) =>
      d.pageIndex < pages && !drawings.some((own) => own.createdAt === d.createdAt && own.pageIndex === d.pageIndex));
    await saveDrawings(key, [...drawings, ...newDrawings]);

    if (notes.place && !(await getDoc(docKey(docId)))) {
      await saveDoc(docKey(docId), { ...notes.place, url: this.fileUrl, title, pages, updated: Date.now() });
    }
    await addImported(docId, notes.id);
  }

  // ---------- Saving and resuming ----------
  private save = () => {
    if (!this.storageKey || !this.lastLocation || !this.doc || this.restoring) return;
    void saveDoc(this.storageKey, {
      url: this.fileUrl,
      title: this.state.title,
      page: this.lastLocation.pageNumber,
      pages: this.doc.numPages,
      hash: this.lastLocation.pdfOpenParams.slice(1),
      rotation: this.viewer.pagesRotation,
      updated: Date.now(),
    });
  };

  private saveAll = () => {
    this.save();
    this.annotator.finish();
    this.annotator.save();
  };

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(this.save, SAVE_DELAY_MS);
  }

  private async restore() {
    const saved = this.storageKey ? await getDoc(this.storageKey) : undefined;
    if (this.abort.signal.aborted || !this.doc) return;

    this.viewer.currentScaleValue = "auto";
    if (saved?.rotation) this.viewer.pagesRotation = saved.rotation;
    const linkHash = location.hash.slice(1);
    if (/(^|&)(page|nameddest)=/.test(linkHash)) {
      this.linkService.setHash(linkHash); // a page in the link wins over the saved one
    } else if (saved && saved.page > 1 && saved.page <= this.doc.numPages) {
      this.linkService.setHash(saved.hash || `page=${saved.page}`);
      this.update({ resumedPage: saved.page });
    }

    // Let the jump settle before recording the position again.
    setTimeout(() => {
      if (this.abort.signal.aborted) return;
      this.restoring = false;
      this.scheduleSave();
    }, RESTORE_SETTLE_MS);
  }
}
