import { useEffect } from "react";
import type { PdfSession } from "./pdf-session";

/** Keyboard shortcuts and Ctrl+scroll zoom. */
export function useShortcuts(session: PdfSession) {
  useEffect(() => {
    const abort = new AbortController();

    const ctrlKeys: Record<string, () => void> = {
      "=": session.zoomIn,
      "+": session.zoomIn,
      "-": session.zoomOut,
      "0": () => session.setScale("auto"),
      "[": () => session.rotate(-90),
      "]": () => session.rotate(90),
      z: session.annotator.undo,
      Z: session.annotator.redo, // with Shift
      y: session.annotator.redo,
    };
    const pageKeys: Record<string, () => void> = {
      n: session.nextPage,
      j: session.nextPage,
      p: session.previousPage,
      k: session.previousPage,
      Home: () => session.goToPage(1),
      End: () => session.goToPage(Infinity),
    };

    document.addEventListener("keydown", (e) => {
      if (e.altKey) return;
      const withCtrl = e.ctrlKey || e.metaKey;
      if (!withCtrl) {
        const typing = (e.target as Element).closest?.("input, select, textarea, [contenteditable]");
        if (typing || (e.shiftKey && (e.key === "Home" || e.key === "End"))) return;
      }
      // pdf.js has its own undo keys while adding text or drawing.
      const { tool } = session.getState().annotator;
      const isEditing = tool !== null && tool !== "highlight";
      const typingInBox = (e.target as Element).closest?.("input, textarea, [contenteditable]");
      if (withCtrl && /^[zy]$/i.test(e.key) && (isEditing || typingInBox)) return;
      const action = (withCtrl ? ctrlKeys : pageKeys)[e.key];
      if (!action) return;
      e.preventDefault();
      action();
    }, { signal: abort.signal });

    document.getElementById("viewerContainer")!.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (e.deltaY < 0) session.zoomIn();
      else session.zoomOut();
    }, { passive: false, signal: abort.signal });

    return () => abort.abort();
  }, [session]);
}
