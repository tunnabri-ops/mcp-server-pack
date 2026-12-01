/* Shared helpers for every server in the pack.
 * Each server module exports createServer() and runs over stdio when
 * executed directly. The Vercel route in api/mcp/[server].js reuses the
 * same factory over Streamable HTTP (stateless: a fresh server per
 * request, no session storage).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { pathToFileURL } from "node:url";

export function createServer(name, version) {
  return new McpServer({ name, version });
}

/** Wrap a value as an MCP text result. */
export function text(content) {
  const str = typeof content === "string" ? content : JSON.stringify(content, null, 2);
  return { content: [{ type: "text", text: str }] };
}

/** Run a server over stdio (local use: Claude Desktop, Cursor, Claude Code). */
export async function serveStdio(server) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

/** True when this module is the file Node was started with. */
export function isMainModule(importMetaUrl) {
  if (!process.argv[1]) return false;
  try {
    return importMetaUrl === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

/** Build a Vercel serverless handler for one server factory. */
export function httpHandler(createServerFn) {
  return async (req, res) => {
    try {
      if (req.method !== "POST") {
        res.status(405).json({
          error: "Method not allowed. POST a JSON-RPC request to this endpoint.",
        });
        return;
      }
      const body = await readJsonBody(req);
      const server = createServerFn();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, // stateless: no session storage on serverless
      });
      res.on("close", () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: String(err && err.message ? err.message : err) });
      }
    }
  };
}
