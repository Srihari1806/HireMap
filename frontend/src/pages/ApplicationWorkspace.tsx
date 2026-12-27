import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, X, Pencil, Download, ExternalLink, RefreshCw } from 'lucide-react';
import { aiAPI, applyAPI, jobsAPI, prepareAPI, type DraftView, type FillPlan, type ResumeChange, type ResumeVersionView, type ScreeningItem } from '../lib/api-client';
import { useToast } from '../lib/toast';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };
const pre: React.CSSProperties = { whiteSpace: 'pre-wrap', margin: 0, fontSize: '0.82rem', fontFamily: 'inherit' };
const STATUS_LABEL: Record<ResumeChange['status'], string> = { PENDING: 'Needs your decision', APPROVED: 'Approved', REJECTED: 'Rejected', EDITED: 'Edited by you' };

function ChangeCard({ c, onSet }: { c: ResumeChange; onSet: (s: ResumeChange['status'], text?: string) => Promise<void> }) {
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState(c.editedText ?? c.suggested);
    const canEdit = c.kind === 'REWRITE' || c.kind === 'SUMMARY';
    return (
        <div className="card" style={{ padding: 14, display: 'grid', gap: 8, borderLeft: `3px solid ${c.status === 'PENDING' ? 'var(--color-warning, #d97706)' : c.status === 'REJECTED' ? 'var(--color-text-muted)' : 'var(--color-success)'}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '0.85rem' }}>{c.section}</strong>
                <span style={muted}>{c.source === 'AI' ? 'AI-suggested, fact-checked' : 'Rule-based'} · {STATUS_LABEL[c.status]}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                <div><div style={muted}>Original</div><pre style={pre}>{c.original}</pre></div>
                <div>
                    <div style={muted}>Suggested</div>
                    {editing
                        ? <textarea className="input" aria-label="Edit suggested text" rows={4} value={text} onChange={e => setText(e.target.value)} style={{ width: '100%' }} />
                        : <pre style={pre}>{c.status === 'EDITED' ? c.editedText : c.suggested}</pre>}
                </div>
            </div>
            <div style={muted}>Why: {c.reason}</div>
            {c.evidence.length > 0 && <div style={muted}>Evidence from your profile: {c.evidence.join(' · ')}</div>}
            {c.warnings.map(w => <div key={w} role="alert" style={{ color: 'var(--color-danger)', fontSize: '0.78rem' }}>{w}</div>)}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {editing ? (<>
                    <button className="btn-primary" onClick={async () => { await onSet('EDITED', text); setEditing(false); }}>Save my edit</button>
                    <button className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
                </>) : (<>
                    <button className="btn-secondary" aria-pressed={c.status === 'APPROVED'} onClick={() => onSet('APPROVED')}><Check size={14} /> Approve</button>
                    <button className="btn-secondary" aria-pressed={c.status === 'REJECTED'} onClick={() => onSet('REJECTED')}><X size={14} /> Reject</button>
                    {canEdit && <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil size={14} /> Edit</button>}
                </>)}
            </div>
        </div>
    );
}

export default function ApplicationWorkspace() {
    const [sp] = useSearchParams();
    const jobId = sp.get('job') ?? '';
    const { toast } = useToast();
    const [job, setJob] = useState<{ title: string; company: string; applyUrl?: string | null; sourceUrl?: string | null } | null>(null);
    const [version, setVersion] = useState<ResumeVersionView | null>(null);
    const [draft, setDraft] = useState<DraftView | null>(null);
    const [ai, setAi] = useState<{ ready: boolean; why: string }>({ ready: false, why: 'Checking AI settings…' });
    const [useAi, setUseAi] = useState(false);
    const [questions, setQuestions] = useState('');
    const [wantCover, setWantCover] = useState(false);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [cover, setCover] = useState('');
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [fill, setFill] = useState<FillPlan | null>(null);
    const [fillNote, setFillNote] = useState('');

    const load = useCallback(async () => {
        if (!jobId) return;
        setError('');
        try {
            const [j, vs, ds, cfg] = await Promise.all([jobsAPI.get(jobId), prepareAPI.versions(jobId), prepareAPI.drafts(jobId), aiAPI.getConfig()]);
            setJob(j as never);
            if (vs[0]) setVersion(await prepareAPI.version(vs[0].id));
            const d = ds[0] ?? null;
            setDraft(d); setCover(d?.coverLetter ?? '');
            const c = cfg.config;
            setAi(!c?.hasKey ? { ready: false, why: 'Add a provider and API key in AI settings' } : !c.consent ? { ready: false, why: 'Allow sending your resume to your provider in AI settings' } : c.killSwitch ? { ready: false, why: 'Emergency stop is on' } : { ready: true, why: '' });
        } catch (e) { setError(e instanceof Error ? e.message : 'Failed to load'); }
    }, [jobId]);
    useEffect(() => { void load(); }, [load]);

    const run = async (name: string, fn: () => Promise<void>) => {
        setBusy(name);
        try { await fn(); } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); }
        setBusy('');
    };

    if (!jobId) return <div className="card" style={{ padding: 24 }}>Choose a job in <Link to="/jobs">Opportunity Radar</Link> and press “Prepare application”.</div>;
    const locked = draft?.status === 'APPROVED';
    const pending = version?.changes.filter(c => c.status === 'PENDING').length ?? 0;
    const open = draft?.screening.filter(s => s.needsUserInput || !s.answer?.trim()).length ?? 0;
    const canApprove = !!draft && !locked && !!draft.resumeVersionId && !open && !pending;

    const create = () => run('version', async () => {
        const v = await prepareAPI.createVersion(jobId, useAi && ai.ready);
        setVersion(v);
        if (v.aiNote) toast(`AI step skipped: ${v.aiNote}`, 'info');
        else if (v.rejectedRewrites?.length) toast(`${v.rejectedRewrites.length} AI rewrite(s) were discarded because they added facts not in your profile`, 'info');
    });
    const decide = (c: ResumeChange, s: ResumeChange['status'], text?: string) => run('change', async () => { setVersion(await prepareAPI.setChange(version!.id, c.id, s, text)); });
    const saveDraft = () => run('draft', async () => {
        const qs = questions.split('\n').map(q => q.trim()).filter(Boolean);
        const r = await prepareAPI.createDraft({ jobId, resumeVersionId: version?.id, useAi: useAi && ai.ready, coverLetter: wantCover && ai.ready && useAi, questions: qs });
        setDraft(r.draft); setCover(r.draft.coverLetter ?? ''); setAnswers({});
        r.warnings.forEach(w => toast(w, 'info'));
    });
    const saveEdits = () => run('draft', async () => {
        if (!draft) return;
        const list = Object.entries(answers).map(([i, answer]) => ({ index: Number(i), answer }));
        setDraft(await prepareAPI.patchDraft(draft.id, { coverLetter: cover || null, answers: list, resumeVersionId: version?.id ?? draft.resumeVersionId }));
        setAnswers({});
    });
    const approve = () => run('approve', async () => {
        if (!draft) return;
        if (Object.keys(answers).length || cover !== (draft.coverLetter ?? '')) await saveEdits();
        const r = await prepareAPI.approve(draft.id);
        setDraft(r.draft);
        toast('Package approved. Nothing has been submitted — apply on the original posting.', 'success');
    });

    return (
        <div style={{ display: 'grid', gap: 18, maxWidth: 980 }}>
            <div>
                <h1 style={{ margin: 0 }}>Application workspace</h1>
                <div style={muted}>{job ? `${job.title} · ${job.company}` : 'Loading…'} {job && (job.applyUrl ?? job.sourceUrl) && <a href={(job.applyUrl ?? job.sourceUrl)!} target="_blank" rel="noopener noreferrer"> <ExternalLink size={12} /> original posting</a>}</div>
            </div>
            {error && <div role="alert" className="card" style={{ padding: 14, color: 'var(--color-danger)' }}>{error} <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>}

            <div className="card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
                    <input type="checkbox" checked={useAi && ai.ready} disabled={!ai.ready} onChange={e => setUseAi(e.target.checked)} />
                    Use my AI provider for rewrites, cover letter and answers
                </label>
                {!ai.ready && <div style={muted}>{ai.why}. <Link to="/settings/ai">AI settings</Link>. Reordering and screening answers from your profile work without AI.</div>}
            </div>

            <section aria-labelledby="ws-resume" style={{ display: 'grid', gap: 10 }}>
                <h2 id="ws-resume" style={{ margin: 0, fontSize: '1.05rem' }}>1 · Resume for this job</h2>
                {!version ? (
                    <div className="card" style={{ padding: 16 }}>
                        <p style={{ marginTop: 0, fontSize: '0.85rem' }}>HireMap builds a version from your confirmed profile only, then proposes changes. Nothing is applied until you approve it.</p>
                        <button className="btn-primary" disabled={!!busy} onClick={create}>{busy === 'version' ? 'Preparing…' : 'Create tailored version'}</button>
                    </div>
                ) : (<>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={muted}>{version.changes.length} proposed change(s) · {pending} undecided{version.usedAi ? ` · AI: ${version.model}` : ''}</span>
                        {pending > 0 && <button className="btn-secondary" onClick={() => run('change', async () => setVersion(await prepareAPI.setAllPending(version.id, 'APPROVED')))}>Approve all undecided</button>}
                        <button className="btn-secondary" onClick={() => run('pdf', () => prepareAPI.downloadPdf(version.id))}><Download size={14} /> Download PDF (approved changes only)</button>
                    </div>
                    {version.changes.length === 0 && <div style={muted}>No changes proposed: your resume already lists what this posting asks for first.</div>}
                    {version.changes.map(c => <ChangeCard key={c.id} c={c} onSet={(s, t) => decide(c, s, t)} />)}
                </>)}
            </section>

            <section aria-labelledby="ws-pack" style={{ display: 'grid', gap: 10 }}>
                <h2 id="ws-pack" style={{ margin: 0, fontSize: '1.05rem' }}>2 · Cover letter and screening answers</h2>
                {!locked && (
                    <div className="card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                        <label style={{ fontSize: '0.8rem' }} htmlFor="ws-q">Screening questions from the application form (one per line)</label>
                        <textarea id="ws-q" className="input" rows={4} value={questions} onChange={e => setQuestions(e.target.value)} placeholder="What is your graduation year?" />
                        <label style={{ display: 'flex', gap: 8, fontSize: '0.85rem' }}><input type="checkbox" checked={wantCover} disabled={!ai.ready || !useAi} onChange={e => setWantCover(e.target.checked)} /> Draft a cover letter (needs AI)</label>
                        <div><button className="btn-primary" disabled={!!busy || !version} onClick={saveDraft}>{busy === 'draft' ? 'Working…' : draft ? 'Regenerate package' : 'Prepare package'}</button> {!version && <span style={muted}>Create the resume version first.</span>}</div>
                    </div>
                )}
                {draft && (<>
                    {draft.screening.map((s: ScreeningItem, i) => (
                        <div key={i} className="card" style={{ padding: 14, display: 'grid', gap: 6 }}>
                            <strong style={{ fontSize: '0.85rem' }}>{s.question}</strong>
                            <textarea className="input" aria-label={`Answer to: ${s.question}`} rows={2} disabled={locked} value={answers[i] ?? s.answer ?? ''} onChange={e => setAnswers(a => ({ ...a, [i]: e.target.value }))} />
                            <div style={muted}>{s.source === 'PROFILE' ? 'From your profile' : s.source === 'AI' ? 'AI draft, fact-checked against your profile' : s.source === 'USER' ? 'Written by you' : 'Needs your answer'}{s.evidence.length ? ` · ${s.evidence.join(' · ')}` : ''}</div>
                            {s.warnings.map(w => <div key={w} role="alert" style={{ color: 'var(--color-danger)', fontSize: '0.78rem' }}>{w}</div>)}
                        </div>
                    ))}
                    {(draft.coverLetter || cover) && <div className="card" style={{ padding: 14 }}><strong style={{ fontSize: '0.85rem' }}>Cover letter</strong><textarea className="input" aria-label="Cover letter" rows={9} disabled={locked} value={cover} onChange={e => setCover(e.target.value)} style={{ width: '100%', marginTop: 6 }} /></div>}
                </>)}
            </section>

            <section aria-labelledby="ws-approve" className="card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                <h2 id="ws-approve" style={{ margin: 0, fontSize: '1.05rem' }}>3 · Approve</h2>
                {locked ? (
                    <div role="status">Package approved{draft?.approvedAt ? ` on ${new Date(draft.approvedAt).toLocaleDateString()}` : ''}. Status: <strong>Ready to apply</strong>. HireMap has not submitted anything — use the original posting. Track it in your applications.</div>
                ) : (<>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.82rem' }}>
                        <li>{version ? (pending ? `${pending} resume change(s) undecided` : 'All resume changes decided') : 'No resume version yet'}</li>
                        <li>{draft ? (open ? `${open} screening question(s) need your answer` : 'All screening questions answered') : 'No package prepared yet'}</li>
                    </ul>
                    <div><button className="btn-primary" disabled={!canApprove || !!busy} onClick={approve}>Approve package</button></div>
                    <div style={muted}>Approving records your decision only. You submit the application yourself.</div>
                </>)}
            </section>

            {draft && (
                <section aria-labelledby="ws-fill" className="card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                    <h2 id="ws-fill" style={{ margin: 0, fontSize: '1.05rem' }}>4 · Form-filling preview (controlled test form)</h2>
                    <div style={muted}>Shows what HireMap would put in each field of its own test application form, and what it cannot fill. It never submits to a real employer, and it never touches CAPTCHAs or passwords.</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button className="btn-secondary" disabled={!!busy} onClick={() => run('plan', async () => { setFill((await applyAPI.plan(draft.id)).plan); setFillNote(''); })}>Preview field mapping</button>
                        <button className="btn-secondary" disabled={!!busy || !locked} title={locked ? '' : 'Approve the package first'} onClick={() => run('fill', async () => { const r = await applyAPI.run(draft.id, false); setFill(r.plan); setFillNote(`Filled ${r.result.filled.length} field(s) in a headless browser${r.result.failed.length ? `, ${r.result.failed.length} failed` : ''}. Not submitted. ${r.note}`); })}>Fill the test form in a browser</button>
                    </div>
                    {fillNote && <div role="status" style={{ fontSize: '0.82rem' }}>{fillNote}</div>}
                    {fill && (
                        <div style={{ display: 'grid', gap: 6, fontSize: '0.8rem' }}>
                            {fill.handoff.map(h => <div key={h} role="alert" style={{ color: 'var(--color-danger)' }}>Needs you: {h}</div>)}
                            {fill.actions.map(a => <div key={a.fieldId}><b>{a.label}</b> ← {a.action === 'upload' ? a.value : `“${a.value.length > 90 ? a.value.slice(0, 90) + '…' : a.value}”`} <span style={muted}>({a.evidence})</span></div>)}
                            {fill.missing.map(m => <div key={m.fieldId} style={{ color: m.required ? 'var(--color-danger)' : undefined }}><b>{m.label}</b>{m.required ? ' (required)' : ''}: not filled — {m.reason}</div>)}
                            {fill.uncertain.map(m => <div key={m.fieldId} style={muted}><b>{m.label}</b>: left blank — {m.reason}</div>)}
                            <div style={muted}>{fill.canReviewAndSubmit ? 'Every required field is covered. You would still review and press submit yourself.' : 'Not ready: required fields or a human step remain.'}</div>
                        </div>
                    )}
                </section>
            )}
        </div>
    );
}
