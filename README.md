# PDF Resume

A Chrome extension that opens PDFs in its own viewer (built on pdf.js), saves the page you're on as you read, and takes you back there the next time you open that PDF.

## Install

1. Unzip this folder somewhere permanent. Chrome loads the extension from this folder, so don't delete it.
2. Go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `pdf-resume` folder.
4. For PDFs on your computer (`file://`), open **Details** on PDF Resume and turn on **Allow access to file URLs**.

## How it works

- Any link ending in `.pdf` opens in PDF Resume instead of Chrome's built-in viewer.
- While you read, it saves your position (page, zoom, and scroll spot) about every half second.
- When you open the same PDF again, it goes back to where you left off. A small message lets you start from page 1 instead.
- PDFs are matched by their file fingerprint, not their URL. Links with expiring tokens and renamed downloads still resume.
- A `#page=N` in the link takes priority over the saved page.

## Toolbar and popup

- **Chrome viewer** opens the PDF in Chrome's own viewer (for printing, filling forms, etc.).
- **Download** saves the PDF.
- The extension popup lists recent PDFs with their saved page. Click one to reopen it, or click × to forget it.
- The **On** switch turns the redirect off without uninstalling.
- If a PDF's URL doesn't end in `.pdf`, open the popup and click **Open this tab's PDF in PDF Resume**.

## Shortcuts

`N`/`J` next page · `P`/`K` previous page · `Home`/`End` first/last page · `Ctrl +`/`Ctrl -`/`Ctrl 0` zoom · Ctrl+scroll to zoom

Saved positions stay in `chrome.storage.local` on your machine.
