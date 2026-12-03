/* Vercel serverless endpoint: POST /api/mcp/<server>
 * Serves every server in the pack over Streamable HTTP (stateless).
 * Unknown server names get a 404 with the list of available servers.
 */
import { httpHandler } from "../../shared/mcp.js";
import { createServer as createGithubInsights } from "../../servers/github-insights/index.js";
import { createServer as createIptvCheck } from "../../servers/iptv-check/index.js";
import { createServer as createBanglaTools } from "../../servers/bangla-tools/index.js";
import { createServer as createWebFetch } from "../../servers/web-fetch/index.js";
import { createServer as createTrending } from "../../servers/trending/index.js";

const SERVERS = {
  "github-insights": createGithubInsights,
  "iptv-check": createIptvCheck,
  "bangla-tools": createBanglaTools,
  "web-fetch": createWebFetch,
  trending: createTrending,
};

export default async function handler(req, res) {
  const name = req.query.server;
  const create = SERVERS[name];
  if (!create) {
    res.status(404).json({
      error: `Unknown MCP server: ${name}`,
      available: Object.keys(SERVERS),
    });
    return;
  }
  return httpHandler(create)(req, res);
}
