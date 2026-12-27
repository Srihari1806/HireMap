import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ReactFlow, Background, Controls, Handle, Position, addEdge, useEdgesState, useNodesState,
    type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
    Clock, Search, Gauge, Filter, PenLine, UserCheck, ListChecks, Bell, Play, Save, Trash2, Plus, ExternalLink,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
    autopilotAPI, type Workflow, type WorkflowGraph, type WorkflowNodeType, type WorkflowRun, type WorkflowTemplate,
} from '../lib/api-client';
import { useToast } from '../lib/toast';

type FieldDef = { key: string; label: string; kind: 'text' | 'number' | 'bool' | 'select'; options?: [string, string][] };

const NODE_DEFS: Record<WorkflowNodeType, { label: string; icon: typeof Clock; color: string; hint: string; fields: FieldDef[] }> = {
    trigger: { label: 'Trigger', icon: Clock, color: '#ffb84d', hint: 'Starts the run (manual or on the workflow schedule)', fields: [] },
    discover: {
        label: 'Discover jobs', icon: Search, color: '#00e5c3', hint: 'Finds active, unexpired listings you are not already tracking',
        fields: [
            { key: 'keywords', label: 'Keywords (comma separated)', kind: 'text' },
            { key: 'type', label: 'Job type', kind: 'select', options: [['', 'Any'], ['INTERNSHIP', 'Internship'], ['FULL_TIME', 'Full time'], ['PART_TIME', 'Part time'], ['CONTRACT', 'Contract']] },
            { key: 'remoteOnly', label: 'Remote only', kind: 'bool' },
            { key: 'maxAgeDays', label: 'Posted within (days)', kind: 'number' },
            { key: 'limit', label: 'Max listings', kind: 'number' },
        ],
    },
    match: { label: 'Match and eligibility', icon: Gauge, color: '#6366f1', hint: 'Drops jobs you are ineligible for, then scores the rest from your confirmed profile (deterministic, no AI)', fields: [] },
    filter: {
        label: 'Eligibility filter', icon: Filter, color: '#22d3ee', hint: 'Keeps jobs above the match bar. "pass" if any remain, else "empty"',
        fields: [{ key: 'minScore', label: 'Min match %', kind: 'number' }, { key: 'max', label: 'Keep top N', kind: 'number' }],
    },
    draft: {
        label: 'Prepare packages', icon: PenLine, color: '#ff6b4a', hint: 'Builds a tailored resume version per job (rule-based). Cover letters use your AI provider only if you consented. Never overwrites an existing package',
        fields: [
            { key: 'max', label: 'Max packages this run', kind: 'number' },
            { key: 'maxPerDay', label: 'Max packages per day', kind: 'number' },
        ],
    },
    approval: { label: 'Approval', icon: UserCheck, color: '#f59e0b', hint: 'Pauses until you approve or reject', fields: [] },
    track: { label: 'Add to tracker', icon: ListChecks, color: '#00d97e', hint: 'Saves jobs to your tracker. Never submits applications', fields: [] },
    notify: { label: 'Notify', icon: Bell, color: '#8a98b8', hint: 'Writes a message to the run log', fields: [{ key: 'message', label: 'Message', kind: 'text' }] },
};

type StudioNode = Node<{ label?: string; config: Record<string, unknown> }, WorkflowNodeType>;

function StudioNodeView({ data, type, selected }: NodeProps<StudioNode>) {
    const def = NODE_DEFS[type];
    const Icon = def.icon;
    return (
        <div style={{
            background: 'var(--color-surface-2)', border: `1px solid ${selected ? def.color : 'var(--color-border-light)'}`,
            borderRadius: 10, padding: '10px 14px', minWidth: 170, color: 'var(--color-text-primary)',
            boxShadow: selected ? `0 0 0 3px ${def.color}33` : undefined,
        }}>
            {type !== 'trigger' && <Handle type="target" position={Position.Left} />}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ width: 26, height: 26, borderRadius: 7, background: `${def.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon size={14} color={def.color} />
                </div>
                <div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>{data.label || def.label}</div>
                    <div style={{ fontSize: '0.62rem', color: 'var(--color-text-muted)' }}>{type}</div>
                </div>
            </div>
            {type === 'filter' ? (
                <>
                    <Handle id="pass" type="source" position={Position.Right} style={{ top: '30%', background: '#00d97e' }} />
                    <Handle id="empty" type="source" position={Position.Right} style={{ top: '75%', background: '#ff4d6a' }} />
                </>
            ) : <Handle type="source" position={Position.Right} />}
        </div>
    );
}

const nodeTypes = Object.fromEntries(Object.keys(NODE_DEFS).map(k => [k, StudioNodeView]));

const STATUS_COLOR: Record<string, string> = {
    RUNNING: '#22d3ee', PAUSED: '#a78bfa', CANCELLED: '#8a98b8', WAITING_APPROVAL: '#f59e0b', DONE: '#00d97e', FAILED: '#ff4d6a', STOPPED: '#ff4d6a', REJECTED: '#8a98b8',
};

export default function AutopilotStudio() {
    const { toast } = useToast();
    const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
    const [workflows, setWorkflows] = useState<Workflow[]>([]);
    const [current, setCurrent] = useState<Workflow | null>(null);
    const [nodes, setNodes, onNodesChange] = useNodesState<StudioNode>([]);
    const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [runs, setRuns] = useState<WorkflowRun[]>([]);
    const [openRun, setOpenRun] = useState<string | null>(null);
    const [error, setError] = useState('');

    const load = useCallback(async (selectId?: string) => {
        try {
            const [t, w] = await Promise.all([autopilotAPI.templates(), autopilotAPI.list()]);
            setTemplates(t);
            setWorkflows(w);
            const pick = w.find(x => x.id === selectId) ?? w[0] ?? null;
            selectWorkflow(pick);
            setError('');
        } catch (e) { setError((e as Error).message); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { load(); }, [load]);

    function selectWorkflow(wf: Workflow | null) {
        setCurrent(wf);
        setSelectedId(null);
        setOpenRun(null);
        setNodes((wf?.graph.nodes ?? []) as StudioNode[]);
        setEdges((wf?.graph.edges ?? []).map(e => ({ ...e, sourceHandle: e.sourceHandle ?? undefined, label: e.sourceHandle ?? undefined })));
        if (wf) autopilotAPI.runs(wf.id).then(setRuns).catch(() => setRuns([]));
    }

    // Poll while a run is in progress
    const active = runs.some(r => r.status === 'RUNNING' || r.status === 'PAUSED');
    useEffect(() => {
        if (!current || !active) return;
        const t = setInterval(() => autopilotAPI.runs(current.id).then(setRuns).catch(() => { }), 2500);
        return () => clearInterval(t);
    }, [current, active]);

    const onConnect = useCallback((c: Connection) =>
        setEdges(es => addEdge({ ...c, id: `e${Date.now()}`, label: c.sourceHandle ?? undefined }, es)), [setEdges]);

    const graph = (): WorkflowGraph => ({
        nodes: nodes.map(n => ({ id: n.id, type: n.type as WorkflowNodeType, position: n.position, data: { label: n.data.label, config: n.data.config ?? {} } })),
        edges: edges.map(e => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null })),
    });

    const save = async (patch: Partial<Pick<Workflow, 'name' | 'schedule' | 'enabled'>> = {}) => {
        if (!current) return;
        try {
            const wf = await autopilotAPI.update(current.id, { name: current.name, schedule: current.schedule, enabled: current.enabled, ...patch, graph: graph() });
            setCurrent(wf);
            setWorkflows(ws => ws.map(w => (w.id === wf.id ? { ...w, ...wf } : w)));
            toast('Workflow saved', 'success');
        } catch (e) { toast((e as Error).message, 'error'); }
    };

    const run = async () => {
        if (!current) return;
        await save();
        try {
            const r = await autopilotAPI.run(current.id);
            setOpenRun(r.id);
            setRuns(await autopilotAPI.runs(current.id));
        } catch (e) { toast((e as Error).message, 'error'); }
    };

    const ctl = async (runId: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => {
        try {
            await autopilotAPI.control(runId, action);
            if (current) setRuns(await autopilotAPI.runs(current.id));
        } catch (e) { toast((e as Error).message, 'error'); }
    };

    const decide = async (runId: string, approve: boolean) => {
        try {
            await (approve ? autopilotAPI.approve(runId) : autopilotAPI.reject(runId));
            if (current) setRuns(await autopilotAPI.runs(current.id));
        } catch (e) { toast((e as Error).message, 'error'); }
    };

    const create = async (template?: string) => {
        try { const wf = await autopilotAPI.create({ template }); await load(wf.id); }
        catch (e) { toast((e as Error).message, 'error'); }
    };

    const remove = async () => {
        if (!current || !confirm(`Delete "${current.name}" and its run history?`)) return;
        try { await autopilotAPI.remove(current.id); await load(); } catch (e) { toast((e as Error).message, 'error'); }
    };

    const addNode = (type: WorkflowNodeType) => {
        const id = `n${Date.now()}`;
        setNodes(ns => [...ns, { id, type, position: { x: 80 + ns.length * 30, y: 260 + (ns.length % 4) * 30 }, data: { label: NODE_DEFS[type].label, config: {} } }]);
        setSelectedId(id);
    };

    const selected = nodes.find(n => n.id === selectedId) ?? null;
    const updateSelected = (data: Partial<StudioNode['data']>) =>
        setNodes(ns => ns.map(n => (n.id === selectedId ? { ...n, data: { ...n.data, ...data } } : n)));
    const setConfig = (key: string, value: unknown) =>
        updateSelected({ config: { ...(selected?.data.config ?? {}), [key]: value } });

    const runDetail = useMemo(() => runs.find(r => r.id === openRun) ?? null, [runs, openRun]);

    if (error) return (
        <div className="card" style={{ maxWidth: 640, margin: '40px auto', padding: 28 }}>
            <h1 style={{ fontSize: '1.2rem', fontWeight: 800, marginBottom: 8 }}>Autopilot Studio</h1>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem' }}>
                Couldn't reach the HireMap API ({error}). Autopilot needs the backend running and a signed-in account.
            </p>
        </div>
    );

    return (
        <div style={{ maxWidth: 1400, margin: '0 auto' }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 16, gap: 16, flexWrap: 'wrap' }}>
                <div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 4 }}>Autopilot Studio</h1>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
                        Build your career agent: discover → match → draft → <b>your approval</b> → track. Uses the model in <Link to="/settings/ai" style={{ color: 'var(--color-primary)' }}>AI settings</Link>.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {templates.map(t => (
                        <button key={t.key} className="btn-secondary" title={t.description} onClick={() => create(t.key)} style={{ fontSize: '0.75rem' }}>
                            <Plus size={12} /> {t.name}
                        </button>
                    ))}
                    <button className="btn-secondary" onClick={() => create()} style={{ fontSize: '0.75rem' }}><Plus size={12} /> Blank</button>
                </div>
            </div>

            {!current ? (
                <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-secondary)' }}>
                    Pick a prebuilt workflow above to start.
                </div>
            ) : (
                <>
                    {/* Toolbar */}
                    <div className="card" style={{ padding: 12, marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select className="input" style={{ width: 200 }} aria-label="Workflow" value={current.id}
                            onChange={e => selectWorkflow(workflows.find(w => w.id === e.target.value) ?? null)}>
                            {workflows.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </select>
                        <input className="input" style={{ width: 220 }} aria-label="Workflow name" value={current.name}
                            onChange={e => setCurrent({ ...current, name: e.target.value })} />
                        <select className="input" style={{ width: 130 }} aria-label="Schedule" value={current.schedule}
                            onChange={e => setCurrent({ ...current, schedule: e.target.value as Workflow['schedule'] })}>
                            {['manual', 'hourly', 'daily', 'weekly'].map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.8rem' }}>
                            <input type="checkbox" checked={current.enabled} onChange={e => save({ enabled: e.target.checked })} />
                            Schedule active
                        </label>
                        <div style={{ flex: 1 }} />
                        <button className="btn-secondary" onClick={() => save()}><Save size={14} /> Save</button>
                        <button className="btn-primary" onClick={run}><Play size={14} /> Run now</button>
                        <button className="btn-secondary" onClick={remove} aria-label="Delete workflow"><Trash2 size={14} /></button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr 260px', gap: 12, marginBottom: 16 }}>
                        {/* Palette */}
                        <div className="card" style={{ padding: 12 }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Add node</div>
                            {(Object.keys(NODE_DEFS) as WorkflowNodeType[]).map(t => {
                                const { icon: Icon, color, label } = NODE_DEFS[t];
                                return (
                                    <button key={t} onClick={() => addNode(t)} title={NODE_DEFS[t].hint} style={{
                                        display: 'flex', gap: 8, alignItems: 'center', width: '100%', padding: '7px 8px', marginBottom: 4,
                                        background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 8,
                                        color: 'var(--color-text-primary)', fontSize: '0.75rem', cursor: 'pointer', textAlign: 'left',
                                    }}>
                                        <Icon size={13} color={color} /> {label}
                                    </button>
                                );
                            })}
                        </div>

                        {/* Canvas */}
                        <div className="card" style={{ height: 460, padding: 0, overflow: 'hidden' }}>
                            <ReactFlow
                                nodes={nodes} edges={edges} nodeTypes={nodeTypes} forceColorMode="dark" fitView
                                onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
                                onNodeClick={(_, n) => setSelectedId(n.id)} onPaneClick={() => setSelectedId(null)}
                                deleteKeyCode={['Backspace', 'Delete']}
                            >
                                <Background />
                                <Controls />
                            </ReactFlow>
                        </div>

                        {/* Inspector */}
                        <div className="card" style={{ padding: 14 }}>
                            {!selected ? (
                                <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                                    Click a node to configure it. Drag from a node's right dot to another node to connect. Select and press Delete to remove.
                                </p>
                            ) : (
                                <>
                                    <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 4 }}>{NODE_DEFS[selected.type as WorkflowNodeType].label}</div>
                                    <p style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginBottom: 12 }}>{NODE_DEFS[selected.type as WorkflowNodeType].hint}</p>
                                    <label style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)' }}>
                                        Label
                                        <input className="input" value={selected.data.label ?? ''} onChange={e => updateSelected({ label: e.target.value })} />
                                    </label>
                                    {NODE_DEFS[selected.type as WorkflowNodeType].fields.map(f => {
                                        const v = selected.data.config?.[f.key];
                                        return (
                                            <label key={f.key} style={{ display: 'block', fontSize: '0.72rem', color: 'var(--color-text-secondary)', marginTop: 10 }}>
                                                {f.kind === 'bool' ? (
                                                    <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                                        <input type="checkbox" checked={v === true} onChange={e => setConfig(f.key, e.target.checked)} /> {f.label}
                                                    </span>
                                                ) : (
                                                    <>
                                                        {f.label}
                                                        {f.kind === 'select' ? (
                                                            <select className="input" value={String(v ?? f.options![0][0])} onChange={e => setConfig(f.key, e.target.value)}>
                                                                {f.options!.map(([val, l]) => <option key={val} value={val}>{l}</option>)}
                                                            </select>
                                                        ) : (
                                                            <input className="input" type={f.kind} value={v === undefined ? '' : String(v)}
                                                                onChange={e => setConfig(f.key, f.kind === 'number' ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value)} />
                                                        )}
                                                    </>
                                                )}
                                            </label>
                                        );
                                    })}
                                </>
                            )}
                        </div>
                    </div>

                    {/* Runs */}
                    <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 12 }}>
                        <div className="card" style={{ padding: 14 }}>
                            <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 10 }}>Runs</div>
                            {!runs.length && <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>No runs yet.</p>}
                            {runs.map(r => (
                                <button key={r.id} onClick={() => setOpenRun(r.id)} style={{
                                    display: 'flex', justifyContent: 'space-between', width: '100%', padding: '8px 10px', marginBottom: 4,
                                    background: openRun === r.id ? 'var(--color-surface-3)' : 'transparent', border: '1px solid var(--color-border)',
                                    borderRadius: 8, color: 'var(--color-text-primary)', fontSize: '0.75rem', cursor: 'pointer',
                                }}>
                                    <span>{new Date(r.createdAt).toLocaleString()}</span>
                                    <span style={{ color: STATUS_COLOR[r.status], fontWeight: 700 }}>{r.status.replace('_', ' ')}</span>
                                </button>
                            ))}
                        </div>

                        <div className="card" style={{ padding: 16 }}>
                            {!runDetail ? <p style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>Select a run to see its log, jobs and drafts.</p> : (
                                <>
                                    {runDetail.status === 'WAITING_APPROVAL' && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12, marginBottom: 14, borderRadius: 8, background: 'var(--color-amber-dim)' }}>
                                            <UserCheck size={18} color="#f59e0b" />
                                            <span style={{ flex: 1, fontSize: '0.82rem' }}>Review the jobs and drafts below. Approving adds them to your tracker. Nothing is sent or submitted.</span>
                                            <button className="btn-primary" onClick={() => decide(runDetail.id, true)}>Approve</button>
                                            <button className="btn-secondary" onClick={() => decide(runDetail.id, false)}>Reject</button>
                                        </div>
                                    )}
                                    <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                                        {runDetail.status === 'RUNNING' && <button className="btn-secondary" onClick={() => ctl(runDetail.id, 'pause')}>Pause</button>}
                                        {runDetail.status === 'PAUSED' && <button className="btn-secondary" onClick={() => ctl(runDetail.id, 'resume')}>Resume</button>}
                                        {runDetail.status === 'FAILED' && <button className="btn-secondary" onClick={() => ctl(runDetail.id, 'retry')}>Retry from the failed step</button>}
                                        {['RUNNING', 'PAUSED', 'WAITING_APPROVAL', 'FAILED'].includes(runDetail.status) && <button className="btn-secondary" onClick={() => ctl(runDetail.id, 'cancel')}>Cancel run</button>}
                                    </div>
                                    <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: 6 }}>Log</div>
                                    <ol style={{ fontSize: '0.75rem', margin: '0 0 14px', paddingLeft: 18, color: 'var(--color-text-secondary)' }}>
                                        {runDetail.log.map((l, i) => (
                                            <li key={i}><b style={{ color: l.type === 'error' ? 'var(--color-danger)' : 'var(--color-text-primary)' }}>{l.type}</b> — {l.msg}{l.attempt && l.attempt > 1 ? ` (attempt ${l.attempt})` : ''}{l.ms != null ? ` · ${l.ms} ms` : ''}</li>
                                        ))}
                                    </ol>
                                    {!!runDetail.context.jobs?.length && (
                                        <>
                                            <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: 6 }}>Jobs ({runDetail.context.jobs.length})</div>
                                            <table style={{ width: '100%', fontSize: '0.75rem', borderCollapse: 'collapse', marginBottom: 14 }}>
                                                <tbody>
                                                    {runDetail.context.jobs.map(j => (
                                                        <tr key={j.id} style={{ borderTop: '1px solid var(--color-border)' }}>
                                                            <td style={{ padding: 6 }}><b>{j.title}</b> · {j.company} · {j.location}</td>
                                                            <td style={{ padding: 6 }}>{j.score ?? '–'}%</td>
                                                            <td style={{ padding: 6, color: 'var(--color-text-muted)' }} title={`Missing: ${j.missing?.join(', ') || 'none'}`}>
                                                                {j.source} · posted {new Date(j.postedAt).toLocaleDateString()}
                                                            </td>
                                                            <td style={{ padding: 6 }}>
                                                                <a href={j.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-accent)' }}>
                                                                    Original <ExternalLink size={11} />
                                                                </a>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </>
                                    )}
                                    {!!runDetail.context.drafts?.length && (
                                        <>
                                            <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: 6 }}>Drafts — review before using</div>
                                            {runDetail.context.drafts.map((d, i) => {
                                                const job = runDetail.context.jobs.find(j => j.id === d.jobId);
                                                return (
                                                    d.kind === 'package' ? (
                                                        <div key={i} style={{ marginBottom: 6, fontSize: '0.78rem' }}>
                                                            Package prepared · {job ? `${job.title} @ ${job.company}` : d.jobId} — <a href={`#/prepare?job=${d.jobId}`} style={{ color: 'var(--color-accent)' }}>review and approve changes</a>
                                                        </div>
                                                    ) : (
                                                    <details key={i} style={{ marginBottom: 6, fontSize: '0.78rem' }}>
                                                        <summary style={{ cursor: 'pointer' }}>{d.kind.replace('_', ' ')} · {job ? `${job.title} @ ${job.company}` : d.jobId}</summary>
                                                        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', background: 'var(--color-surface-2)', padding: 10, borderRadius: 8, marginTop: 6 }}>{d.text}</pre>
                                                    </details>
                                                    )
                                                );
                                            })}
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
