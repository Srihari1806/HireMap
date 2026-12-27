import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { radarAPI, type IngestionRunRow, type RadarCompany } from '../lib/api-client';
import { useToast } from '../lib/toast';

const ago = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');

// Admin-only data (the API enforces it). Shows the source registry and per-run history.
export default function IngestionAdmin() {
    const { toast } = useToast();
    const [companies, setCompanies] = useState<RadarCompany[]>([]);
    const [runs, setRuns] = useState<IngestionRunRow[]>([]);
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState('');

    const load = useCallback(() => {
        setState('loading');
        Promise.all([radarAPI.companies(), radarAPI.runs()])
            .then(([c, r]) => { setCompanies(c); setRuns(r); setState('ready'); })
            .catch(e => { setErr(e instanceof Error ? e.message : 'Failed'); setState('error'); });
    }, []);
    useEffect(load, [load]);

    const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
        setBusy(key);
        try { await fn(); toast(ok, 'success'); load(); } catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); } finally { setBusy(''); }
    };

    if (state === 'loading') return <div className="card" style={{ padding: 24 }}>Loading…</div>;
    if (state === 'error') return <div className="card" role="alert" style={{ padding: 24 }}>{err.includes('403') || /admin|forbidden|permission/i.test(err) ? 'This page is for administrators.' : err} <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>;

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h1 style={{ fontSize: '1.4rem', fontWeight: 800, margin: 0 }}>Job source registry</h1>
                <button className="btn-secondary" disabled={!!busy} onClick={() => act('seed', radarAPI.seed, 'Registry seeded (existing companies are updated, none deleted).')}>Seed / update registry</button>
            </div>
            <div className="card" style={{ padding: 0, overflow: 'auto', marginBottom: 20 }}>
                <table style={{ width: '100%', fontSize: '0.78rem', borderCollapse: 'collapse' }}>
                    <thead><tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>{['Company', 'ATS', 'Status', 'Listings', 'Last success', 'Last error', ''].map(h => <th key={h} style={{ padding: 10 }}>{h}</th>)}</tr></thead>
                    <tbody>
                        {companies.length === 0 && <tr><td colSpan={7} style={{ padding: 16 }}>No companies yet. Seed the registry.</td></tr>}
                        {companies.map(c => (
                            <tr key={c.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                                <td style={{ padding: 10 }}>{c.name}</td><td>{c.atsProvider}</td><td>{c.status}</td><td>{c.listingCount}</td><td>{ago(c.lastSuccessAt)}</td>
                                <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.lastError ?? ''}>{c.lastError ?? ''}</td>
                                <td><button className="btn-secondary" disabled={!!busy} onClick={() => act(c.id, () => radarAPI.syncCompany(c.id), `${c.name} synced.`)}>{busy === c.id ? 'Syncing…' : 'Sync now'}</button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <h2 style={{ fontSize: '1.05rem' }}>Recent runs</h2>
            <div className="card" style={{ padding: 0, overflow: 'auto' }}>
                <table style={{ width: '100%', fontSize: '0.76rem', borderCollapse: 'collapse' }}>
                    <thead><tr style={{ textAlign: 'left', color: 'var(--color-text-muted)' }}>{['Started', 'Company', 'Trigger', 'Status', 'Fetched', 'New', 'Updated', 'Same', 'Expired', 'Dupes', 'Skipped', 'Error'].map(h => <th key={h} style={{ padding: 8 }}>{h}</th>)}</tr></thead>
                    <tbody>
                        {runs.length === 0 && <tr><td colSpan={12} style={{ padding: 16 }}>No runs yet.</td></tr>}
                        {runs.map(r => (
                            <tr key={r.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                                <td style={{ padding: 8 }}>{ago(r.startedAt)}</td><td>{r.company.name}</td><td>{r.trigger}</td><td>{r.status}</td><td>{r.fetched}</td><td>{r.created}</td><td>{r.updated}</td><td>{r.unchanged}</td><td>{r.expired}</td><td>{r.duplicates}</td><td>{r.skipped}</td><td title={r.error ?? ''} style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.error ?? ''}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
