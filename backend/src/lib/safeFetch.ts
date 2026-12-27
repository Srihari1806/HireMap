import dns from 'node:dns/promises';
import net from 'node:net';

// Fetching a user-supplied listing URL on the server is an SSRF risk, so the target is checked before every request:
// https only, no credentials, no internal hostnames, and every resolved address must be public.
// shortcut: addresses are validated before fetch(), which resolves again; a DNS-rebinding race remains. Upgrade to a
// connection pinned to the validated IP (undici Agent with a custom lookup) if this endpoint ever fetches for anonymous users.

export class FetchBlocked extends Error {}

export function isPrivateAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff');
  }
  return true; // not an IP at all: refuse
}

const BAD_HOST = /(^|\.)(localhost|local|internal|localdomain|lan|home|corp)$/i;
type Lookup = (host: string) => Promise<{ address: string }[]>;
const defaultLookup: Lookup = (h) => dns.lookup(h, { all: true });

export async function assertPublicUrl(raw: string, lookup: Lookup = defaultLookup): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new FetchBlocked('That is not a valid URL.'); }
  if (u.protocol !== 'https:') throw new FetchBlocked('Only https:// links can be read.');
  if (u.username || u.password) throw new FetchBlocked('Links with embedded credentials are not allowed.');
  if (u.port && u.port !== '443') throw new FetchBlocked('Only the standard https port is allowed.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (BAD_HOST.test(host)) throw new FetchBlocked('That address is not a public website.');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host).catch(() => { throw new FetchBlocked('That address could not be resolved.'); });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new FetchBlocked('That address is not a public website.');
  return u;
}

export interface PageDeps { fetch?: typeof fetch; lookup?: Lookup }
export interface Page { url: string; contentType: string; body: string }

/** GET a public page. Redirects are followed manually (max 3) and re-validated; the body is capped; only text types are read. */
export async function fetchPublicPage(rawUrl: string, deps: PageDeps = {}, opts: { maxBytes?: number; timeoutMs?: number } = {}): Promise<Page> {
  const f = deps.fetch ?? fetch;
  const max = opts.maxBytes ?? 1_500_000;
  let url = rawUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const u = await assertPublicUrl(url, deps.lookup);
    const res = await f(u.toString(), { redirect: 'manual', signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000), headers: { 'User-Agent': 'hiremap-agent (job listing reader)', Accept: 'text/html,text/plain;q=0.9' } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new FetchBlocked('The site redirected without a destination.');
      url = new URL(loc, u).toString();
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new FetchBlocked('The site does not allow automated reading of this page. Paste the job description instead.');
    if (!res.ok) throw new FetchBlocked(`The site answered with status ${res.status}.`);
    const contentType = res.headers.get('content-type') ?? '';
    if (!/^(text\/(html|plain)|application\/(xhtml\+xml|json))/i.test(contentType)) throw new FetchBlocked('That link is not a web page.');
    const reader = res.body?.getReader();
    if (!reader) return { url, contentType, body: (await res.text()).slice(0, max) };
    const chunks: Uint8Array[] = []; let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel(); throw new FetchBlocked('The page is too large to read.'); }
      chunks.push(value);
    }
    return { url, contentType, body: Buffer.concat(chunks).toString('utf8') };
  }
  throw new FetchBlocked('Too many redirects.');
}
