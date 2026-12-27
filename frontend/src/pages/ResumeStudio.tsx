import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, RefreshCw } from 'lucide-react';
import { prepareAPI } from '../lib/api-client';
import { useToast } from '../lib/toast';

const muted: React.CSSProperties = { color: 'var(--color-text-muted)', fontSize: '0.78rem' };
type V = Awaited<ReturnType<typeof prepareAPI.versions>>[number];

export default function ResumeStudio() {
    const { toast } = useToast();
    const [rows, setRows] = useState<V[] | null>(null);
    const [error, setError] = useState('');
    const load = () => { setError(''); prepareAPI.versions().then(setRows).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load your resume versions')); };
    useEffect(load, []);

    return (
        <div style={{ display: 'grid', gap: 14, maxWidth: 900 }}>
            <h1 style={{ fontSize: '1.4rem', margin: 0 }}>Resume Studio</h1>
            <p style={muted}>Each version is built from facts you confirmed on your <Link to="/candidate">candidate profile</Link>, tailored to one listing. Start one from a listing's "Prepare application" link in <Link to="/jobs">Opportunity Radar</Link>.</p>
            {error && <div role="alert" className="card" style={{ padding: 14 }}>{error} <button className="btn-secondary" onClick={load}><RefreshCw size={14} /> Retry</button></div>}
            {!rows && !error && <div role="status" style={muted}>Loading…</div>}
            {rows && rows.length === 0 && <div className="card" style={{ padding: 16 }}>No tailored versions yet.</div>}
            {rows?.map(v => (
                <div key={v.id} className="card" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                        <div style={{ fontWeight: 700 }}>{v.label}</div>
                        <div style={muted}>{new Date(v.createdAt).toLocaleString()} · {v.changes} change(s), {v.pending} undecided</div>
                    </div>
                    {v.jobId && <Link to={`/prepare?job=${v.jobId}`} className="btn-secondary">Review</Link>}
                    <button className="btn-secondary" onClick={() => prepareAPI.downloadPdf(v.id).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Download failed', 'error'))}><Download size={14} /> PDF</button>
                </div>))}
            <p style={muted}>Looking for the older ATS checker and template page? It is still available as <Link to="/resume">Resume tools (sample data)</Link>.</p>
        </div>
    );
}
