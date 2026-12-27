import './stdioEnv.js'; // must be first: switches logging to stderr before the logger is created
import dotenv from 'dotenv';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer, verifyMcpToken } from './server.js';
import { prisma } from '../utils/database.js';

// Local MCP server over stdio. Config: DATABASE_URL, JWT_SECRET (same as the API) and HIREMAP_TOKEN (from HireMap settings).
// stdout is the protocol channel, so diagnostics go to stderr only.
dotenv.config();
async function main() {
  let userId: string;
  try { userId = verifyMcpToken(process.env['HIREMAP_TOKEN']); } catch (e) { console.error((e as Error).message); process.exit(1); }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) { console.error('The token belongs to a user that no longer exists.'); process.exit(1); }
  await buildServer(userId).connect(new StdioServerTransport());
  console.error('HireMap MCP server ready (stdio).');
}
main().catch((e) => { console.error('Failed to start:', (e as Error).message); process.exit(1); });
