import { browser } from "wxt/browser";

export interface ReadingPlace {
  page: number;
  /** Exact position as PDF open parameters, e.g. "page=7&zoom=auto,0,500". */
  hash: string;
  /** Degrees clockwise. Missing in entries saved before rotation existed. */
  rotation?: number;
}

/** Where the reader left off in one PDF. */
export interface SavedDoc extends ReadingPlace {
  url: string;
  title: string;
  pages: number;
  updated: number;
}

/** A page the reader marked. */
export interface Bookmark {
  page: number;
  name: string;
}

/** In PDF coordinates. */
export type Rect = [left: number, bottom: number, right: number, top: number];

export interface HighlightPart {
  page: number;
  rects: Rect[];
}

/** Text the reader highlighted. It has a part for each page it covers. */
export interface Highlight {
  id: string;
  text: string;
  color: string;
  parts: [HighlightPart, ...HighlightPart[]];
}

/** A text box or stroke, in the form pdf.js reads and writes. */
export interface SavedDrawing {
  annotationType: number;
  pageIndex: number;
  id?: string | null;
  rect: Rect;
  color: ArrayLike<number>;
  opacity?: number;
  /** The text of a text box. */
  value?: string;
  createdAt?: number;
  thickness?: number;
  paths?: { lines: ArrayLike<number | null>[]; points: ArrayLike<number | null>[] };
  [key: string]: unknown;
}

/** A word read from a scanned page, in PDF coordinates. */
export interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL: boolean;
}

const DOC_PREFIX = "doc:";
const PAGE_TEXT_PREFIX = "text:";
const IMPORTED_PREFIX = "imported:";
const BOOKMARKS_PREFIX = "bookmarks:";
const HIGHLIGHTS_PREFIX = "highlights:";
const DRAWINGS_PREFIX = "drawings:";

export const docKey = (id: string) => DOC_PREFIX + id;

export async function getDoc(key: string): Promise<SavedDoc | undefined> {
  const items = await browser.storage.local.get<Record<string, SavedDoc | undefined>>(key);
  return items[key];
}

export function saveDoc(key: string, doc: SavedDoc) {
  return browser.storage.local.set({ [key]: doc });
}

/** Where a PDF's bookmarks, highlights and drawings are kept, if it has any. */
export async function getNoteKeys(key: string): Promise<string[]> {
  const id = key.slice(DOC_PREFIX.length);
  const all = await browser.storage.local.get(null);
  return Object.keys(all).filter((k) =>
    k === BOOKMARKS_PREFIX + id || k === HIGHLIGHTS_PREFIX + id || k.startsWith(`${DRAWINGS_PREFIX}${id}:`));
}

/** Removes everything saved about a PDF. */
export async function forgetDoc(key: string) {
  const id = key.slice(DOC_PREFIX.length);
  const textPrefix = `${PAGE_TEXT_PREFIX}${id}:`;
  const all = Object.keys(await browser.storage.local.get(null));
  await browser.storage.local.remove([key, IMPORTED_PREFIX + id, ...(await getNoteKeys(key)), ...all.filter((k) => k.startsWith(textPrefix))]);
}

/** The text read from a scanned page, or undefined if it hasn't been read yet. */
export async function loadPageText(id: string, page: number): Promise<TextItem[] | undefined> {
  const key = `${PAGE_TEXT_PREFIX}${id}:${page}`;
  return (await browser.storage.local.get<Record<string, TextItem[] | undefined>>(key))[key];
}

export function savePageText(id: string, page: number, items: TextItem[]) {
  return browser.storage.local.set({ [`${PAGE_TEXT_PREFIX}${id}:${page}`]: items });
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

export async function loadHighlights(id: string): Promise<Highlight[]> {
  // The first highlights were always yellow and didn't save a color.
  return (await getList<Highlight>(HIGHLIGHTS_PREFIX + id)).map((h) => ({ ...h, color: h.color ?? "#fdd663" }));
}
export const saveHighlights = (id: string, list: Highlight[]) => setList(HIGHLIGHTS_PREFIX + id, list);

export const drawingsKey = (id: string, length: number) => `${DRAWINGS_PREFIX}${id}:${length}`;
export const loadDrawings = (key: string) => getList<SavedDrawing>(key);
export const saveDrawings = (key: string, list: SavedDrawing[]) => setList(key, list);

/** Downloads whose notes are already saved here. Their notes may have been changed or deleted since. */
export const loadImported = (id: string) => getList<string>(IMPORTED_PREFIX + id);
export const addImported = async (id: string, download: string) =>
  setList(IMPORTED_PREFIX + id, [...(await loadImported(id)), download]);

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
