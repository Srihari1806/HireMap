import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Trash2, Upload, FileText } from 'lucide-react';
import { candidateAPI, resumeAPI, type CandidateData, type CandidateResponse, type FactSource, type ResumeInfo } from '../lib/api-client';
import { getProfile } from '../lib/profileStore';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';

const SRC: Record<FactSource, { label: string; color: string }> = {
    CONFIRMED: { label: 'Confirmed by you', color: '#34d399' },
    RESUME: { label: 'From resume, unconfirmed', color: '#fbbf24' },
    GITHUB: { label: 'From GitHub, unconfirmed', color: '#60a5fa' },
    INFERRED: { label: 'AI-inferred, not used', color: '#9ca3af' },
};
const Badge = ({ s }: { s: FactSource }) => <span title={SRC[s].label} style={{ fontSize: '0.62rem', padding: '1px 7px', borderRadius: 4, border: `1px solid ${SRC[s].color}`, color: SRC[s].color, whiteSpace: 'nowrap' }}>{SRC[s].label}</span>;
const input: React.CSSProperties = { padding: '7px 9px', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 8, color: 'inherit', font: 'inherit', fontSize: '0.82rem', boxSizing: 'border-box', width: '100%' };
const lab: React.CSSProperties = { fontSize: '0.7rem', color: 'var(--color-text-muted)', display: 'block' };
const list = (v: string) => v.split(',').map(x => x.trim()).filter(Boolean);
const Sec = ({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) => (
    <section className="card" style={{ padding: 18, marginBottom: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: note ? 2 : 10 }}>{title}</div>
        {note && <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginBottom: 10 }}>{note}</div>}
        {children}
    </section>
);

export default function CandidateProfile() {
    const { user } = useAuth();
    const { toast } = useToast();
    const fileRef = useRef<HTMLInputElement>(null);
    const [data, setData] = useState<CandidateResponse | null>(null);
    const [p, setP] = useState<CandidateData | null>(null);
    const [resumes, setResumes] = useState<ResumeInfo[]>([]);
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [busy, setBusy] = useState('');
    const [dirty, setDirty] = useState(false);
    const [skillInput, setSkillInput] = useState('');
    const [transfer, setTransfer] = useState<{ track: string; evidence: { item: string; skills: string[] }[] }[]>([]);

    const load = useCallback(() => {
        setState('loading');
        Promise.all([candidateAPI.get(), resumeAPI.list(), candidateAPI.transferable().catch(() => [])])
            .then(([c, r, t]) => { setData(c); setP(c.profile); setResumes(r); setTransfer(t); setDirty(false); setState('ready'); })
            .catch(() => setState('error'));
    }, []);
    useEffect(load, [load]);

    const edit = (fn: (d: CandidateData) => void) => { setP(cur => { if (!cur) return cur; const n = structuredClone(cur); fn(n); return n; }); setDirty(true); };
    const run = async (name: string, fn: () => Promise<unknown>, ok: string) => {
        setBusy(name);
        try { await fn(); toast(ok, 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); } finally { setBusy(''); }
    };
    const fromResume = (id: string) => run('draft', () => candidateAPI.fromResume(id), 'Draft built from your resume. Review it below.');
    const upload = async (f: File) => run('upload', async () => { const r = await resumeAPI.upload(f); await candidateAPI.fromResume(r.resume.id); }, 'Resume uploaded and draft built.');
    const importLegacy = () => run('legacy', async () => { const l = await getProfile(user!.id); await candidateAPI.importLegacy({ ...l, projects: l.projects.map(x => ({ name: x.name, desc: x.desc, skills: x.skills, link: x.link })) }); }, 'Imported from your earlier profile.');

    if (state === 'loading') return <div className="card" style={{ padding: 24 }}>Loading your profile…</div>;
    if (state === 'error' || !p || !data) return <div className="card" role="alert" style={{ padding: 24 }}>Couldn't load your profile. <button className="btn-secondary" onClick={load}>Retry</button></div>;

    const pr = p.preferences;
    const setPref = <K extends keyof CandidateData['preferences']>(k: K, v: CandidateData['preferences'][K]) => edit(d => { d.preferences[k] = v; });
    const toggle = <T extends string>(arr: T[], v: T) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];

    return (
        <div style={{ maxWidth: 860 }}>
            <h1 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0 }}>Candidate profile</h1>
            <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: '4px 0 14px' }}>
                Matching and applications use only what is here. Every fact shows where it came from; nothing is added from job descriptions. Resume parsing runs on our server and does not use an AI provider.
            </p>

            <div className="card" style={{ padding: 16, marginBottom: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input ref={fileRef} type="file" accept=".pdf,.docx" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
                <button className="btn-primary" disabled={!!busy} onClick={() => fileRef.current?.click()}><Upload size={14} /> {busy === 'upload' ? 'Uploading…' : 'Upload resume (PDF/DOCX)'}</button>
                {resumes.length > 0 && (
                    <select aria-label="Build from an existing resume" defaultValue="" disabled={!!busy} onChange={e => e.target.value && void fromResume(e.target.value)} style={{ ...input, width: 'auto' }}>
                        <option value="">Re-parse an uploaded resume…</option>
                        {resumes.map(r => <option key={r.id} value={r.id}>{r.fileName}</option>)}
                    </select>
                )}
                <button className="btn-secondary" disabled={!!busy} onClick={importLegacy}><FileText size={14} /> Import from earlier profile</button>
                <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: data.confirmedAt ? '#34d399' : '#fbbf24' }}>
                    {data.confirmedAt ? `Confirmed ${new Date(data.confirmedAt).toLocaleDateString()}` : data.exists ? 'Draft: not confirmed' : 'No profile yet'}
                </span>
            </div>

            {data.missing.length > 0 && <div className="card" style={{ padding: 12, marginBottom: 14, fontSize: '0.8rem' }}>Still missing (matching marks these as uncertain): <strong>{data.missing.join(', ')}</strong></div>}

            <Sec title="Education" note="Graduation year and degree decide mandatory eligibility, so check them carefully.">
                {p.education.length === 0 && <button className="btn-secondary" onClick={() => edit(d => { d.education.push({ institution: null, degree: null, field: null, graduationYear: null, cgpa: null, source: 'CONFIRMED', evidence: null }); })}>Add education</button>}
                {p.education.map((e, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, marginBottom: 8 }}>
                        <label style={lab}>Institution<input style={input} value={e.institution ?? ''} onChange={ev => edit(d => { d.education[i]!.institution = ev.target.value || null; d.education[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>Degree (e.g. B.Tech)<input style={input} value={e.degree ?? ''} onChange={ev => edit(d => { d.education[i]!.degree = ev.target.value || null; d.education[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>Field<input style={input} value={e.field ?? ''} onChange={ev => edit(d => { d.education[i]!.field = ev.target.value || null; d.education[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>Graduation year<input style={input} type="number" value={e.graduationYear ?? ''} onChange={ev => edit(d => { d.education[i]!.graduationYear = ev.target.value ? Number(ev.target.value) : null; d.education[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>CGPA (/10)<input style={input} type="number" step="0.01" value={e.cgpa ?? ''} onChange={ev => edit(d => { d.education[i]!.cgpa = ev.target.value ? Number(ev.target.value) : null; d.education[i]!.source = 'CONFIRMED'; })} /></label>
                        <div style={{ alignSelf: 'end', display: 'flex', gap: 8, alignItems: 'center' }}><Badge s={e.source} /><button aria-label="Remove education" className="btn-secondary" onClick={() => edit(d => { d.education.splice(i, 1); })}><Trash2 size={13} /></button></div>
                        {e.evidence && <div style={{ gridColumn: '1/-1', fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>Resume text: {e.evidence}</div>}
                    </div>
                ))}
            </Sec>

            <Sec title="Experience and internships" note="Experience years come from dated entries here. Internships are excluded from the years count for full-time roles.">
                {p.experience.length === 0 && <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>None found. Add one if you have any; leaving it empty means "none" is not assumed.</div>}
                {p.experience.map((x, i) => (
                    <div key={i} style={{ borderTop: i ? '1px solid var(--color-border)' : 'none', paddingTop: i ? 10 : 0, marginTop: i ? 10 : 0 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 1fr 1fr', gap: 8 }}>
                            <label style={lab}>Title<input style={input} value={x.title} onChange={ev => edit(d => { d.experience[i]!.title = ev.target.value; d.experience[i]!.source = 'CONFIRMED'; })} /></label>
                            <label style={lab}>Company<input style={input} value={x.company ?? ''} onChange={ev => edit(d => { d.experience[i]!.company = ev.target.value || null; d.experience[i]!.source = 'CONFIRMED'; })} /></label>
                            <label style={lab}>Type<select style={input} value={x.kind} onChange={ev => edit(d => { d.experience[i]!.kind = ev.target.value as never; d.experience[i]!.source = 'CONFIRMED'; })}><option value="JOB">Job</option><option value="INTERNSHIP">Internship</option><option value="OTHER">Other</option></select></label>
                            <label style={lab}>Months<input style={input} type="number" min={0} value={x.months ?? ''} onChange={ev => edit(d => { d.experience[i]!.months = ev.target.value ? Number(ev.target.value) : null; d.experience[i]!.source = 'CONFIRMED'; })} /></label>
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', margin: '6px 0' }}>{[x.start, x.end].filter(Boolean).join(' – ')}{x.bullets.length ? ` · ${x.bullets.length} bullet points` : ''}</div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Badge s={x.source} /><button aria-label="Remove experience" className="btn-secondary" onClick={() => edit(d => { d.experience.splice(i, 1); })}><Trash2 size={13} /></button></div>
                    </div>
                ))}
            </Sec>

            <Sec title="Projects">
                {p.projects.length === 0 && <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>No projects found.</div>}
                {p.projects.map((x, i) => (
                    <div key={i} style={{ borderTop: i ? '1px solid var(--color-border)' : 'none', paddingTop: i ? 10 : 0, marginTop: i ? 10 : 0 }}>
                        <label style={lab}>Name<input style={input} value={x.name} onChange={ev => edit(d => { d.projects[i]!.name = ev.target.value; d.projects[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>Description<textarea rows={2} style={input} value={x.description} onChange={ev => edit(d => { d.projects[i]!.description = ev.target.value; d.projects[i]!.source = 'CONFIRMED'; })} /></label>
                        <label style={lab}>Skills used (comma separated)<input style={input} value={x.skills.join(', ')} onChange={ev => edit(d => { d.projects[i]!.skills = list(ev.target.value); d.projects[i]!.source = 'CONFIRMED'; })} /></label>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}><Badge s={x.source} /><button aria-label="Remove project" className="btn-secondary" onClick={() => edit(d => { d.projects.splice(i, 1); })}><Trash2 size={13} /></button></div>
                    </div>
                ))}
            </Sec>

            <Sec title="Skills" note="Hover a skill to see the resume line that supports it. Remove anything you can't back up.">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    {p.skills.map((s, i) => (
                        <span key={i} title={s.evidence ?? SRC[s.source].label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', padding: '3px 4px 3px 10px', borderRadius: 6, border: `1px solid ${SRC[s.source].color}`, fontSize: '0.78rem' }}>
                            {s.name}
                            {s.source !== 'CONFIRMED' && <button aria-label={`Confirm ${s.name}`} onClick={() => edit(d => { d.skills[i]!.source = 'CONFIRMED'; })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#34d399', padding: 0 }}><Check size={13} /></button>}
                            <button aria-label={`Remove ${s.name}`} onClick={() => edit(d => { d.skills.splice(i, 1); })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '0 4px' }}>×</button>
                        </span>
                    ))}
                </div>
                <form onSubmit={ev => { ev.preventDefault(); const v = skillInput.trim(); if (v) { edit(d => { if (!d.skills.some(s => s.name.toLowerCase() === v.toLowerCase())) d.skills.push({ name: v, source: 'CONFIRMED', evidence: null }); }); setSkillInput(''); } }} style={{ display: 'flex', gap: 8 }}>
                    <input aria-label="Add a skill" style={input} placeholder="Add a skill you can demonstrate" value={skillInput} onChange={e => setSkillInput(e.target.value)} />
                    <button className="btn-secondary" type="submit">Add</button>
                </form>
            </Sec>

            <Sec title="Preferences and restrictions" note="Used to rank jobs and to apply your own restrictions. Leave blank if undecided; blank is treated as unknown.">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10 }}>
                    <label style={lab}>Target roles<input style={input} value={pr.targetRoles.join(', ')} onChange={e => setPref('targetRoles', list(e.target.value))} placeholder="Data Analyst, Product Analyst" /></label>
                    <label style={lab}>Preferred locations<input style={input} value={pr.locations.join(', ')} onChange={e => setPref('locations', list(e.target.value))} placeholder="Bengaluru, Remote" /></label>
                    <label style={lab}>Willing to relocate?<select style={input} value={pr.willingToRelocate == null ? '' : String(pr.willingToRelocate)} onChange={e => setPref('willingToRelocate', e.target.value === '' ? null : e.target.value === 'true')}><option value="">Not set</option><option value="true">Yes</option><option value="false">No (only my preferred locations)</option></select></label>
                    <label style={lab}>Authorized to work in<input style={input} value={pr.workAuthorization.join(', ')} onChange={e => setPref('workAuthorization', list(e.target.value))} placeholder="India" /></label>
                    <label style={lab}>Need visa sponsorship?<select style={input} value={pr.needsSponsorship == null ? '' : String(pr.needsSponsorship)} onChange={e => setPref('needsSponsorship', e.target.value === '' ? null : e.target.value === 'true')}><option value="">Not set</option><option value="false">No</option><option value="true">Yes</option></select></label>
                    <label style={lab}>Learning hours per week<input style={input} type="number" min={0} max={80} value={pr.weeklyLearningHours ?? ''} onChange={e => setPref('weeklyLearningHours', e.target.value ? Number(e.target.value) : null)} /></label>
                    <label style={lab}>Companies to exclude<input style={input} value={pr.excludedCompanies.join(', ')} onChange={e => setPref('excludedCompanies', list(e.target.value))} /></label>
                </div>
                <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 12, fontSize: '0.8rem' }}>
                    <span>Employment: {(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT'] as const).map(t => <label key={t} style={{ marginLeft: 8 }}><input type="checkbox" checked={pr.employmentTypes.includes(t)} onChange={() => setPref('employmentTypes', toggle(pr.employmentTypes, t))} /> {t.replace('_', ' ').toLowerCase()}</label>)}</span>
                    <span>Arrangement: {(['REMOTE', 'HYBRID', 'ONSITE'] as const).map(t => <label key={t} style={{ marginLeft: 8 }}><input type="checkbox" checked={pr.workModes.includes(t)} onChange={() => setPref('workModes', toggle(pr.workModes, t))} /> {t.toLowerCase()}</label>)}</span>
                </div>
            </Sec>

            {transfer.length > 0 && (
                <Sec title="Where your existing work transfers" note="Projects and experience whose evidenced skills overlap each career track. This is overlap, not a claim you hold the role's full skill set.">
                    {transfer.map(t => <div key={t.track} style={{ marginBottom: 8, fontSize: '0.8rem' }}><strong>{t.track}</strong>: {t.evidence.map(e => `${e.item} (${e.skills.join(', ')})`).join('; ')}</div>)}
                </Sec>
            )}

            <div style={{ position: 'sticky', bottom: 0, padding: '12px 0', display: 'flex', gap: 10, background: 'var(--color-bg, transparent)' }}>
                <button className="btn-secondary" disabled={!dirty || !!busy} onClick={() => run('save', () => candidateAPI.save(p), 'Draft saved.')}>Save draft</button>
                <button className="btn-primary" disabled={!!busy} onClick={() => run('confirm', () => candidateAPI.save(p, true), 'Profile confirmed. Resume-derived facts are now marked as yours.')}>Confirm profile as accurate</button>
            </div>
        </div>
    );
}
