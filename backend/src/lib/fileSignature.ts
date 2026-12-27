// Content-based upload validation. Never trust the client-supplied extension or MIME type.
export type ResumeKind = 'pdf' | 'docx';

export interface DetectedFile {
  kind: ResumeKind;
  mime: string;
  ext: string;
}

const PDF_MAGIC = Buffer.from('%PDF-');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export function detectResumeFile(buf: Buffer): DetectedFile | null {
  if (buf.length < 8) return null;
  if (buf.subarray(0, 5).equals(PDF_MAGIC)) {
    return { kind: 'pdf', mime: 'application/pdf', ext: '.pdf' };
  }
  if (buf.subarray(0, 4).equals(ZIP_MAGIC)) {
    // A DOCX is a ZIP that contains word/document.xml. The entry name is stored uncompressed in the local header.
    if (buf.includes('word/document.xml') && buf.includes('[Content_Types].xml')) {
      return {
        kind: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: '.docx',
      };
    }
  }
  return null;
}

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
