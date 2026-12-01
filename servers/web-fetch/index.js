/* web-fetch — fetch a web page as readable text over MCP.
 * Only http(s), only text-ish content types, 10 s timeout, 8,000 chars
 * by default (max 50,000). HTML tags are stripped; scripts and styles
 * are removed first. Tool: fetch_url.
 */
import { z } from "zod";
import { createServer as newMcpServer, text, serveStdio, isMainModule } from "../../shared/mcp.js";

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function createServer() {
  const server = newMcpServer("web-fetch", "1.0.0");

  server.tool(
    "fetch_url",
    "Fetch a web page and return its readable text (HTML stripped). Only http(s) URLs and text content types.",
    {
      url: z.string().url().describe("Page URL, e.g. https://example.com"),
      max_chars: z.number().int().min(100).max(50000).default(8000),
    },
    async ({ url, max_chars }) => {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only http:// and https:// URLs are allowed.");
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      let res;
      try {
        res = await fetch(url, {
          redirect: "follow",
          signal: ctrl.signal,
          headers: { "User-Agent": "mcp-server-pack/web-fetch" },
        });
      } catch (err) {
        throw new Error(
          err && err.name === "AbortError" ? "Timed out after 10 seconds." : "Could not reach the page.",
        );
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get("content-type") || "";
      if (!/text\/|json|xml/i.test(contentType)) {
        throw new Error(`Not a text page (content-type: ${contentType}).`);
      }
      const raw = await res.text();
      const cleaned = /html/i.test(contentType) ? stripHtml(raw) : raw;
      const truncated = cleaned.length > max_chars;
      return text({
        url,
        status: res.status,
        content_type: contentType,
        chars: cleaned.length,
        truncated,
        text: truncated ? cleaned.slice(0, max_chars) : cleaned,
      });
    },
  );

  return server;
}

if (isMainModule(import.meta.url)) {
  serveStdio(createServer()).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
