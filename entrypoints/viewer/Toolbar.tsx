import { Download, ExternalLink, Maximize, Minus, MoveHorizontal, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef } from "react";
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
        <PageInput session={session} page={page} pages={pages} />
        <span id="pageCount">/ {pages || "–"}</span>
        <span className="sep" />
        <button id="zoomOut" title="Zoom out (Ctrl -)" aria-label="Zoom out" onClick={session.zoomOut}><Minus size={18} /></button>
        <span id="zoomLevel">{Math.round(scale * 100)}%</span>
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

function PageInput({ session, page, pages }: { session: PdfSession; page: number; pages: number }) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { ref.current!.value = String(page); }, [page]);

  // React's onChange fires on every keystroke, which would jump to page 1
  // while typing "12". The native event waits for Enter or blur.
  useEffect(() => {
    const input = ref.current!;
    const onChange = () => { input.value = String(session.goToPage(parseInt(input.value, 10))); };
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, [session]);

  return (
    <input id="pageNumber" ref={ref} type="number" min={1} max={pages || undefined} defaultValue={page} aria-label="Page number" onFocus={(e) => e.target.select()} />
  );
}
