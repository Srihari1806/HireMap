import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { connectionsAPI, type GithubRepo } from '../lib/api-client';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';

const card: React.CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, padding: 18, marginBottom: 14 };
const input: React.CSSProperties = { padding: '8px 10px', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 8, color: 'var(--color-text)', fontSize: '0.85rem', minWidth: 220 };
const btn: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, border: '1px solid var(--color-border-light)', background: 'var(--color-surface-2)', color: 'var(--color-text)', cursor: 'pointer', fontSize: '0.82rem' };
const primary: React.CSSProperties = { ...btn, background: 'var(--color-primary)', border: 'none', color: '#fff' };
const note: React.CSSProperties = { fontSize: '0.76rem', color: 'var(--color-text-muted)', margin: '6px 0 10px', lineHeight: 1.5 };
const mono: React.CSSProperties = { fontFamily: 'monospace', fontSize: '0.78rem', background: 'var(--color-surface-2)', padding: '8px 10px', borderRadius: 8, wordBreak: 'break-all', userSelect: 'all' };

export default function Settings() {
  const { toast } = useToast() as { toast: (m: string, t?: string) => void };
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState('');
  const [tg, setTg] = useState<{ code: string; deepLink: string | null; expiresInMinutes: number } | null>(null);
  const [gh, setGh] = useState(''); const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [mcp, setMcp] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast((e as Error).message || 'Something went wrong', 'error'); } finally { setBusy(''); }
  };

  const download = async () => run('export', async () => {
    const data = await connectionsAPI.exportData();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = 'hiremap-export.json'; a.click(); URL.revokeObjectURL(a.href);
  });

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '24px 16px' }}>
      <h1 style={{ fontSize: '1.3rem', margin: '0 0 4px' }}>Settings</h1>
      <p style={note}>Connect HireMap to where you work. Telegram and your AI assistant do the daily work; this page is only for setup.</p>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>1. Your professional profile</h2>
        <p style={note}>Upload your resume, check what was extracted, and set your preferences (roles, locations, salary, graduation year). Nothing counts for matching until you confirm it.</p>
        <Link to="/settings/profile"><button style={primary}>Open profile</button></Link>
      </section>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>2. GitHub project evidence</h2>
        <p style={note}>HireMap reads each public repository's file tree, dependency files and a few entry-point files, then lists what it found. It never reads private repositories.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input style={input} placeholder="GitHub username or profile link" value={gh} onChange={(e) => setGh(e.target.value)} />
          <button style={btn} disabled={!gh.trim() || busy === 'gh'} onClick={() => run('gh', async () => { setRepos((await connectionsAPI.github(gh, false)).repos); })}>Preview</button>
          <button style={primary} disabled={!gh.trim() || busy === 'gh'} onClick={() => run('gh', async () => { const r = await connectionsAPI.github(gh, true); setRepos(r.repos); toast(`Saved evidence from ${r.repos.length} repositories. Review it in your profile.`); })}>Analyse and save</button>
        </div>
        {repos && (repos.length === 0 ? <p style={note}>No public repositories found.</p> : (
          <ul style={{ margin: '12px 0 0', paddingLeft: 18, fontSize: '0.8rem', lineHeight: 1.6 }}>
            {repos.map((r) => <li key={r.url}><b>{r.name}</b>: {r.skills.join(', ') || 'no technologies detected'}{r.signals.length ? `; ${r.signals.join(', ')}` : ''}<span style={{ color: 'var(--color-text-muted)' }}> (read {r.filesRead.length} files)</span></li>)}
          </ul>
        ))}
      </section>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>3. Telegram</h2>
        <p style={note}>Telegram is the main way to use HireMap: paste a job, get eligibility, evidence and gaps, track applications. Nothing is ever sent to an employer without you.</p>
        {tg ? (
          <div>
            <div style={mono}>/start {tg.code}</div>
            <p style={note}>Send this to the HireMap bot within {tg.expiresInMinutes} minutes. It works once. {tg.deepLink && <a href={tg.deepLink} target="_blank" rel="noreferrer" style={{ color: 'var(--color-accent)' }}>Open the bot</a>}</p>
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 8 }}>
          <button style={primary} disabled={busy === 'tg'} onClick={() => run('tg', async () => setTg(await connectionsAPI.telegramCode()))}>{tg ? 'New code' : 'Connect Telegram'}</button>
          <button style={btn} disabled={busy === 'tgu'} onClick={() => run('tgu', async () => { await connectionsAPI.telegramUnlink(); setTg(null); toast('Telegram disconnected'); })}>Disconnect</button>
        </div>
      </section>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>4. Your AI assistant (MCP)</h2>
        <p style={note}>Lets Claude Desktop or any MCP-compatible assistant use your HireMap profile and tools. Run the server on your own machine (<code>npm run mcp</code> in the backend folder) with the token below as <code>HIREMAP_TOKEN</code>. The token acts as you for 90 days, so keep it private.</p>
        {mcp && <div style={{ ...mono, marginBottom: 10 }}>{mcp}</div>}
        <button style={primary} disabled={busy === 'mcp'} onClick={() => run('mcp', async () => setMcp((await connectionsAPI.mcpToken()).token))}>{mcp ? 'Create another token' : 'Create token'}</button>
      </section>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>5. Language model provider</h2>
        <p style={note}>Bring your own key (Gemini, OpenAI, Claude, OpenRouter, Groq). Without one, HireMap still analyses jobs with its deterministic engine; the model only improves wording.</p>
        <Link to="/settings/ai"><button style={btn}>Open provider settings</button></Link>
      </section>

      <section style={card}>
        <h2 style={{ fontSize: '1rem', margin: 0 }}>Your data</h2>
        <p style={note}>Export everything HireMap holds about you, or delete your account. Gmail is not connected yet, so HireMap reads none of your email.</p>
        <button style={btn} disabled={busy === 'export'} onClick={download}>Download my data (JSON)</button>
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--color-border)' }}>
          <p style={note}>Deleting removes your profile, evidence, resumes, applications and settings permanently. Type DELETE to enable the button.</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" />
            <button style={{ ...btn, borderColor: '#b33', color: confirm === 'DELETE' ? '#ff6b6b' : 'var(--color-text-muted)' }} disabled={confirm !== 'DELETE' || busy === 'del'}
              onClick={() => run('del', async () => { await connectionsAPI.deleteAccount(); logout(); navigate('/'); })}>Delete my account</button>
          </div>
        </div>
      </section>
    </div>
  );
}
