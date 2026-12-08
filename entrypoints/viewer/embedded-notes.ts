// Keeps a reader's notes inside a downloaded PDF, so they can be restored on
// another computer. The file looks like this:
//
//   the PDF without the reader's text and drawings   (baseLength bytes)
//   the text and drawings, as a normal PDF update    (what other viewers show)
//   the notes, as a PDF comment                      (other viewers skip it)
//
// PDF Resume opens only the first part and puts everything back as editable.
import { AnnotationEditorType as Mode } from "pdfjs-dist";
import type { Bookmark, Highlight, ReadingPlace, SavedDrawing } from "@/lib/storage";

export interface EmbeddedNotes {
  /** Identifies this download, so its notes are only added once per computer. */
  id: string;
  baseLength: number;
  /** The length of the PDF the notes were made in, which is part of where drawings are saved. */
  originalLength: number;
  place: ReadingPlace | null;
  bookmarks: Bookmark[];
  highlights: Highlight[];
  drawings: SavedDrawing[];
}

const NOTES = "%PDFResumeNotes:";
const POINTER = "%PDFResumeNotesAt:"; // near the end, so it's quick to find
export const TAIL_LENGTH = 1024;

const toText = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

export function addNotes(pdf: Uint8Array, notes: EmbeddedNotes): Uint8Array<ArrayBuffer> {
  // Viewers look for this at the very end of the file, so it's repeated after the notes.
  const start = [...toText(pdf.subarray(-TAIL_LENGTH)).matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1];
  const ending = start ? `startxref\n${start}\n%%EOF\n` : "%%EOF\n";
  const block = `\n${NOTES}${toBase64(JSON.stringify(notes))}\n${POINTER}${pdf.length + 1}\n${ending}`;
  const result = new Uint8Array(pdf.length + block.length);
  result.set(pdf);
  result.set(new TextEncoder().encode(block), pdf.length);
  return result;
}

/** Whether the end of a file says there are notes in it. */
export const hasNotes = (tail: Uint8Array) => toText(tail.subarray(-TAIL_LENGTH)).includes(POINTER);

/** The notes in a PDF, or null if there are none or they're damaged. */
export function readNotes(pdf: Uint8Array): EmbeddedNotes | null {
  const at = Number(toText(pdf.subarray(-TAIL_LENGTH)).match(new RegExp(`${POINTER}(\\d+)`))?.[1]);
  if (!at) return null;
  const end = pdf.indexOf(0x0a, at);
  const line = toText(pdf.subarray(at, end));
  if (end < 0 || !line.startsWith(NOTES)) return null;
  try {
    return check(JSON.parse(fromBase64(line.slice(NOTES.length))), at);
  } catch {
    return null;
  }
}

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const fromBase64 = (text: string) => new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));

// ---------- Checking ----------
// PDFs can come from anyone, so only keep what has the expected form.
const isPage = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1;
const isNumbers = (list: unknown, length: number) => Array.isArray(list) && list.length === length && list.every(Number.isFinite);
const isList = (value: unknown): value is any[] => Array.isArray(value);
const list = <T>(value: unknown, isValid: (item: any) => boolean): T[] =>
  isList(value) ? value.filter((item) => item && typeof item === "object" && isValid(item)) : [];

function check(notes: any, end: number): EmbeddedNotes | null {
  const { id, baseLength, originalLength, place } = notes;
  if (typeof id !== "string" || !isPage(baseLength) || baseLength > end || !isPage(originalLength)) return null;
  return {
    id,
    baseLength,
    originalLength,
    place: isPage(place?.page) && typeof place.hash === "string" && place.rotation % 90 === 0
      ? { page: place.page, hash: place.hash, rotation: place.rotation }
      : null,
    bookmarks: list(notes.bookmarks, (b) => isPage(b.page) && typeof b.name === "string"),
    highlights: list(notes.highlights, (h) =>
      typeof h.id === "string" && typeof h.text === "string" && /^#[0-9a-f]{6}$/i.test(h.color) && isList(h.parts) && h.parts.length > 0
      && h.parts.every((part: any) => isPage(part?.page) && isList(part.rects) && part.rects.length > 0 && part.rects.every((r: unknown) => isNumbers(r, 4)))),
    drawings: list(notes.drawings, (d) =>
      !d.id && isPage(d.pageIndex + 1) && isNumbers(d.rect, 4) && isNumbers(d.color, 3)
      && (d.annotationType === Mode.FREETEXT
        ? typeof d.value === "string"
        : d.annotationType === Mode.INK && [d.paths?.lines, d.paths?.points].every((paths) => isList(paths) && paths.every(isList)))),
  };
}
