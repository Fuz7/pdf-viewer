import { Bookmark, Highlighter, ListTree, Signature, Type } from "lucide-react";
import { BookmarksTab } from "./BookmarksTab";
import { ChaptersTab } from "./ChaptersTab";
import { HighlightsTab } from "./HighlightsTab";
import { HistoryTab } from "./HistoryTab";
import type { PdfSession, SessionState } from "./pdf-session";

const TABS = [
  { id: "chapters", label: "Chapters", Icon: ListTree },
  { id: "bookmarks", label: "Bookmarks", Icon: Bookmark },
  { id: "highlights", label: "Highlights", Icon: Highlighter },
  { id: "texts", label: "Text history", Icon: Type },
  { id: "drawings", label: "Draw history", Icon: Signature },
] as const;

export type SidebarTab = (typeof TABS)[number]["id"];
export const isSidebarTab = (id: unknown): id is SidebarTab => TABS.some((tab) => tab.id === id);

interface Props {
  session: PdfSession;
  state: SessionState;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
}

export function Sidebar({ session, state, tab, onTabChange }: Props) {
  return (
    <aside id="sidebar">
      <div className="tabs" role="tablist" aria-orientation="vertical">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} role="tab" title={label} aria-label={label} aria-selected={tab === id} onClick={() => onTabChange(id)}>
            <Icon size={18} />
          </button>
        ))}
      </div>
      <div className="panel" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label}>
        <h2>{TABS.find((t) => t.id === tab)!.label}</h2>
        {tab === "chapters" && <ChaptersTab session={session} outline={state.outline} />}
        {tab === "bookmarks" && state.docId && (
          <BookmarksTab docId={state.docId} page={state.page} onOpen={(page) => session.goToPage(page)} />
        )}
        {tab === "highlights" && <HighlightsTab highlighter={session.highlighter} highlights={state.highlights} />}
        {tab === "texts" && <HistoryTab kind="text" annotator={session.annotator} items={state.annotator.history} />}
        {tab === "drawings" && <HistoryTab kind="draw" annotator={session.annotator} items={state.annotator.history} />}
      </div>
    </aside>
  );
}
