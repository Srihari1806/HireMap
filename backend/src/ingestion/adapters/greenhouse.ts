import { getJson } from '../http.js';
import type { FetchContext, RawListing, SourceAdapter } from '../types.js';
import { z } from 'zod';

const Job = z.object({
  id: z.number(),
  title: z.string(),
  absolute_url: z.string().url(),
  content: z.string().optional().default(''),
  location: z.object({ name: z.string().nullish() }).nullish(),
  first_published: z.string().nullish(),
  updated_at: z.string().nullish(),
  application_deadline: z.string().nullish(),
});
const Board = z.object({ jobs: z.array(z.unknown()) });

const date = (s?: string | null) => { const d = s ? new Date(s) : null; return d && !isNaN(+d) ? d : undefined; };

/** Greenhouse Job Board API (public, no auth): one call returns all postings when content=true. */
export const greenhouse: SourceAdapter = {
  provider: 'GREENHOUSE',
  async fetchAll(boardId: string, ctx: FetchContext): Promise<RawListing[]> {
    if (!/^[a-z0-9_-]{1,80}$/i.test(boardId)) throw new Error('Invalid Greenhouse board id');
    const body = Board.parse(await getJson(`https://boards-api.greenhouse.io/v1/boards/${boardId}/jobs?content=true`, ctx));
    const out: RawListing[] = [];
    for (const raw of body.jobs) {
      const p = Job.safeParse(raw);
      if (!p.success) { ctx.log('greenhouse: skipped malformed posting', { boardId }); continue; } // partial-failure tolerant
      const j = p.data;
      out.push({
        externalId: String(j.id), title: j.title, description: j.content, descriptionIsHtml: true,
        url: j.absolute_url, applyUrl: j.absolute_url, location: j.location?.name ?? undefined,
        publishedAt: date(j.first_published), updatedAt: date(j.updated_at), applicationDeadline: date(j.application_deadline),
      });
    }
    return out;
  },
};
