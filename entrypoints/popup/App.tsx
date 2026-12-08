import { useEffect, useState } from "react";
import { browser } from "wxt/browser";
import { forgetDoc, getNoteKeys, isEnabled, listDocs, setEnabled, type SavedDoc } from "@/lib/storage";
import { viewerUrlFor } from "@/lib/viewer-url";

function ago(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

async function openInNewTab(url: string) {
  await browser.tabs.create({ url: viewerUrlFor(url) });
  window.close();
}

export function App() {
  const [docs, setDocs] = useState<[string, SavedDoc][] | null>(null);
  const [enabled, setEnabledState] = useState(true);
  const [tab, setTab] = useState<{ id: number; url: string } | null>(null);

  useEffect(() => {
    void listDocs().then(setDocs);
    void isEnabled().then(setEnabledState);
    void browser.tabs.query({ active: true, currentWindow: true }).then(([t]) => {
      if (t?.id !== undefined && t.url && /^(https?|file):/.test(t.url)) setTab({ id: t.id, url: t.url });
    });
  }, []);

  function toggle(value: boolean) {
    setEnabledState(value);
    void setEnabled(value);
  }

  async function openTab(target: { id: number; url: string }) {
    await browser.tabs.update(target.id, { url: viewerUrlFor(target.url.split("#")[0]!) });
    window.close();
  }

  async function forget(key: string) {
    const hasNotes = (await getNoteKeys(key)).length > 0;
    if (hasNotes && !confirm("This also deletes your bookmarks, highlights and drawings for this PDF. Continue?")) return;
    await forgetDoc(key);
    setDocs(await listDocs());
  }

  return (
    <>
      <header>
        <strong>PDF Resume</strong>
        <label className="switch" title="Open PDFs in PDF Resume">
          <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
          <span>On</span>
        </label>
      </header>

      {tab && (
        <button className="wide" onClick={() => openTab(tab)}>Open this tab's PDF in PDF Resume</button>
      )}

      <h3>Recent PDFs</h3>
      <ul>
        {docs?.map(([key, doc]) => (
          <li key={key}>
            <a href="#" title={doc.url} onClick={(e) => { e.preventDefault(); void openInNewTab(doc.url); }}>
              <span className="name">{doc.title}</span>
              <span className="meta">Page {doc.page} of {doc.pages} · {ago(doc.updated)}</span>
            </a>
            <button className="remove" title="Forget this PDF" onClick={() => forget(key)}>×</button>
          </li>
        ))}
      </ul>
      {docs?.length === 0 && (
        <p id="empty">No saved PDFs yet. Open one and your page is saved as you read.</p>
      )}
    </>
  );
}
