import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { marketAPI, type Counted, type MarketView } from '../lib/insights-api';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };

function Bars({ title, rows, total, note }: { title: string; rows: { name: string; count: number; extra?: string }[]; total: number; note?: string }) {
    const max = Math.max(1, ...rows.map(r => r.count));
    return (
        <section className="card" style={{ padding: 14 }} aria-label={title}>
            <h2 style={{ fontSize: '1rem', marginTop: 0 }}>{title}</h2>
            {rows.length === 0 ? <p style={muted}>No data in the collected listings.</p> : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <tbody>{rows.map(r => (
                        <tr key={r.name}>
                            <td style={{ padding: '3px 8px 3px 0', width: '38%', overflowWrap: 'anywhere' }}>{r.name}</td>
                            <td style={{ width: '42%' }}><div aria-hidden style={{ height: 8, borderRadius: 4, background: 'var(--color-primary)', width: `${(r.count / max) * 100}%`, minWidth: 2 }} /></td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{r.count}{total ? ` (${Math.round((r.count / total) * 100)}%)` : ''}{r.extra ? ` ${r.extra}` : ''}</td>
                        </tr>))}</tbody>
                </table>)}
            {note && <p style={muted}>{note}</p>}
        </section>
    );
}
const toRows = (c: Counted[]) => c.map(x => ({ name: x.name.replace(/_/g, ' ').toLowerCase(), count: x.count }));

export default function MarketIntelligence() {
    const [d, setD] = useState<MarketView | null>(null);
    const [role, setRole] = useState('');
    const [roleInput, setRoleInput] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);

    const load = (r: string) => {
        setLoading(true); setError('');
        marketAPI.get(r || undefined).then(setD).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load market data')).finally(() => setLoading(false));
    };
    useEffect(() => load(role), [role]);

    return (
        <div style={{ display: 'grid', gap: 14, maxWidth: 1100 }}>
            <h1 style={{ fontSize: '1.4rem', margin: 0 }}>Market Intelligence</h1>
            <form className="card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} onSubmit={e => { e.preventDefault(); setRole(roleInput.trim()); }}>
                <label htmlFor="mi-role" style={muted}>Role family</label>
                <input id="mi-role" className="input" style={{ maxWidth: 240 }} placeholder="e.g. Data, Software (blank = all)" value={roleInput} onChange={e => setRoleInput(e.target.value)} />
                <button className="btn-secondary" type="submit">Apply</button>
                {role && <button className="btn-secondary" type="button" onClick={() => { setRoleInput(''); setRole(''); }}>Clear</button>}
            </form>

            {loading && <div role="status" style={muted}>Loading…</div>}
            {error && <div role="alert" className="card" style={{ padding: 14 }}>{error} <button className="btn-secondary" onClick={() => load(role)}><RefreshCw size={14} /> Retry</button></div>}

            {d && !loading && <>
                <div role="note" className="card" style={{ padding: 14 }}>
                    <strong>What this data is.</strong> {d.coverage.note}
                    <div style={{ ...muted, marginTop: 6 }}>
                        {d.coverage.active} active and {d.coverage.expired} recently expired listings from {d.coverage.companies} companies · sources: {d.coverage.sources.map(s => `${s.name} (${s.count})`).join(', ') || 'none'}
                        {d.coverage.lastVerified && ` · last verified ${new Date(d.coverage.lastVerified).toLocaleString()}`}
                        {d.coverage.newestFirstSeen && ` · newest listing first seen ${new Date(d.coverage.newestFirstSeen).toLocaleDateString()}`}
                        {d.roleFilter && ` · filtered to role family "${d.roleFilter}"`}{d.truncated && ' · results truncated to the most recent records'}
                    </div>
                </div>

                {d.coverage.listings === 0 ? <div className="card" style={{ padding: 16 }}>No listings have been collected yet{role ? ' for this role family' : ''}. An admin can seed the company registry and run a sync from the ingestion page.</div> : <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 12 }}>
                        <div className="card" style={{ padding: 14 }}><div style={muted}>New in the last 7 days</div><div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{d.flow.newLast7Days}</div></div>
                        <div className="card" style={{ padding: 14 }}><div style={muted}>Expired in the last 7 days</div><div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{d.flow.expiredLast7Days}</div></div>
                        <div className="card" style={{ padding: 14 }}><div style={muted}>Remote listings</div><div style={{ fontSize: '1.6rem', fontWeight: 800 }}>{d.remote}</div><div style={muted}>only where the posting says so</div></div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 12 }}>
                        <Bars title="Most requested skills" rows={d.skills.map(s => ({ name: s.skill, count: s.listings }))} total={d.skillsDenominator} note={`Share of the ${d.skillsDenominator} active listings that state required skills. Listings with no skills stated are not counted.`} />
                        <Bars title="Role families" rows={toRows(d.roles)} total={d.coverage.active} note={d.rolesUnclassified ? `${d.rolesUnclassified} listing(s) could not be classified.` : undefined} />
                        <Bars title="Locations" rows={d.locations} total={d.coverage.active} note={d.locationUnknown ? `${d.locationUnknown} listing(s) have no location.` : undefined} />
                        <Bars title="Employers with most listings" rows={d.employers.map(e => ({ name: e.name, count: e.count, extra: e.newThisWeek ? `· ${e.newThisWeek} new` : '' }))} total={d.coverage.active} />
                        <Bars title="Employment type" rows={toRows(d.employment)} total={d.coverage.active} note="UNKNOWN means the posting did not say." />
                    </div>
                </>}
            </>}
        </div>
    );
}
