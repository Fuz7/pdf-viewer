import { Trash2 } from "lucide-react";
import type { Annotator, HistoryItem } from "./annotator";

interface Props {
  annotator: Annotator;
  items: HistoryItem[];
  kind: "text" | "draw";
}

/** The text boxes or strokes in this PDF, newest first. */
export function HistoryTab({ annotator, items, kind }: Props) {
  const shown = items.filter((item) => (item.kind === "text") === (kind === "text"));
  if (!shown.length) {
    return <p className="hint">{kind === "text" ? "Text you add to this PDF shows up here." : "Drawings you add to this PDF show up here."}</p>;
  }

  return (
    <ul className="history">
      {shown.map((item) => {
        const name = item.kind === "text" ? item.text : item.kind === "pen" ? "Pen" : "Highlighter";
        return (
          <li key={item.key} className="row">
            <button className="name" title={name} onClick={() => annotator.show(item)}>
              {item.kind !== "text" && <StrokePreview item={item} />}
              <span className="what">
                <span>{name}</span>
                <small>Page {item.page}{item.createdAt > 0 && ` · ${formatTime(item.createdAt)}`}</small>
              </span>
            </button>
            <button className="small" title="Delete" aria-label={`Delete ${name}`} onClick={() => annotator.remove(item)}><Trash2 size={14} /></button>
          </li>
        );
      })}
    </ul>
  );
}

/** The time for today's entries, the date for older ones. */
function formatTime(time: number) {
  const date = new Date(time);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function StrokePreview({ item }: { item: HistoryItem }) {
  const [left, bottom, right, top] = item.rect;
  const pad = item.thickness;
  const toPoints = (stroke: ArrayLike<number | null>) =>
    Array.from({ length: stroke.length / 2 }, (_, i) => `${stroke[i * 2]},${top - stroke[i * 2 + 1]!}`).join(" ");

  return (
    <svg className="preview" viewBox={`${left - pad} ${-pad} ${right - left + pad * 2} ${top - bottom + pad * 2}`}>
      {item.strokes.map((stroke, i) => (
        <polyline key={i} points={toPoints(stroke)} fill="none" stroke={item.color} strokeOpacity={item.opacity} strokeWidth={Math.max(2, item.thickness)} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}
