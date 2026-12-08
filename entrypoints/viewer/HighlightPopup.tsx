import { Highlighter as HighlighterIcon, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { getTextRects, type Highlighter } from "./highlighter";

const HEIGHT = 36;
const GAP = 8;

interface Props {
  highlighter: Highlighter;
  color: string;
  /** "highlight" marks text as soon as it's selected; "read" asks first. Off while another tool is in use. */
  mode: "read" | "highlight" | "off";
}

interface Popup {
  x: number;
  y: number;
  /** The clicked highlight, or null for selected text. */
  id: string | null;
}

/** A button by the selected text to highlight it, or by a clicked highlight to remove it. */
export function HighlightPopup({ highlighter, color, mode }: Props) {
  const [popup, setPopup] = useState<Popup | null>(null);

  useEffect(() => {
    setPopup(null);
    if (mode === "off") return;
    const container = document.getElementById("viewerContainer")!;
    const abort = new AbortController();
    const { signal } = abort;
    let pressed = false;

    /** Above the text, or below it when there's no room. */
    function place(first: DOMRect, last: DOMRect, id: string | null) {
      const area = container.getBoundingClientRect();
      if (first.top > area.bottom || last.bottom < area.top) return setPopup(null);
      const above = first.top - HEIGHT - GAP;
      const isAbove = above >= area.top;
      const { left, width } = isAbove ? first : last;
      setPopup({
        x: Math.min(Math.max(left + width / 2, area.left + 80), area.right - 80),
        y: isAbove ? above : Math.min(last.bottom + GAP, area.bottom - HEIGHT - GAP),
        id,
      });
    }

    function placeAtSelection() {
      const range = getSelection()!.getRangeAt(0);
      const rects = [...container.querySelectorAll(".textLayer")].flatMap((layer) => getTextRects(range, layer));
      if (rects.length) place(rects[0]!, rects.at(-1)!, null);
      else setPopup(null);
    }

    const hasSelection = () => getSelection()?.isCollapsed === false;

    document.addEventListener("pointerdown", (e) => {
      if ((e.target as Element).closest("#highlight-popup")) return;
      pressed = e.button === 0 && container.contains(e.target as Node);
      setPopup(null);
    }, { signal });
    document.addEventListener("pointerup", (e) => {
      if (!pressed) return;
      pressed = false;
      // The browser clears an old selection just after this event.
      setTimeout(() => {
        if (signal.aborted) return;
        if (hasSelection()) {
          if (mode === "highlight") highlighter.add(getSelection(), color);
          else placeAtSelection();
          return;
        }
        const found = (e.target as Element).closest("a") ? null : highlighter.find(e.clientX, e.clientY);
        if (found) place(found.rect, found.rect, found.id);
      });
    }, { signal });
    document.addEventListener("pointercancel", () => { pressed = false; }, { signal });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") setPopup(null); }, { signal });
    document.addEventListener("selectionchange", () => {
      if (!hasSelection()) setPopup((current) => (current?.id ? current : null));
    }, { signal });
    container.addEventListener("scroll", () => {
      if (mode === "read" && !pressed && hasSelection()) placeAtSelection();
      else setPopup(null);
    }, { signal });
    return () => abort.abort();
  }, [highlighter, color, mode]);

  if (!popup) return null;
  const { x, y, id } = popup;

  function act() {
    if (id) highlighter.remove(id);
    else highlighter.add(getSelection(), color);
    setPopup(null);
  }

  return (
    <div id="highlight-popup" style={{ left: x, top: y, height: HEIGHT }}>
      {/* Pressing the button would otherwise clear the selection. */}
      <button onMouseDown={(e) => e.preventDefault()} onClick={act}>
        {id ? <Trash2 size={16} /> : <HighlighterIcon size={16} color={color} />}
        {id ? "Remove highlight" : "Highlight"}
      </button>
    </div>
  );
}
