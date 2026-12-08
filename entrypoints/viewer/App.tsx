import { LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getFileUrl } from "@/lib/viewer-url";
import { HighlightPopup } from "./HighlightPopup";
import { PdfSession } from "./pdf-session";
import { ResumeToast } from "./ResumeToast";
import { isSidebarTab, Sidebar, type SidebarTab } from "./Sidebar";
import { Toolbar } from "./Toolbar";
import { ToolsPanel } from "./ToolsPanel";
import { useShortcuts } from "./useShortcuts";

const fileUrl = getFileUrl(location.href);

interface SidebarState {
  open: boolean;
  tab: SidebarTab;
}

// localStorage, unlike the extension's storage, can be read before the first render.
function loadSidebar(): SidebarState {
  try {
    const { open, tab } = JSON.parse(localStorage.getItem("sidebar") ?? "{}");
    return { open: open === true, tab: isSidebarTab(tab) ? tab : "chapters" };
  } catch {
    return { open: false, tab: "chapters" };
  }
}

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<PdfSession | null>(null);
  const [sidebar, setSidebar] = useState(loadSidebar);

  useEffect(() => {
    if (!fileUrl) return;
    const next = new PdfSession(fileUrl, container.current!);
    setSession(next);
    return () => next.destroy();
  }, []);

  useEffect(() => localStorage.setItem("sidebar", JSON.stringify(sidebar)), [sidebar]);
  useLayoutEffect(() => session?.refit(), [session, sidebar.open]);

  return (
    <>
      {session && <SessionUi session={session} sidebar={sidebar} onSidebarChange={setSidebar} />}
      {!fileUrl && (
        <div id="error">
          <h2>No PDF to show</h2>
          <p>Open a PDF link and PDF Resume will pick it up automatically.</p>
        </div>
      )}
      {/* pdf.js fills and manages this part itself. */}
      <div id="viewerContainer" ref={container} className={fileUrl && sidebar.open ? "beside-sidebar" : undefined}>
        <div id="viewer" className="pdfViewer" />
      </div>
    </>
  );
}

interface SessionUiProps {
  session: PdfSession;
  sidebar: SidebarState;
  onSidebarChange: (sidebar: SidebarState) => void;
}

function SessionUi({ session, sidebar, onSidebarChange }: SessionUiProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  useShortcuts(session);

  useEffect(() => {
    if (state.pages) document.title = state.title;
  }, [state.title, state.pages]);

  // The tools panel takes space from the page.
  const toolsOpen = state.annotator.tool !== null;
  useLayoutEffect(() => session.refit(), [session, toolsOpen]);

  return (
    <>
      <Toolbar
        session={session}
        state={state}
        fileUrl={fileUrl!}
        sidebarOpen={sidebar.open}
        onToggleSidebar={() => onSidebarChange({ ...sidebar, open: !sidebar.open })}
      />
      {sidebar.open && (
        <Sidebar session={session} state={state} tab={sidebar.tab} onTabChange={(tab) => onSidebarChange({ open: true, tab })} />
      )}
      <ToolsPanel annotator={session.annotator} state={state.annotator} highlights={state.highlights} />
      <HighlightPopup
        highlighter={session.highlighter}
        color={state.annotator.styles.highlight.color}
        mode={state.annotator.tool === "highlight" ? "highlight" : toolsOpen ? "off" : "read"}
      />
      {state.extractingText && <div id="extracting" role="status"><LoaderCircle size={16} /> Extracting text from PDF…</div>}
      {state.resumedPage !== null && (
        <ResumeToast page={state.resumedPage} pages={state.pages} onRestart={() => session.goToPage(1)} />
      )}
      {state.error !== null && (
        <div id="error">
          <h2>Couldn't open this PDF</h2>
          <p><code>{fileUrl}</code></p>
          <p>{state.error}</p>
          {fileUrl!.startsWith("file:") && (
            <p>
              For files on your computer, go to chrome://extensions → PDF Resume → Details and turn on
              “Allow access to file URLs”.
            </p>
          )}
          <p><button className="link" onClick={() => session.openInChromeViewer("same-tab")}>Open in Chrome's viewer instead</button></p>
        </div>
      )}
    </>
  );
}
