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

/** A page the reader marked. */
export interface Bookmark {
  page: number;
  name: string;
}

/** A text box or stroke, in the form pdf.js reads and writes. */
export interface SavedDrawing {
  annotationType: number;
  pageIndex: number;
  id?: string | null;
  rect: [left: number, bottom: number, right: number, top: number];
  color: ArrayLike<number>;
  opacity?: number;
  /** The text of a text box. */
  value?: string;
  createdAt?: number;
  thickness?: number;
  paths?: { lines: ArrayLike<number | null>[]; points: ArrayLike<number | null>[] };
  [key: string]: unknown;
}

const DOC_PREFIX = "doc:";
const BOOKMARKS_PREFIX = "bookmarks:";
const DRAWINGS_PREFIX = "drawings:";

export const docKey = (id: string) => DOC_PREFIX + id;

export async function getDoc(key: string): Promise<SavedDoc | undefined> {
  const items = await browser.storage.local.get<Record<string, SavedDoc | undefined>>(key);
  return items[key];
}

export function saveDoc(key: string, doc: SavedDoc) {
  return browser.storage.local.set({ [key]: doc });
}

/** Where a PDF's bookmarks and drawings are kept, if it has any. */
export async function getNoteKeys(key: string): Promise<string[]> {
  const id = key.slice(DOC_PREFIX.length);
  const all = await browser.storage.local.get(null);
  return Object.keys(all).filter((k) => k === BOOKMARKS_PREFIX + id || k.startsWith(`${DRAWINGS_PREFIX}${id}:`));
}

/** Removes a PDF's saved place, bookmarks and drawings. */
export async function forgetDoc(key: string) {
  await browser.storage.local.remove([key, ...(await getNoteKeys(key))]);
}

async function getList<T>(key: string): Promise<T[]> {
  const items = await browser.storage.local.get<Record<string, T[] | undefined>>(key);
  return items[key] ?? [];
}

/** Saves a list, or removes the entry once it's empty. */
function setList<T>(key: string, list: T[]) {
  return list.length ? browser.storage.local.set({ [key]: list }) : browser.storage.local.remove(key);
}

export const loadBookmarks = (id: string) => getList<Bookmark>(BOOKMARKS_PREFIX + id);
export const saveBookmarks = (id: string, list: Bookmark[]) => setList(BOOKMARKS_PREFIX + id, list);

export const drawingsKey = (id: string, length: number) => `${DRAWINGS_PREFIX}${id}:${length}`;
export const loadDrawings = (key: string) => getList<SavedDrawing>(key);
export const saveDrawings = (key: string, list: SavedDrawing[]) => setList(key, list);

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
