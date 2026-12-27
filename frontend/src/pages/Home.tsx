import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';

const wrap: React.CSSProperties = { maxWidth: 760, margin: '0 auto', padding: '0 20px' };
const h2: React.CSSProperties = { fontSize: '1.15rem', margin: '36px 0 8px' };
const p: React.CSSProperties = { color: 'var(--color-text-muted)', lineHeight: 1.65, fontSize: '0.92rem', margin: '0 0 10px' };
const code: React.CSSProperties = { display: 'block', background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: 8, padding: '10px 12px', fontFamily: 'monospace', fontSize: '0.8rem', overflowX: 'auto', whiteSpace: 'pre' };

export default function Home() {
  const { user } = useAuth();
  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-bg)', color: 'var(--color-text)', paddingBottom: 60 }}>
      <header style={{ ...wrap, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 20px' }}>
        <b>HireMap</b>
        <Link to={user ? '/settings' : '/auth'} style={{ color: 'var(--color-primary)', textDecoration: 'none', fontSize: '0.9rem' }}>{user ? 'Settings' : 'Sign in'}</Link>
      </header>
      <main style={wrap}>
        <h1 style={{ fontSize: '2rem', lineHeight: 1.2, margin: '40px 0 12px' }}>A career agent that knows what you can prove.</h1>
        <p style={p}>Paste a job. HireMap checks the mandatory eligibility rules, maps each requirement to evidence from your resume and your actual GitHub code, and tells you where the gaps are and how to position what you already have. It works in Telegram and in your AI assistant.</p>
        <Link to={user ? '/settings' : '/auth'}><button style={{ padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--color-primary)', color: '#fff', cursor: 'pointer', fontSize: '0.9rem' }}>{user ? 'Go to settings' : 'Get started'}</button></Link>

        <h2 style={h2}>The problem</h2>
        <p style={p}>Job boards rank by keywords. They do not tell you whether you meet the mandatory criteria, which of your projects actually prove a requirement, or what to fix before you apply. Generic AI resume tools make this worse by inventing experience.</p>

        <h2 style={h2}>What HireMap does</h2>
        <p style={p}>Every fact in your profile is labelled verified, self-reported or inferred, and only your own facts are used. Inferred items never count. A fit score is an estimate from the posting text, not a chance of being shortlisted, and an eligibility failure is reported separately from it. Nothing is sent to an employer; anything that records an outcome asks you first.</p>

        <h2 style={h2}>Use it in Telegram</h2>
        <p style={p}>Sign in, open Settings, choose Connect Telegram, and send the code to the bot. Then paste a job description or link, or use /analyze, /jobs, /resume, /apply, /track, /interview, /brief and /stats.</p>

        <h2 style={h2}>Use it in your AI assistant (MCP)</h2>
        <p style={p}>HireMap ships an MCP server with seven tools: get_profile, get_project_evidence, analyze_job, tailor_application, prepare_interview, get_application_history and update_application. Run it on your machine and add it to a compatible assistant, for example Claude Desktop:</p>
        <span style={code}>{`{\n  "mcpServers": {\n    "hiremap": {\n      "command": "node",\n      "args": ["dist/mcp/main.js"],\n      "cwd": "<path to HireMap/backend>",\n      "env": { "HIREMAP_TOKEN": "<create in Settings>", "DATABASE_URL": "...", "JWT_SECRET": "..." }\n    }\n  }\n}`}</span>

        <h2 style={h2}>Your data</h2>
        <p style={p}>Your profile, evidence and applications are stored in a database only HireMap's server can reach, and each user can only read their own rows. Your AI provider key is stored encrypted. HireMap does not read your email. You can download everything or delete your account from Settings at any time.</p>
      </main>
    </div>
  );
}
