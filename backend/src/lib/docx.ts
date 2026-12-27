import zlib from 'zlib';

const MAX_XML = 5 * 1024 * 1024; // refuse to inflate more than 5 MB (zip-bomb guard)

/** Text of word/document.xml from a .docx buffer, one line per paragraph. Returns null if it can't be read. No dependencies. */
export function extractDocxText(buf: Buffer): string | null {
  try {
    // End of central directory record
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count && n < 5000; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
      const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nlen);
      p += 46 + nlen + elen + clen;
      if (name !== 'word/document.xml') continue;
      if (usize > MAX_XML) return null;
      const dataStart = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw = buf.subarray(dataStart, dataStart + csize);
      const xml = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_XML }) : null;
      return xml ? xmlToText(xml.toString('utf8')) : null;
    }
    return null;
  } catch { return null; }
}

function xmlToText(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, '\t').replace(/<w:(?:br|cr)\/>/g, '\n').replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
