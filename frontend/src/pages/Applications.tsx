import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { jobsAPI, type Application, type ApplicationStatus } from '../lib/api-client';
import { useToast } from '../lib/toast';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };
const COLUMNS: { title: string; statuses: ApplicationStatus[] }[] = [
    { title: 'Saved', statuses: ['DISCOVERED', 'SAVED'] },
    { title: 'Preparing', statuses: ['PREPARING', 'AWAITING_INFORMATION', 'AWAITING_APPROVAL'] },
    { title: 'Ready to apply', statuses: ['READY_TO_APPLY'] },
    { title: 'Applied', statuses: ['APPLIED', 'SHORTLISTED'] },
    { title: 'In process', statuses: ['PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW'] },
    { title: 'Closed', statuses: ['OFFER', 'REJECTED', 'WITHDRAWN', 'FAILED'] },
];
const ALL: ApplicationStatus[] = ['SAVED', 'PREPARING', 'READY_TO_APPLY', 'APPLIED', 'SHORTLISTED', 'PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN', 'FAILED'];
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase();

export default function Applications() {
    const { toast } = useToast();
    const [apps, setApps] = useState<Application[] | null>(null);
    const [error, setError] = useState('');

    const load = useCallback(() => {
        setError('');
        jobsAPI.applications().then(setApps).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load applications'));
    }, []);
    useEffect(load, [load]);

    const move = async (a: Application, status: ApplicationStatus) => {
        if (status === 'APPLIED' && !window.confirm("Mark as applied? Only do this after you have submitted the application on the employer's site yourself. HireMap does not submit for you.")) return;
        try { await jobsAPI.updateStatus(a.job.id, status); toast('Status updated', 'success'); load(); }
        catch (e) { toast(e instanceof Error ? e.message : 'Update failed', 'error'); }
    };

    return (
        <div style={{ display: 'grid', gap: 14 }}>
            <h1 style={{ fontSize: '1.4rem', margin: 0 }}>Applications</h1>
            <p style={muted}>"Applied" and later stages are recorded only when you set them. HireMap never submits an application for you and cannot see outcomes on employer sites.</p>
            {error && <div role="alert" className="card" style={{ padding: 14 }}>{error} <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>}
            {!apps && !error && <div role="status" style={muted}>Loading…</div>}
            {apps && apps.length === 0 && <div className="card" style={{ padding: 16 }}>No applications yet. Save a listing in <Link to="/jobs">Opportunity Radar</Link> to start tracking it.</div>}
            {apps && apps.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: 12, alignItems: 'start' }}>
                    {COLUMNS.map(col => {
                        const items = apps.filter(a => col.statuses.includes(a.status));
                        return (
                            <section key={col.title} aria-label={col.title} className="card" style={{ padding: 10 }}>
                                <h2 style={{ fontSize: '0.9rem', margin: '0 0 8px' }}>{col.title} <span style={muted}>({items.length})</span></h2>
                                {items.length === 0 ? <p style={muted}>Empty</p> : items.map(a => (
                                    <article key={a.id} style={{ padding: 8, marginBottom: 8, border: '1px solid var(--color-border)', borderRadius: 8 }}>
                                        <div style={{ fontWeight: 700, fontSize: '0.85rem', overflowWrap: 'anywhere' }}>{a.job.title}</div>
                                        <div style={muted}>{a.job.company}{a.job.location ? ` · ${a.job.location}` : ''}</div>
                                        {a.job.deadline && <div style={muted}>Deadline {new Date(a.job.deadline).toLocaleDateString()}</div>}
                                        {a.appliedAt && <div style={muted}>Applied {new Date(a.appliedAt).toLocaleDateString()}</div>}
                                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0' }}>
                                            <Link to={`/prepare?job=${a.job.id}`} style={{ fontSize: '0.78rem' }}>Prepare</Link>
                                            {(a.job.applyUrl || a.job.sourceUrl) && <a href={a.job.applyUrl ?? a.job.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.78rem' }}>Original posting <ExternalLink size={11} /></a>}
                                        </div>
                                        <label style={muted}>Status
                                            <select className="input" style={{ height: 30, fontSize: '0.78rem' }} value={a.status} onChange={e => void move(a, e.target.value as ApplicationStatus)}>
                                                {[...new Set([a.status, ...ALL])].map(s => <option key={s} value={s}>{label(s)}</option>)}
                                            </select>
                                        </label>
                                    </article>))}
                            </section>);
                    })}
                </div>)}
        </div>
    );
}
