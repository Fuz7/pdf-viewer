// Text the reader highlighted. These are reading notes, like bookmarks: they're
// drawn over the page but aren't part of the drawings or the downloaded PDF.
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { loadHighlights, saveHighlights, type Highlight, type HighlightPart, type Rect } from "@/lib/storage";

const LAYER_CLASS = "highlightedText"; // not a name pdf_viewer.css uses

export class Highlighter {
  private docId: string | null = null;
  private highlights: Highlight[] = [];

  constructor(
    private readonly viewer: PDFViewer,
    eventBus: EventBus,
    private readonly signal: AbortSignal,
    private readonly addUndoStep: (cmd: () => void, undo: () => void, mustExec: boolean) => void,
    private readonly onChange: (highlights: Highlight[]) => void,
  ) {
    // pdf.js clears the page whenever it draws it again, e.g. after zooming.
    eventBus.on("pagerendered", ({ pageNumber }: { pageNumber: number }) => this.draw(pageNumber));
  }

  async load(docId: string) {
    const highlights = await loadHighlights(docId);
    if (this.signal.aborted) return;
    this.docId = docId;
    this.set(highlights.sort(byPosition));
  }

  /** Highlights the selected text. Highlights it fully covers are replaced, e.g. to change their color. */
  add(selection: Selection | null, color: string) {
    if (!this.docId || !selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const [first, ...rest] = this.getPageViews().flatMap((view): HighlightPart[] => {
      const rects = mergeWords(getTextRects(range, view.textLayer?.div));
      if (!rects.length) return [];
      const page = (view.div as HTMLElement).getBoundingClientRect();
      return [{
        page: view.id as number,
        rects: rects.map((r): Rect => {
          const [x1, y1] = view.viewport.convertToPdfPoint(r.left - page.left, r.top - page.top);
          const [x2, y2] = view.viewport.convertToPdfPoint(r.right - page.left, r.bottom - page.top);
          return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
        }),
      }];
    });
    if (!first) return;

    const added: Highlight = {
      id: crypto.randomUUID(),
      text: selection.toString().replace(/\s+/g, " ").trim(),
      color,
      parts: [first, ...rest],
    };
    selection.removeAllRanges();
    this.change([...this.highlights.filter((old) => !covers(added, old)), added].sort(byPosition));
  }

  remove(id: string) {
    this.change(this.highlights.filter((highlight) => highlight.id !== id));
  }

  show({ parts: [{ page, rects }] }: Highlight) {
    const top = Math.max(...rects.map((rect) => rect[3])) + 60; // leave some room above it
    this.viewer.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: "XYZ" }, null, top, null] });
  }

  /** The highlight at a point in the window, and where it is. */
  find(x: number, y: number): { id: string; rect: DOMRect } | null {
    for (const mark of document.querySelectorAll<HTMLElement>(`.${LAYER_CLASS} > div`)) {
      const rect = mark.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return { id: mark.dataset.id!, rect };
    }
    return null;
  }

  private change(highlights: Highlight[]) {
    const before = this.highlights;
    const apply = (list: Highlight[]) => {
      this.set(list);
      void saveHighlights(this.docId!, list);
    };
    this.addUndoStep(() => apply(highlights), () => apply(before), true);
  }

  private set(highlights: Highlight[]) {
    this.highlights = highlights;
    for (const view of this.getPageViews()) this.draw(view.id);
    this.onChange(highlights);
  }

  private getPageViews() {
    return Array.from({ length: this.viewer.pagesCount }, (_, i) => this.viewer.getPageView(i)).filter(Boolean);
  }

  private draw(pageNumber: number) {
    const view = this.viewer.getPageView(pageNumber - 1);
    const canvas: HTMLElement | null = view?.div.querySelector(".canvasWrapper");
    view?.div.querySelector(`.${LAYER_CLASS}`)?.remove();
    if (!canvas) return;

    const { width, height } = view.viewport;
    const marks = this.highlights.flatMap(({ id, color, parts }) =>
      parts.filter((part) => part.page === pageNumber).flatMap((part) => part.rects.map(([left, bottom, right, top]) => {
        const [x1, y1] = view.viewport.convertToViewportPoint(left, bottom);
        const [x2, y2] = view.viewport.convertToViewportPoint(right, top);
        const mark = document.createElement("div");
        mark.dataset.id = id;
        mark.style.background = color;
        // Percentages, so it stays in place while zooming.
        mark.style.left = `${(Math.min(x1, x2) / width) * 100}%`;
        mark.style.top = `${(Math.min(y1, y2) / height) * 100}%`;
        mark.style.width = `${(Math.abs(x2 - x1) / width) * 100}%`;
        mark.style.height = `${(Math.abs(y2 - y1) / height) * 100}%`;
        return mark;
      })));
    if (!marks.length) return;
    const layer = document.createElement("div");
    layer.className = LAYER_CLASS;
    layer.append(...marks);
    canvas.after(layer);
  }
}

/** Where the selected words are in the window. */
export function getTextRects(range: Range, layer: Element | null | undefined): DOMRect[] {
  if (!layer || !range.intersectsNode(layer)) return [];
  const rects: DOMRect[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    if (!part.toString().trim()) continue;
    // The substitute font can be taller than the line, so stay within the word's own box.
    const box = node.parentElement!.getBoundingClientRect();
    for (const rect of part.getClientRects()) {
      const [left, top] = [Math.max(rect.left, box.left), Math.max(rect.top, box.top)];
      const [right, bottom] = [Math.min(rect.right, box.right), Math.min(rect.bottom, box.bottom)];
      if (right > left && bottom > top) rects.push(new DOMRect(left, top, right - left, bottom - top));
    }
  }
  return rects;
}

/** Joins words next to each other on a line, so there are no gaps between them. */
function mergeWords(rects: DOMRect[]): DOMRect[] {
  const merged: DOMRect[] = [];
  for (const rect of rects) {
    const last = merged.at(-1);
    const overlap = last ? Math.min(last.bottom, rect.bottom) - Math.max(last.top, rect.top) : 0;
    // Tall, narrow pieces are sideways text, where the neighbor is another line.
    const isSideways = rect.height > rect.width * 3;
    const gap = last ? rect.left - last.right : Infinity;
    if (last && !isSideways && overlap > Math.min(last.height, rect.height) / 2 && Math.abs(gap) < rect.height) {
      const left = Math.min(last.left, rect.left);
      const top = Math.min(last.top, rect.top);
      merged[merged.length - 1] = new DOMRect(left, top, Math.max(last.right, rect.right) - left, Math.max(last.bottom, rect.bottom) - top);
    } else {
      merged.push(rect);
    }
  }
  return merged;
}

function covers(a: Highlight, b: Highlight) {
  const slack = 1; // PDF points
  return b.parts.every(({ page, rects }) => rects.every((inner) =>
    a.parts.some((part) => part.page === page && part.rects.some((outer) =>
      outer[0] <= inner[0] + slack && outer[1] <= inner[1] + slack && outer[2] >= inner[2] - slack && outer[3] >= inner[3] - slack))));
}

/** Reading order: by page, then from top to bottom. */
function byPosition(a: Highlight, b: Highlight) {
  const [first, second] = [a.parts[0], b.parts[0]];
  return first.page - second.page || second.rects[0]![3] - first.rects[0]![3] || first.rects[0]![0] - second.rects[0]![0];
}
