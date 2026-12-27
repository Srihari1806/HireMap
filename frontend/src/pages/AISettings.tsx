import { useEffect, useState } from 'react';
import { OctagonX, KeyRound, Zap, ShieldCheck } from 'lucide-react';
import { aiAPI, type AIConfigInput, type AIProvider, type AuditEntry, type LLMCallLog } from '../lib/api-client';
import { useToast } from '../lib/toast';

const PROVIDER_LABELS: Record<AIProvider, string> = {
    openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter', local: 'Local (OpenAI-compatible)',
};

const EMPTY: AIConfigInput = {
    provider: 'openai', model: '', baseUrl: null, monthlyBudgetUsd: 5, inputPricePerM: 0, outputPricePerM: 0, maxRunsPerHour: 4, dailyCallLimit: 60, maxCallsPerTask: 6,
};

const label: React.CSSProperties = { fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6, display: 'block' };

export default function AISettings() {
    const { toast } = useToast();
    const [form, setForm] = useState<AIConfigInput>(EMPTY);
    const [apiKey, setApiKey] = useState('');
    const [keyInfo, setKeyInfo] = useState<{ hasKey: boolean; last4: string | null }>({ hasKey: false, last4: null });
    const [killSwitch, setKillSwitch] = useState(false);
    const [consent, setConsent] = useState(false);
    const [providers, setProviders] = useState<AIProvider[]>([]);
    const [usage, setUsage] = useState<{ monthSpendUsd: number; monthlyBudgetUsd: number; calls: LLMCallLog[] } | null>(null);
    const [audit, setAudit] = useState<AuditEntry[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const refresh = async () => {
        try {
            const [c, u, a] = await Promise.all([aiAPI.getConfig(), aiAPI.usage(), aiAPI.audit()]);
            setProviders(c.providers.filter(p => p !== 'local' || c.allowLocal));
            if (c.config) {
                const { hasKey, keyLast4, killSwitch: ks, consent: cs, consentAt: _ca, ...rest } = c.config;
                setConsent(cs);
                setForm(rest);
                setKeyInfo({ hasKey, last4: keyLast4 });
                setKillSwitch(ks);
            }
            setUsage(u);
            setAudit(a);
            setError('');
        } catch (e) {
            setError((e as Error).message);
        }
    };
    useEffect(() => { refresh(); }, []);

    const set = <K extends keyof AIConfigInput>(k: K, v: AIConfigInput[K]) => setForm(f => ({ ...f, [k]: v }));

    const save = async () => {
        setBusy(true);
        try {
            await aiAPI.saveConfig({ ...form, ...(apiKey && { apiKey }) });
            setApiKey('');
            toast('AI settings saved', 'success');
            await refresh();
        } catch (e) { toast((e as Error).message, 'error'); }
        setBusy(false);
    };

    const removeKey = async () => {
        try { await aiAPI.saveConfig({ ...form, apiKey: '' }); toast('API key removed', 'info'); await refresh(); }
        catch (e) { toast((e as Error).message, 'error'); }
    };

    const test = async () => {
        setBusy(true);
        try { const r = await aiAPI.test(); toast(`Connected — model replied "${r.reply}"`, 'success'); await refresh(); }
        catch (e) { toast((e as Error).message, 'error'); }
        setBusy(false);
    };

    const toggleKill = async () => {
        const on = !killSwitch;
        if (on && !confirm('Emergency stop: block all AI calls and stop every running or waiting workflow?')) return;
        try {
            const r = await aiAPI.killSwitch(on);
            setKillSwitch(r.killSwitch);
            toast(on ? `Emergency stop ON — ${r.stoppedRuns} run(s) stopped` : 'Emergency stop released', on ? 'error' : 'success');
            await refresh();
        } catch (e) { toast((e as Error).message, 'error'); }
    };

    if (error) return (
        <div className="card" style={{ maxWidth: 640, margin: '40px auto', padding: 28 }}>
            <h1 style={{ fontSize: '1.2rem', fontWeight: 800, marginBottom: 8 }}>AI & Autopilot</h1>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem' }}>
                Couldn't reach the HireMap API ({error}). These settings need the backend running and a signed-in account.
            </p>
        </div>
    );

    const pct = usage && usage.monthlyBudgetUsd > 0 ? Math.min(100, (usage.monthSpendUsd / usage.monthlyBudgetUsd) * 100) : 0;

    return (
        <div style={{ maxWidth: 1000, margin: '0 auto' }}>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 4 }}>AI & Autopilot</h1>
            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginBottom: 24 }}>
                Bring your own model. Keys are encrypted on the server and never shown again.
            </p>

            {/* Emergency stop */}
            <div className="card" style={{
                padding: 20, marginBottom: 20, display: 'flex', alignItems: 'center', gap: 16,
                borderColor: killSwitch ? 'var(--color-danger)' : undefined,
            }}>
                <OctagonX size={28} color={killSwitch ? 'var(--color-danger)' : 'var(--color-text-muted)'} />
                <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700 }}>Emergency stop {killSwitch ? 'is ON' : ''}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)' }}>
                        {killSwitch ? 'All AI calls and workflow runs are blocked.' : 'Instantly blocks every AI call and halts all running workflows.'}
                    </div>
                </div>
                <button className={killSwitch ? 'btn-secondary' : 'btn-primary'} onClick={toggleKill}
                    style={!killSwitch ? { background: 'var(--color-danger)' } : undefined}>
                    {killSwitch ? 'Release stop' : 'Stop everything'}
                </button>
            </div>

            <div className="card" style={{ padding: 20, marginBottom: 20 }}>
                <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: keyInfo.hasKey ? 'pointer' : 'not-allowed' }}>
                    <input type="checkbox" checked={consent} disabled={!keyInfo.hasKey || busy || killSwitch}
                        onChange={async e => { try { await aiAPI.consent(e.target.checked); setConsent(e.target.checked); } catch (err) { setError(err instanceof Error ? err.message : 'Failed'); } }} />
                    <span style={{ fontSize: '0.85rem' }}>
                        <strong>Allow HireMap to send my resume and profile text to {PROVIDER_LABELS[form.provider]}.</strong><br />
                        <span style={{ color: 'var(--color-text-muted)' }}>Needed for tailoring, cover letters and screening answers. Job search, eligibility and matching never use AI. Changing provider or key withdraws this consent.</span>
                    </span>
                </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 20, marginBottom: 20 }}>
                {/* Provider config */}
                <div className="card" style={{ padding: 24 }}>
                    <h2 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center' }}>
                        <KeyRound size={16} /> Provider
                    </h2>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                        <div>
                            <label style={label} htmlFor="ai-provider">Provider</label>
                            <select id="ai-provider" className="input" value={form.provider} onChange={e => set('provider', e.target.value as AIProvider)}>
                                {providers.map(p => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}
                            </select>
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-model">Model ID</label>
                            <input id="ai-model" className="input" value={form.model} placeholder="as listed by your provider"
                                onChange={e => set('model', e.target.value)} />
                        </div>
                        {form.provider === 'local' && (
                            <div style={{ gridColumn: '1 / -1' }}>
                                <label style={label} htmlFor="ai-base">Base URL</label>
                                <input id="ai-base" className="input" value={form.baseUrl ?? ''} placeholder="http://localhost:11434/v1"
                                    onChange={e => set('baseUrl', e.target.value || null)} />
                            </div>
                        )}
                        <div style={{ gridColumn: '1 / -1' }}>
                            <label style={label} htmlFor="ai-key">
                                API key {keyInfo.hasKey && <span style={{ color: 'var(--color-success)' }}>· saved (…{keyInfo.last4})</span>}
                            </label>
                            <div style={{ display: 'flex', gap: 8 }}>
                                <input id="ai-key" className="input" type="password" autoComplete="off" value={apiKey}
                                    placeholder={keyInfo.hasKey ? 'Leave blank to keep the saved key' : form.provider === 'local' ? 'Optional' : 'Paste your key'}
                                    onChange={e => setApiKey(e.target.value)} />
                                {keyInfo.hasKey && <button className="btn-secondary" onClick={removeKey}>Remove</button>}
                            </div>
                        </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                        <button className="btn-primary" disabled={busy} onClick={save}>Save</button>
                        <button className="btn-secondary" disabled={busy || killSwitch} onClick={test}><Zap size={14} /> Test connection</button>
                    </div>
                </div>

                {/* Budget & limits */}
                <div className="card" style={{ padding: 24 }}>
                    <h2 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center' }}>
                        <ShieldCheck size={16} /> Budget & limits
                    </h2>
                    {usage && (
                        <div style={{ marginBottom: 16 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: 6 }}>
                                <span>This month</span>
                                <span style={{ fontWeight: 700 }}>${usage.monthSpendUsd.toFixed(4)} / ${usage.monthlyBudgetUsd}</span>
                            </div>
                            <div className="score-bar" style={{ height: 6, background: 'var(--color-surface-3)', borderRadius: 3, overflow: 'hidden' }}>
                                <div style={{ width: `${pct}%`, height: '100%', background: pct > 85 ? 'var(--color-danger)' : 'var(--color-accent)' }} />
                            </div>
                        </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                        <div>
                            <label style={label} htmlFor="ai-budget">Monthly budget (USD)</label>
                            <input id="ai-budget" className="input" type="number" min={0} step={1} value={form.monthlyBudgetUsd}
                                onChange={e => set('monthlyBudgetUsd', Number(e.target.value))} />
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-runs">Max runs / hour</label>
                            <input id="ai-runs" className="input" type="number" min={1} max={30} value={form.maxRunsPerHour}
                                onChange={e => set('maxRunsPerHour', Number(e.target.value))} />
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-daily">Max AI calls / day</label>
                            <input id="ai-daily" className="input" type="number" min={1} max={500} value={form.dailyCallLimit}
                                onChange={e => set('dailyCallLimit', Number(e.target.value))} />
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-task">Max AI calls / task</label>
                            <input id="ai-task" className="input" type="number" min={1} max={20} value={form.maxCallsPerTask}
                                onChange={e => set('maxCallsPerTask', Number(e.target.value))} />
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-in">Input $ / 1M tokens</label>
                            <input id="ai-in" className="input" type="number" min={0} step={0.01} value={form.inputPricePerM}
                                onChange={e => set('inputPricePerM', Number(e.target.value))} />
                        </div>
                        <div>
                            <label style={label} htmlFor="ai-out">Output $ / 1M tokens</label>
                            <input id="ai-out" className="input" type="number" min={0} step={0.01} value={form.outputPricePerM}
                                onChange={e => set('outputPricePerM', Number(e.target.value))} />
                        </div>
                    </div>
                    <p style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: 12 }}>
                        Enter your model's prices from your provider's pricing page so spend is tracked accurately. Calls stop when the budget is reached.
                    </p>
                </div>
            </div>

            {/* Execution log */}
            <div className="card" style={{ padding: 24, marginBottom: 20 }}>
                <h2 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 12 }}>AI execution log</h2>
                {!usage?.calls.length ? <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>No AI calls yet.</p> : (
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', fontSize: '0.78rem', borderCollapse: 'collapse' }}>
                            <thead>
                                <tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>
                                    {['When', 'Purpose', 'Model', 'Tokens in/out', 'Cost', 'Latency', 'Result'].map(h => <th key={h} style={{ padding: '6px 8px' }}>{h}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {usage.calls.map(c => (
                                    <tr key={c.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                                        <td style={{ padding: '6px 8px' }}>{new Date(c.createdAt).toLocaleString()}</td>
                                        <td style={{ padding: '6px 8px' }}>{c.purpose}</td>
                                        <td style={{ padding: '6px 8px' }}>{c.provider}/{c.model}</td>
                                        <td style={{ padding: '6px 8px' }}>{c.inputTokens}/{c.outputTokens}</td>
                                        <td style={{ padding: '6px 8px' }}>${c.costUsd.toFixed(5)}</td>
                                        <td style={{ padding: '6px 8px' }}>{c.latencyMs}ms</td>
                                        <td style={{ padding: '6px 8px', color: c.ok ? 'var(--color-success)' : 'var(--color-danger)' }} title={c.error ?? ''}>
                                            {c.cached ? 'cached' : c.ok ? 'ok' : `failed: ${c.error?.slice(0, 60)}`}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Audit trail */}
            <div className="card" style={{ padding: 24 }}>
                <h2 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 12 }}>Audit trail</h2>
                {!audit.length ? <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>Nothing recorded yet.</p> : (
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: '0.8rem' }}>
                        {audit.map(a => (
                            <li key={a.id} style={{ padding: '6px 0', borderTop: '1px solid var(--color-border)', display: 'flex', gap: 12 }}>
                                <span style={{ color: 'var(--color-text-muted)', minWidth: 160 }}>{new Date(a.createdAt).toLocaleString()}</span>
                                <span style={{ fontWeight: 600 }}>{a.action}</span>
                                <span style={{ color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{JSON.stringify(a.detail)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
