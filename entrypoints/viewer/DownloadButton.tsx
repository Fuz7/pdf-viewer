import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DownloadVersion, PdfSession } from "./pdf-session";

/** Downloads right away, or asks which version if there are notes. */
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

  async function click() {
    session.annotator.finish(); // count text that's still being typed
    if (open) setOpen(false);
    else if (await session.hasNotes()) setOpen(true);
    else void session.download("original");
  }

  function choose(version: DownloadVersion) {
    setOpen(false);
    void session.download(version);
  }

  return (
    <div className="download" ref={root}>
      <button id="download" className="round" title="Download" aria-label="Download" aria-expanded={open} onClick={click}><Download size={18} /></button>
      {open && (
        <div className="menu" role="menu" aria-label="Download">
          {session.annotator.hasDrawings && <button role="menuitem" onClick={() => choose("annotated")}>With text and drawings</button>}
          <button role="menuitem" title="Also keeps your bookmarks and highlights in the file. PDF Resume restores them on any computer." onClick={() => choose("notes")}>With all notes, for PDF Resume</button>
          <button role="menuitem" onClick={() => choose("original")}>Original</button>
        </div>
      )}
    </div>
  );
}
