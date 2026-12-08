import { ExternalLink, Highlighter, Maximize, Menu, Minus, MoveHorizontal, Plus, Redo2, RotateCcw, Signature, Type, Undo2 } from "lucide-react";
import { DownloadButton } from "./DownloadButton";
import { NumberBox } from "./NumberBox";
import type { PdfSession, SessionState } from "./pdf-session";

interface Props {
  session: PdfSession;
  state: SessionState;
  fileUrl: string;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}

export function Toolbar({ session, state, fileUrl, sidebarOpen, onToggleSidebar }: Props) {
  const { page, pages, scale, scaleValue, title } = state;
  const isFitPage = scaleValue === "page-fit";
  const fitLabel = isFitPage ? "Fit to width" : "Fit to page";

  const { annotator } = session;
  const { tool, styles, canUndo, canRedo } = state.annotator;
  const isDrawing = tool !== null && tool !== "text" && tool !== "highlight";

  function toggleHighlight() {
    // Text that's already selected is highlighted right away.
    if (tool === null) session.highlighter.add(getSelection(), styles.highlight.color);
    annotator.setTool(tool === "highlight" ? null : "highlight");
  }

  return (
    <header id="toolbar">
      <div className="group start">
        <button id="menu" className="round" title="Sidebar" aria-label="Sidebar" aria-expanded={sidebarOpen} onClick={onToggleSidebar}><Menu size={18} /></button>
        <div id="title" className="title" title={fileUrl}>{title}</div>
      </div>

      <div className="group">
        <NumberBox
          id="pageNumber"
          label="Page number"
          value={page}
          onCommit={(n) => { if (n >= 1 && n <= pages) session.goToPage(n); }}
        />
        <span id="pageCount">/ {pages || "–"}</span>
        <span className="sep" />
        <button id="zoomOut" className="round" title="Zoom out (Ctrl -)" aria-label="Zoom out" onClick={session.zoomOut}><Minus size={18} /></button>
        <NumberBox
          id="zoomLevel"
          label="Zoom level"
          value={Math.round(scale * 100)}
          suffix="%"
          onCommit={session.zoomToPercent}
        />
        <button id="zoomIn" className="round" title="Zoom in (Ctrl +)" aria-label="Zoom in" onClick={session.zoomIn}><Plus size={18} /></button>
        <span className="sep" />
        <button id="fit" className="round" title={fitLabel} aria-label={fitLabel} onClick={() => session.setScale(isFitPage ? "page-width" : "page-fit")}>
          {isFitPage ? <MoveHorizontal size={18} /> : <Maximize size={18} />}
        </button>
        <button id="rotate" className="round" title="Rotate counterclockwise (Ctrl [)" aria-label="Rotate counterclockwise" onClick={() => session.rotate(-90)}><RotateCcw size={18} /></button>
        <span className="sep" />
        <button id="textTool" className="round" title="Add text" aria-label="Add text" aria-pressed={tool === "text"} disabled={!pages} onClick={() => annotator.setTool(tool === "text" ? null : "text")}><Type size={18} /></button>
        <button id="drawTool" className="round" title="Draw" aria-label="Draw" aria-pressed={isDrawing} disabled={!pages} onClick={() => annotator.setTool(isDrawing ? null : "pen")}><Signature size={18} /></button>
        <button
          id="highlightTool"
          className="round"
          title="Highlight text"
          aria-label="Highlight text"
          aria-pressed={tool === "highlight"}
          disabled={!pages}
          onMouseDown={(e) => e.preventDefault()} // keeps the text selected
          onClick={toggleHighlight}
        >
          <Highlighter size={16} />
          <span className="underline" style={{ background: styles.highlight.color }} />
        </button>
        <span className="sep" />
        <button id="undo" className="round" title="Undo" aria-label="Undo" disabled={!canUndo} onClick={annotator.undo}><Undo2 size={18} /></button>
        <button id="redo" className="round" title="Redo" aria-label="Redo" disabled={!canRedo} onClick={annotator.redo}><Redo2 size={18} /></button>
      </div>

      <div className="group end">
        <DownloadButton session={session} />
        <button
          id="native"
          title="Open in Chrome's built-in viewer (for printing, forms, etc.)"
          aria-label="Chrome viewer"
          onClick={(e) => session.openInChromeViewer(e.ctrlKey || e.metaKey ? "new-tab" : "same-tab")}
          onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} // no autoscroll on middle-click
          onAuxClick={(e) => { if (e.button === 1) void session.openInChromeViewer("new-tab"); }}
        >
          <ExternalLink size={16} />
          <span className="label">Chrome viewer</span>
        </button>
      </div>
    </header>
  );
}
