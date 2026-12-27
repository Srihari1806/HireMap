import { SKILL_VOCAB, htmlToText } from '../ingestion/normalize.js';
import { containsKeyword } from './ats.js';
import type { CandidateProfile } from './candidate.js';

// GitHub analysis. Repository text is untrusted data: it is only pattern-matched against a fixed skill vocabulary and
// never interpreted as instructions. Nothing is invented: a skill appears only if the repo's own README, manifest,
// language field or topics name it.

export const GH_USER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** Accepts "user", "@user", "github.com/user" or "https://github.com/user/repo". Returns null for anything else. */
export function parseGithubUser(input: string): string | null {
  const s = input.trim().replace(/^@/, '');
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)/i.exec(s);
  const name = m ? m[1]! : s;
  return GH_USER.test(name) ? name : null;
}

export interface RepoMeta {
  name: string; html_url: string; description: string | null; language: string | null; topics?: string[];
  fork: boolean; archived: boolean; stargazers_count: number; pushed_at: string | null; default_branch?: string;
}
export interface RepoEvidence {
  name: string; url: string; description: string; features: string[]; skills: string[]; language: string | null;
  stars: number; pushedAt: string | null; readmeRead: boolean; manifests: string[];
  /** Facts read from the repository file tree and source files (not the README), e.g. "has automated tests". */
  signals: string[]; filesRead: string[]; defaultBranch: string | null;
}

// dependency name -> canonical skill (only names that exist in SKILL_VOCAB are ever emitted)
const DEP_SKILL: Record<string, string> = {
  react: 'React', 'react-dom': 'React', vue: 'Vue', '@angular/core': 'Angular', next: 'Next.js', express: 'Express', tailwindcss: 'Tailwind',
  redux: 'Redux', '@reduxjs/toolkit': 'Redux', typescript: 'TypeScript', graphql: 'GraphQL', mongoose: 'MongoDB', mongodb: 'MongoDB', pg: 'PostgreSQL',
  redis: 'Redis', ioredis: 'Redis', kafkajs: 'Kafka', jest: 'Jest', playwright: 'Playwright', '@playwright/test': 'Playwright', cypress: 'Cypress',
  'react-native': 'React Native', '@grpc/grpc-js': 'gRPC', pandas: 'Pandas', numpy: 'NumPy', 'scikit-learn': 'scikit-learn', sklearn: 'scikit-learn',
  torch: 'PyTorch', pytorch: 'PyTorch', tensorflow: 'TensorFlow', django: 'Django', flask: 'Flask', fastapi: 'FastAPI', pyspark: 'Spark', dbt: 'dbt',
  'apache-airflow': 'Airflow', selenium: 'Selenium',
};
const vocab = (s: string): string[] => SKILL_VOCAB.filter((k) => containsKeyword(s.toLowerCase(), k));

/** Names of dependencies in package.json / requirements.txt / pyproject-style text. Parse failures return []. */
export function manifestSkills(file: string, text: string): string[] {
  const names: string[] = [];
  if (/package\.json$/i.test(file)) {
    try {
      const j = JSON.parse(text) as { dependencies?: object; devDependencies?: object };
      names.push(...Object.keys({ ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) }));
    } catch { return []; }
  } else {
    for (const line of text.split('\n')) { const m = /^\s*([A-Za-z0-9_.-]+)/.exec(line); if (m && !line.trim().startsWith('#')) names.push(m[1]!); }
  }
  return [...new Set(names.map((n) => DEP_SKILL[n.toLowerCase()]).filter((x): x is string => !!x))];
}

const FEATURE_HEAD = /^\s*#{1,4}\s*(features?|key features|what it does|highlights|functionality|capabilities|overview)\b/i;
/** Bullet lines under a Features-style heading, plus nothing else. Markdown is reduced to text; capped in count and length. */
export function readmeFeatures(readme: string): string[] {
  const lines = readme.replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const out: string[] = [];
  let inSection = false;
  for (const raw of lines) {
    if (/^\s*#{1,4}\s/.test(raw)) { inSection = FEATURE_HEAD.test(raw); continue; }
    if (!inSection) continue;
    const m = /^\s*[-*+]\s+(.*\S)/.exec(raw) ?? /^\s*\d+[.)]\s+(.*\S)/.exec(raw);
    if (!m) continue;
    const t = htmlToText(m[1]!.replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'), true).replace(/\s+/g, ' ').trim();
    if (t.length >= 8) out.push(t.slice(0, 160));
    if (out.length >= 8) break;
  }
  return out;
}

/** What the file tree shows, without reading file contents. Each signal is a fact about paths that exist. */
export function treeSignals(paths: string[]): string[] {
  const has = (re: RegExp) => paths.some((p) => re.test(p));
  const out: string[] = [];
  if (has(/(^|\/)(tests?|__tests__|spec)\//i) || has(/\.(test|spec)\.[jt]sx?$/) || has(/(^|\/)test_[^/]+\.py$/)) out.push('has automated tests');
  if (has(/^\.github\/workflows\/[^/]+\.ya?ml$/)) out.push('has a CI workflow');
  if (has(/(^|\/)Dockerfile$/) || has(/docker-compose\.ya?ml$/)) out.push('is containerised (Docker)');
  if (has(/(^|\/)tsconfig\.json$/)) out.push('uses TypeScript');
  if (has(/(^|\/)(prisma\/schema\.prisma|migrations?\/)/i)) out.push('has database schema or migrations');
  if (has(/(^|\/)(routes?|controllers?|api)\//i)) out.push('has an API layer');
  if (has(/(^|\/)(components?|pages?)\//i)) out.push('has a UI layer');
  if (has(/\.ipynb$/)) out.push('contains notebooks');
  if (has(/(^|\/)(models?|train(ing)?)\//i) || has(/(^|\/)train[^/]*\.py$/)) out.push('has model or training code');
  return out;
}
const ENTRY = [/^src\/(index|main|app|server)\.(t|j)sx?$/, /^(index|main|app|server)\.(t|j)s$/, /^(main|app|server)\.py$/, /^src\/(main|app)\.py$/];
/** Imported module names in a source file, mapped to canonical skills through the fixed dependency table only. */
export function importSkills(text: string): string[] {
  const mods = new Set<string>();
  for (const m of text.matchAll(/(?:from\s+['"]|require\(\s*['"])(@?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)/g)) mods.add(m[1]!);
  for (const m of text.matchAll(/^\s*(?:import|from)\s+([A-Za-z0-9_]+)/gm)) mods.add(m[1]!);
  return [...new Set([...mods].map((n) => DEP_SKILL[n.toLowerCase()]).filter((x): x is string => !!x))];
}

export function analyzeRepo(meta: RepoMeta, readme: string | null, manifests: { file: string; text: string }[] = [], tree?: { paths: string[]; sources: { file: string; text: string }[] }): RepoEvidence {
  const readText = readme ? htmlToText(readme.slice(0, 40_000), true) : '';
  const skills = new Set<string>();
  vocab(readText).forEach((s) => skills.add(s));
  vocab(`${meta.description ?? ''} ${(meta.topics ?? []).join(' ')}`).forEach((s) => skills.add(s));
  if (meta.language) vocab(meta.language).forEach((s) => skills.add(s));
  for (const m of manifests) manifestSkills(m.file, m.text.slice(0, 100_000)).forEach((s) => skills.add(s));
  for (const s of tree?.sources ?? []) importSkills(s.text.slice(0, 20_000)).forEach((k) => skills.add(k));
  return {
    name: meta.name, url: meta.html_url, description: (meta.description ?? '').slice(0, 300),
    features: readme ? readmeFeatures(readme) : [], skills: [...skills].slice(0, 30), language: meta.language,
    stars: meta.stargazers_count, pushedAt: meta.pushed_at, readmeRead: !!readme, manifests: manifests.map((m) => m.file),
    signals: tree ? treeSignals(tree.paths) : [], filesRead: [...manifests.map((m) => m.file), ...(tree?.sources ?? []).map((s) => s.file)], defaultBranch: meta.default_branch ?? null,
  };
}

/** Profile projects from repo evidence. Source GITHUB; the evidence string says exactly what was read. */
export function toProjectItems(evs: RepoEvidence[]): CandidateProfile['projects'] {
  return evs.map((e) => {
    const bits = [e.description, ...e.features.slice(0, 4)].filter(Boolean);
    const read = [e.readmeRead ? 'README' : null, ...e.filesRead].filter(Boolean).join(', ');
    return {
      name: e.name.slice(0, 200), description: (bits.join('. ') || `Repository ${e.name}`).slice(0, 1500), skills: e.skills.slice(0, 30),
      link: e.url.slice(0, 300), source: 'GITHUB' as const,
      evidence: `Read from ${e.url}${read ? ` (${read})` : ''}${e.language ? `; main language ${e.language}` : ''}`.slice(0, 600),
    };
  });
}

export class GithubError extends Error {
  constructor(msg: string, readonly status: number) { super(msg); }
}

export interface GithubDeps { fetch: typeof fetch; token?: string | undefined; maxRepos?: number }
const API = 'https://api.github.com';

async function gh(d: GithubDeps, path: string, raw = false): Promise<Response> {
  const headers: Record<string, string> = { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'hiremap-agent', 'X-GitHub-Api-Version': '2022-11-28' };
  if (d.token) headers['Authorization'] = `Bearer ${d.token}`;
  return d.fetch(`${API}${path}`, { headers, signal: AbortSignal.timeout(8000) });
}
const fail = (r: Response, what: string): never => {
  if (r.status === 404) throw new GithubError(`${what} was not found on GitHub.`, 404);
  if (r.status === 403 || r.status === 429) throw new GithubError('GitHub rate limit reached. Try again later (unauthenticated requests are limited per hour).', 429);
  throw new GithubError(`GitHub returned ${r.status} for ${what}.`, 502);
};

/** Reads public, non-fork, non-archived repos (most recently pushed first). Only api.github.com is contacted. */
export async function fetchGithubEvidence(username: string, d: GithubDeps): Promise<RepoEvidence[]> {
  if (!GH_USER.test(username)) throw new GithubError('Not a valid GitHub username.', 400);
  const list = await gh(d, `/users/${username}/repos?type=owner&sort=pushed&per_page=30`);
  if (!list.ok) fail(list, `User "${username}"`);
  const repos = ((await list.json()) as RepoMeta[]).filter((r) => !r.fork && !r.archived).slice(0, d.maxRepos ?? 6);
  const out: RepoEvidence[] = [];
  for (const r of repos) {
    if (!/^[A-Za-z0-9._-]+$/.test(r.name)) continue;
    const rd = await gh(d, `/repos/${username}/${r.name}/readme`, true);
    const readme = rd.ok ? (await rd.text()).slice(0, 40_000) : null;
    if (!rd.ok && rd.status !== 404) fail(rd, `README of ${r.name}`);
    const manifests: { file: string; text: string }[] = [];
    for (const file of ['package.json', 'requirements.txt']) {
      const mr = await gh(d, `/repos/${username}/${r.name}/contents/${file}`, true);
      if (mr.ok) manifests.push({ file, text: (await mr.text()).slice(0, 100_000) });
    }
    // The file tree and up to three entry-point files: what the code actually does, beyond the README. Failures here are not fatal.
    let tree: { paths: string[]; sources: { file: string; text: string }[] } | undefined;
    try {
      const tr = await gh(d, `/repos/${username}/${r.name}/git/trees/${encodeURIComponent(r.default_branch ?? 'HEAD')}?recursive=1`);
      if (tr.ok) {
        const paths = ((await tr.json()) as { tree?: { path: string; type: string }[] }).tree?.filter((t) => t.type === 'blob').map((t) => t.path).slice(0, 5000) ?? [];
        const sources: { file: string; text: string }[] = [];
        for (const file of paths.filter((p) => ENTRY.some((re) => re.test(p))).slice(0, 3)) {
          const sr = await gh(d, `/repos/${username}/${r.name}/contents/${file.split('/').map(encodeURIComponent).join('/')}`, true);
          if (sr.ok) sources.push({ file, text: (await sr.text()).slice(0, 20_000) });
        }
        tree = { paths, sources };
      }
    } catch { /* tree is optional evidence */ }
    out.push(analyzeRepo(r, readme, manifests, tree));
  }
  return out;
}
