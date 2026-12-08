import { Download, ExternalLink, Maximize, Minus, MoveHorizontal, Plus, RotateCcw } from "lucide-react";
import { NumberBox } from "./NumberBox";
import type { PdfSession, SessionState } from "./pdf-session";

interface Props {
  session: PdfSession;
  state: SessionState;
  fileUrl: string;
}

export function Toolbar({ session, state, fileUrl }: Props) {
  const { page, pages, scale, scaleValue, title } = state;
  const isFitPage = scaleValue === "page-fit";
  const fitLabel = isFitPage ? "Fit to width" : "Fit to page";

  return (
    <header id="toolbar">
      <div id="title" className="title" title={fileUrl}>{title}</div>

      <div className="group">
        <NumberBox
          id="pageNumber"
          label="Page number"
          value={page}
          onCommit={(n) => { if (n >= 1 && n <= pages) session.goToPage(n); }}
        />
        <span id="pageCount">/ {pages || "–"}</span>
        <span className="sep" />
        <button id="zoomOut" title="Zoom out (Ctrl -)" aria-label="Zoom out" onClick={session.zoomOut}><Minus size={18} /></button>
        <NumberBox
          id="zoomLevel"
          label="Zoom level"
          value={Math.round(scale * 100)}
          suffix="%"
          onCommit={session.zoomToPercent}
        />
        <button id="zoomIn" title="Zoom in (Ctrl +)" aria-label="Zoom in" onClick={session.zoomIn}><Plus size={18} /></button>
        <span className="sep" />
        <button id="fit" title={fitLabel} aria-label={fitLabel} onClick={() => session.setScale(isFitPage ? "page-width" : "page-fit")}>
          {isFitPage ? <MoveHorizontal size={18} /> : <Maximize size={18} />}
        </button>
        <button id="rotate" title="Rotate counterclockwise (Ctrl [)" aria-label="Rotate counterclockwise" onClick={() => session.rotate(-90)}><RotateCcw size={18} /></button>
      </div>

      <div className="group end">
        <button id="download" title="Download" aria-label="Download" onClick={() => session.download()}><Download size={18} /></button>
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
