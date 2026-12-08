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
  await second.waitForURL(`${url}#page=4`, { waitUntil: "commit" });
  await second.waitForTimeout(1000);
  expect(second.url()).toBe(`${url}#page=4`);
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
  await expect(page.locator("#next")).toBeDisabled();

  await page.locator("#scaleSelect").selectOption("1.5");
  await expect(page.locator("#scaleSelect")).toHaveValue("1.5");
  await page.locator("#zoomIn").click();
  await expect(page.locator("#scaleSelect")).toHaveValue("custom");
  await page.keyboard.press("Control+0");
  await expect(page.locator("#scaleSelect")).toHaveValue("auto");

  const download = page.waitForEvent("download");
  await page.locator("#download").click();
  expect((await download).suggestedFilename()).toBe("book.pdf");
});

test("Chrome viewer button gets past the redirect", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#native").click();
  await page.waitForURL(`${origin}/book.pdf#page=1`, { waitUntil: "commit" });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(`${origin}/book.pdf#page=1`);
});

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
