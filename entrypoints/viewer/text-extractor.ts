// Reads the text on scanned pages, so it can be selected and copied. Runs
// Tesseract on this computer; pages are never uploaded.
import { AnnotationMode, type PDFPageProxy } from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { createWorker, OEM, type Line, type Worker } from "tesseract.js";
import { loadPageText, savePageText, type TextItem } from "@/lib/storage";

const asset = (path: string) => new URL(`/tesseract/${path}`, location.href).href;

const RENDER_SCALE = 200 / 72; // 200 dpi
const MAX_SIDE = 3500; // pixels, for very large pages
const MIN_CONFIDENCE = 40; // percent; lower is mostly specks and pictures
const IDLE_MS = 30_000;
const SETTLE_MS = 1500; // how long to stay on a page before reading it

export class TextExtractor {
  private docId: string | null = null;
  private waiting = new Set<number>();
  private done = new Set<number>();
  private running = false;
  private announced = false;
  private worker: Promise<Worker> | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly viewer: PDFViewer,
    eventBus: EventBus,
    private readonly signal: AbortSignal,
    private readonly onActiveChange: (active: boolean) => void,
  ) {
    eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => {
      if (this.docId && !this.done.has(pageNumber) && this.isWithoutText(pageNumber)) void this.prepare(pageNumber);
    });
    eventBus.on("updateviewarea", () => { if (this.waiting.size) this.settle(); });
    signal.addEventListener("abort", () => {
      clearTimeout(this.settleTimer);
      this.stopWorker();
    });
  }

  start(docId: string) {
    this.docId = docId;
  }

  private isWithoutText(pageNumber: number) {
    const div: HTMLElement | undefined = this.viewer.getPageView(pageNumber - 1)?.textLayer?.div;
    return div !== undefined && !div.textContent?.trim();
  }

  private isOnScreen(pageNumber: number) {
    const page = (this.viewer.getPageView(pageNumber - 1).div as HTMLElement).getBoundingClientRect();
    const area = this.viewer.container.getBoundingClientRect();
    return page.bottom > area.top && page.top < area.bottom;
  }

  /** Shows the saved text right away, or puts the page in line to be read. */
  private async prepare(pageNumber: number) {
    const saved = await loadPageText(this.docId!, pageNumber).catch(() => undefined);
    if (this.signal.aborted) return;
    if (saved) {
      this.done.add(pageNumber);
      await this.show(pageNumber, saved).catch(console.error);
    } else {
      this.waiting.add(pageNumber);
      this.settle();
    }
  }

  /** Starts once the reader stays in one place, so opening and scrolling stay light. */
  private settle() {
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = undefined;
      void this.run();
    }, SETTLE_MS);
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    clearTimeout(this.idleTimer);
    try {
      while (!this.signal.aborted) {
        // Pages that were only scrolled past keep waiting until they're back on screen.
        const page = [...this.waiting].sort((a, b) => a - b).find((number) => this.isOnScreen(number));
        if (page === undefined || this.settleTimer !== undefined) break;
        this.waiting.delete(page);
        if (!this.done.has(page) && this.isWithoutText(page)) await this.extract(page);
      }
    } finally {
      this.running = false;
      if (!this.signal.aborted) this.idleTimer = setTimeout(() => this.stopWorker(), IDLE_MS);
    }
  }

  private async extract(pageNumber: number) {
    this.done.add(pageNumber); // also when it fails, so it isn't tried over and over
    try {
      // Only the first page is announced; after that it would just be in the way.
      if (!this.announced) this.onActiveChange(true);
      this.announced = true;
      const items = await this.recognize(this.viewer.getPageView(pageNumber - 1).pdfPage);
      if (this.signal.aborted) return;
      await savePageText(this.docId!, pageNumber, items);
      await this.show(pageNumber, items);
    } catch (err) {
      if (!this.signal.aborted) console.error(`Couldn't extract the text of page ${pageNumber}`, err);
    } finally {
      this.onActiveChange(false);
    }
  }

  private async show(pageNumber: number, items: TextItem[]) {
    if (!items.length || this.signal.aborted) return;
    const pageView = this.viewer.getPageView(pageNumber - 1);
    // From here on, pdf.js gets this text whenever it asks for the page's text.
    (pageView.pdfPage as PDFPageProxy).streamTextContent = () => toStream(items);
    if (!this.isWithoutText(pageNumber)) return;
    pageView.textLayer.cancel();
    await pageView.textLayer.render({ viewport: pageView.viewport });
  }

  private async recognize(page: PDFPageProxy): Promise<TextItem[]> {
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(RENDER_SCALE, MAX_SIDE / Math.max(width, height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE }).promise;

    this.worker ??= createWorker("eng", OEM.LSTM_ONLY, {
      workerPath: asset("worker.min.js"),
      corePath: asset("core.wasm.js"),
      langPath: asset("").replace(/\/$/, ""),
      workerBlobURL: false, // extension pages can't run blob workers
      cacheMethod: "none", // the language file is already local
    });
    const { data } = await (await this.worker).recognize(canvas, {}, { text: false, blocks: true });
    canvas.width = 0; // frees its memory right away

    const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
    return lines.flatMap((line) => toItems(line, (x, y) => viewport.convertToPdfPoint(x, y) as [number, number]));
  }

  private stopWorker() {
    clearTimeout(this.idleTimer);
    void this.worker?.then((worker) => worker.terminate(), () => {});
    this.worker = null;
  }
}

/** One item per word, in PDF coordinates. Each reaches to the next word, so dragging across is smooth. */
function toItems(line: Line, toPdf: (x: number, y: number) => [number, number]): TextItem[] {
  const words = line.words.filter((word) => word.confidence >= MIN_CONFIDENCE && word.text.trim());
  const { x0, y0, x1, y1 } = line.baseline;
  const baselineAt = (x: number) => (x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0));
  const top = toPdf(0, line.bbox.y0);
  const bottom = toPdf(0, line.bbox.y1);
  const size = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]);

  return words.map((word, i) => {
    const next = words[i + 1];
    const endX = next ? Math.max(next.bbox.x0, word.bbox.x0 + 1) : word.bbox.x1;
    const [ax, ay] = toPdf(word.bbox.x0, baselineAt(word.bbox.x0));
    const [bx, by] = toPdf(endX, baselineAt(endX));
    const width = Math.hypot(bx - ax, by - ay) || 1;
    const [cos, sin] = [(bx - ax) / width, (by - ay) / width];
    return {
      str: next ? `${word.text} ` : word.text,
      transform: [size * cos, size * sin, -size * sin, size * cos, ax, ay],
      width,
      height: size,
      hasEOL: !next,
    };
  });
}

function toStream(items: TextItem[]): ReadableStream {
  return new ReadableStream({
    start(controller) {
      controller.enqueue({
        items: items.map((item) => ({ ...item, dir: "ltr", fontName: "extracted" })),
        styles: { extracted: { fontFamily: "sans-serif", ascent: 0.8, descent: -0.2, vertical: false } },
        lang: null,
      });
      controller.close();
    },
  });
}
