// PDF Resume — background service worker
// Sends PDF links to the extension's viewer instead of Chrome's built-in one.

const VIEWER = chrome.runtime.getURL("viewer.html");
const REDIRECT_RULE_ID = 1;
// Matches http(s) URLs whose path ends in .pdf (query string allowed).
const PDF_REGEX = "^https?://[^?#]*\\.[Pp][Dd][Ff]([?].*)?$";

async function isEnabled() {
  const { enabled = true } = await chrome.storage.local.get("enabled");
  return enabled;
}

async function syncRedirectRule() {
  const enabled = await isEnabled();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [REDIRECT_RULE_ID],
    addRules: enabled
      ? [{
          id: REDIRECT_RULE_ID,
          priority: 1,
          action: {
            type: "redirect",
            redirect: { regexSubstitution: VIEWER + "?file=\\0" }
          },
          condition: { regexFilter: PDF_REGEX, resourceTypes: ["main_frame"] }
        }]
      : []
  });
}

chrome.runtime.onInstalled.addListener(syncRedirectRule);
chrome.runtime.onStartup.addListener(syncRedirectRule);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "enabled" in changes) syncRedirectRule();
});

// Local files (file://...pdf) can't be redirected by declarativeNetRequest,
// so catch them at navigation time. Needs "Allow access to file URLs".
chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (!(await isEnabled())) return;
  const { bypass = [] } = await chrome.storage.session.get("bypass");
  if (bypass.includes(details.url)) return;
  chrome.tabs.update(details.tabId, { url: VIEWER + "?file=" + details.url });
}, { url: [{ schemes: ["file"], pathSuffix: ".pdf" }, { schemes: ["file"], pathSuffix: ".PDF" }] });

// "Open in Chrome's viewer": let one URL through without redirecting.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "bypass") return;
  (async () => {
    const url = msg.url;
    if (url.startsWith("file:")) {
      const { bypass = [] } = await chrome.storage.session.get("bypass");
      await chrome.storage.session.set({ bypass: [...bypass.slice(-20), url] });
      setTimeout(async () => {
        const { bypass = [] } = await chrome.storage.session.get("bypass");
        await chrome.storage.session.set({ bypass: bypass.filter((u) => u !== url) });
      }, 5000);
    } else {
      const id = 1000 + Math.floor(Math.random() * 1e6);
      await chrome.declarativeNetRequest.updateSessionRules({
        addRules: [{
          id,
          priority: 2,
          action: { type: "allow" },
          condition: { urlFilter: "|" + url.split("#")[0] + "|", resourceTypes: ["main_frame"] }
        }]
      });
      setTimeout(() => chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }), 5000);
    }
    sendResponse({ ok: true });
  })();
  return true;
});
