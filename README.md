# PDF Resume

A Chrome extension that opens PDFs in its own viewer (built on pdf.js), saves the page you're on as you read, and takes you back there the next time you open that PDF.

## Install

1. Run `npm install`, then `npm run build`.
2. Go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick `.output/chrome-mv3`.
4. For PDFs on your computer (`file://`), open **Details** on PDF Resume and turn on **Allow access to file URLs**.

## How it works

- Any link ending in `.pdf` opens in PDF Resume instead of Chrome's built-in viewer.
- While you read, it saves your position (page, zoom, scroll spot, and rotation) about every half second.
- When you open the same PDF again, it goes back to where you left off. A small message lets you start from page 1 instead.
- PDFs are matched by their file fingerprint, not their URL. Links with expiring tokens and renamed downloads still resume.
- A `#page=N` in the link takes priority over the saved page.

## Sidebar

Open it with the menu button at the top left.

- **Chapters** shows the PDF's own table of contents, if it has one.
- **Bookmarks** keeps the pages you mark. You can rename them.
- **Highlights** keeps text you highlight. Select text and click **Highlight** in the popup, or turn on the highlight button in the toolbar to highlight everything you select. Click a highlight on the page to remove it.
- **Text history** and **Draw history** list what you added to this PDF, newest first. Click an entry to go to it.

The text, draw and highlight buttons in the toolbar open a second sidebar on the right with sizes (for text and drawing), colors, the colors already used in this PDF, a color picker and an eyedropper. Draw has a pen, highlighter and eraser, and each stroke can be undone on its own. The eraser marks strokes red and erases them when you let go.

Bookmarks, highlights and drawings are saved on your machine and come back when you reopen the PDF. The original file isn't changed; **Download** lets you choose:

- **With text and drawings**: a copy that shows them in any PDF viewer.
- **With all notes, for PDF Resume**: the same, plus your bookmarks, highlights and reading position hidden in the file. Opening it in PDF Resume on any computer fills in the sidebar and makes the text and drawings editable again. Anyone who gets the file can read these notes, even if the PDF has a password.
- **Original**: the PDF without any of it.

## Scanned PDFs

Pages without any text, such as scans, are read automatically when you stay on them for a moment, so you can select and copy from them. This happens on your machine with [Tesseract](https://github.com/naptha/tesseract.js), in English only. The result is saved, so it's instant the next time.

## Toolbar and popup

- **Chrome viewer** opens the PDF in Chrome's own viewer (for printing, filling forms, etc.). Middle-click or Ctrl+click opens it in a new tab instead.
- **Download** saves the PDF.
- **Rotate** turns all pages counterclockwise, and **Fit** switches between fitting the whole page and the page width.
- The extension popup lists recent PDFs with their saved page. Click one to reopen it, or click × to forget it, along with its bookmarks, highlights and drawings.
- The **On** switch turns the redirect off without uninstalling.
- If a PDF's URL doesn't end in `.pdf`, open the popup and click **Open this tab's PDF in PDF Resume**.

## Shortcuts

`N`/`J` next page · `P`/`K` previous page · `Home`/`End` first/last page · `Ctrl +`/`Ctrl -`/`Ctrl 0` zoom · `Ctrl [`/`Ctrl ]` rotate · `Ctrl Z`/`Ctrl Y` undo/redo · Ctrl+scroll to zoom

Saved positions stay in `chrome.storage.local` on your machine.

## Development

Built with [WXT](https://wxt.dev), React, TypeScript and [pdf.js](https://mozilla.github.io/pdf.js/).

| Command | What it does |
|---|---|
| `npm run dev` | Builds to `chrome-mv3-dev` and reloads the extension as you edit |
| `npm run build` | Production build in `chrome-mv3` |
| `npm run typecheck` | Checks types |
| `npm test` | Builds, then tests the extension in Chromium (run `npx playwright install chromium` once first) |
| `npm run zip` | Packages the build for the Chrome Web Store |

- `entrypoints/background.ts` redirects PDF links to the viewer.
- `entrypoints/viewer/` is the viewer. `pdf-session.ts` handles pdf.js, saving and resuming; `annotator.ts` handles text and drawings; `highlighter.ts` handles highlighted text; `embedded-notes.ts` keeps notes inside downloads; `text-extractor.ts` reads scanned pages; the React components are the UI around it.
- `entrypoints/popup/` is the toolbar popup.
- `lib/` holds shared code, including the saved data format.

Builds go to `.output/`. To build somewhere else, such as a Windows folder when working in WSL, set it in `.env.local`:

```
OUT_DIR=/mnt/c/Users/you/pdf-resume-build
```
