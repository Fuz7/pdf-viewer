/** Builds a small PDF with numbered pages and an outline: chapters on pages 1 and 5, a section on page 3. */
export function makePdf(pages: number): Buffer {
  const objects: string[] = [];
  const pageId = (i: number) => 4 + i * 2;
  const outline = pageId(pages);
  objects[1] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} 0 R >>`;
  objects[2] = `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 48 Tf 72 700 Td (Page ${i + 1}) Tj ET`;
    objects[pageId(i)] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId(i) + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[pageId(i) + 1] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  }

  const item = (title: string, page: number, parent: number, rest: string) =>
    `<< /Title (${title}) /Parent ${parent} 0 R /Dest [${pageId(page - 1)} 0 R /XYZ 0 792 null] ${rest} >>`;
  objects[outline] = `<< /Type /Outlines /First ${outline + 1} 0 R /Last ${outline + 3} 0 R /Count 2 >>`;
  objects[outline + 1] = item("Chapter 1", 1, outline, `/Next ${outline + 3} 0 R /First ${outline + 2} 0 R /Last ${outline + 2} 0 R /Count -1`);
  objects[outline + 2] = item("Section 1.1", 3, outline + 1, "");
  objects[outline + 3] = item("Chapter 2", 5, outline, `/Prev ${outline + 1} 0 R`);

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets.push(out.length);
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Builds a one-page PDF that is only a picture, like a scan. */
export function makeScannedPdf(jpeg: Buffer, width: number, height: number): Buffer {
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  const size = () => chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const add = (body: string, stream?: Buffer) => {
    offsets.push(size());
    chunks.push(Buffer.from(`${offsets.length} 0 obj\n${body}\n`));
    if (stream) chunks.push(Buffer.from("stream\n"), stream, Buffer.from("\nendstream\n"));
    chunks.push(Buffer.from("endobj\n"));
  };
  const draw = Buffer.from("612 0 0 792 0 0 cm /Scan Do");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("<< /Type /Pages /Count 1 /Kids [3 0 R] >>");
  add("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Scan 5 0 R >> >> >>");
  add(`<< /Length ${draw.length} >>`, draw);
  add(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  const xref = size();
  chunks.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
