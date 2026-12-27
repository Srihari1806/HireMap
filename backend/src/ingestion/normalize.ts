import crypto from 'crypto';
import { containsKeyword } from '../lib/ats.js';
import type { NormalizedJob, RawListing, AtsProvider } from './types.js';

// ── text ──────────────────────────────────────────────────────
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', bull: '-' };
function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML → safe plain text. Output is never rendered as HTML anywhere. Greenhouse double-escapes, so decode first. */
export function htmlToText(input: string, isHtml: boolean): string {
  let s = input;
  if (isHtml) {
    if (!/<[a-z][^>]*>/i.test(s)) s = decodeEntities(s); // escaped markup → real markup
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<[^>]+>/g, ' ');
    s = decodeEntities(s);
  }
  return s.replace(/\u0000/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 50_000);
}

// ── urls ──────────────────────────────────────────────────────
// gh_jid is NOT tracking: employers that embed Greenhouse use it as the posting identity.
const TRACKING = /^(utm_|gh_src$|lever-|fbclid$|gclid$)/i;
export function canonicalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Unsupported URL scheme');
  u.protocol = 'https:'; u.hash = ''; u.username = ''; u.password = '';
  u.hostname = u.hostname.toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  return u.toString();
}

// ── classification (deterministic, conservative: unknown stays null) ──
export function employmentType(title: string, commitment?: string): NormalizedJob['employmentType'] {
  const t = `${title} ${commitment ?? ''}`.toLowerCase();
  if (/\b(intern|internship|apprentice|co-?op)\b/.test(t)) return 'INTERNSHIP';
  if (/\bpart[- ]?time\b/.test(t)) return 'PART_TIME';
  if (/\b(contract|contractor|temporary|fixed[- ]term)\b/.test(t)) return 'CONTRACT';
  if (/\bfull[- ]?time|permanent\b/.test(t)) return 'FULL_TIME';
  return null;
}

export function seniority(title: string): NormalizedJob['seniority'] {
  const t = title.toLowerCase();
  if (/\b(intern|internship|apprentice|trainee)\b/.test(t)) return 'INTERN';
  if (/\b(vp|vice president|director|head of|chief|cto|ceo|cfo)\b/.test(t)) return 'EXECUTIVE';
  if (/\b(staff|principal|lead|manager|architect)\b/.test(t)) return 'LEAD';
  if (/\b(senior|sr\.?|iii|iv)\b/.test(t)) return 'SENIOR';
  if (/\b(graduate|new grad|entry[- ]level|junior|jr\.?|fresher|associate|early career|university)\b/.test(t)) return 'ENTRY';
  return null;
}

const FAMILIES: Array<[string, RegExp]> = [
  ['Product Management', /\bproduct (manager|owner|lead)\b|\bproduct management\b/],
  ['Data Science & ML', /\b(data scien|machine learning|\bml\b|\bai\b|research scientist|applied scientist|nlp|computer vision)/],
  ['Data Analytics', /\b(data analyst|analytics|business intelligence|\bbi\b|insights analyst)/],
  ['Data Engineering', /\bdata engineer/],
  ['DevOps & Infrastructure', /\b(devops|sre|site reliability|platform engineer|infrastructure|cloud engineer)/],
  ['Security', /\b(security|appsec|infosec)\b/],
  ['QA & Test', /\b(qa|sdet|quality assurance|test engineer)\b/],
  ['Software Engineering', /\b(software|backend|back-end|frontend|front-end|full[- ]?stack|mobile|android|ios|engineer|developer|sde|swe)\b/],
  ['Design', /\b(designer|ux|ui\b|design lead|product design)/],
  ['Business Analysis', /\bbusiness analyst\b/],
  ['Sales', /\b(sales|account executive|business development|\bsdr\b|\bbdr\b)/],
  ['Marketing', /\b(marketing|growth|content|seo|brand)\b/],
  ['Customer Success & Support', /\b(customer (success|support|experience)|support engineer|solutions? (engineer|consultant))\b/],
  ['People & Recruiting', /\b(recruit|talent|people (partner|operations)|\bhr\b)/],
  ['Finance & Legal', /\b(finance|accountant|accounting|legal|counsel|audit|tax)\b/],
  ['Operations', /\b(operations|program manager|project manager|supply chain|logistics)\b/],
];
export function roleFamily(title: string): string | null {
  const t = title.toLowerCase();
  return FAMILIES.find(([, re]) => re.test(t))?.[0] ?? null;
}

export function workMode(location: string | undefined, text: string, lever?: string): NormalizedJob['workMode'] {
  const l = (lever ?? '').toLowerCase();
  if (l === 'remote' || l === 'hybrid') return l.toUpperCase() as 'REMOTE' | 'HYBRID';
  if (l === 'onsite' || l === 'on-site') return 'ONSITE';
  const loc = (location ?? '').toLowerCase();
  if (/\bhybrid\b/.test(loc)) return 'HYBRID';
  if (/\bremote\b/.test(loc)) return 'REMOTE';
  if (/\bhybrid\b/.test(text.slice(0, 3000).toLowerCase()) && /\boffice|days? (a|per) week/.test(text.toLowerCase())) return 'HYBRID';
  return null; // a city name alone does not prove on-site
}

export function experienceYears(text: string): { min: number | null; max: number | null } {
  const t = text.toLowerCase();
  const range = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\+?\s*years?/.exec(t);
  if (range) return { min: +range[1]!, max: +range[2]! };
  const plus = /(\d{1,2})\s*\+?\s*(?:or more\s*)?years?(?:'|’)?\s*(?:of\s*)?(?:relevant\s*|professional\s*|industry\s*|hands-on\s*)?(?:experience|exp)/.exec(t);
  if (plus) return { min: +plus[1]!, max: null };
  if (/\b(no (prior |previous )?experience (required|needed)|freshers? (welcome|can apply))\b/.test(t)) return { min: 0, max: 0 };
  return { min: null, max: null };
}

/** Only explicit statements: "2026 graduates", "class of 2027", "batch of 2025/2026". */
export function graduationYears(text: string): number[] {
  const years = new Set<number>();
  const t = text.toLowerCase();
  for (const m of t.matchAll(/(?:class of|batch of?|graduat\w* (?:in|by|year)?|passing out(?: in)?|pass(?:ed)? out(?: in)?)\s*[:\-]?\s*((?:20\d\d)(?:\s*(?:,|\/|and|or|&)\s*20\d\d)*)/g)) {
    for (const y of m[1]!.match(/20\d\d/g) ?? []) years.add(+y);
  }
  for (const m of t.matchAll(/\b(20\d\d)\s*(?:graduates?|grads?|batch|passouts?)\b/g)) years.add(+m[1]!);
  return [...years].filter((y) => y >= 2015 && y <= 2035).sort();
}

export function degreeRequirement(text: string): string | null {
  const t = text.toLowerCase();
  if (/\b(ph\.?d|doctorate)\b.{0,40}\b(required|must)\b/.test(t)) return 'PhD';
  if (/\b(master'?s|m\.?tech|m\.?s\.?|mba)\b.{0,40}\b(required|must)\b/.test(t)) return "Master's";
  if (/\b(bachelor'?s?|b\.?tech|b\.?e\.?|b\.?sc|undergraduate degree|degree in)\b/.test(t)) return "Bachelor's";
  return null;
}

// ── skills: controlled vocabulary, so nothing is invented ─────
export const SKILL_VOCAB = [
  'JavaScript', 'TypeScript', 'Python', 'Java', 'Kotlin', 'Swift', 'Go', 'Golang', 'Rust', 'C++', 'C#', 'Ruby', 'PHP', 'Scala', 'R', 'SQL', 'NoSQL',
  'React', 'Angular', 'Vue', 'Next.js', 'Node.js', 'Express', 'Django', 'Flask', 'FastAPI', 'Spring Boot', 'Rails', '.NET', 'GraphQL', 'REST', 'gRPC',
  'HTML', 'CSS', 'Tailwind', 'Redux', 'Android', 'iOS', 'Flutter', 'React Native',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Elasticsearch', 'Kafka', 'RabbitMQ', 'Cassandra', 'DynamoDB', 'Snowflake', 'BigQuery', 'Spark', 'Hadoop', 'Airflow', 'dbt',
  'AWS', 'Azure', 'GCP', 'Docker', 'Kubernetes', 'Terraform', 'Linux', 'CI/CD', 'Jenkins', 'Git', 'Ansible', 'Prometheus', 'Grafana',
  'Machine Learning', 'Deep Learning', 'NLP', 'Computer Vision', 'PyTorch', 'TensorFlow', 'scikit-learn', 'Pandas', 'NumPy', 'LLM', 'Generative AI',
  'Tableau', 'Power BI', 'Excel', 'Looker', 'A/B Testing', 'Statistics', 'Data Structures', 'Algorithms', 'System Design', 'Microservices',
  'Figma', 'Agile', 'Scrum', 'Selenium', 'Playwright', 'Cypress', 'Jest', 'Product Management', 'Roadmapping', 'SEO', 'Salesforce', 'HubSpot',
];
const PREFERRED_HEAD = /^\s*(?:[-*#\s]*)(preferred(?: qualifications| skills)?|nice[- ]to[- ]have|bonus(?: points)?|good to have|pluses|it'?s a plus|extra credit)\b.*$/im;
const REQUIRED_HEAD = /^\s*(?:[-*#\s]*)(requirements?|required (?:skills|qualifications|experience)|key skills|skills required|qualifications?|what you('|’)?ll need|what we('|’)?re looking for|who you are|you have|must[- ]have|minimum qualifications?|basic qualifications?|skills? (?:required|&|and) (?:experience|qualifications))\b.*$/im;

/** Skills count as required only when found under a requirements-style heading; preferred only under a preferred-style heading. */
export function extractSkills(text: string): { required: string[]; preferred: string[] } {
  const pref = PREFERRED_HEAD.exec(text);
  const req = REQUIRED_HEAD.exec(text);
  if (!req && !pref) return { required: [], preferred: [] };
  const lower = text;
  const prefStart = pref ? pref.index : -1;
  const reqStart = req ? req.index : -1;
  let requiredText = '', preferredText = '';
  if (req && (!pref || reqStart < prefStart)) {
    requiredText = lower.slice(reqStart, pref ? prefStart : undefined);
    if (pref) preferredText = lower.slice(prefStart);
  } else if (pref) {
    preferredText = lower.slice(prefStart, req && reqStart > prefStart ? reqStart : undefined);
    if (req && reqStart > prefStart) requiredText = lower.slice(reqStart);
  }
  const find = (s: string) => SKILL_VOCAB.filter((k) => containsKeyword(s.toLowerCase(), k));
  const required = find(requiredText);
  const preferred = find(preferredText).filter((k) => !required.includes(k));
  return { required, preferred };
}

// ── identity ──────────────────────────────────────────────────
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
/** Same role posted under two URLs/sources collapses to one fingerprint. */
export const fingerprint = (company: string, title: string, location: string | null) => sha(`${norm(company)}|${norm(title)}|${norm(location ?? '')}`).slice(0, 32);

// ── main ──────────────────────────────────────────────────────
export function normalize(raw: RawListing, source: AtsProvider | 'MANUAL', companyName: string): NormalizedJob {
  const description = htmlToText(raw.description, raw.descriptionIsHtml);
  const title = htmlToText(raw.title, false).replace(/\s+/g, ' ').slice(0, 200);
  if (!title) throw new Error('Listing has no title');
  const location = raw.location ? htmlToText(raw.location, false).slice(0, 300) || null : null;
  const exp = experienceYears(description);
  const skills = extractSkills(description);
  const s = raw.salary && (raw.salary.min || raw.salary.max)
    ? { min: raw.salary.min ?? null, max: raw.salary.max ?? null, currency: raw.salary.currency ?? null, interval: raw.salary.interval ?? null } : null;
  return {
    source, externalId: raw.externalId, title, description,
    canonicalUrl: canonicalizeUrl(raw.url), applyUrl: raw.applyUrl ? canonicalizeUrl(raw.applyUrl) : null,
    location, workMode: workMode(location ?? undefined, description, raw.workplaceType),
    employmentType: employmentType(title, raw.commitment), roleFamily: roleFamily(title), seniority: seniority(title),
    experienceMinYears: exp.min, experienceMaxYears: exp.max, graduationYears: graduationYears(`${title}\n${description}`),
    degreeRequirement: degreeRequirement(description), requiredSkills: skills.required, preferredSkills: skills.preferred,
    salary: s, publishedAt: raw.publishedAt ?? null, deadline: raw.applicationDeadline ?? null,
    contentHash: sha(JSON.stringify([title, description, location, raw.applyUrl, s])),
    fingerprint: fingerprint(companyName, title, location),
  };
}
