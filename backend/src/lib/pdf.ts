// Minimal text-only PDF writer (A4, standard Helvetica, single column). Plain text suits ATS parsers; no dependency.
// shortcut: Latin-1 only (other characters become "?"), no embedded fonts, approximate line wrapping; upgrade to a PDF library if rich layouts are needed.

export interface PdfLine { text: string; size: number; bold?: boolean; gap?: number }

const W = 595, H = 842, M = 50;
const esc = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?').replace(/[\\()]/g, (c) => '\\' + c);

function wrap(text: string, size: number, bold: boolean): string[] {
  const maxChars = Math.floor((W - 2 * M) / (size * (bold ? 0.56 : 0.52)));
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if ((line + ' ' + w).trim().length > maxChars && line) { out.push(line); line = w.length > maxChars ? w.slice(0, maxChars) : w; }
      else line = (line + ' ' + w).trim();
    }
    out.push(line);
  }
  return out;
}

export function buildPdf(lines: PdfLine[]): Buffer {
  const pages: string[][] = [[]];
  let y = H - M;
  for (const l of lines) {
    const leading = l.size * 1.35;
    y -= l.gap ?? 0;
    for (const part of wrap(l.text, l.size, !!l.bold)) {
      if (y - leading < M) { pages.push([]); y = H - M; }
      y -= leading;
      pages[pages.length - 1]!.push(`BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf ${M} ${y.toFixed(1)} Td (${esc(part)}) Tj ET`);
    }
  }
  // objects: 1 catalog, 2 pages, 3 F1, 4 F2, then per page: page obj + content obj
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((ops, i) => {
    const stream = ops.join('\n');
    objs[5 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`;
    objs[6 + i * 2] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
