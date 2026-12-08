import { browser } from "wxt/browser";

/** Where the reader left off in one PDF. */
export interface SavedDoc {
  url: string;
  title: string;
  page: number;
  pages: number;
  /** Exact position as PDF open parameters, e.g. "page=7&zoom=auto,0,500". */
  hash: string;
  /** Degrees clockwise. Missing in entries saved before rotation existed. */
  rotation?: number;
  updated: number;
}

const DOC_PREFIX = "doc:";

export const docKey = (id: string) => DOC_PREFIX + id;

export async function getDoc(key: string): Promise<SavedDoc | undefined> {
  const items = await browser.storage.local.get<Record<string, SavedDoc | undefined>>(key);
  return items[key];
}

export function saveDoc(key: string, doc: SavedDoc) {
  return browser.storage.local.set({ [key]: doc });
}

export function forgetDoc(key: string) {
  return browser.storage.local.remove(key);
}

/** All saved PDFs, most recently read first. */
export async function listDocs(): Promise<[key: string, doc: SavedDoc][]> {
  const all = await browser.storage.local.get<Record<string, unknown>>(null);
  return Object.entries(all)
    .filter((entry): entry is [string, SavedDoc] => entry[0].startsWith(DOC_PREFIX))
    .sort(([, a], [, b]) => b.updated - a.updated);
}

export async function isEnabled(): Promise<boolean> {
  const { enabled = true } = await browser.storage.local.get<{ enabled?: boolean }>("enabled");
  return enabled;
}

export function setEnabled(enabled: boolean) {
  return browser.storage.local.set({ enabled });
}
