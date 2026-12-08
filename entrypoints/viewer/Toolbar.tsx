import { useEffect, useRef } from "react";
import type { PdfSession, SessionState } from "./pdf-session";

const ZOOM_OPTIONS = [
  ["auto", "Auto"],
  ["page-width", "Page width"],
  ["page-fit", "Whole page"],
  ["0.5", "50%"],
  ["0.75", "75%"],
  ["1", "100%"],
  ["1.25", "125%"],
  ["1.5", "150%"],
  ["2", "200%"],
] as const;

interface Props {
  session: PdfSession;
  state: SessionState;
  fileUrl: string;
}

export function Toolbar({ session, state, fileUrl }: Props) {
  const { page, pages, scale, scaleValue, title } = state;
  const isPreset = ZOOM_OPTIONS.some(([value]) => value === scaleValue);

  return (
    <header id="toolbar">
      <div className="group">
        <button id="prev" title="Previous page (P)" aria-label="Previous page" disabled={page <= 1} onClick={session.previousPage}>‹</button>
        <PageInput session={session} page={page} pages={pages} />
        <span id="pageCount">/ {pages || "–"}</span>
        <button id="next" title="Next page (N)" aria-label="Next page" disabled={page >= pages} onClick={session.nextPage}>›</button>
      </div>

      <div id="title" className="title" title={fileUrl}>{title}</div>

      <div className="group">
        <button id="zoomOut" title="Zoom out (Ctrl -)" aria-label="Zoom out" onClick={session.zoomOut}>−</button>
        <select id="scaleSelect" aria-label="Zoom" value={isPreset ? scaleValue : "custom"} onChange={(e) => session.setScale(e.target.value)}>
          {ZOOM_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          {!isPreset && <option value="custom" hidden>{Math.round(scale * 100)}%</option>}
        </select>
        <button id="zoomIn" title="Zoom in (Ctrl +)" aria-label="Zoom in" onClick={session.zoomIn}>+</button>
        <span className="sep" />
        <button id="download" title="Download" onClick={() => session.download()}>Download</button>
        <button id="native" title="Open in Chrome's built-in viewer (for printing, forms, etc.)" onClick={() => session.openInChromeViewer()}>Chrome viewer</button>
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
