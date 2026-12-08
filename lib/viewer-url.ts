import { browser } from "wxt/browser";

export const VIEWER_URL = browser.runtime.getURL("/viewer.html");

export const viewerUrlFor = (pdfUrl: string) => `${VIEWER_URL}?file=${encodeURIComponent(pdfUrl)}`;

/**
 * Reads the PDF's URL from the viewer's address. Redirects append it as is,
 * with its own query string, so URLSearchParams can't be used here.
 */
export function getFileUrl(href: string): string | null {
  const idx = href.indexOf("?file=");
  if (idx === -1) return null;
  const raw = href.slice(idx + 6).split("#")[0]!;
  if (!raw) return null;
  return /^(https?|file|ftp)%3A/i.test(raw) ? decodeURIComponent(raw) : raw;
}

export function getFileName(fileUrl: string | null): string {
  try {
    return decodeURIComponent(new URL(fileUrl ?? "").pathname.split("/").pop() || "") || "document.pdf";
  } catch {
    return "document.pdf";
  }
}
