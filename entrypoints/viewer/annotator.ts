// Text boxes and drawings, built on pdf.js's annotation editors. Saves them per
// PDF and puts them back when the PDF is opened again.
import {
  AnnotationEditorLayer,
  AnnotationEditorParamsType as Param,
  AnnotationEditorType as Mode,
  type AnnotationEditorUIManager,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { drawingsKey, loadDrawings, saveDrawings, type SavedDrawing } from "@/lib/storage";

// pdf.js adds an undo step every time a drawing's page is rendered, including
// after scrolling back to it. We add our own step once per stroke instead.
AnnotationEditorLayer.prototype.addUndoableEditor = () => {};

// "highlight" marks selected text (see highlighter.ts); "highlighter" draws freehand.
export type Tool = "text" | "pen" | "highlighter" | "eraser" | "highlight";
export type StyledTool = Exclude<Tool, "eraser">;

export interface ToolStyle {
  size: number;
  color: string;
}

/** A text box or stroke, as listed in the history tabs. */
export interface HistoryItem {
  key: string;
  kind: "text" | "pen" | "highlighter";
  page: number;
  createdAt: number;
  text: string;
  color: string;
  opacity: number;
  thickness: number;
  rect: SavedDrawing["rect"];
  strokes: ArrayLike<number | null>[];
}

export interface AnnotatorState {
  /** Newest first. */
  history: HistoryItem[];
  tool: Tool | null;
  styles: Record<StyledTool, ToolStyle>;
  canUndo: boolean;
  canRedo: boolean;
}

export const initialAnnotatorState: AnnotatorState = {
  history: [],
  tool: null,
  styles: {
    text: { size: 12, color: "#000000" },
    pen: { size: 3, color: "#000000" },
    highlighter: { size: 12, color: "#fdd663" },
    highlight: { size: 0, color: "#fdd663" }, // as tall as the text
  },
  canUndo: false,
  canRedo: false,
};

const SAVE_DELAY_MS = 400;
const HIGHLIGHTER_OPACITY = 0.4;
const ERASER_RADIUS = 4; // PDF points
const RAW_KEY_PREFIX = "pdfjs_internal_editor_saved"; // pdf.js exports keys with this start

const MODES: Record<Tool, number> = {
  text: Mode.FREETEXT,
  pen: Mode.INK,
  highlighter: Mode.INK,
  eraser: Mode.INK,
  highlight: Mode.NONE, // text can only be selected while pdf.js isn't editing
};

/** The parts of pdf.js's editors used here. Its own types leave most of this out. */
interface Editor {
  _drawId: number | null;
  parent: EditorLayer | null;
  id: string;
  editorType: string;
  annotationElementId: string | null;
  x: number;
  y: number;
  pageDimensions: [width: number, height: number];
  fixAndSetPosition(): void;
  serialize(): SavedDrawing | null;
  disableEditing(): void;
  remove(): void;
}
interface EditorLayer {
  drawLayer: { updateProperties(id: number, properties: object): void };
  div: HTMLDivElement | null;
  add(editor: Editor): void;
  deserialize(data: object): Promise<Editor | null>;
  endDrawingSession(isAborted: boolean): Editor | null;
}

export class Annotator {
  private manager: AnnotationEditorUIManager | null = null;
  private doc: PDFDocumentProxy | null = null;
  private state = initialAnnotatorState;
  private mode: number = Mode.NONE;

  private key: string | null = null; // set once saved drawings have loaded
  private lastSaved = "[]";
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Saved drawings whose page hasn't been rendered yet, by page number. */
  private waiting = new Map<number, { rawKey: string; data: SavedDrawing }[]>();
  /** When each text box or stroke was added, by its key in pdf.js's storage. */
  private createdAt = new Map<string, number>();
  private drawingOnPage: number | null = null;
  /** Strokes the eraser has touched. They go when the button is released. */
  private toErase = new Set<Editor>();

  constructor(
    private readonly viewer: PDFViewer,
    private readonly container: HTMLDivElement,
    eventBus: EventBus,
    private readonly signal: AbortSignal,
    private readonly onChange: (state: AnnotatorState) => void,
  ) {
    eventBus.on("annotationeditoruimanager", ({ uiManager }: { uiManager: AnnotationEditorUIManager }) => {
      this.manager = uiManager;
    });
    eventBus.on("annotationeditorlayerrendered", ({ pageNumber }: { pageNumber: number }) => void this.restorePage(pageNumber));
    eventBus.on("annotationeditormodechanged", ({ mode }: { mode: number }) => this.modeChanged(mode));
    // Double-clicking a text box asks for text mode.
    eventBus.on("switchannotationeditormode", (request: { mode: number }) => {
      if (request.mode === Mode.FREETEXT) this.viewer.annotationEditorMode = request as never;
    });
    eventBus.on("editingstateschanged", ({ details }: { details: { hasSomethingToUndo?: boolean; hasSomethingToRedo?: boolean } }) =>
      this.update({ canUndo: !!details.hasSomethingToUndo, canRedo: !!details.hasSomethingToRedo }));
    // Show the style of the selected text box.
    eventBus.on("annotationeditorparamschanged", ({ details }: { details: [number, unknown][] }) => {
      const text = { ...this.state.styles.text };
      for (const [param, value] of details) {
        if (param === Param.FREETEXT_SIZE) text.size = value as number;
        if (param === Param.FREETEXT_COLOR) text.color = value as string;
      }
      if (this.state.tool === "text") this.update({ styles: { ...this.state.styles, text } });
    });

    container.addEventListener("pointerdown", this.pointerDown, { capture: true, signal });
    container.addEventListener("pointermove", this.pointerMove, { capture: true, signal });
    window.addEventListener("pointerup", this.pointerUp, { signal });
    window.addEventListener("pointercancel", this.pointerUp, { signal });
    window.addEventListener("keyup", () => this.scheduleSave(), { signal });
  }

  private update(patch: Partial<AnnotatorState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  // ---------- Tools ----------
  /** Switches to a tool, or back to reading with null. */
  setTool(tool: Tool | null) {
    if (!this.manager) return;
    this.finish();
    this.showTool(tool);
    const mode = tool ? MODES[tool] : Mode.NONE;
    if (mode === this.mode) this.applyStyle();
    else this.viewer.annotationEditorMode = { mode } as never; // modeChanged applies the style
  }

  /** Changes a tool's style, and the selected text box if there is one. */
  setStyle(tool: StyledTool, patch: Partial<ToolStyle>) {
    this.update({ styles: { ...this.state.styles, [tool]: { ...this.state.styles[tool], ...patch } } });
    if (this.state.tool === tool) this.applyStyle(patch);
    this.scheduleSave();
  }

  undo = () => { this.manager?.undo(); this.save(); };
  redo = () => { this.manager?.redo(); this.save(); };

  /** Ends any text being typed, so it counts as part of the document. */
  finish() {
    this.manager?.commitOrRemove();
    this.manager?.unselectAll();
  }

  private showTool(tool: Tool | null) {
    this.container.dataset.tool = tool ?? ""; // for cursors, in style.css
    this.update({ tool });
  }

  private modeChanged(mode: number) {
    if (mode === this.mode) return; // also sent whenever a page is rendered
    this.mode = mode;
    const { tool } = this.state;
    if ((tool ? MODES[tool] : Mode.NONE) !== mode) this.showTool(mode === Mode.FREETEXT ? "text" : null);
    else this.applyStyle();
  }

  private applyStyle(style?: Partial<ToolStyle>) {
    const { tool, styles } = this.state;
    if (!tool || tool === "eraser" || tool === "highlight") return;
    const { size, color } = style ?? styles[tool];
    const isText = tool === "text";
    const set = (param: number, value: unknown) => this.manager?.updateParams(param, value);
    if (size !== undefined) set(isText ? Param.FREETEXT_SIZE : Param.INK_THICKNESS, size);
    if (color !== undefined) set(isText ? Param.FREETEXT_COLOR : Param.INK_COLOR, color);
    if (!isText) set(Param.INK_OPACITY, tool === "highlighter" ? HIGHLIGHTER_OPACITY : 1);
  }

  // ---------- Drawing and erasing ----------
  private getLayer(pageNumber: number) {
    return this.manager?.getLayer(pageNumber - 1) as unknown as EditorLayer | undefined;
  }

  private pointerDown = (e: PointerEvent) => {
    const page = (e.target as Element).closest<HTMLElement>(".page");
    if (this.mode !== Mode.INK || !page || e.button !== 0) return;
    this.drawingOnPage = Number(page.dataset.pageNumber);
    if (this.state.tool === "eraser") this.eraseAt(e);
  };

  private pointerMove = (e: PointerEvent) => {
    if (this.state.tool === "eraser" && this.drawingOnPage !== null) this.eraseAt(e);
  };

  private pointerUp = (e: PointerEvent) => {
    const page = this.drawingOnPage;
    this.drawingOnPage = null;
    this.scheduleSave();
    if (this.toErase.size) this.finishErasing(e.type === "pointerup");
    if (page === null || this.state.tool === "eraser") return;
    // pdf.js collects strokes into one drawing until you leave the page. End it
    // after each stroke, so each can be saved, undone and erased on its own.
    setTimeout(() => {
      const stroke = this.getLayer(page)?.endDrawingSession(true);
      if (!stroke) return;
      this.addUndoStep(() => this.manager?.rebuild(stroke as never), () => stroke.remove(), false);
      this.save();
    });
  };

  addUndoStep(cmd: () => void, undo: () => void, mustExec: boolean) {
    this.manager?.addCommands({ cmd, undo, mustExec } as never);
  }

  private eraseAt(e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation(); // otherwise pdf.js starts a stroke
    const pageDiv = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".page");
    if (!pageDiv) return;
    const pageIndex = Number(pageDiv.dataset.pageNumber) - 1;
    const { left, top } = pageDiv.getBoundingClientRect();
    const [x, y] = this.viewer.getPageView(pageIndex).getPagePoint(e.clientX - left, e.clientY - top) as [number, number];

    const editors = [...(this.manager!.getEditors(pageIndex) as Iterable<unknown>)] as Editor[];
    for (const editor of editors) {
      if (editor.editorType !== "ink" || editor.annotationElementId || this.toErase.has(editor)) continue; // only strokes drawn here
      const data = editor.serialize();
      if (data?.paths && isNearStroke(x, y, data.paths.points, (data.thickness ?? 1) / 2 + ERASER_RADIUS)) {
        this.toErase.add(editor);
        this.markForErasing(editor, true);
      }
    }
  }

  private markForErasing(editor: Editor, erasing: boolean) {
    if (editor._drawId !== null) editor.parent?.drawLayer.updateProperties(editor._drawId, { rootClass: { erasing } });
  }

  /** Erases the marked strokes as one undo step, or just unmarks them. */
  private finishErasing(erase: boolean) {
    const strokes = [...this.toErase];
    this.toErase.clear();
    strokes.forEach((stroke) => this.markForErasing(stroke, false));
    if (!erase) return;
    this.addUndoStep(
      () => strokes.forEach((stroke) => stroke.remove()),
      () => strokes.forEach((stroke) => this.manager?.rebuild(stroke as never)),
      true,
    );
    this.save();
  }

  // ---------- History ----------
  /** Scrolls to a text box or stroke. */
  show({ page, rect }: HistoryItem) {
    const top = rect[3] + 60; // leave some room above it
    this.viewer.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: "XYZ" }, null, top, null] });
  }

  remove({ key, page }: HistoryItem) {
    const editor = this.manager?.getEditor(key) as unknown as Editor | undefined;
    if (editor) {
      this.addUndoStep(() => editor.remove(), () => this.manager?.rebuild(editor as never), true);
    } else {
      // Its page hasn't been rendered yet, so there's only the saved data.
      const item = this.waiting.get(page)?.find(({ rawKey }) => rawKey === key);
      if (!item) return;
      this.addUndoStep(
        () => {
          this.waiting.set(page, (this.waiting.get(page) ?? []).filter((other) => other !== item));
          this.doc!.annotationStorage.remove(key);
        },
        () => {
          this.waiting.set(page, [...(this.waiting.get(page) ?? []), item]);
          this.doc!.annotationStorage.setValue(key, item.data);
          void this.restorePage(page);
        },
        true,
      );
    }
    this.save();
  }

  // ---------- Saving and restoring ----------
  /**
   * A downloaded copy with drawings in it keeps the same fingerprint, so the
   * length tells them apart. Otherwise the drawings would show up twice there.
   */
  async load(doc: PDFDocumentProxy, length: number) {
    this.doc = doc;
    const key = drawingsKey(doc.fingerprints[0]!, length);
    const saved = await loadDrawings(key);
    if (this.signal.aborted) return;

    saved.forEach((item, i) => {
      const data = reviveDrawing(item);
      const rawKey = `${RAW_KEY_PREFIX}${i}`;
      const pageNumber = data.pageIndex + 1;
      this.createdAt.set(rawKey, data.createdAt ?? 0);
      // Until its page is rendered, pdf.js keeps the plain data, so downloading
      // and saving include it.
      doc.annotationStorage.setValue(rawKey, data);
      this.waiting.set(pageNumber, [...(this.waiting.get(pageNumber) ?? []), { rawKey, data }]);
    });
    this.lastSaved = JSON.stringify(saved);
    this.key = key;
    this.save(); // fills in the history
    await Promise.all([...this.waiting.keys()].map((page) => this.restorePage(page)));
  }

  private async restorePage(pageNumber: number) {
    const layer = this.getLayer(pageNumber);
    const items = this.waiting.get(pageNumber);
    if (!layer?.div || !items) return;
    this.waiting.delete(pageNumber);

    for (const [i, { rawKey, data }] of items.entries()) {
      // Without isCopy, pdf.js shows a restored text box empty.
      const editor = await layer.deserialize({ ...data, isCopy: data.annotationType === Mode.FREETEXT });
      if (this.signal.aborted) return;
      if (!layer.div) { // scrolled away meanwhile; try again next time
        this.waiting.set(pageNumber, items.slice(i));
        return;
      }
      if (!editor) continue;
      this.doc!.annotationStorage.remove(rawKey);
      this.createdAt.set(editor.id, data.createdAt ?? 0);
      layer.add(editor);
      if (data.annotationType === Mode.FREETEXT) {
        // pdf.js offsets it like a newly pasted one, so move it back by the difference.
        const rect = editor.serialize()?.rect ?? data.rect;
        const [pageWidth, pageHeight] = editor.pageDimensions;
        editor.x += (data.rect[0] - rect[0]) / pageWidth;
        editor.y -= (data.rect[1] - rect[1]) / pageHeight; // PDF coordinates go up
        editor.fixAndSetPosition();
      }
      if (this.mode === Mode.NONE) editor.disableEditing();
      layer.div.hidden = false;
    }
    this.save(); // the history now has to point to the new editors
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(this.save, SAVE_DELAY_MS);
  }

  save = () => {
    clearTimeout(this.saveTimer);
    if (!this.key || !this.doc) return;
    const entries = this.getChanges().drawings
      .map(([key, d]): [string, SavedDrawing] => {
        if (!this.createdAt.has(key)) this.createdAt.set(key, Date.now());
        return [key, { ...d, createdAt: this.createdAt.get(key)! }];
      })
      .sort(([, a], [, b]) => a.createdAt! - b.createdAt!);
    this.update({ history: entries.map(toHistoryItem).reverse() });
    const drawings = entries.map(([, d]) => d);
    const json = JSON.stringify(drawings, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value as Float32Array) : value));
    if (json === this.lastSaved) return;
    this.lastSaved = json;
    void saveDrawings(this.key, JSON.parse(json));
  };

  /** Everything that would go into a download. */
  getChanges() {
    const all = [...((this.doc?.annotationStorage.serializable.map ?? []) as Iterable<[string, SavedDrawing]>)];
    const isDrawing = ([, d]: [string, SavedDrawing]) => (d.annotationType === Mode.FREETEXT || d.annotationType === Mode.INK) && !d.id;
    return {
      drawings: all.filter(isDrawing),
      // Filled-in forms, and changes to annotations that came with the PDF. These aren't saved between visits.
      others: all.filter((entry) => !isDrawing(entry)),
    };
  }

  /** The drawings in the form they're stored in. */
  get saved(): SavedDrawing[] {
    this.save();
    return JSON.parse(this.lastSaved);
  }

  get hasDrawings() {
    return (this.doc?.annotationStorage.size ?? 0) > 0;
  }
}

function toHistoryItem([key, d]: [string, SavedDrawing]): HistoryItem {
  const opacity = d.opacity ?? 1;
  return {
    key,
    kind: d.annotationType === Mode.FREETEXT ? "text" : opacity < 1 ? "highlighter" : "pen",
    page: d.pageIndex + 1,
    createdAt: d.createdAt ?? 0,
    text: d.value ?? "",
    color: `#${Array.from(d.color, (n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`,
    opacity,
    thickness: d.thickness ?? 1,
    rect: d.rect,
    strokes: d.paths?.points ?? [],
  };
}

/** JSON turns the NaN markers in a stroke's path into null; pdf.js needs them back. */
function reviveDrawing(drawing: SavedDrawing): SavedDrawing {
  if (!drawing.paths) return drawing;
  const revive = (list: ArrayLike<number | null>[]) =>
    list.map((numbers) => Float32Array.from(numbers, (n) => n ?? NaN));
  return { ...drawing, paths: { lines: revive(drawing.paths.lines), points: revive(drawing.paths.points) } };
}

function isNearStroke(x: number, y: number, strokes: ArrayLike<number | null>[], distance: number): boolean {
  return strokes.some((points) => {
    for (let i = 0; i < points.length; i += 2) {
      const [ax, ay] = [points[i]!, points[i + 1]!];
      const [bx, by] = i + 3 < points.length ? [points[i + 2]!, points[i + 3]!] : [ax, ay];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0), 1);
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= distance) return true;
    }
    return false;
  });
}
