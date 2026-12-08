import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getFileUrl } from "@/lib/viewer-url";
import { PdfSession } from "./pdf-session";
import { ResumeToast } from "./ResumeToast";
import { Toolbar } from "./Toolbar";
import { useShortcuts } from "./useShortcuts";

const fileUrl = getFileUrl(location.href);

export function App() {
  const container = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<PdfSession | null>(null);

  useEffect(() => {
    if (!fileUrl) return;
    const next = new PdfSession(fileUrl, container.current!);
    setSession(next);
    return () => next.destroy();
  }, []);

  return (
    <>
      {session && <SessionUi session={session} />}
      {!fileUrl && (
        <div id="error">
          <h2>No PDF to show</h2>
          <p>Open a PDF link and PDF Resume will pick it up automatically.</p>
        </div>
      )}
      {/* pdf.js fills and manages this part itself. */}
      <div id="viewerContainer" ref={container}>
        <div id="viewer" className="pdfViewer" />
      </div>
    </>
  );
}

function SessionUi({ session }: { session: PdfSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  useShortcuts(session);

  useEffect(() => {
    if (state.pages) document.title = state.title;
  }, [state.title, state.pages]);

  return (
    <>
      <Toolbar session={session} state={state} fileUrl={fileUrl!} />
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
