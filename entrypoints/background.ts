// Sends PDF links to the extension's viewer instead of Chrome's built-in one.
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import type { BypassMessage } from "@/lib/messages";
import { isEnabled } from "@/lib/storage";
import { VIEWER_URL } from "@/lib/viewer-url";

const REDIRECT_RULE_ID = 1;
const BYPASS_MS = 5000;
// Matches http(s) URLs whose path ends in .pdf. A query string or #page=N
// may follow; Chrome includes the fragment when matching.
const PDF_REGEX = "^https?://[^?#]*\\.[Pp][Dd][Ff]([?#].*)?$";

async function syncRedirectRule() {
  const enabled = await isEnabled();
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [REDIRECT_RULE_ID],
    addRules: enabled
      ? [{
          id: REDIRECT_RULE_ID,
          priority: 1,
          action: { type: "redirect", redirect: { regexSubstitution: `${VIEWER_URL}?file=\\0` } },
          condition: { regexFilter: PDF_REGEX, resourceTypes: ["main_frame"] },
        }]
      : [],
  });
}

async function getBypassedFiles(): Promise<string[]> {
  const { bypass = [] } = await browser.storage.session.get<{ bypass?: string[] }>("bypass");
  return bypass;
}

/** Lets one URL through without redirecting, for a few seconds. */
async function allowOnce(url: string) {
  if (url.startsWith("file:")) {
    await browser.storage.session.set({ bypass: [...(await getBypassedFiles()).slice(-20), url] });
    setTimeout(async () => {
      const bypass = (await getBypassedFiles()).filter((u) => u !== url);
      await browser.storage.session.set({ bypass });
    }, BYPASS_MS);
    return;
  }

  const id = 1000 + Math.floor(Math.random() * 1e6);
  await browser.declarativeNetRequest.updateSessionRules({
    addRules: [{
      id,
      priority: 2,
      action: { type: "allow" },
      condition: { urlFilter: `|${url.split("#")[0]}`, resourceTypes: ["main_frame"] },
    }],
  });
  setTimeout(() => browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }), BYPASS_MS);
}

export default defineBackground({
  type: "module",
  main() {
    browser.runtime.onInstalled.addListener(syncRedirectRule);
    browser.runtime.onStartup.addListener(syncRedirectRule);
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && "enabled" in changes) void syncRedirectRule();
    });

    // Local files can't be redirected by declarativeNetRequest, so catch them
    // at navigation time. Needs "Allow access to file URLs".
    browser.webNavigation.onBeforeNavigate.addListener(
      async ({ frameId, tabId, url }) => {
        if (frameId !== 0 || !(await isEnabled())) return;
        // The Chrome viewer button adds #page=N, so compare without the hash.
        if ((await getBypassedFiles()).includes(url.split("#")[0]!)) return;
        await browser.tabs.update(tabId, { url: `${VIEWER_URL}?file=${url}` });
      },
      { url: [{ schemes: ["file"], pathSuffix: ".pdf" }, { schemes: ["file"], pathSuffix: ".PDF" }] },
    );

    browser.runtime.onMessage.addListener((msg: BypassMessage, _sender, sendResponse) => {
      if (msg?.type !== "bypass") return;
      allowOnce(msg.url).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false }),
      );
      return true; // keep the channel open for sendResponse
    });
  },
});
