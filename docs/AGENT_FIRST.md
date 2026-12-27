# HireMap, agent-first: setup and status

Daily use happens in **Telegram** and in your **MCP-compatible AI assistant**. The website only does setup (sign in, profile, GitHub, Telegram link, MCP token, AI provider, export and delete).
Every front door calls the same functions in `backend/src/services/careerTools.ts`, so behaviour is defined once.

## What works (verified in WSL: 202 unit/eval tests, 28 database-backed tests, frontend build)
| Piece | State |
|---|---|
| Professional memory | Facts labelled verified / self-reported / inferred / missing; evidence references; salary preference; export and delete. |
| Project evidence | Reads repo tree, dependency files and up to 3 entry-point files of public repos; stored per user. Tested with mocked GitHub only. |
| MCP server | 7 tools over stdio (`npm run mcp`), bound to one user by a signed token. Tested through a real MCP client against PostgreSQL, including injection and isolation cases. |
| Telegram bot | Webhook with secret check, one-time link codes, 10 commands, natural language, 4 action buttons. Tested with simulated updates; **never run against the real Telegram API**. |
| Website | Landing, sign-in, Settings, Profile, AI provider. About 25 pages and 8 dependencies removed (recoverable from `backup/pre-agent-first`). |

## Set up Telegram (needs you)
1. In Telegram, talk to @BotFather, `/newbot`, copy the token.
2. Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` (random, 32+ chars) on the API host.
3. Register the webhook once (replace the three values):
   `curl "https://api.telegram.org/bot<TOKEN>/setWebhook" -d url=https://<your-api>/api/telegram/webhook -d secret_token=<SECRET>`
4. Sign in on the website, Settings, Connect Telegram, send the shown `/start CODE` to the bot.

## Set up MCP
Settings, Create token. In the backend folder run `npm run build`, then add to Claude Desktop (or any MCP client):
`{"mcpServers":{"hiremap":{"command":"node","args":["dist/mcp/main.js"],"cwd":"<backend path>","env":{"HIREMAP_TOKEN":"<token>","DATABASE_URL":"<url>","JWT_SECRET":"<same as the API>"}}}}`
The server runs on your machine, so it needs your database URL. A hosted, authenticated MCP endpoint is not built.

## Not built or not verified
- **Gmail recruitment-email intelligence:** not built. Needs a Google Cloud OAuth client from you; the Gmail scope would be `gmail.readonly`.
- **Replacement n8n workflows** for discovery, email, brief and feedback: the existing four (candidate-intelligence, opportunity-analysis, feedback, daily-brief) still work through the same backend steps; the new four are not written.
- **Evaluation on your real profile**, latency and token cost: not run. Needs your resume, GitHub username and an LLM key.
- **Prompt-injection tests:** job text is covered (MCP and Telegram tests). README and email injection are not tested yet.
- Real Telegram, real GitHub, a real browser click-through of the new Settings page, and a live n8n import are all unchecked.
- Known weakness: a pasted posting with no title line uses its first line as the title, so titles can be long and the company reads "Unspecified company".
