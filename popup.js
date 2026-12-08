const VIEWER = chrome.runtime.getURL("viewer.html");

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60); if (m < 60) return m + " min ago";
  const h = Math.round(m / 60); if (h < 24) return h + " h ago";
  const d = Math.round(h / 24); return d === 1 ? "yesterday" : d + " days ago";
}

function openInViewer(url) {
  chrome.tabs.create({ url: VIEWER + "?file=" + encodeURIComponent(url) });
  window.close();
}

async function render() {
  const all = await chrome.storage.local.get(null);
  const docs = Object.entries(all)
    .filter(([k]) => k.startsWith("doc:"))
    .sort(([, a], [, b]) => b.updated - a.updated);

  const list = document.getElementById("list");
  list.replaceChildren();
  document.getElementById("empty").hidden = docs.length > 0;

  for (const [key, d] of docs) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "#";
    a.title = d.url;
    a.onclick = (e) => { e.preventDefault(); openInViewer(d.url); };
    const name = Object.assign(document.createElement("span"), { className: "name", textContent: d.title });
    const meta = Object.assign(document.createElement("span"), {
      className: "meta",
      textContent: `Page ${d.page} of ${d.pages} · ${ago(d.updated)}`
    });
    a.append(name, meta);

    const rm = Object.assign(document.createElement("button"), { className: "remove", textContent: "×", title: "Forget this PDF" });
    rm.onclick = async () => { await chrome.storage.local.remove(key); render(); };

    li.append(a, rm);
    list.append(li);
  }
}

(async () => {
  const { enabled = true } = await chrome.storage.local.get("enabled");
  const box = document.getElementById("enabled");
  box.checked = enabled;
  box.onchange = () => chrome.storage.local.set({ enabled: box.checked });

  // Offer to open the current tab if it looks like a PDF in Chrome's viewer.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && /^(https?|file):/.test(tab.url) && !tab.url.startsWith(VIEWER)) {
    const btn = document.getElementById("openTab");
    btn.hidden = false;
    btn.onclick = () => {
      chrome.tabs.update(tab.id, { url: VIEWER + "?file=" + encodeURIComponent(tab.url.split("#")[0]) });
      window.close();
    };
  }

  render();
})();
