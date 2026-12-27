import { useCallback, useEffect, useMemo, useState } from 'react';
import { analyticsAPI } from '../lib/insights-api';
import { ExternalLink, Bookmark, RefreshCw, Search, X, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { radarAPI, jobsAPI, candidateAPI, type RadarFacets, type RadarJob, type MatchDetail, type MatchRow, type EligibilityStatus } from '../lib/api-client';
import { useToast } from '../lib/toast';

type Filters = Record<string, string>;
const EMPTY: Filters = {};
const ELIG: Record<EligibilityStatus, { text: string; color: string }> = {
    ELIGIBLE: { text: 'Eligible', color: '#34d399' }, POTENTIALLY_ELIGIBLE: { text: 'Potentially eligible', color: '#fbbf24' },
    INELIGIBLE: { text: 'Not eligible', color: '#f87171' }, INSUFFICIENT_INFORMATION: { text: 'Need more profile info', color: '#9ca3af' },
};
const label = (v: string) => v.replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase());

function ago(iso: string | null): string {
    if (!iso) return 'never';
    const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
    return h < 1 ? 'under an hour ago' : h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export default function Radar() {
    const { toast } = useToast();
    const [filters, setFilters] = useState<Filters>(EMPTY);
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [jobs, setJobs] = useState<RadarJob[]>([]);
    const [total, setTotal] = useState(0);
    const [pages, setPages] = useState(1);
    const [facets, setFacets] = useState<RadarFacets | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [error, setError] = useState('');
    const [selected, setSelected] = useState<RadarJob | null>(null);
    const [showImport, setShowImport] = useState(false);
    const [params, setParams] = useSearchParams();
    const [mine, setMine] = useState(false);
    const [ranked, setRanked] = useState<MatchRow[]>([]);
    const [rankedNote, setRankedNote] = useState('');
    const [searches, setSearches] = useState<{ id: string; name: string; filters: Record<string, string> }[]>([]);
    const [watch, setWatch] = useState<Set<string>>(new Set());

    const query = useMemo(() => ({ ...filters, search: search || undefined, page, limit: 20 }), [filters, search, page]);

    const load = useCallback(() => {
        setState('loading');
        radarAPI.list(query)
            .then(r => { setJobs(r.jobs); setTotal(r.pagination.total); setPages(r.pagination.totalPages); setState('ready'); })
            .catch(e => { setError(e instanceof Error ? e.message : 'Request failed'); setState('error'); });
    }, [query]);

    useEffect(() => {
        if (mine) return;
        const t = setTimeout(load, search ? 300 : 0); // debounce typing only
        return () => clearTimeout(t);
    }, [load, search, mine]);
    useEffect(() => { radarAPI.facets().then(setFacets).catch(() => setFacets(null)); }, []);
    useEffect(() => { radarAPI.searches().then(setSearches).catch(() => undefined); radarAPI.watchlist().then(w => setWatch(new Set(w))).catch(() => undefined); }, []);
    // Deep link: /jobs?job=<id> opens that listing
    useEffect(() => {
        const id = params.get('job');
        if (id && selected?.id !== id) jobsAPI.get(id).then(j => setSelected(j as unknown as RadarJob)).catch(() => undefined);
    }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!mine) return;
        setState('loading');
        candidateAPI.matches({ roleFamily: filters['roleFamily'], employmentType: filters['employmentType'], company: filters['company'], limit: 50 })
            .then(r => { setRanked(r.matches); setRankedNote(`Ranked from the newest ${r.evaluated} of ${r.totalMatchingFilters} matching listings. ${r.label}`); setState('ready'); })
            .catch(e => { setError(e instanceof Error ? e.message : 'Request failed'); setState('error'); });
    }, [mine, filters]);
    const open = (j: RadarJob) => { setSelected(j); setParams(p => { p.set('job', j.id); return p; }, { replace: true }); };
    const close = () => { setSelected(null); setParams(p => { p.delete('job'); return p; }, { replace: true }); };
    const toggleWatch = async (companyId: string) => {
        try { if (watch.has(companyId)) { await radarAPI.unwatch(companyId); watch.delete(companyId); } else { await radarAPI.watch(companyId); watch.add(companyId); } setWatch(new Set(watch)); }
        catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); }
    };
    const saveSearch = async () => {
        const name = window.prompt('Name this search'); if (!name?.trim()) return;
        try { await radarAPI.saveSearch(name.trim(), { ...filters, ...(search ? { search } : {}) }); setSearches(await radarAPI.searches()); toast('Search saved', 'success'); }
        catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); }
    };


    const set = (k: string, v: string) => { setPage(1); setFilters(f => { const n = { ...f }; if (v) n[k] = v; else delete n[k]; return n; }); };
    const select = (k: string, title: string, opts: { value: string; count: number }[] | undefined) => (
        <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>{title}
            <select value={filters[k] ?? ''} onChange={e => set(k, e.target.value)} style={fieldStyle}>
                <option value="">Any</option>
                {opts?.filter(o => o.value !== 'Unknown').map(o => <option key={o.value} value={o.value}>{label(o.value)} ({o.count})</option>)}
            </select>
        </label>
    );

    const save = async (j: RadarJob) => {
        try { await jobsAPI.save(j.id); toast('Saved to your applications', 'success'); }
        catch (e) { toast(e instanceof Error ? e.message : 'Could not save', 'error'); }
    };

    return (
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
            <aside className="card" style={{ width: 230, flexShrink: 0, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, position: 'sticky', top: 16 }}>
                <div style={{ fontWeight: 700 }}>Filters</div>
                {select('roleFamily', 'Role family', facets?.roleFamily)}
                {select('employmentType', 'Employment type', facets?.employmentType)}
                {select('workMode', 'Work arrangement', facets?.workMode)}
                <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Company
                    <input value={filters['company'] ?? ''} onChange={e => set('company', e.target.value)} placeholder="Exact name" style={fieldStyle} />
                </label>
                <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Skills (comma separated)
                    <input value={filters['skills'] ?? ''} onChange={e => set('skills', e.target.value)} placeholder="Python, SQL" style={fieldStyle} />
                </label>
                <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Graduation year
                    <input type="number" value={filters['gradYear'] ?? ''} onChange={e => set('gradYear', e.target.value)} placeholder="2026" style={fieldStyle} />
                </label>
                <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Max years of experience asked
                    <input type="number" min={0} value={filters['maxExperience'] ?? ''} onChange={e => set('maxExperience', e.target.value)} placeholder="0 = freshers" style={fieldStyle} />
                </label>
                <label style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Verified within
                    <select value={filters['freshnessDays'] ?? ''} onChange={e => set('freshnessDays', e.target.value)} style={fieldStyle}>
                        <option value="">Any time</option><option value="1">24 hours</option><option value="3">3 days</option><option value="7">7 days</option>
                    </select>
                </label>
                {Object.keys(filters).length > 0 && <button className="btn-secondary" onClick={() => { setFilters(EMPTY); setPage(1); }}>Clear filters</button>}
                <p style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', margin: 0 }}>
                    Listings that don't state a graduation year or experience level are kept when you filter by them. Check the original posting for the rule.
                </p>
            </aside>

            <section style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                    <div>
                        <h1 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0 }}>Opportunity Radar</h1>
                        <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', margin: '4px 0 0' }}>
                            {facets ? `${facets.total.toLocaleString()} active listings from registered company career boards · last refresh ${ago(facets.lastIngestionAt)}. Not the whole market.` : 'Collected from registered company career boards.'}
                        </p>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                        <div style={{ position: 'relative' }}>
                            <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--color-text-muted)' }} />
                            <input aria-label="Search jobs" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Title or company" style={{ ...fieldStyle, margin: 0, paddingLeft: 30, width: 220 }} />
                        </div>
                        <button className={mine ? 'btn-primary' : 'btn-secondary'} onClick={() => setMine(m => !m)} aria-pressed={mine}>Ranked for me</button>
                        <button className="btn-secondary" onClick={saveSearch}>Save search</button>
                        <button className="btn-secondary" onClick={() => setShowImport(true)}><Plus size={14} /> Add a job</button>
                    </div>
                </div>

                {searches.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10, fontSize: '0.75rem' }}>
                        <span style={{ color: 'var(--color-text-muted)' }}>Saved:</span>
                        {searches.map(sv => (
                            <span key={sv.id} style={{ ...chip, display: 'inline-flex', gap: 6 }}>
                                <button style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => { const { search: q, ...f } = sv.filters; setFilters(f); setSearch(q ?? ''); setPage(1); setMine(false); }}>{sv.name}</button>
                                <button aria-label={`Delete saved search ${sv.name}`} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={async () => { await radarAPI.deleteSearch(sv.id); setSearches(await radarAPI.searches()); }}>×</button>
                            </span>
                        ))}
                    </div>
                )}
                {mine && state === 'ready' && <p style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', margin: '0 0 10px' }}>{rankedNote}</p>}
                {mine && state === 'error' && /profile/i.test(error) && <div className="card" style={{ padding: 16, marginBottom: 10 }}>Build your <a href="/candidate">candidate profile</a> to rank jobs by eligibility and fit.</div>}
                {mine && state === 'ready' && ranked.length === 0 && <div className="card" style={{ padding: 24 }}>No listings to rank for these filters.</div>}
                {mine && state === 'ready' && ranked.map(r => (
                    <article key={r.jobId} className="card card-hover" onClick={() => jobsAPI.get(r.jobId).then(j => open(j as unknown as RadarJob))} style={{ padding: 16, marginBottom: 10, cursor: 'pointer' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                            <div style={{ minWidth: 0 }}><div style={{ fontWeight: 700 }}>{r.title}</div><div style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>{r.company} · {r.location}</div></div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                <div style={{ fontSize: '0.75rem', color: ELIG[r.eligibility].color, fontWeight: 600 }}>{ELIG[r.eligibility].text}</div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>{r.score == null ? 'Not scored' : `Est. compatibility ${r.score}`}</div>
                            </div>
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--color-text-secondary)', marginTop: 6 }}>{r.headline}</div>
                    </article>
                ))}
                {!mine && state === 'loading' && <div className="card" style={{ padding: 24 }}>Loading listings…</div>}
                {!mine && state === 'error' && (
                    <div className="card" role="alert" style={{ padding: 24 }}>
                        <strong>Couldn't load listings.</strong> <span style={{ color: 'var(--color-text-muted)' }}>{error}</span>
                        <div style={{ marginTop: 12 }}><button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>
                    </div>
                )}
                {!mine && state === 'ready' && jobs.length === 0 && (
                    <div className="card" style={{ padding: 24 }}>
                        {facets?.total === 0
                            ? 'No listings have been collected yet. An administrator needs to seed the company registry and run the first sync.'
                            : 'No listings match these filters.'}
                    </div>
                )}
                {!mine && state === 'ready' && jobs.map(j => (
                    <article key={j.id} className="card card-hover" onClick={() => open(j)} style={{ padding: 16, marginBottom: 10, cursor: 'pointer' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700 }}>{j.title}</div>
                                <div style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>{j.company} · {j.location}</div>
                            </div>
                            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', textAlign: 'right', flexShrink: 0 }}>
                                <div>{j.source === 'GREENHOUSE' || j.source === 'LEVER' ? `via ${label(j.source)}` : j.source}</div>
                                <div>verified {ago(j.lastVerifiedAt)}</div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                            {[j.employmentType && label(j.employmentType), j.workMode && label(j.workMode), j.roleFamily, j.seniority && label(j.seniority),
                              j.experienceMinYears != null && `${j.experienceMinYears}+ yrs experience`, j.graduationYears.length > 0 && `Grad ${j.graduationYears.join('/')}`]
                                .filter(Boolean).map(t => <span key={String(t)} style={chip}>{t}</span>)}
                        </div>
                    </article>
                ))}

                {!mine && state === 'ready' && pages > 1 && (
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'center', marginTop: 12 }}>
                        <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
                        <span style={{ fontSize: '0.8rem' }}>Page {page} of {pages} · {total.toLocaleString()} results</span>
                        <button className="btn-secondary" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
                    </div>
                )}
            </section>

            {selected && <Detail job={selected} onClose={close} onSave={() => save(selected)} watched={!!selected.companyId && watch.has(selected.companyId)} onWatch={selected.companyId ? () => toggleWatch(selected.companyId!) : undefined} />}
            {showImport && <Import onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); toast('Added. It stays private to you and is marked unverified.', 'success'); }} />}
        </div>
    );
}

function Detail({ job, onClose, onSave, watched, onWatch }: { job: RadarJob; onClose: () => void; onSave: () => void; watched: boolean; onWatch?: () => void }) {
    const [full, setFull] = useState<RadarJob>(job);
    const [match, setMatch] = useState<MatchDetail | null>(null);
    const [matchErr, setMatchErr] = useState('');
    useEffect(() => { jobsAPI.get(job.id).then(d => setFull(d as unknown as RadarJob)).catch(() => undefined); }, [job.id]);
    useEffect(() => { setMatch(null); setMatchErr(''); candidateAPI.match(job.id).then(m => { analyticsAPI.track('job_match_viewed', job.id); setMatch(m); }).catch(e => setMatchErr(e instanceof Error ? e.message : 'Unavailable')); }, [job.id]);
    const row = (k: string, v: string | null | undefined) => v ? <div style={{ fontSize: '0.8rem' }}><span style={{ color: 'var(--color-text-muted)' }}>{k}: </span>{v}</div> : null;
    const money = full.salaryMin || full.salaryMax ? `${full.salaryCurrency ?? ''} ${full.salaryMin ?? '?'}–${full.salaryMax ?? '?'}${full.salaryInterval ? ` / ${full.salaryInterval}` : ''}` : null;
    return (
        <div role="dialog" aria-label={job.title} className="card" style={{ position: 'fixed', right: 0, top: 0, bottom: 0, width: 'min(520px, 100vw)', zIndex: 60, overflowY: 'auto', padding: 24, borderRadius: 0 }}>
            <button aria-label="Close" onClick={onClose} style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><X size={18} /></button>
            <h2 style={{ margin: 0 }}>{full.title}</h2>
            <div style={{ color: 'var(--color-text-secondary)', marginBottom: 12 }}>{full.company} · {full.location}</div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
                <a className="btn-primary" href={full.applyUrl ?? full.sourceUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Open original posting</a>
                <Link className="btn-secondary" to={`/prepare?job=${full.id}`}>Prepare application</Link>
                <button className="btn-secondary" onClick={onSave}><Bookmark size={14} /> Save</button>
                {onWatch && <button className="btn-secondary" aria-pressed={watched} onClick={onWatch}>{watched ? 'Watching company' : 'Watch company'}</button>}
            </div>
            <MatchPanel match={match} err={matchErr} />
            <div style={{ display: 'grid', gap: 4, marginBottom: 14 }}>
                {row('Source', full.source)}{row('Employment', full.employmentType && label(full.employmentType))}{row('Work arrangement', full.workMode && label(full.workMode))}
                {row('Experience asked', full.experienceMinYears != null ? `${full.experienceMinYears}${full.experienceMaxYears != null ? `–${full.experienceMaxYears}` : '+'} years` : null)}
                {row('Graduation years named', full.graduationYears?.join(', '))}{row('Degree', full.degreeRequirement)}{row('Compensation (as disclosed)', money)}
                {row('Published', full.publishedAt && new Date(full.publishedAt).toLocaleDateString())}{row('First seen by HireMap', new Date(full.firstSeenAt).toLocaleDateString())}
                {row('Last verified', ago(full.lastVerifiedAt))}{row('Deadline', full.deadline && new Date(full.deadline).toLocaleDateString())}
            </div>
            {full.requiredSkills?.length > 0 && <><strong style={{ fontSize: '0.8rem' }}>Required skills (from the posting)</strong><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 12px' }}>{full.requiredSkills.map(s => <span key={s} style={chip}>{s}</span>)}</div></>}
            {full.preferredSkills?.length > 0 && <><strong style={{ fontSize: '0.8rem' }}>Preferred skills</strong><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0 12px' }}>{full.preferredSkills.map(s => <span key={s} style={chip}>{s}</span>)}</div></>}
            <p style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>Fields shown only when the posting states them. Skills are matched against a fixed list under requirement headings, so a missing skill here does not mean the job doesn't need it.</p>
            {full.description && <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '0.82rem', lineHeight: 1.5 }}>{full.description}</pre>}
        </div>
    );
}

function Import({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
    const [f, setF] = useState({ url: '', title: '', company: '', location: '', description: '' });
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const submit = async () => {
        setBusy(true); setErr('');
        try { await radarAPI.addManual({ ...f, location: f.location || undefined }); onDone(); }
        catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } finally { setBusy(false); }
    };
    return (
        <div role="dialog" aria-label="Add a job" className="card" style={{ position: 'fixed', inset: '10% auto auto 50%', transform: 'translateX(-50%)', width: 'min(560px, 94vw)', zIndex: 70, padding: 20, display: 'grid', gap: 10 }}>
            <strong>Add a job manually</strong>
            {(['url', 'title', 'company', 'location'] as const).map(k => <input key={k} aria-label={k} placeholder={k === 'url' ? 'Original posting URL' : k[0]!.toUpperCase() + k.slice(1)} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} style={fieldStyle} />)}
            <textarea aria-label="description" rows={8} placeholder="Paste the job description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} style={fieldStyle} />
            {err && <div role="alert" style={{ color: '#f87171', fontSize: '0.8rem' }}>{err}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button className="btn-secondary" onClick={onClose}>Cancel</button>
                <button className="btn-primary" disabled={busy} onClick={submit}>{busy ? 'Adding…' : 'Add'}</button>
            </div>
        </div>
    );
}

const fieldStyle: React.CSSProperties = { width: '100%', marginTop: 4, padding: '8px 10px', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 8, color: 'inherit', font: 'inherit', fontSize: '0.82rem', boxSizing: 'border-box' };
const chip: React.CSSProperties = { padding: '2px 9px', borderRadius: 5, fontSize: '0.7rem', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', color: 'var(--color-text-secondary)' };

const RES_COLOR: Record<string, string> = { PASS: '#34d399', FAIL: '#f87171', PARTIAL: '#fbbf24', UNKNOWN: '#9ca3af', NOT_STATED: '#6b7280' };
function MatchPanel({ match, err }: { match: MatchDetail | null; err: string }) {
    if (err) return <div className="card" style={{ padding: 12, marginBottom: 14, fontSize: '0.78rem' }}>{/profile/i.test(err) ? <>Build your <a href="/candidate">candidate profile</a> to see eligibility and fit for this job.</> : `Match unavailable: ${err}`}</div>;
    if (!match) return <div style={{ fontSize: '0.78rem', marginBottom: 14 }}>Checking eligibility…</div>;
    const e = ELIG[match.eligibility.status];
    return (
        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <strong style={{ color: e.color }}>{e.text}</strong>
                <span style={{ fontSize: '0.78rem' }}>{match.score == null ? 'Not scored' : `Estimated compatibility ${match.score}/100`}</span>
            </div>
            <p style={{ fontSize: '0.8rem', margin: '6px 0' }}>{match.headline}</p>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, margin: '8px 0 4px' }}>Mandatory checks (run before any score)</div>
            {match.eligibility.checks.filter(c => c.result !== 'NOT_STATED').map(c => <div key={c.rule + c.detail} style={{ fontSize: '0.74rem' }}><span style={{ color: RES_COLOR[c.result] }}>●</span> {c.rule}{c.kind === 'PREFERENCE' ? ' (preference)' : ''}: {c.detail}</div>)}
            {match.matched.length > 0 && <><div style={{ fontSize: '0.72rem', fontWeight: 700, margin: '8px 0 4px' }}>Requirements with evidence from your profile</div>
                {match.matched.map(m => <div key={m.requirement} style={{ fontSize: '0.74rem' }}><span style={{ color: '#34d399' }}>✓</span> {m.requirement} <span style={{ color: 'var(--color-text-muted)' }}>({m.where}: {m.evidence.slice(0, 110)})</span></div>)}</>}
            {match.missing.length > 0 && <div style={{ fontSize: '0.74rem', marginTop: 8 }}><strong>Not evidenced:</strong> {match.missing.join(', ')}</div>}
            {match.uncertain.length > 0 && <div style={{ fontSize: '0.74rem', marginTop: 6 }}><strong>Uncertain:</strong> {match.uncertain.join(' ')}</div>}
            <div style={{ fontSize: '0.72rem', fontWeight: 700, margin: '8px 0 4px' }}>How the estimate is built</div>
            {match.components.map(c => <div key={c.key} style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)' }}>{c.label} ({c.weight}%): {c.score == null ? 'unknown, left out' : `${Math.round(c.score * 100)}%`} · {c.detail}</div>)}
            {match.nextActions.length > 0 && <ul style={{ fontSize: '0.74rem', margin: '8px 0 0', paddingLeft: 18 }}>{match.nextActions.map(a => <li key={a}>{a}</li>)}</ul>}
            <p style={{ fontSize: '0.66rem', color: 'var(--color-text-muted)', margin: '8px 0 0' }}>{match.disclaimer}</p>
        </div>
    );
}
