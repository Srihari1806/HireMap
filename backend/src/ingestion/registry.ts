// Seed registry. Every board id below returned HTTP 200 from its public API when checked on 2026-12-24.
// `industry` is coarse general knowledge; `locations` is left empty because it is derived from listings, not guessed.
import type { AtsProvider } from './types.js';

export interface RegistryEntry { name: string; website: string; careerUrl: string; atsProvider: AtsProvider; boardId: string; industry: string }
const gh = (name: string, boardId: string, website: string, industry: string): RegistryEntry =>
  ({ name, website, boardId, industry, atsProvider: 'GREENHOUSE', careerUrl: `https://boards.greenhouse.io/${boardId}` });
const lv = (name: string, boardId: string, website: string, industry: string): RegistryEntry =>
  ({ name, website, boardId, industry, atsProvider: 'LEVER', careerUrl: `https://jobs.lever.co/${boardId}` });

export const REGISTRY: RegistryEntry[] = [
  gh('Groww', 'groww', 'https://groww.in', 'Fintech'),
  gh('Zscaler', 'zscaler', 'https://www.zscaler.com', 'Cybersecurity'),
  gh('Observe.AI', 'observeai', 'https://www.observe.ai', 'AI / Customer experience'),
  gh('Rubrik', 'rubrik', 'https://www.rubrik.com', 'Data security'),
  gh('Stripe', 'stripe', 'https://stripe.com', 'Fintech'),
  gh('Databricks', 'databricks', 'https://www.databricks.com', 'Data & AI'),
  gh('Cloudflare', 'cloudflare', 'https://www.cloudflare.com', 'Internet infrastructure'),
  gh('Figma', 'figma', 'https://www.figma.com', 'Design software'),
  gh('Airbnb', 'airbnb', 'https://www.airbnb.com', 'Travel marketplace'),
  gh('GitLab', 'gitlab', 'https://about.gitlab.com', 'Developer tools'),
  gh('Elastic', 'elastic', 'https://www.elastic.co', 'Search & observability'),
  gh('MongoDB', 'mongodb', 'https://www.mongodb.com', 'Databases'),
  gh('Datadog', 'datadog', 'https://www.datadoghq.com', 'Observability'),
  gh('Twilio', 'twilio', 'https://www.twilio.com', 'Communications APIs'),
  gh('Pinterest', 'pinterest', 'https://www.pinterest.com', 'Social media'),
  gh('Reddit', 'reddit', 'https://www.redditinc.com', 'Social media'),
  gh('Okta', 'okta', 'https://www.okta.com', 'Identity'),
  gh('Samsara', 'samsara', 'https://www.samsara.com', 'IoT / Operations'),
  gh('Brex', 'brex', 'https://www.brex.com', 'Fintech'),
  gh('Toast', 'toast', 'https://pos.toasttab.com', 'Restaurant technology'),
  lv('CRED', 'cred', 'https://cred.club', 'Fintech'),
  lv('Meesho', 'meesho', 'https://meesho.com', 'E-commerce'),
  lv('Paytm', 'paytm', 'https://paytm.com', 'Fintech'),
  lv('Zeta', 'zeta', 'https://www.zeta.tech', 'Fintech'),
  lv('MindTickle', 'mindtickle', 'https://www.mindtickle.com', 'Sales enablement SaaS'),
];
