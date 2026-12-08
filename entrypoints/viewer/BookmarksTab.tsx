import { BookmarkMinus, BookmarkPlus, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { loadBookmarks, saveBookmarks, type Bookmark } from "@/lib/storage";

interface Props {
  docId: string;
  /** The page being read. */
  page: number;
  onOpen: (page: number) => void;
}

export function BookmarksTab({ docId, page, onOpen }: Props) {
  const [bookmarks, setBookmarks] = useState<Bookmark[] | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);

  useEffect(() => { void loadBookmarks(docId).then(setBookmarks); }, [docId]);
  if (!bookmarks) return null;

  function change(next: Bookmark[]) {
    setBookmarks(next);
    void saveBookmarks(docId, next);
  }
  const without = (target: number) => bookmarks.filter((b) => b.page !== target);

  function rename(target: number, name: string) {
    setRenaming(null);
    change(bookmarks!.map((b) => (b.page === target ? { ...b, name: name.trim() || `Page ${target}` } : b)));
  }

  const isMarked = bookmarks.some((b) => b.page === page);
  return (
    <>
      <button
        className="wide"
        onClick={() => change(isMarked
          ? without(page)
          : [...bookmarks, { page, name: `Page ${page}` }].sort((a, b) => a.page - b.page))}
      >
        {isMarked ? <BookmarkMinus size={16} /> : <BookmarkPlus size={16} />}
        {isMarked ? "Remove bookmark" : `Bookmark page ${page}`}
      </button>

      {bookmarks.length === 0 && <p className="hint">Pages you bookmark show up here.</p>}
      <ul className="bookmarks">
        {bookmarks.map((b) => (
          <li key={b.page} className={b.page === page ? "row current" : "row"}>
            {renaming === b.page ? (
              <input
                autoFocus
                aria-label="Bookmark name"
                defaultValue={b.name}
                onFocus={(e) => e.target.select()}
                onBlur={(e) => rename(b.page, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") { e.currentTarget.value = b.name; e.currentTarget.blur(); }
                }}
              />
            ) : (
              <>
                <button className="name" title={b.name} onClick={() => onOpen(b.page)}>{b.name}</button>
                <span className="page-number">{b.page}</span>
                <button className="small" title="Rename" aria-label={`Rename ${b.name}`} onClick={() => setRenaming(b.page)}><Pencil size={14} /></button>
                <button className="small" title="Remove" aria-label={`Remove ${b.name}`} onClick={() => change(without(b.page))}><X size={14} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
