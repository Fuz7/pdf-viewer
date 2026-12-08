import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PdfSession } from "./pdf-session";

/** Downloads right away, or asks which version if there's text or drawings. */
export function DownloadButton({ session }: { session: PdfSession }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const { signal } = abort;
    document.addEventListener("pointerdown", (e) => {
      if (!root.current!.contains(e.target as Node)) setOpen(false);
    }, { capture: true, signal });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); }, { signal });
    return () => abort.abort();
  }, [open]);

  function click() {
    session.annotator.finish(); // count text that's still being typed
    if (session.annotator.hasDrawings) setOpen(!open);
    else void session.download("original");
  }

  function choose(version: "original" | "annotated") {
    setOpen(false);
    void session.download(version);
  }

  return (
    <div className="download" ref={root}>
      <button id="download" className="round" title="Download" aria-label="Download" aria-expanded={open} onClick={click}><Download size={18} /></button>
      {open && (
        <div className="menu" role="menu" aria-label="Download">
          <button role="menuitem" autoFocus onClick={() => choose("annotated")}>With text and drawings</button>
          <button role="menuitem" onClick={() => choose("original")}>Original</button>
        </div>
      )}
    </div>
  );
}
