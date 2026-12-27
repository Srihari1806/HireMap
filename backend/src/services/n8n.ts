import { AppError } from '../middleware/errorHandler.js';

// Calls an n8n workflow's webhook. The user's own HireMap token is forwarded so the workflow's HTTP nodes call back
// into /api/agent/* as that user: identity and ownership are enforced by HireMap exactly as for a browser request,
// and n8n never holds a credential that works for other users. Only the scheduled brief uses a shared secret.

export const WORKFLOWS = ['candidate-intelligence', 'opportunity-analysis', 'feedback', 'daily-brief'] as const;
export type WorkflowName = (typeof WORKFLOWS)[number];

export const n8nBase = (): URL | null => {
  const raw = process.env['N8N_WEBHOOK_BASE'];
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { throw new AppError('N8N_WEBHOOK_BASE is not a valid URL.', 500); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new AppError('N8N_WEBHOOK_BASE must be https (http is allowed only for localhost).', 500);
  return u;
};
export const sharedSecret = (): string | null => { const s = process.env['N8N_SHARED_SECRET'] ?? ''; return s.length >= 24 ? s : null; };

export async function callWorkflow(name: WorkflowName, token: string, body: unknown, f: typeof fetch = fetch): Promise<unknown> {
  const base = n8nBase();
  if (!base) throw new AppError('n8n is not configured.', 500);
  const secret = sharedSecret();
  if (!secret) throw new AppError('N8N_SHARED_SECRET must be at least 24 characters when n8n is enabled.', 500);
  let res: Response;
  try {
    res = await f(`${base.href.replace(/\/$/, '')}/webhook/hiremap-${name}`, {
      method: 'POST', signal: AbortSignal.timeout(90_000),
      headers: { 'content-type': 'application/json', 'x-hiremap-secret': secret, 'x-user-token': token },
      body: JSON.stringify(body ?? {}),
    });
  } catch { throw new AppError('The workflow engine did not respond. Try again in a moment.', 504); }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* handled below */ }
  if (!res.ok) throw new AppError(`The workflow failed (${res.status}).${json && typeof json === 'object' && 'message' in json ? ` ${String((json as { message: unknown }).message).slice(0, 200)}` : ''}`, 502);
  if (json == null) throw new AppError('The workflow returned an unreadable response.', 502);
  return json;
}
