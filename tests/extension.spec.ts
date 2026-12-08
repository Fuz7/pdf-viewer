import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { makePdf, makeScannedPdf } from "./make-pdf";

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

/** Drags across page 1, by offsets from its top left corner. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
}

test("text on the page can be selected", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const text = page.locator('.page[data-page-number="1"] .textLayer span').first();
  await expect(text).toHaveText("Page 1");
  await page.waitForTimeout(800); // let the layout settle
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2, { steps: 40 });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Page 1");
});

test("chapters tab opens chapters and remembers the sidebar", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await expect(page.locator("#sidebar")).toHaveCount(0);
  await page.locator("#menu").click();
  const chapters = page.locator(".chapters .name");
  await expect(chapters).toHaveText(["Chapter 1", "Chapter 2"]);
  await chapters.last().click();
  await expect(page.locator("#pageNumber")).toHaveValue("5");
  await page.getByRole("button", { name: "Expand" }).click();
  await page.getByRole("button", { name: "Section 1.1" }).click();
  await expect(page.locator("#pageNumber")).toHaveValue("3");

  await page.reload();
  await expect(page.locator("#sidebar")).toBeVisible();
  await page.locator("#menu").click();
  await expect(page.locator("#sidebar")).toHaveCount(0);
});

test("bookmarks can be added, renamed, opened and removed", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#menu").click();
  await page.getByRole("tab", { name: "Bookmarks" }).click();
  await readTo(page, 8);
  await page.getByRole("button", { name: "Bookmark page 8" }).click();
  await readTo(page, 2);
  await page.getByRole("button", { name: "Bookmark page 2" }).click();
  const names = page.locator(".bookmarks .name");
  await expect(names).toHaveText(["Page 2", "Page 8"]);

  await names.last().hover();
  await page.getByRole("button", { name: "Rename Page 8" }).click();
  await page.getByRole("textbox", { name: "Bookmark name" }).fill("Good part");
  await page.keyboard.press("Enter");
  await page.reload();
  await expect(names).toHaveText(["Page 2", "Good part"]);

  await names.last().click();
  await expect(page.locator("#pageNumber")).toHaveValue("8");
  await page.getByRole("button", { name: "Remove bookmark" }).click();
  await expect(names).toHaveText(["Page 2"]);
});

test("drawings: undo, erase, restore and download", async ({ context, extensionUrl }, info) => {
  const errors: string[] = [];
  context.on("weberror", (e) => errors.push(String(e.error())));
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#drawTool").click();
  await expect(page.getByRole("button", { name: "Pen" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Color #ea4335" }).click();

  const count = () => page.locator(".inkEditor").count();
  await drag(page, [100, 250], [300, 250]);
  await drag(page, [200, 200], [200, 300]); // crosses the first one
  await expect.poll(count).toBe(2);
  await page.locator("#undo").click();
  await expect.poll(count).toBe(1);
  await page.locator("#redo").click();
  await expect.poll(count).toBe(2);

  await page.getByRole("button", { name: "Eraser" }).click();
  const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
  await page.mouse.move(box.x + 120, box.y + 230);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 270, { steps: 8 }); // only touches the horizontal one
  await expect(page.locator("svg.erasing")).toHaveCount(1);
  expect(await count()).toBe(2); // marked, not erased yet
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-erase.png` });
  await page.mouse.up();
  await expect.poll(count).toBe(1);
  await page.locator("#undo").click();
  await expect.poll(count).toBe(2);

  await page.getByRole("button", { name: "Highlighter" }).click();
  await page.locator(".wheel").hover();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-colors.png` });
  await drag(page, [100, 400], [300, 400]);
  await expect.poll(count).toBe(3);
  await page.waitForTimeout(600);

  const stored = () => page.evaluate(async () => {
    const all = await (globalThis as any).chrome.storage.local.get(null);
    return JSON.stringify(Object.entries(all).filter(([k]) => k.startsWith("drawings:")).flatMap(([, v]) => v as any[])
      .map((d) => ({ rect: d.rect.map(Math.round), color: d.color, opacity: d.opacity, thickness: d.thickness, value: d.value, size: d.fontSize })));
  });
  const before = await stored();
  expect(JSON.parse(before)).toHaveLength(3);
  expect(JSON.parse(before)[0]).toMatchObject({ color: [234, 67, 53], opacity: 1, thickness: 3 });

  await page.reload();
  await expect.poll(count).toBe(3);
  await expect(page.locator("#undo")).toBeDisabled(); // restored strokes aren't new edits
  await page.locator("#drawTool").click();
  await page.waitForTimeout(800);
  expect(await stored()).toBe(before);

  const save = async (version: string, name: string) => {
    await page.locator("#download").click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-menu.png` });
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: version }).click();
    await (await download).saveAs(info.outputPath(name));
    return info.outputPath(name);
  };
  expect(readFileSync(await save("Original", "original.pdf")).equals(pdf)).toBe(true);
  const path = await save("With text and drawings", "annotated.pdf");
  const copy = await openPdf(context, pathToFileURL(path).href);
  expect(copy.url()).toContain(extensionUrl);
  await copy.waitForTimeout(1000);
  await expect(copy.locator(".annotationLayer .inkAnnotation")).toHaveCount(3);
  await expect(copy.locator(".inkEditor")).toHaveCount(0); // in the file, not added a second time
  expect(errors).toEqual([]);
});

test("text boxes are typed, styled and stay in place after reopening", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#textTool").click();
  await page.getByRole("combobox", { name: "Text size" }).selectOption("24");
  const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + 300);
  await page.keyboard.type("no jumping pages"); // n, j and p are also shortcuts
  await expect(page.locator("#pageNumber")).toHaveValue("1");
  await page.locator("#textTool").click(); // back to reading
  const note = page.locator(".freeTextEditor");
  await expect(note).toContainText("no jumping pages");
  await page.waitForTimeout(600);
  const position = async () => { // within the page, so scrolling doesn't matter
    const [a, b] = [(await note.boundingBox())!, (await page.locator('.page[data-page-number="1"]').boundingBox())!];
    return { x: a.x - b.x, y: a.y - b.y };
  };
  const placed = await position();

  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(note).toContainText("no jumping pages");
    await page.locator("#textTool").click();
    await page.locator("#textTool").click();
    await page.waitForTimeout(800);
    const now = await position();
    expect(Math.abs(now.x - placed.x)).toBeLessThan(1.5);
    expect(Math.abs(now.y - placed.y)).toBeLessThan(1.5);
  }
});

test("drawings on pages that aren't shown are kept", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#drawTool").click();
  await drag(page, [100, 250], [300, 250]);
  await readTo(page, 9);
  await page.reload();
  await expect(page.locator("#pageNumber")).toHaveValue("9");
  const onPage9 = (await page.locator('.page[data-page-number="9"]').boundingBox())!;
  await page.locator("#drawTool").click();
  await page.mouse.move(onPage9.x + 100, Math.max(onPage9.y, 60) + 200);
  await page.mouse.down();
  await page.mouse.move(onPage9.x + 300, Math.max(onPage9.y, 60) + 220, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(700);

  await page.reload();
  await expect(page.locator('.page[data-page-number="9"] .inkEditor')).toHaveCount(1);
  await readTo(page, 1);
  await expect(page.locator('.page[data-page-number="1"] .inkEditor')).toHaveCount(1);
});

test("forgetting a PDF asks before deleting its bookmarks and drawings", async ({ context, extensionUrl }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.waitForTimeout(1200);
  await page.locator("#menu").click();
  await page.getByRole("tab", { name: "Bookmarks" }).click();
  await page.getByRole("button", { name: "Bookmark page 1" }).click();
  await page.close();

  const popup = await context.newPage();
  await popup.goto(`${extensionUrl}popup.html`);
  popup.once("dialog", (d) => d.dismiss());
  await popup.locator(".remove").click();
  await expect(popup.locator("li")).toHaveCount(1);
  popup.once("dialog", (d) => d.accept());
  await popup.locator(".remove").click();
  await expect(popup.locator("#empty")).toBeVisible();
  const keys = await popup.evaluate(async () => Object.keys(await (globalThis as any).chrome.storage.local.get(null)));
  expect(keys.filter((k) => /^(doc|bookmarks|drawings):/.test(k))).toEqual([]);
});

test("history and used colors show what was drawn and typed", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#menu").click();
  await page.locator("#drawTool").click();
  await page.getByLabel("Choose any color").evaluate((el: HTMLInputElement) => {
    el.value = "#123456";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const used = page.getByRole("group", { name: "Colors in this PDF" }).getByRole("button", { name: "Color #123456" });
  await page.waitForTimeout(600);
  await expect(used).toHaveCount(0); // picked, but not drawn with yet
  await drag(page, [100, 250], [300, 280]);
  await expect(used).toBeVisible();
  await page.locator("#textTool").click();
  await page.waitForTimeout(400); // switching tools takes a moment
  const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
  await page.mouse.click(box.x + 100, box.y + 350);
  await page.waitForTimeout(200); // pdf.js moves focus briefly when a text box appears
  await page.keyboard.type("my note");
  await page.locator("#textTool").click();
  await readTo(page, 9);
  await page.reload();

  await page.getByRole("tab", { name: "Text history" }).click();
  await expect(page.locator(".history .name")).toContainText("my note");
  await page.locator(".history .name").click();
  await expect(page.locator("#pageNumber")).toHaveValue("1");
  await page.getByRole("tab", { name: "Draw history" }).click();
  await expect(page.locator(".history .name")).toContainText("Pen");
  await page.locator("#drawTool").click();
  await expect(used).toBeVisible();

  await page.locator(".history .row").hover();
  await page.getByRole("button", { name: "Delete Pen" }).click();
  await expect(page.locator(".history .row")).toHaveCount(0);
  await page.locator("#undo").click();
  await expect(page.locator(".history .row")).toHaveCount(1);
});

test("text on scanned pages can be selected", async ({ context, extensionUrl: _ }, info) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1224, height: 1584 });
  await page.setContent(`<body style="margin:150px;font:40px serif"><p>The quick brown fox jumps over the lazy dog.</p><p>Reading scanned pages.</p></body>`);
  const path = info.outputPath("scan.pdf");
  writeFileSync(path, makeScannedPdf(await page.screenshot({ type: "jpeg", quality: 90 }), 1224, 1584));

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(pathToFileURL(path).href).catch(() => {});
  const text = page.locator(".textLayer");
  await expect(text).toContainText("quick brown fox", { timeout: 25_000 });
  await expect(page.locator("#extracting")).toHaveCount(0);
  const first = (await text.locator("span", { hasText: "The" }).first().boundingBox())!;
  const last = (await text.locator("span", { hasText: "dog" }).first().boundingBox())!;
  await page.mouse.move(first.x + 1, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 1, last.y + last.height / 2, { steps: 40 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-scan.png` });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain("quick brown fox jumps over the lazy");

  await page.reload(); // saved, so there's no second wait
  await expect(text).toContainText("quick brown fox", { timeout: 2000 });
});

test("selected text can be highlighted, found again and removed", async ({ context, extensionUrl: _ }) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  const text = page.locator('.page[data-page-number="1"] .textLayer span').first();
  await expect(text).toHaveText("Page 1");
  await page.waitForTimeout(800); // let the layout settle
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2, { steps: 40 });
  await page.mouse.up();
  const mark = page.locator(".highlightedText > div");
  await expect(mark).toHaveCount(0); // only selected
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-popup.png` });
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await expect(mark).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(mark).toHaveCount(0);
  await page.keyboard.press("Control+y");
  await expect(mark).toHaveCount(1);
  const button = page.getByRole("button", { name: "Highlight text" });
  await button.click();

  // With the tool on, selecting is enough. The new color replaces the old one.
  await page.getByRole("button", { name: "Color #81c995" }).click();
  await page.waitForTimeout(800);
  const line = (await text.boundingBox())!;
  await page.mouse.move(line.x + 1, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width + 40, line.y + line.height / 2, { steps: 40 });
  await page.mouse.up();
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveCSS("background-color", "rgb(129, 201, 149)");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-tool.png` });
  await page.locator("#tools").getByRole("button", { name: "Undo" }).click();
  await expect(mark).toHaveCSS("background-color", "rgb(253, 214, 99)");
  await page.locator("#tools").getByRole("button", { name: "Redo" }).click();
  await expect(mark).toHaveCSS("background-color", "rgb(129, 201, 149)");
  await button.click();
  await expect(page.locator("#tools")).toHaveCount(0);

  await page.locator("#menu").click();
  await page.getByRole("tab", { name: "Highlights" }).click();
  await expect(page.locator(".highlights .quote")).toHaveText(["Page 1"]);
  await readTo(page, 6);

  await page.reload();
  await expect(page.locator("#pageNumber")).toHaveValue("6");
  await page.locator(".highlights .name").click();
  await expect(page.locator("#pageNumber")).toHaveValue("1");
  await expect(mark).toHaveCount(1);
  await page.waitForTimeout(800);
  const [marked, words] = [(await mark.boundingBox())!, (await text.boundingBox())!];
  expect(Math.abs(marked.x - words.x)).toBeLessThan(2);
  expect(Math.abs(marked.y - words.y)).toBeLessThan(2);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-marked.png` });

  await page.mouse.click(marked.x + marked.width / 2, marked.y + marked.height / 2);
  await page.getByRole("button", { name: "Remove highlight", exact: true }).click();
  await expect(mark).toHaveCount(0);
  await expect(page.locator(".highlights")).toHaveCount(0);
});

test("a download with all notes restores them, once", async ({ context, extensionUrl: _ }, info) => {
  const page = await openPdf(context, `${origin}/book.pdf`);
  await page.locator("#drawTool").click();
  await page.waitForTimeout(500);
  await drag(page, [100, 250], [300, 250]);
  await expect(page.locator(".inkEditor")).toHaveCount(1);
  await page.locator("#drawTool").click();
  await page.waitForTimeout(800);
  await page.locator('.page[data-page-number="1"] .textLayer span').first().dblclick();
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await page.locator("#menu").click();
  await page.getByRole("tab", { name: "Bookmarks" }).click();
  await page.getByRole("button", { name: "Bookmark page 1" }).click();

  await page.locator("#download").click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "With all notes" }).click();
  const path = info.outputPath("notes.pdf");
  await (await download).saveAs(path);
  if (process.env.SHOT) writeFileSync(`${process.env.SHOT}-notes.pdf`, readFileSync(path));

  // Like another computer: nothing saved yet.
  await page.close();
  const worker = context.serviceWorkers()[0]!;
  await worker.evaluate(() => (globalThis as any).chrome.storage.local.clear());

  const copy = await openPdf(context, pathToFileURL(path).href);
  const mark = copy.locator(".highlightedText > div");
  await expect(copy.locator(".inkEditor")).toHaveCount(1);
  await expect(copy.locator(".inkAnnotation")).toHaveCount(0); // not there twice
  await expect(mark).toHaveCount(1);
  if (!(await copy.locator("#sidebar").isVisible())) await copy.locator("#menu").click();
  await copy.getByRole("tab", { name: "Bookmarks" }).click();
  await expect(copy.locator(".bookmarks .name")).toHaveText(["Page 1"]);
  await copy.getByRole("tab", { name: "Draw history" }).click();
  await expect(copy.locator(".history li")).toHaveCount(1);

  // A note deleted here stays deleted.
  await copy.getByRole("tab", { name: "Highlights" }).click();
  await copy.locator(".highlights .row").hover();
  await copy.getByRole("button", { name: /Remove highlight/ }).click();
  await expect(mark).toHaveCount(0);
  await copy.waitForTimeout(600);
  await copy.reload();
  await expect(copy.locator(".inkEditor")).toHaveCount(1);
  await expect(mark).toHaveCount(0);
});
