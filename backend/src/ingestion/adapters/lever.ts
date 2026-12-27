import { getJson } from '../http.js';
import type { FetchContext, RawListing, SourceAdapter } from '../types.js';
import { z } from 'zod';

const Posting = z.object({
  id: z.string(),
  text: z.string(),
  hostedUrl: z.string().url(),
  applyUrl: z.string().url().optional(),
  descriptionPlain: z.string().optional().default(''),
  additionalPlain: z.string().optional().default(''),
  lists: z.array(z.object({ text: z.string().optional(), content: z.string().optional() })).optional().default([]),
  createdAt: z.number().optional(),
  workplaceType: z.string().optional(),
  categories: z.object({
    commitment: z.string().nullish(), department: z.string().nullish(), location: z.string().nullish(),
    allLocations: z.array(z.string()).nullish(),
  }).optional().default({}),
  salaryRange: z.object({ min: z.number().optional(), max: z.number().optional(), currency: z.string().optional(), interval: z.string().optional() }).optional(),
});

export const PAGE = 100;
const MAX_PAGES = 50; // hard cap against runaway pagination

/** Lever public postings API, paginated with skip/limit. */
export const lever: SourceAdapter = {
  provider: 'LEVER',
  async fetchAll(boardId: string, ctx: FetchContext): Promise<RawListing[]> {
    if (!/^[a-z0-9_-]{1,80}$/i.test(boardId)) throw new Error('Invalid Lever site id');
    const out: RawListing[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await getJson(`https://api.lever.co/v0/postings/${boardId}?mode=json&skip=${page * PAGE}&limit=${PAGE}`, ctx);
      if (!Array.isArray(data)) throw new Error('Unexpected Lever response');
      for (const raw of data) {
        const p = Posting.safeParse(raw);
        if (!p.success) { ctx.log('lever: skipped malformed posting', { boardId }); continue; }
        const j = p.data;
        const listText = j.lists.map((l) => `${l.text ?? ''}\n${(l.content ?? '').replace(/<[^>]+>/g, '\n')}`).join('\n');
        out.push({
          externalId: j.id, title: j.text,
          description: [j.descriptionPlain, listText, j.additionalPlain].filter(Boolean).join('\n\n'), descriptionIsHtml: false,
          url: j.hostedUrl, applyUrl: j.applyUrl,
          location: j.categories.allLocations?.join(' / ') || j.categories.location || undefined,
          department: j.categories.department ?? undefined, commitment: j.categories.commitment ?? undefined,
          workplaceType: j.workplaceType, publishedAt: j.createdAt ? new Date(j.createdAt) : undefined,
          salary: j.salaryRange,
        });
      }
      if (data.length < PAGE) break;
    }
    return out;
  },
};
