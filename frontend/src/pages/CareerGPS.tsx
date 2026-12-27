import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Background, Controls, ReactFlow, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { RefreshCw } from 'lucide-react';
import { gpsAPI, type GpsNode, type GpsView, type TrackCompare } from '../lib/api-client';
import { useToast } from '../lib/toast';

const LEVEL_COLOR = { FOUNDATION: '#22d3ee', INTERMEDIATE: '#6366f1', ADVANCED: '#f59e0b' } as const;
const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };

export default function CareerGPS() {
    const { toast } = useToast();
    const [list, setList] = useState<{ id: string; title: string; progress: number }[]>([]);
    const [view, setView] = useState<GpsView | null>(null);
    const [sel, setSel] = useState<string | null>(null);
    const [role, setRole] = useState('Data Analyst');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [tracks, setTracks] = useState<TrackCompare[] | null>(null);
    const [tracksNote, setTracksNote] = useState('');

    const load = useCallback(async (id?: string) => {
        setError('');
        try {
            const l = await gpsAPI.list(); setList(l);
            const target = id ?? l[0]?.id;
            if (target) setView(await gpsAPI.get(target)); else setView(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Failed to load'); }
    }, []);
    useEffect(() => { void load(); }, [load]);
    useEffect(() => { gpsAPI.compare().then(r => { setTracks(r.tracks); setTracksNote(r.note); }).catch(() => setTracks(null)); }, []);

    const act = async (fn: () => Promise<GpsView | void>, ok?: string) => {
        setBusy(true);
        try { const r = await fn(); if (r) setView(r); if (ok) toast(ok, 'success'); void gpsAPI.list().then(setList); }
        catch (e) { toast(e instanceof Error ? e.message : 'Failed', 'error'); }
        setBusy(false);
    };

    const nodes: Node[] = useMemo(() => (view?.graph.nodes ?? []).map(n => ({
        id: n.id, position: n.position, data: { label: `${n.skill}${n.status === 'DONE' ? ' ✓' : ''}` }, draggable: false,
        style: { border: `2px solid ${LEVEL_COLOR[n.level]}`, borderRadius: 10, padding: 8, width: 200, fontSize: 13, opacity: n.status === 'DONE' ? 0.55 : 1, background: 'var(--color-surface-2, #fff)', color: 'var(--color-text-primary, #111)' },
    })), [view]);
    const edges: Edge[] = useMemo(() => (view?.graph.edges ?? []).map(e => ({ ...e, animated: false })), [view]);
    const node: GpsNode | undefined = view?.graph.nodes.find(n => n.id === sel);

    return (
        <div style={{ display: 'grid', gap: 16 }}>
            <div><h1 style={{ margin: 0 }}>Career GPS</h1><div style={muted}>A skill roadmap built from what collected job listings actually ask for, minus what your confirmed profile already shows.</div></div>
            {error && <div role="alert" className="card" style={{ padding: 14, color: 'var(--color-danger)' }}>{error} <button className="btn-secondary" onClick={() => load()}><RefreshCw size={14} /> Retry</button></div>}

            <div className="card" style={{ padding: 14, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <label htmlFor="gps-role" style={muted}>Target role</label>
                <input id="gps-role" className="input" value={role} onChange={e => setRole(e.target.value)} style={{ maxWidth: 260 }} />
                <button className="btn-primary" disabled={busy || role.trim().length < 2} onClick={() => act(async () => { const r = await gpsAPI.generate(role.trim()); setSel(null); return r; }, 'Roadmap created')}>Build roadmap</button>
                {list.length > 1 && <select className="input" aria-label="Saved roadmaps" value={view?.id ?? ''} onChange={e => { setSel(null); void load(e.target.value); }} style={{ maxWidth: 260 }}>{list.map(r => <option key={r.id} value={r.id}>{r.title} · {r.progress}%</option>)}</select>}
                <span style={muted}>Needs a candidate profile with <Link to="/candidate">your skills</Link>, and synced listings.</span>
            </div>

            {view && (<>
                {view.stale && <div role="status" className="card" style={{ padding: 12 }}>Your profile changed since this roadmap was built. <button className="btn-secondary" disabled={busy} onClick={() => act(() => gpsAPI.refresh(view.id), 'Roadmap updated')}>Update roadmap</button></div>}
                <div style={muted}>
                    Based on {view.graph.basis.listings} collected listing(s) for “{view.graph.basis.targetRole}” — not the whole market. Pace: {view.graph.basis.weeklyHours} h/week{view.graph.basis.weeklyHoursAssumed ? ' (assumed; set your learning hours in your profile)' : ''}. Hour figures are rough planning estimates. Progress {view.progress ?? 0}%.
                    {view.graph.truncated > 0 && ` ${view.graph.truncated} lower-demand skill(s) are not shown.`}
                </div>
                {view.graph.nodes.length === 0 ? <div className="card" style={{ padding: 16 }}>Your confirmed skills already cover everything these listings ask for.</div> : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
                        <div className="card" style={{ height: 520, padding: 0 }} aria-label="Skill roadmap graph">
                            <ReactFlow nodes={nodes} edges={edges} fitView nodesConnectable={false} onNodeClick={(_, n) => setSel(n.id)} proOptions={{ hideAttribution: true }}><Background /><Controls showInteractive={false} /></ReactFlow>
                        </div>
                        <div className="card" style={{ padding: 16, display: 'grid', gap: 8, alignContent: 'start' }}>
                            {!node ? <div style={muted}>Select a skill. Blue = foundation, purple = intermediate, amber = advanced. Arrows point from a prerequisite to the skill it unlocks.</div> : (<>
                                <h2 style={{ margin: 0, fontSize: '1.05rem' }}>{node.skill}</h2>
                                <div style={muted}>{node.level.toLowerCase()} · about {node.hours} h · by week {node.week}</div>
                                <div style={{ fontSize: '0.85rem' }}>{node.why}</div>
                                {node.prereqs.length > 0 && <div style={muted}>Learn first: {node.prereqs.join(', ')}</div>}
                                {node.listings.length > 0 && <div style={muted}>Seen in: {node.listings.map(l => `${l.title} @ ${l.company}`).join(' · ')}</div>}
                                <div style={{ fontSize: '0.82rem' }}>Practice: {node.practice}</div>
                                <div style={muted}>No learning links are shown because none have been verified yet.</div>
                                {node.status === 'TODO' ? (<>
                                    <button className="btn-secondary" disabled={busy} onClick={() => act(() => gpsAPI.setNode(view.id, node.id, true))}>Mark done</button>
                                    <button className="btn-primary" disabled={busy} onClick={() => act(() => gpsAPI.setNode(view.id, node.id, true, true), 'Skill added to your profile as confirmed; matches now use it')}>Mark done and add to my profile</button>
                                    <div style={muted}>“Mark done” only tracks progress. Add it to your profile only once you can show evidence of the skill.</div>
                                </>) : <button className="btn-secondary" disabled={busy} onClick={() => act(() => gpsAPI.setNode(view.id, node.id, false))}>Undo</button>}
                            </>)}
                        </div>
                    </div>
                )}
            </>)}

            {tracks && (
                <section className="card" style={{ padding: 16 }} aria-labelledby="gps-tracks">
                    <h2 id="gps-tracks" style={{ margin: '0 0 8px', fontSize: '1.05rem' }}>Career tracks compared</h2>
                    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', fontSize: '0.8rem', borderCollapse: 'collapse', minWidth: 560 }}>
                        <thead><tr style={{ textAlign: 'left' }}><th>Track</th><th>Coverage</th><th>You have</th><th>Missing</th><th>Also needed by another track</th></tr></thead>
                        <tbody>{tracks.map(t => (
                            <tr key={t.track} style={{ borderTop: '1px solid var(--color-border)' }}>
                                <td style={{ padding: 6 }}><b>{t.track}</b></td><td>{t.coverage}%</td><td>{t.have.join(', ') || '—'}</td><td>{t.missing.join(', ') || '—'}</td><td>{t.unlocks.join(', ') || '—'}</td>
                            </tr>))}</tbody>
                    </table></div>
                    <div style={{ ...muted, marginTop: 6 }}>{tracksNote}</div>
                </section>
            )}
        </div>
    );
}
