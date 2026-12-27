import crypto from 'crypto';
import { prisma } from '../utils/database.js';
import { AppError } from '../middleware/errorHandler.js';
import type { ZodType } from 'zod';
import { decrypt } from './crypto.js';

export const PROVIDERS = ['openai', 'anthropic', 'gemini', 'groq', 'openrouter', 'local'] as const;
export type Provider = (typeof PROVIDERS)[number];

const OPENAI_COMPATIBLE: Partial<Record<Provider, string>> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

// A user-supplied base URL makes the server fetch arbitrary hosts (SSRF), so it is opt-in for self-hosted installs.
export const allowLocalModels = () => process.env.ALLOW_LOCAL_LLM === 'true';

const CACHE_DAYS = 7;

export interface CompleteOptions {
  purpose: string;
  system: string;
  prompt: string;
  json?: boolean;
  maxTokens?: number;
  /** True when the prompt contains the candidate's resume/profile text. Requires the user's explicit consent for the current provider. */
  personalData?: boolean;
  /** Skip the response cache (used for repair retries). */
  noCache?: boolean;
  /** Caps provider calls inside one user-facing task (e.g. one tailoring run). */
  task?: TaskBudget;
}

export class TaskBudget {
  used = 0;
  constructor(readonly max: number) {}
  spend() { if (++this.used > this.max) throw new AppError(`This task reached its limit of ${this.max} AI calls`, 429); }
}

/** Strip anything that looks like the user's key from text that may be logged or stored. */
export function redact(msg: string, apiKey: string): string {
  let out = apiKey.length >= 8 ? msg.split(apiKey).join('[redacted]') : msg;
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9]{16,})\b/g, '[redacted]');
  return out.replace(/Bearer\s+[A-Za-z0-9._-]{12,}/g, 'Bearer [redacted]');
}

export interface GateConfig { provider: string; model: string; hasKey: boolean; killSwitch: boolean; consentProvider: string | null; consentAt: Date | null; dailyCallLimit: number; monthlyBudgetUsd: number }
/** Pure policy check run before any provider call. Throws AppError with a user-readable reason. */
export function gate(cfg: GateConfig, o: { personalData?: boolean }, ctx: { callsToday: number; monthSpendUsd: number; willCallProvider: boolean }): void {
  if (cfg.killSwitch) throw new AppError('Emergency stop is on — AI calls are blocked', 423);
  if (!PROVIDERS.includes(cfg.provider as Provider)) throw new AppError(`Unknown provider ${cfg.provider}`, 400);
  if (cfg.provider === 'local' && !allowLocalModels()) throw new AppError('Local models are disabled on this server', 400);
  if (!cfg.model) throw new AppError('Set a model name in AI settings', 400);
  if (!cfg.hasKey && cfg.provider !== 'local') throw new AppError('Add an API key in AI settings', 400);
  if (o.personalData && (!cfg.consentAt || cfg.consentProvider !== cfg.provider)) {
    throw new AppError(`Consent required: allow HireMap to send your resume and profile text to ${cfg.provider} in AI settings first`, 403);
  }
  if (!ctx.willCallProvider) return;
  if (ctx.callsToday >= cfg.dailyCallLimit) throw new AppError(`Daily AI call limit of ${cfg.dailyCallLimit} reached`, 429);
  if (ctx.monthSpendUsd >= cfg.monthlyBudgetUsd) throw new AppError(`Monthly AI budget of $${cfg.monthlyBudgetUsd} reached`, 402);
}

/**
 * Call the model and validate the JSON against a Zod schema. One repair attempt with the validation error fed back,
 * then a clear failure. `call` is injected so the policy is testable without a provider.
 */
export async function parseStructured<T>(call: (repairHint?: string) => Promise<string>, schema: ZodType<T>): Promise<T> {
  let hint: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await call(hint);
    try {
      const r = schema.safeParse(parseJson(text));
      if (r.success) return r.data;
      hint = r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ');
    } catch (e) { hint = `not valid JSON (${(e as Error).message.slice(0, 80)})`; }
  }
  throw new AppError('The AI provider returned output that did not match the expected format. Nothing was changed.', 502);
}

export async function completeStructured<T>(userId: string, o: Omit<CompleteOptions, 'json'>, schema: ZodType<T>): Promise<T> {
  return parseStructured(async (hint) => {
    const r = await complete(userId, { ...o, json: true, ...(hint && { prompt: `${o.prompt}\n\nYour previous reply was rejected: ${hint}. Reply again with corrected JSON only.`, noCache: true }) });
    return r.text;
  }, schema);
}

export interface CompleteResult {
  text: string;
  data?: unknown;
  cached: boolean;
  costUsd: number;
}

interface RawResult { text: string; inputTokens: number; outputTokens: number }

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function monthSpend(userId: string): Promise<number> {
  const agg = await prisma.lLMCall.aggregate({
    where: { userId, createdAt: { gte: monthStart() } },
    _sum: { costUsd: true },
  });
  return agg._sum.costUsd ?? 0;
}

export function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  return JSON.parse(cleaned);
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  // shortcut: fixed 3 attempts with exponential backoff, only on 429/5xx/network errors.
  let lastErr: Error = new Error('LLM request failed');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
      lastErr = new Error(`Provider error: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      lastErr = e as Error;
    }
  }
  throw lastErr;
}

async function callProvider(
  provider: Provider, model: string, apiKey: string, baseUrl: string | null, o: CompleteOptions,
): Promise<RawResult> {
  const maxTokens = o.maxTokens ?? 800;

  if (provider === 'anthropic') {
    const d = await post('https://api.anthropic.com/v1/messages',
      { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      { model, max_tokens: maxTokens, system: o.system, messages: [{ role: 'user', content: o.prompt }] });
    const text = (d.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    return { text, inputTokens: d.usage?.input_tokens ?? 0, outputTokens: d.usage?.output_tokens ?? 0 };
  }

  if (provider === 'gemini') {
    const d = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': apiKey },
      {
        systemInstruction: { parts: [{ text: o.system }] },
        contents: [{ role: 'user', parts: [{ text: o.prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens, ...(o.json && { responseMimeType: 'application/json' }) },
      });
    const text = (d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
    return { text, inputTokens: d.usageMetadata?.promptTokenCount ?? 0, outputTokens: d.usageMetadata?.candidatesTokenCount ?? 0 };
  }

  // OpenAI-compatible: openai, groq, openrouter, local (Ollama / LM Studio / vLLM)
  const base = provider === 'local' ? baseUrl : OPENAI_COMPATIBLE[provider];
  if (!base) throw new AppError('Set a base URL for the local model (e.g. http://localhost:11434/v1)', 400);
  const d = await post(`${base.replace(/\/$/, '')}/chat/completions`,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    {
      model,
      messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.prompt }],
      ...(provider === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      ...(o.json && (provider === 'openai' || provider === 'groq') && { response_format: { type: 'json_object' } }),
    });
  return {
    text: d.choices?.[0]?.message?.content ?? '',
    inputTokens: d.usage?.prompt_tokens ?? 0,
    outputTokens: d.usage?.completion_tokens ?? 0,
  };
}

/** Single entry point for every AI feature: kill switch, consent, budgets, cache, retries, cost log. */
export async function complete(userId: string, o: CompleteOptions): Promise<CompleteResult> {
  const cfg = await prisma.aIConfig.findUnique({ where: { userId } });
  if (!cfg) throw new AppError('Configure an AI provider in Settings → AI & Autopilot first', 400);
  const provider = cfg.provider as Provider;
  const gateCfg: GateConfig = { provider, model: cfg.model, hasKey: !!cfg.encryptedKey, killSwitch: cfg.killSwitch, consentProvider: cfg.consentProvider, consentAt: cfg.consentAt, dailyCallLimit: cfg.dailyCallLimit, monthlyBudgetUsd: cfg.monthlyBudgetUsd };
  gate(gateCfg, o, { callsToday: 0, monthSpendUsd: 0, willCallProvider: false });

  const system = o.json ? `${o.system}\nRespond with a single valid JSON object and nothing else.` : o.system;
  const cacheKey = crypto.createHash('sha256')
    .update(JSON.stringify([provider, cfg.model, system, o.prompt, o.maxTokens ?? 800])).digest('hex');
  const base = { userId, provider, model: cfg.model, purpose: o.purpose, cacheKey };

  const hit = o.noCache ? null : await prisma.lLMCall.findFirst({
    where: { userId, cacheKey, ok: true, output: { not: null }, createdAt: { gte: new Date(Date.now() - CACHE_DAYS * 864e5) } },
    orderBy: { createdAt: 'desc' },
  });
  if (hit?.output) {
    await prisma.lLMCall.create({ data: { ...base, cached: true, output: null } });
    return { text: hit.output, data: o.json ? parseJson(hit.output) : undefined, cached: true, costUsd: 0 };
  }

  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const callsToday = await prisma.lLMCall.count({ where: { userId, cached: false, createdAt: { gte: dayStart } } });
  gate(gateCfg, o, { callsToday, monthSpendUsd: await monthSpend(userId), willCallProvider: true });
  o.task?.spend();

  const started = Date.now();
  try {
    const apiKey = cfg.encryptedKey ? decrypt(cfg.encryptedKey) : '';
    const r = await callProvider(provider, cfg.model, apiKey, cfg.baseUrl, { ...o, system });
    const data = o.json ? parseJson(r.text) : undefined; // throws on malformed structured output → logged as failure
    const costUsd = (r.inputTokens * cfg.inputPricePerM + r.outputTokens * cfg.outputPricePerM) / 1e6;
    await prisma.lLMCall.create({
      data: { ...base, output: r.text, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd, latencyMs: Date.now() - started },
    });
    return { text: r.text, data, cached: false, costUsd };
  } catch (e) {
    const msg = redact((e as Error).message, cfg.encryptedKey ? decrypt(cfg.encryptedKey) : '');
    await prisma.lLMCall.create({ data: { ...base, ok: false, error: msg.slice(0, 500), latencyMs: Date.now() - started } });
    if (e instanceof AppError) throw e;
    throw new AppError(`AI call failed: ${msg}`, 502);
  }
}
