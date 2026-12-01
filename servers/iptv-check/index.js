/* iptv-check — probe IPTV streams and whole M3U playlists over MCP.
 * Statuses: live (server answered 2xx/3xx), dead (404/410/5xx — confirmed),
 * unverified (CORS block, network error, timeout, 401/403/429).
 * Unverified is NEVER treated as dead: a stream can fail a browser/server
 * check and still play fine in a player or on another device.
 * Tools: check_stream, check_playlist.
 */
import { z } from "zod";
import { createServer as newMcpServer, text, serveStdio, isMainModule } from "../../shared/mcp.js";

async function probe(url, timeoutMs) {
  const started = Date.now();
  const attempt = async (method, headers) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method,
        headers,
        redirect: "follow",
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let res = await attempt("HEAD");
    if (res.status === 405 || res.status === 501) {
      res = await attempt("GET", { Range: "bytes=0-0" });
    }
    const ms = Date.now() - started;
    if (res.ok || (res.status >= 200 && res.status < 400)) {
      return { status: "live", http_status: res.status, ms, note: `HTTP ${res.status}` };
    }
    if (res.status === 404 || res.status === 410 || res.status >= 500) {
      return { status: "dead", http_status: res.status, ms, note: `HTTP ${res.status}` };
    }
    return {
      status: "unverified",
      http_status: res.status,
      ms,
      note: `HTTP ${res.status} — server answered but access was refused`,
    };
  } catch (err) {
    const ms = Date.now() - started;
    if (err && err.name === "AbortError") {
      return { status: "unverified", http_status: null, ms, note: "Timed out" };
    }
    return { status: "unverified", http_status: null, ms, note: "Network error — could not reach the server" };
  }
}

function parseExtinf(line) {
  const out = { name: "", group: "" };
  const attr = (key) => {
    const m = line.match(new RegExp(key + '="([^"]*)"'));
    return m ? m[1] : "";
  };
  out.group = attr("group-title");
  out.name = attr("tvg-name");
  const comma = line.lastIndexOf(",");
  if (!out.name && comma !== -1) out.name = line.slice(comma + 1).trim();
  return out;
}

function parseM3U(m3uText) {
  const lines = m3uText.split(/\r?\n/);
  const list = [];
  let pending = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      pending = { extinf: line, ...parseExtinf(line) };
      continue;
    }
    if (line.startsWith("#")) continue;
    const item = pending || { extinf: "", name: "", group: "" };
    const name = item.name || line.split("/").filter(Boolean).pop() || line;
    list.push({
      name,
      group: item.group || "Ungrouped",
      url: line,
      extinf: item.extinf || `#EXTINF:-1,${name}`,
      status: "pending",
      ms: null,
      note: "",
    });
    pending = null;
  }
  const seen = new Set();
  for (const ch of list) {
    if (seen.has(ch.url)) {
      ch.status = "duplicate";
      ch.note = "Same URL as an earlier entry";
    } else {
      seen.add(ch.url);
    }
  }
  return list;
}

async function runPool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export function createServer() {
  const server = newMcpServer("iptv-check", "1.0.0");

  server.tool(
    "check_stream",
    "Check one stream URL: returns live, dead, or unverified (with HTTP status, response time, and a note). Only a clear server error (404/410/5xx) counts as dead.",
    {
      url: z.string().url().describe("Stream URL, e.g. https://example.com/live/channel.m3u8"),
      timeout_ms: z.number().int().min(1000).max(30000).default(8000),
    },
    async ({ url, timeout_ms }) => {
      const result = await probe(url, timeout_ms);
      return text({ url, ...result });
    },
  );

  server.tool(
    "check_playlist",
    "Check a whole M3U playlist (up to 200 channels per call): parses it, de-duplicates by URL, probes every stream, and returns a summary, per-channel results, and a clean M3U (live + unverified, de-duplicated).",
    {
      m3u_text: z.string().optional().describe("Raw M3U playlist text. Provide this OR url."),
      url: z.string().url().optional().describe("URL of an M3U playlist to fetch first. Provide this OR m3u_text."),
      timeout_ms: z.number().int().min(1000).max(30000).default(8000),
      concurrency: z.number().int().min(1).max(20).default(10),
    },
    async ({ m3u_text, url, timeout_ms, concurrency }) => {
      if (!m3u_text && !url) {
        throw new Error("Provide m3u_text or url.");
      }
      if (m3u_text && url) {
        throw new Error("Provide only one of m3u_text or url.");
      }
      let playlistText = m3u_text;
      if (url) {
        const res = await fetch(url, { redirect: "follow" });
        if (!res.ok) throw new Error(`Could not fetch playlist: HTTP ${res.status}`);
        playlistText = await res.text();
      }
      const channels = parseM3U(playlistText);
      if (channels.length === 0) throw new Error("No channels found in the playlist.");
      if (channels.length > 200) {
        throw new Error(`Playlist has ${channels.length} channels; this tool handles up to 200 per call. Split it and call again.`);
      }
      const toCheck = channels.filter((c) => c.status !== "duplicate");
      await runPool(toCheck, concurrency, async (ch) => {
        const result = await probe(ch.url, timeout_ms);
        ch.status = result.status;
        ch.ms = result.ms;
        ch.note = result.note;
      });
      const count = (s) => channels.filter((c) => c.status === s).length;
      const kept = [];
      const seen = new Set();
      for (const ch of channels) {
        if (ch.status !== "live" && ch.status !== "unverified") continue;
        if (seen.has(ch.url)) continue;
        seen.add(ch.url);
        kept.push(ch);
      }
      const cleanM3u = ["#EXTM3U", ...kept.flatMap((ch) => [ch.extinf, ch.url])].join("\n") + "\n";
      return text({
        summary: {
          total: channels.length,
          live: count("live"),
          dead: count("dead"),
          unverified: count("unverified"),
          duplicates: count("duplicate"),
        },
        channels: channels.map((c) => ({
          name: c.name,
          group: c.group,
          url: c.url,
          status: c.status,
          ms: c.ms,
          note: c.note,
        })),
        clean_m3u: cleanM3u,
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
