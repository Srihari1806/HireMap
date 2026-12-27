import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORKFLOWS } from '../services/n8n.js';

// Static checks on the importable workflow files (they run from backend/ so ../n8n/workflows is the repo's n8n folder).
// These prove the files are well formed and agree with the backend; they do not prove n8n executes them. That needs an n8n instance.
const DIR = path.resolve(process.cwd(), '../n8n/workflows');
interface Node { name: string; type: string; parameters: Record<string, unknown>; retryOnFail?: boolean; onError?: string; credentials?: Record<string, unknown> }
interface Wf { name: string; nodes: Node[]; connections: Record<string, { main: { node: string }[][] }> }
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort() : [];
const load = (f: string): Wf => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as Wf;

describe('n8n workflow files', () => {
  test('exactly the four workflows exist', () => assert.equal(files.length, 4, `found ${files.join(', ') || 'none'} in ${DIR}`));

  const agentSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/routes/agent.ts'), 'utf8');
  const routes = [...agentSrc.matchAll(/router\.(get|post|put)\('([^']+)'/g)].map((m) => `${m[1]!.toUpperCase()} /api/agent${m[2]}`);

  for (const f of files) {
    const wf = load(f);
    test(`${f}: valid graph, every path ends in a response`, () => {
      const names = wf.nodes.map((n) => n.name);
      assert.equal(new Set(names).size, names.length, 'node names are unique');
      for (const [from, c] of Object.entries(wf.connections)) {
        assert.ok(names.includes(from), `connection from unknown node ${from}`);
        for (const outs of c.main) for (const o of outs) assert.ok(names.includes(o.node), `connection to unknown node ${o.node}`);
      }
      const triggers = wf.nodes.filter((n) => /webhook$|scheduleTrigger$/.test(n.type) && n.type !== 'n8n-nodes-base.respondToWebhook');
      assert.ok(triggers.length >= 1);
      // every webhook-started path must finish at a Respond to Webhook node, so the caller is never left waiting
      for (const w of wf.nodes.filter((n) => n.type === 'n8n-nodes-base.webhook')) {
        const seen = new Set<string>(); const stack = [w.name]; const terminals: string[] = [];
        while (stack.length) {
          const cur = stack.pop()!; if (seen.has(cur)) continue; seen.add(cur);
          const next = (wf.connections[cur]?.main ?? []).flat().map((o) => o.node);
          if (!next.length) terminals.push(cur); else stack.push(...next);
        }
        for (const t of terminals) assert.equal(wf.nodes.find((n) => n.name === t)!.type, 'n8n-nodes-base.respondToWebhook', `${w.name} path ends at ${t}`);
      }
    });

    test(`${f}: webhooks are authenticated and match the backend's path`, () => {
      for (const w of wf.nodes.filter((n) => n.type === 'n8n-nodes-base.webhook')) {
        assert.equal(w.parameters['authentication'], 'headerAuth'); assert.equal(w.parameters['responseMode'], 'responseNode'); assert.equal(w.parameters['httpMethod'], 'POST');
        assert.ok(WORKFLOWS.some((n) => `hiremap-${n}` === w.parameters['path']), `unexpected webhook path ${String(w.parameters['path'])}`);
      }
    });

    test(`${f}: HTTP steps retry, have an error branch, forward the user token, and call routes that exist`, () => {
      for (const n of wf.nodes.filter((x) => x.type === 'n8n-nodes-base.httpRequest')) {
        assert.equal(n.retryOnFail, true, `${n.name} retries`); assert.equal(n.onError, 'continueErrorOutput', `${n.name} has an error output`);
        assert.ok((wf.connections[n.name]?.main[1] ?? []).length > 0 || n.name === 'Compose briefs', `${n.name} error output is wired`);
        // expressions can contain '?' and '}', so replace them before reading the path
        const url = String(n.parameters['url']).replace(/\{\{.*?\}\}/g, ':id');
        const m = /\/api\/agent(\/[^?]*)/.exec(url); assert.ok(m, `${n.name} calls /api/agent`);
        const pathOnly = m![1]!;
        const method = String(n.parameters['method']);
        assert.ok(routes.includes(`${method} /api/agent${pathOnly}`), `${n.name}: ${method} /api/agent${pathOnly} is not a route in agent.ts`);
        if (!n.name.startsWith('Compose')) assert.match(JSON.stringify(n.parameters), /x-user-token/, `${n.name} forwards the user's token`);
        else assert.equal(n.parameters['genericAuthType'], 'httpHeaderAuth');
      }
    });

    test(`${f}: no secrets are embedded`, () => {
      const raw = fs.readFileSync(path.join(DIR, f), 'utf8');
      assert.doesNotMatch(raw, /eyJ[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|\b\d{8,}:[A-Za-z0-9_-]{30,}/);
      for (const n of wf.nodes) for (const c of Object.values(n.credentials ?? {})) assert.equal((c as { id: string }).id, 'REPLACE_ME');
    });
  }
});
