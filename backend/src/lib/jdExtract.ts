import { htmlToText } from '../ingestion/normalize.js';

// Deterministic extraction of what the shared normalizer does not cover: deadline, responsibilities, the expected
// candidate profile, and schema.org JobPosting data embedded in listing pages. Anything not stated stays null/empty.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const mi = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());
const utc = (y: number, m: number, d: number): Date | null => {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m && t.getUTCDate() === d ? t : null;
};

/** A date with an explicit year, or null. Day/month order for numeric dates is dd/mm/yyyy. Years are never guessed. */
export function parseDate(s: string): Date | null {
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return utc(+m[1]!, +m[2]! - 1, +m[3]!);
  m = /(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s+(\d{4})/.exec(s);
  if (m && mi(m[2]!) >= 0) return utc(+m[3]!, mi(m[2]!), +m[1]!);
  m = /([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(s);
  if (m && mi(m[1]!) >= 0) return utc(+m[3]!, mi(m[1]!), +m[2]!);
  m = /(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(s);
  if (m) return utc(+m[3]!, +m[2]! - 1, +m[1]!);
  return null;
}

export function extractDeadline(text: string): Date | null {
  const m = /(?:apply\s+(?:by|before)|application\s+deadline|deadline(?:\s+to\s+apply)?|last\s+date(?:\s+to\s+apply)?|closing\s+date|applications?\s+close(?:s)?(?:\s+on)?)\s*(?:is|are|will\s+be)?\s*[:\-–]?\s*(?:on\s+)?([^\n;]{4,45})/i.exec(text);
  return m ? parseDate(m[1]!) : null;
}

const RESP = /^[\s#*_-]*(key\s+responsibilities|responsibilities|what\s+you(?:'|’)ll\s+do|what\s+you\s+will\s+do|your\s+role|the\s+role|role\s+overview|duties|day[- ]to[- ]day)\b/i;
const PROFILE = /^[\s#*_-]*(who\s+you\s+are|about\s+you|ideal\s+candidate|what\s+we(?:'|’)re\s+looking\s+for|the\s+ideal\s+candidate|candidate\s+profile|requirements?|qualifications?|minimum\s+qualifications|you\s+have)\b/i;
const ANY_HEAD = /^[\s#*_-]*(about\s+(us|the\s+company|the\s+team)|benefits|perks|what\s+we\s+offer|why\s+join|how\s+to\s+apply|preferred|nice[- ]to[- ]have|bonus|compensation|salary|location|equal\s+opportunity)\b/i;

function section(lines: string[], head: RegExp): string[] {
  const out: string[] = [];
  let on = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const isHead = l.length <= 70 && (/[:：]\s*$/.test(l) || /^#{1,4}\s/.test(l) || RESP.test(l) || PROFILE.test(l) || ANY_HEAD.test(l));
    if (isHead) { on = head.test(l); continue; }
    if (!on) continue;
    const t = l.replace(/^[-*•·▪◦\d.)\s]+/, '').trim();
    if (t.length >= 8) out.push(t.slice(0, 220));
    if (out.length >= 12) break;
  }
  return out;
}
export function extractSections(text: string): { responsibilities: string[]; candidateProfile: string[] } {
  const lines = text.split('\n');
  return { responsibilities: section(lines, RESP), candidateProfile: section(lines, PROFILE) };
}

export interface PostingData { title?: string; company?: string; location?: string; descriptionHtml?: string; deadline?: Date | null; employmentType?: string }

/** schema.org JobPosting from <script type="application/ld+json">. Unparseable blocks are skipped. */
export function extractJobPosting(html: string): PostingData | null {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]!);
  for (const b of blocks) {
    let j: unknown;
    try { j = JSON.parse(b.trim()); } catch { continue; }
    const stack: unknown[] = Array.isArray(j) ? [...j] : [j];
    while (stack.length) {
      const n = stack.shift() as Record<string, unknown> | null;
      if (!n || typeof n !== 'object') continue;
      if (Array.isArray(n['@graph'])) stack.push(...(n['@graph'] as unknown[]));
      const t = n['@type'];
      if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) {
        const org = n['hiringOrganization'] as { name?: unknown } | undefined;
        const loc = (Array.isArray(n['jobLocation']) ? n['jobLocation'][0] : n['jobLocation']) as { address?: { addressLocality?: unknown; addressRegion?: unknown; addressCountry?: unknown } } | undefined;
        const a = loc?.address;
        const place = a ? [a.addressLocality, a.addressRegion, typeof a.addressCountry === 'string' ? a.addressCountry : null].filter((x): x is string => typeof x === 'string' && !!x).join(', ') : '';
        const vt = typeof n['validThrough'] === 'string' ? parseDate(n['validThrough']) : null;
        return {
          ...(typeof n['title'] === 'string' ? { title: n['title'].slice(0, 200) } : {}),
          ...(typeof org?.name === 'string' ? { company: org.name.slice(0, 200) } : {}),
          ...(place ? { location: place.slice(0, 300) } : {}),
          ...(typeof n['description'] === 'string' ? { descriptionHtml: n['description'] } : {}),
          deadline: vt,
          ...(typeof n['employmentType'] === 'string' ? { employmentType: n['employmentType'] } : {}),
        };
      }
    }
  }
  return null;
}

export function pageTitle(html: string): string | null {
  const m = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ?? /<title[^>]*>([^<]+)<\/title>/i.exec(html);
  return m ? htmlToText(m[1]!, true).replace(/\s+/g, ' ').slice(0, 200) || null : null;
}
