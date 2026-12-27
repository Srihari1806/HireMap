import { useEffect, useState } from 'react';
import { agentAPI, type AgentAnalysis, type AgentInsights } from '../lib/insights-api';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };
const field: React.CSSProperties = { width: '100%', padding: 8, borderRadius: 6, border: '1px solid var(--color-border)', background: 'transparent', color: 'inherit', font: 'inherit' };
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const OUTCOMES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'REJECTED', 'OFFER'];
const CATEGORY: Record<string, string> = { STRONG_FIT: 'Strong fit', WORTH_APPLYING: 'Worth applying', STRETCH: 'Stretch opportunity', LOW_FIT: 'Low fit' };

export default function CareerAgent() {
    const [mode, setMode] = useState<string>('');
    const [text, setText] = useState(''); const [url, setUrl] = useState(''); const [ai, setAi] = useState(false);
    const [a, setA] = useState<AgentAnalysis | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
    const [gh, setGh] = useState(''); const [ghMsg, setGhMsg] = useState('');
    const [outcome, setOutcome] = useState('APPLIED'); const [reason, setReason] = useState(''); const [fb, setFb] = useState(''); const [outMsg, setOutMsg] = useState('');
    const [insights, setInsights] = useState<AgentInsights | null>(null);
    const [brief, setBrief] = useState({ enabled: false, channel: 'TELEGRAM' as 'TELEGRAM' | 'EMAIL', chat: '' }); const [briefMsg, setBriefMsg] = useState('');

    useEffect(() => {
        agentAPI.status().then(s => setMode(s.mode)).catch(() => undefined);
        agentAPI.insights().then(setInsights).catch(() => undefined);
        agentAPI.briefSettings().then(s => setBrief({ enabled: s.enabled, channel: s.channel ?? 'TELEGRAM', chat: s.telegramChatId ?? '' })).catch(() => undefined);
    }, []);

    const analyze = async () => {
        setBusy(true); setErr(''); setA(null);
        try { setA((await agentAPI.analyze({ text: text.trim() || undefined, url: url.trim() || undefined, ai })).result); }
        catch (e) { setErr(msg(e)); } finally { setBusy(false); }
    };
    const importGh = async () => {
        setGhMsg('Reading public repositories…');
        try { const r = (await agentAPI.github(gh.trim(), true)).result.github; setGhMsg(r ? `Added ${r.proposedProjects.length} project(s) as GitHub evidence. Review and confirm your profile again before preparing applications.` : 'Nothing returned.'); }
        catch (e) { setGhMsg(msg(e)); }
    };
    const record = async () => {
        if (!a) return;
        try { const r = await agentAPI.outcome({ jobId: a.job.id, status: outcome, reason: reason || undefined, interviewFeedback: fb || undefined }); setInsights(r.result.insights); setOutMsg('Saved. This only records what you tell it; nothing was sent to the employer.'); }
        catch (e) { setOutMsg(msg(e)); }
    };
    const saveBrief = async () => {
        try { await agentAPI.saveBriefSettings({ enabled: brief.enabled, channel: brief.enabled ? brief.channel : null, telegramChatId: brief.channel === 'TELEGRAM' ? brief.chat : undefined }); setBriefMsg('Saved.'); }
        catch (e) { setBriefMsg(msg(e)); }
    };

    return (
        <div style={{ maxWidth: 980, margin: '0 auto', padding: 16, display: 'grid', gap: 14 }}>
            <header>
                <h1 style={{ margin: 0 }}>Career Agent</h1>
                <p style={muted}>Paste a job or its public link. HireMap compares it with your confirmed profile and shows the evidence behind every point. {mode && `Running ${mode === 'n8n' ? 'through n8n' : 'directly (n8n not configured)'}.`}</p>
            </header>

            <section className="card" style={{ padding: 14, display: 'grid', gap: 8 }} aria-label="Analyse an opportunity">
                <h2 style={{ fontSize: '1rem', margin: 0 }}>Analyse an opportunity</h2>
                <input style={field} placeholder="Public job URL (optional)" value={url} onChange={e => setUrl(e.target.value)} aria-label="Job URL" />
                <textarea style={{ ...field, minHeight: 130 }} placeholder="Or paste the job description" value={text} onChange={e => setText(e.target.value)} aria-label="Job description" />
                <label style={muted}><input type="checkbox" checked={ai} onChange={e => setAi(e.target.checked)} /> Also use my AI provider to look for extra evidence (needs consent in AI provider settings; off keeps everything rule-based)</label>
                <div><button className="btn btn-primary" disabled={busy || (!text.trim() && !url.trim())} onClick={analyze}>{busy ? 'Analysing…' : 'Analyse'}</button></div>
                {err && <p role="alert" style={{ color: 'var(--color-danger, #b00020)' }}>{err}</p>}
            </section>

            {a && (<>
                <section className="card" style={{ padding: 14 }} aria-label="Fit">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>{a.job.title} · {a.job.company}</h2>
                    {a.fit.blocked && <p role="alert"><strong>Mandatory requirement not met:</strong> {a.fit.blockers.join('; ')}. The score below does not override this.</p>}
                    <p style={{ fontSize: '1.4rem', margin: '4px 0' }}>{a.fit.score == null ? 'No score' : `${a.fit.score}/100`} {a.fit.category && <span style={{ fontSize: '0.9rem' }}>· {CATEGORY[a.fit.category] ?? a.fit.category}</span>}</p>
                    {a.fit.score == null && <p style={muted}>The posting lists no readable skills, so HireMap will not invent a score.</p>}
                    <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}><tbody>{a.fit.components.map(c => (
                        <tr key={c.key}><td style={{ padding: '3px 8px 3px 0', whiteSpace: 'nowrap' }}>{c.label} ({c.weight})</td><td>{c.score == null ? 'unknown' : `${Math.round(c.score * 100)}%`}</td><td style={muted}>{c.detail}</td></tr>))}</tbody></table>
                    <p style={muted}>{a.fit.disclaimer}</p>
                    {!a.profileConfirmed && <p style={muted}>Your profile is not confirmed yet; confirm it in Profile &amp; Settings before preparing applications.</p>}
                    {!a.ai.used && a.ai.reason && <p style={muted}>AI step skipped: {a.ai.reason}</p>}
                </section>

                <section className="card" style={{ padding: 14, overflowX: 'auto' }} aria-label="Evidence map">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Evidence for each requirement</h2>
                    <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                        <thead><tr style={{ textAlign: 'left' }}><th>Requirement</th><th>Strongest evidence</th><th>Strength</th><th>Missing proof</th><th>Action</th></tr></thead>
                        <tbody>{a.evidence.map((r, i) => (
                            <tr key={i} style={{ verticalAlign: 'top', borderTop: '1px solid var(--color-border)' }}>
                                <td style={{ padding: '6px 8px 6px 0' }}>{r.requirement}</td>
                                <td style={{ padding: '6px 8px 6px 0' }}>{r.evidence[0] ? `${r.evidence[0].label}: ${r.evidence[0].text}` : 'None found'}</td>
                                <td>{r.strength.toLowerCase()}</td><td>{r.missingProof ?? ''}</td><td>{r.action}</td></tr>))}</tbody>
                    </table>
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="Application strategy">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Application strategy</h2>
                    <p style={muted}>Everything under "From your profile" exists today. "Suggested" items are improvements, not claims.</p>
                    <h3 style={{ fontSize: '0.9rem' }}>From your profile</h3>
                    <ul>{a.strategy.highlightProjects.map(p => <li key={p.name}>Highlight <strong>{p.name}</strong>: {p.why}</li>)}
                        {a.strategy.priorityAchievements.map(p => <li key={p.text}>Lead with: {p.text} ({p.why})</li>)}
                        {a.strategy.bulletsToTailor.map(b => <li key={b.bullet}>Tailor "{b.bullet}" ({b.reason})</li>)}</ul>
                    {a.strategy.missingSkills.length > 0 && <p>Missing: {a.strategy.missingSkills.map(m => `${m.skill}${m.required ? ' (required)' : ''}`).join(', ')}</p>}
                    {a.strategy.interviewTopics.length > 0 && <><h3 style={{ fontSize: '0.9rem' }}>Prepare for</h3><ul>{a.strategy.interviewTopics.map(t => <li key={t.topic}>{t.topic}: {t.reason}</li>)}</ul></>}
                    {a.strategy.portfolio.improvementNeeded && <><h3 style={{ fontSize: '0.9rem' }}>Suggested</h3><p>{a.strategy.portfolio.suggestion}</p></>}
                </section>

                <section className="card" style={{ padding: 14, display: 'grid', gap: 8 }} aria-label="Record an outcome">
                    <h2 style={{ fontSize: '1rem', margin: 0 }}>Tell HireMap what happened</h2>
                    <select style={field} value={outcome} onChange={e => setOutcome(e.target.value)} aria-label="Outcome">{OUTCOMES.map(o => <option key={o} value={o}>{o.toLowerCase()}</option>)}</select>
                    {outcome === 'REJECTED' && <input style={field} placeholder="Reason (optional)" value={reason} onChange={e => setReason(e.target.value)} />}
                    {outcome === 'INTERVIEW' && <textarea style={field} placeholder="Interview feedback (optional)" value={fb} onChange={e => setFb(e.target.value)} />}
                    <div><button className="btn" onClick={record}>Save outcome</button></div>
                    {outMsg && <p style={muted} role="status">{outMsg}</p>}
                </section>
            </>)}

            <section className="card" style={{ padding: 14, display: 'grid', gap: 8 }} aria-label="GitHub">
                <h2 style={{ fontSize: '1rem', margin: 0 }}>Add evidence from GitHub</h2>
                <p style={muted}>Reads public repositories, README and dependency files only. Added items are marked as GitHub-sourced and need your confirmation.</p>
                <input style={field} placeholder="GitHub username or profile link" value={gh} onChange={e => setGh(e.target.value)} aria-label="GitHub username" />
                <div><button className="btn" disabled={!gh.trim()} onClick={importGh}>Analyse repositories</button></div>
                {ghMsg && <p style={muted} role="status">{ghMsg}</p>}
            </section>

            <section className="card" style={{ padding: 14 }} aria-label="Outcome patterns">
                <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Outcome patterns</h2>
                {insights ? <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.78rem', margin: 0 }}>{JSON.stringify(insights, null, 2)}</pre> : <p style={muted}>No outcomes recorded yet.</p>}
            </section>

            <section className="card" style={{ padding: 14, display: 'grid', gap: 8 }} aria-label="Daily brief">
                <h2 style={{ fontSize: '1rem', margin: 0 }}>Daily career brief</h2>
                <p style={muted}>Sent each morning only if there is something worth acting on. Off by default; delivery needs the n8n daily brief workflow to be active.</p>
                <label><input type="checkbox" checked={brief.enabled} onChange={e => setBrief({ ...brief, enabled: e.target.checked })} /> Send me a daily brief</label>
                {brief.enabled && <select style={field} value={brief.channel} onChange={e => setBrief({ ...brief, channel: e.target.value as 'TELEGRAM' | 'EMAIL' })} aria-label="Channel"><option value="TELEGRAM">Telegram</option><option value="EMAIL">Email</option></select>}
                {brief.enabled && brief.channel === 'TELEGRAM' && <input style={field} placeholder="Telegram chat id (numbers)" value={brief.chat} onChange={e => setBrief({ ...brief, chat: e.target.value })} aria-label="Telegram chat id" />}
                <div><button className="btn" onClick={saveBrief}>Save</button></div>
                {briefMsg && <p style={muted} role="status">{briefMsg}</p>}
            </section>
        </div>
    );
}
