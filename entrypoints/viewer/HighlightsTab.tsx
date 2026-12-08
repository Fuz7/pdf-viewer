import { Trash2 } from "lucide-react";
import type { Highlight } from "@/lib/storage";
import type { Highlighter } from "./highlighter";

interface Props {
  highlighter: Highlighter;
  highlights: Highlight[];
}

/** The text highlighted in this PDF, in reading order. */
export function HighlightsTab({ highlighter, highlights }: Props) {
  if (!highlights.length) return <p className="hint">Select text in the PDF and click Highlight to keep it here.</p>;

  return (
    <ul className="highlights">
      {highlights.map((highlight) => (
        <li key={highlight.id} className="row">
          <button className="name" title={highlight.text} onClick={() => highlighter.show(highlight)}>
            <span className="quote" style={{ borderColor: highlight.color }}>{highlight.text}</span>
            <small>Page {highlight.parts[0].page}</small>
          </button>
          <button className="small" title="Remove" aria-label={`Remove highlight: ${highlight.text}`} onClick={() => highlighter.remove(highlight.id)}><Trash2 size={14} /></button>
        </li>
      ))}
    </ul>
  );
}
