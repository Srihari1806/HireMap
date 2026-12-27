import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { analyticsAPI, commandCenterAPI, type CommandCenterView, type MetricsView } from '../lib/insights-api';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12 };
const mins = (m: number | null) => (m === null ? 'No data yet' : m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);

function Tile({ label, value, hint, to }: { label: string; value: string | number; hint?: string; to?: string }) {
    const body = <><div style={muted}>{label}</div><div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{value}</div>{hint && <div style={muted}>{hint}</div>}</>;
    return to
        ? <Link to={to} className="card" style={{ padding: 14, textDecoration: 'none', color: 'inherit' }}>{body}</Link>
        : <div className="card" style={{ padding: 14 }}>{body}</div>;
}

export default function CommandCenter() {
    const [d, setD] = useState<CommandCenterView | null>(null);
    const [m, setM] = useState<MetricsView | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);

    const load = () => {
        setLoading(true); setError('');
        Promise.all([commandCenterAPI.get(), analyticsAPI.metrics().catch(() => null)])
            .then(([a, b]) => { setD(a); setM(b); })
            .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load your Command Center'))
            .finally(() => setLoading(false));
    };
    useEffect(load, []);

    if (loading) return <div role="status" style={muted}>Loading…</div>;
    if (error || !d) return <div role="alert" className="card" style={{ padding: 14 }}>{error || 'Nothing to show'} <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>;

    const mt = d.opportunities.matches;
    return (
        <div style={{ display: 'grid', gap: 18, maxWidth: 1100 }}>
            <h1 style={{ fontSize: '1.4rem', margin: 0 }}>Command Center</h1>

            {!d.profile.exists && <div role="note" className="card" style={{ padding: 14 }}>Matching needs your candidate profile. <Link to="/candidate">Upload a resume or fill it in</Link> to see which listings you are eligible for.</div>}
            {d.profile.exists && !d.profile.confirmed && <div role="note" className="card" style={{ padding: 14 }}>Your profile has not been confirmed yet. <Link to="/candidate">Review and confirm it</Link> so matches and documents use facts you have checked.</div>}

            <section aria-label="Opportunities" style={grid}>
                <Tile label="New verified listings (7 days)" value={d.opportunities.newVerifiedLast7Days} to="/jobs" hint="First seen on a company board" />
                <Tile label="Eligible for you" value={mt ? mt.eligible : '—'} to="/jobs" hint={mt ? `${mt.potentially} potentially eligible` : 'Needs a profile'} />
                <Tile label={`Strong matches (${d.opportunities.strongThreshold}+)`} value={mt ? mt.strong : '—'} hint="Eligible and high estimated compatibility" />
                <Tile label="Awaiting your approval" value={d.awaitingApproval.packages.length + d.awaitingApproval.workflowRuns} hint={`${d.awaitingApproval.packages.length} packages · ${d.awaitingApproval.workflowRuns} workflow runs`} />
            </section>
            {mt && <p style={muted}>{d.opportunities.scope} Evaluated {mt.evaluated}. Compatibility is HireMap's estimate, not an employer score.</p>}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
                <section className="card" style={{ padding: 14 }} aria-label="To review">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>To review</h2>
                    {d.awaitingApproval.packages.length === 0 ? <p style={muted}>No application packages are waiting.</p> : d.awaitingApproval.packages.map(p => (
                        <div key={p.draftId} style={{ padding: '6px 0' }}><Link to={`/prepare?job=${p.jobId}`}>{p.title}</Link> <span style={muted}>· {p.company}</span></div>))}
                    {d.awaitingApproval.workflowRuns > 0 && <div style={{ marginTop: 8 }}><Link to="/autopilot">{d.awaitingApproval.workflowRuns} workflow run(s) need approval</Link></div>}
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="Deadlines">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Deadlines in the next 14 days</h2>
                    {d.deadlines.length === 0 ? <p style={muted}>None. Only listings with a disclosed deadline appear here.</p> : d.deadlines.map(x => (
                        <div key={x.jobId} style={{ padding: '6px 0' }}><Link to={`/prepare?job=${x.jobId}`}>{x.title}</Link> <span style={muted}>· {x.company} · {new Date(x.deadline).toLocaleDateString()}</span></div>))}
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="Pipeline">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Application pipeline</h2>
                    {d.pipeline.length === 0 ? <p style={muted}>No applications yet. Save a listing from Opportunity Radar to start.</p> : d.pipeline.map(p => (
                        <div key={p.status} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}><span>{p.status.replace(/_/g, ' ').toLowerCase()}</span><strong>{p.count}</strong></div>))}
                    <div style={{ marginTop: 8 }}><Link to="/applications">Open board</Link></div>
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="Agent runs">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Recent workflow runs</h2>
                    {d.recentRuns.length === 0 ? <p style={muted}>No runs yet. <Link to="/autopilot">Set up a workflow</Link>.</p> : d.recentRuns.map(r => (
                        <div key={r.id} style={{ padding: '3px 0' }}>{r.workflow} <span style={muted}>· {r.status.toLowerCase().replace(/_/g, ' ')} · {new Date(r.at).toLocaleString()}</span></div>))}
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="Learning">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Next learning steps</h2>
                    {!d.learning ? <p style={muted}>No roadmap yet. <Link to="/gps">Build one</Link> from the skills real listings ask for.</p> : <>
                        <div style={muted}>{d.learning.targetRole} · {d.learning.progress}% done</div>
                        {d.learning.next.length === 0 ? <p style={muted}>Nothing left to do on this roadmap.</p> : d.learning.next.map(n => (
                            <div key={n.skill} style={{ padding: '4px 0' }}><strong>{n.skill}</strong> <span style={muted}>· week {n.week} · {n.why}</span></div>))}
                        <Link to="/gps">Open Career GPS</Link></>}
                </section>

                <section className="card" style={{ padding: 14 }} aria-label="AI usage">
                    <h2 style={{ fontSize: '1rem', marginTop: 0 }}>AI usage</h2>
                    {!d.ai.configured ? <p style={muted}>No provider connected. Matching, eligibility and resume reordering work without one. <Link to="/settings/ai">Connect your own key</Link> for rewrites and drafts.</p> : <>
                        <div>This month: ${d.ai.monthSpendUsd.toFixed(2)}{d.ai.monthlyBudgetUsd !== null && <span style={muted}> of ${d.ai.monthlyBudgetUsd} budget</span>}</div>
                        <div>Calls today: {d.ai.callsToday}{d.ai.dailyCallLimit !== null && <span style={muted}> of {d.ai.dailyCallLimit}</span>}</div>
                        {!d.ai.consent && <div style={muted}>Consent to send resume data is not given, so AI features are off.</div>}
                        {d.ai.killSwitch && <div role="alert" style={{ color: 'var(--color-danger)' }}>Emergency stop is on.</div>}
                        <Link to="/settings/ai">Settings</Link></>}
                </section>
            </div>

            {m && <section className="card" style={{ padding: 14 }} aria-label="Your metrics">
                <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Your preparation metrics</h2>
                <div style={grid}>
                    <Tile label="Time to first eligible job" value={mins(m.timeToFirstEligibleJobMin)} />
                    <Tile label="Time to first application package" value={mins(m.timeToFirstPackageMin)} />
                    <Tile label="Typical preparation time" value={mins(m.prepToApprovalMedianMin)} hint={m.prepToApprovalSamples ? `${m.prepToApprovalSamples} package(s)` : undefined} />
                    <Tile label="Changes you edited or rejected" value={m.corrections.correctionRatePct === null ? 'No data yet' : `${m.corrections.correctionRatePct}%`} hint={m.corrections.decided ? `of ${m.corrections.decided} decided` : undefined} />
                    <Tile label="Workflow success rate" value={m.workflow.successRate === null ? 'No data yet' : `${m.workflow.successRate}%`} hint={m.workflow.succeeded + m.workflow.failed ? `${m.workflow.succeeded + m.workflow.failed} run(s)` : undefined} />
                    <Tile label="Days active" value={m.activeDays} />
                </div>
                {m.notes.map(n => <p key={n} style={muted}>{n}</p>)}
            </section>}
        </div>
    );
}
