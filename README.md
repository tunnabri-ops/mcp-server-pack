# 🔌 MCP Server Pack

Five production-ready [MCP](https://modelcontextprotocol.io) servers in one repo. Point Claude, Cursor, or VS Code at an endpoint and your AI assistant can use the tools — no install, no API keys.

**Live demo:** https://mcp-server-pack.vercel.app

## Servers

| Server | Endpoint | Tools |
|---|---|---|
| **github-insights** | `POST /api/mcp/github-insights` | `get_user_profile`, `list_repos`, `get_repo_stats`, `search_repositories` |
| **iptv-check** | `POST /api/mcp/iptv-check` | `check_stream`, `check_playlist` |
| **bangla-tools** | `POST /api/mcp/bangla-tools` | `to_bangla_digits`, `to_english_digits`, `bangla_date` |
| **web-fetch** | `POST /api/mcp/web-fetch` | `fetch_url` |
| **trending** | `POST /api/mcp/trending` | `get_trending_today`, `get_trending_by_language`, `get_trending_week` |

### github-insights
Public GitHub data, no token needed. Profile, repo lists, full repo stats (stars, forks, issues, license, languages), and keyword repository search with an optional language filter.

### iptv-check
Probe streams and whole M3U playlists. `check_playlist` parses a playlist, de-duplicates by URL, probes every stream, and returns a summary, per-channel results, and a clean M3U (live + unverified, de-duplicated, up to 200 channels per call).

**The one rule that matters: unverified ≠ dead.** A stream is marked dead only on a clear server error (404/410/5xx). A stream the check cannot confirm (CORS block, network error, timeout, 401/403/429) is *unverified* — it may still play fine in a player or on another device, so it is kept in the clean export, never deleted.

### bangla-tools
Bangla digits both ways, and the Bangla (Bangabda) calendar — Bangladesh official calendar, 2019 revision. Example: 21 February 2026 → **8 Falgun 1432**; 14 April 2026 → **1 Boishakh 1433**.

### web-fetch
Fetch a page as readable text (HTML stripped, up to 50,000 chars). Only `http(s)`, only text content types, 10 s timeout.

### trending
What's hot on GitHub right now: most-starred new repositories today, per language, or this week. Same public Search API and NSFW filter as [github-trending-daily](https://github.com/tunnabri-ops/github-trending-daily) — "trending" honestly means most-starred new repos, since GitHub has no official trending API.

## Use it hosted (no install)

Add a server to `claude_desktop_config.json` (see [`examples/claude_desktop_config.json`](examples/claude_desktop_config.json)):

```json
{
  "mcpServers": {
    "github-insights": {
      "url": "https://mcp-server-pack.vercel.app/api/mcp/github-insights"
    }
  }
}
```

Swap the name and the last path segment for any other server. The endpoints speak Streamable HTTP, so they also work with Cursor, VS Code, and any MCP client that supports remote servers.

## Use it locally (stdio)

```bash
git clone https://github.com/tunnabri-ops/mcp-server-pack.git
cd mcp-server-pack
npm install
node servers/github-insights/index.js
```

Local config for Claude Desktop is in [`examples/claude_desktop_config.local.json`](examples/claude_desktop_config.local.json) — replace `/path/to/mcp-server-pack` with the real path.

## Test it

```bash
npm test
```

The smoke test boots every server over stdio and calls every tool for real — GitHub's public API, real test streams, and example.com. No mocks.

## Project layout

```
servers/
  github-insights/index.js   # get_user_profile, list_repos, get_repo_stats, search_repositories
  iptv-check/index.js        # check_stream, check_playlist
  bangla-tools/index.js      # digits + Bangla calendar
  web-fetch/index.js         # fetch_url
  trending/index.js          # get_trending_today, get_trending_by_language, get_trending_week
shared/mcp.js                # server factory, stdio runner, Vercel HTTP handler
api/mcp/[server].js          # Vercel serverless endpoint (Streamable HTTP, stateless)
public/index.html            # landing page served at /
examples/                    # Claude Desktop configs (hosted + local)
scripts/test-servers.mjs     # stdio smoke test for all servers
```

Each server module exports `createServer()` and runs over stdio when executed directly, so the same code serves both transports.

## Honest limits

- **GitHub tools** use the public API without a token: 60 requests/hour per IP (repository search: 10 searches/minute). Add a token if you need more (not built in — the servers are deliberately token-free).
- **Stream checks** run from the server, not your device — a link marked unverified may still play for you.
- **Bangla calendar** follows the 2019 Bangladesh revision; dates before 14 April 1987 get a warning because the old calendar can differ by a day.
- **check_playlist** handles up to 200 channels per call; split bigger playlists.

## License

MIT — see [LICENSE](LICENSE).
