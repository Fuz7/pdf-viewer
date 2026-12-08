import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { makePdf } from "./make-pdf";

const pdf = makePdf(10);
const extension = resolve(process.env.OUT_DIR || ".output", "chrome-mv3");

let server: Server;
let origin: string;

base.beforeAll(async () => {
  server = createServer((_req, res) => res.writeHead(200, { "Content-Type": "application/pdf" }).end(pdf));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
base.afterAll(() => { server.close(); });

// A fresh browser profile with the extension loaded, for each test.
const test = base.extend<{ context: BrowserContext; extensionUrl: string }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    await use(context);
    await context.close();
  },
  extensionUrl: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await expect.poll(() => worker.evaluate(async () =>
      (await (globalThis as any).chrome.declarativeNetRequest.getDynamicRules()).length)).toBe(1);
    await use(new URL("/", worker.url()).href);
  },
});

/** Opens a PDF URL. The redirect can interrupt goto, so only the result counts. */
async function openPdf(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url).catch(() => {});
  await expect(page.locator("#pageCount")).toHaveText("/ 10");
  await expect(page.locator(".page canvas").first()).toBeVisible();
  return page;
}

/** Checks that a tab lands on a URL and isn't redirected away again. */
async function expectStaysOn(page: Page, url: string) {
  await page.waitForURL(url, { waitUntil: "commit" });
  await page.waitForTimeout(800);
  expect(page.url()).toBe(url);
}

async function readTo(page: Page, number: number) {
  await page.waitForTimeout(800); // saving starts once the opening jump settles
  await page.locator("#pageNumber").fill(String(number));
  await page.locator("#pageNumber").press("Enter");
  await expect(page.locator(`.page[data-page-number="${number}"] .textLayer`)).toContainText(`Page ${number}`);
  await page.waitForTimeout(600); // saves are debounced
}

test("resumes a web PDF, even from a different link", async ({ context, extensionUrl }) => {
  const first = await openPdf(context, `${origin}/book.pdf?token=a&x=1`);
  expect(first.url()).toContain(`${extensionUrl}viewer.html?file=`);
  await readTo(first, 7);
  await first.close();

  const second = await openPdf(context, `${origin}/renamed.pdf?token=b`);
  await expect(second.locator("#toast")).toContainText("Resumed on page 7 of 10");
  await expect(second.locator("#pageNumber")).toHaveValue("7");
  await second.getByRole("button", { name: "Start from page 1" }).click();
  await expect(second.locator("#pageNumber")).toHaveValue("1");
});

test("a page in the link wins over the saved page", async ({ context, extensionUrl: _ }) => {
  const first = await openPdf(context, `${origin}/book.pdf`);
  await readTo(first, 7);
  await first.close();

  const second = await openPdf(context, `${origin}/book.pdf#page=3`);
  await expect(second.locator("#pageNumber")).toHaveValue("3");
  await expect(second.locator("#toast")).toHaveCount(0);
});

test("local files open, resume, and can go to Chrome's viewer", async ({ context, extensionUrl }, info) => {
  const path = info.outputPath("local.pdf");
  writeFileSync(path, pdf);
  const url = pathToFileURL(path).href;

  const first = await openPdf(context, url);
  expect(first.url()).toContain(extensionUrl);
  await readTo(first, 4);
  await first.close();

  const second = await openPdf(context, url);
  await expect(second.locator("#pageNumber")).toHaveValue("4");
  await second.waitForTimeout(800);
  await second.locator("#native").click();
  await expectStaysOn(second, `${url}#page=4`);
});

test("middle-click opens a local file in a new tab", async ({ context, extensionUrl: _ }, info) => {
  const path = info.outputPath("local.pdf");
  writeFileSync(path, pdf);
  const url = pathToFileURL(path).href;

  const page = await openPdf(context, url);
  const opened = context.waitForEvent("page");
  await page.locator("#native").click({ button: "middle" });
  await expectStaysOn(await opened, `${url}#page=1`);
});

test("toolbar, shortcuts and download", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const number = page.locator("#pageNumber");
  await page.keyboard.press("n");
  await expect(number).toHaveValue("2");
  await page.keyboard.press("p");
  await expect(number).toHaveValue("1");
  await page.keyboard.press("End");
  await expect(number).toHaveValue("10");

  const download = page.waitForEvent("download");
  await page.locator("#download").click();
  expect((await download).suggestedFilename()).toBe("book.pdf");
});

test("zooms in Chrome's steps and refits when the window resizes", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const zoom = page.locator("#zoomLevel");
  const pageWidth = () => page.locator(".page").first().evaluate((el) => el.clientWidth);

  await page.getByRole("button", { name: "Fit to page" }).click();
  await page.getByRole("button", { name: "Fit to width" }).click();
  const wide = await pageWidth();
  await page.setViewportSize({ width: 700, height: 700 });
  await expect.poll(pageWidth).toBeLessThan(700);
  expect(wide).toBeGreaterThan(700);

  for (let i = 0; i < 20; i++) await page.locator("#zoomOut").click();
  await expect(zoom).toHaveValue("25%");
  for (const step of ["33%", "50%", "67%", "75%", "80%", "90%", "100%", "110%", "125%"]) {
    await page.locator("#zoomIn").click();
    await expect(zoom).toHaveValue(step);
  }
  await page.setViewportSize({ width: 1200, height: 700 });
  await page.waitForTimeout(300);
  await expect(zoom).toHaveValue("125%"); // a chosen zoom isn't changed by resizing
});

test("zoom and page boxes take typed numbers only", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const type = async (id: string, text: string, key = "Enter") => {
    await page.locator(id).click();
    await page.locator(id).press("ControlOrMeta+a");
    await page.locator(id).pressSequentially(text);
    await page.locator(id).press(key);
  };
  const zoom = page.locator("#zoomLevel");

  for (const [typed, result] of [["137", "137%"], ["8a0%", "80%"], ["9999", "500%"], ["5", "25%"], ["abc", "25%"]] as const) {
    await type("#zoomLevel", typed);
    await expect(zoom).toHaveValue(result);
  }
  await type("#zoomLevel", "90", "Escape");
  await expect(zoom).toHaveValue("25%");
  await type("#zoomLevel", "100", "Tab"); // leaving the box applies it too
  await expect(zoom).toHaveValue("100%");
  expect(await page.locator(".page").first().evaluate((el) => el.clientWidth)).toBe(816); // 612pt at 100%

  const number = page.locator("#pageNumber");
  for (const [typed, result] of [["x4", "4"], ["99", "4"], ["0", "4"], ["10", "10"]] as const) {
    await type("#pageNumber", typed);
    await expect(number).toHaveValue(result);
  }
});

test("rotates pages and remembers it", async ({ context, extensionUrl: _ }) => {
  const isLandscape = (page: Page, number: number) => page.locator(`.page[data-page-number="${number}"]`)
    .evaluate((el) => el.clientWidth > el.clientHeight);

  const first = await openPdf(context, `${origin}/book.pdf`);
  await readTo(first, 6);
  expect(await isLandscape(first, 6)).toBe(false);
  await first.locator("#rotate").click();
  await expect.poll(() => isLandscape(first, 6)).toBe(true);
  await expect(first.locator("#pageNumber")).toHaveValue("6");
  await first.waitForTimeout(600);
  await first.close();

  const second = await openPdf(context, `${origin}/book.pdf`);
  await expect.poll(() => isLandscape(second, 6)).toBe(true);
  await expect(second.locator("#pageNumber")).toHaveValue("6");
  await second.keyboard.press("Control+]");
  await expect.poll(() => isLandscape(second, 6)).toBe(false);
});

test("clicking Chrome viewer replaces the current tab", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const tabs = context.pages().length;
  await page.locator("#native").click();
  await expectStaysOn(page, `${origin}/book.pdf#page=1`);
  expect(context.pages()).toHaveLength(tabs);
});

for (const [name, options] of [
  ["middle-click", { button: "middle" }],
  ["Ctrl+click", { modifiers: ["ControlOrMeta"] }],
] as const) {
  test(`${name} on Chrome viewer opens a background tab`, async ({ context, extensionUrl }) => {
    const page = await openPdf(context, `${origin}/book.pdf`);
    const opened = context.waitForEvent("page");
    await page.locator("#native").click({ ...options, modifiers: "modifiers" in options ? [...options.modifiers] : [] });
    await expectStaysOn(await opened, `${origin}/book.pdf#page=1`);

    expect(page.url()).toContain(extensionUrl);
    const stillActive = await page.evaluate(async () => (await (globalThis as any).chrome.tabs.getCurrent()).active);
    expect(stillActive).toBe(true);
  });
}

test("popup lists PDFs, forgets them, and turns the redirect off", async ({ context, extensionUrl }) => {
  const pdfPage = await openPdf(context, `${origin}/book.pdf`);
  await readTo(pdfPage, 5);

  const popup = await context.newPage();
  await popup.goto(`${extensionUrl}popup.html`);
  await expect(popup.locator("li")).toContainText("Page 5 of 10");
  await popup.locator(".remove").click();
  await expect(popup.locator("#empty")).toBeVisible();

  await popup.getByRole("checkbox").uncheck();
  const worker = context.serviceWorkers()[0]!;
  await expect.poll(() => worker.evaluate(async () =>
    (await (globalThis as any).chrome.declarativeNetRequest.getDynamicRules()).length)).toBe(0);
});

test("popup can see the current tab's URL without the tabs permission", async ({ context, extensionUrl: _ }) => {
  const page = await context.newPage();
  await page.goto(`${origin}/no-extension`).catch(() => {});
  const urls = await context.serviceWorkers()[0]!.evaluate(async () =>
    (await (globalThis as any).chrome.tabs.query({})).map((t: { url?: string }) => t.url));
  expect(urls).toContain(`${origin}/no-extension`);
});
