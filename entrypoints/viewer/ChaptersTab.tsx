import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { OutlineItem, PdfSession } from "./pdf-session";

export function ChaptersTab({ session, outline }: { session: PdfSession; outline: OutlineItem[] | null }) {
  if (!outline) return null;
  if (!outline.length) return <p className="hint">This PDF doesn't have a list of chapters.</p>;
  return <ChapterList session={session} items={outline} depth={0} />;
}

function ChapterList({ session, items, depth }: { session: PdfSession; items: OutlineItem[]; depth: number }) {
  return (
    <ul className="chapters">
      {items.map((item, i) => <Chapter key={i} session={session} item={item} depth={depth} />)}
    </ul>
  );
}

function Chapter({ session, item, depth }: { session: PdfSession; item: OutlineItem; depth: number }) {
  const [open, setOpen] = useState(false);
  const children = item.items as OutlineItem[];

  return (
    <li>
      <div className="row" style={{ paddingLeft: depth * 16 }}>
        {children.length > 0 ? (
          <button className="expand" aria-label={open ? "Collapse" : "Expand"} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRight size={16} />
          </button>
        ) : <span className="expand" />}
        <button className="name" title={item.title} onClick={() => session.openOutlineItem(item)}>{item.title}</button>
      </div>
      {open && <ChapterList session={session} items={children} depth={depth + 1} />}
    </li>
  );
}
