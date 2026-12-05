/* Smoke test: boots every server over stdio, runs initialize +
 * tools/list, then calls every tool with real arguments and checks
 * the answers. No mocks — GitHub, the test streams, and example.com
 * are all hit for real. Run: npm test
 */
import { spawn } from "node:child_process";
import http from "node:http";

let passed = 0;
let failed = 0;
const failures = [];

function check(label, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  PASS ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.log(`  FAIL ${label} ${detail}`);
  }
}

class McpClient {
  constructor(file) {
    this.proc = spawn("node", [file], { stdio: ["pipe", "pipe", "pipe"] });
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    this.stderr = "";
    this.proc.stdout.on("data", (chunk) => this.onData(chunk));
    this.proc.stderr.on("data", (chunk) => { this.stderr += chunk; });
  }

  onData(chunk) {
    this.buffer += chunk.toString("utf8");
    let idx;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
      // notifications / server requests are ignored
    }
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout waiting for ${method} (stderr: ${this.stderr.slice(0, 300)})`));
      }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  async callTool(name, args) {
    const result = await this.request("tools/call", { name, arguments: args });
    const text = (result.content || []).map((c) => c.text || "").join("\n");
    if (result.isError) throw new Error(`tool ${name} returned an error: ${text}`);
    return text;
  }

  async close() {
    this.proc.kill();
    await new Promise((r) => {
      this.proc.once("exit", r);
      setTimeout(r, 2000);
    });
  }
}

async function testServer(label, file, fn) {
  console.log(`\n== ${label} (${file}) ==`);
  const client = new McpClient(file);
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "mcp-server-pack-test", version: "1.0.0" },
    });
    check("initialize returns serverInfo", Boolean(init && init.serverInfo && init.serverInfo.name));
    client.notify("notifications/initialized");
    const list = await client.request("tools/list", {});
    check("tools/list returns tools", Array.isArray(list.tools) && list.tools.length > 0);
    console.log(`  tools: ${list.tools.map((t) => t.name).join(", ")}`);
    await fn(client);
  } catch (err) {
    check(`server runs (${label})`, false, String(err && err.message ? err.message : err));
  } finally {
    await client.close();
  }
}

const SAMPLE_M3U = (base) => `#EXTM3U
#EXTINF:-1 tvg-name="Mux Test" group-title="Demo",Mux Test
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8
#EXTINF:-1 tvg-name="Dead Channel" group-title="Demo",Dead Channel
${base}/nope.m3u8
#EXTINF:-1 tvg-name="Mux Test copy" group-title="Demo",Mux Test copy
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`;

await testServer("github-insights", "servers/github-insights/index.js", async (c) => {
  const profile = JSON.parse(await c.callTool("get_user_profile", { username: "octocat" }));
  check("get_user_profile octocat", profile.login === "octocat", JSON.stringify(profile).slice(0, 200));
  const repos = JSON.parse(await c.callTool("list_repos", { username: "octocat", per_page: 2 }));
  check("list_repos returns 2 repos", Array.isArray(repos) && repos.length === 2 && Boolean(repos[0].full_name));
  const stats = JSON.parse(await c.callTool("get_repo_stats", { owner: "octocat", repo: "Spoon-Knife" }));
  check("get_repo_stats Spoon-Knife", stats.full_name === "octocat/Spoon-Knife");
  const found = JSON.parse(await c.callTool("search_repositories", { query: "tetris", limit: 3 }));
  check("search_repositories returns repos sorted by stars",
    Array.isArray(found.repos) && found.repos.length > 0 && found.repos.length <= 3 &&
    Boolean(found.repos[0].full_name) && Boolean(found.repos[0].html_url) &&
    typeof found.repos[0].stars === "number" &&
    (found.repos.length < 2 || found.repos[0].stars >= found.repos[1].stars),
    JSON.stringify(found).slice(0, 200));
  const rustFound = JSON.parse(await c.callTool("search_repositories", { query: "http server", language: "Rust", limit: 3 }));
  check("search_repositories language filter",
    Array.isArray(rustFound.repos) && rustFound.repos.length > 0 &&
    rustFound.repos.every((r) => r.language === "Rust"),
    JSON.stringify(rustFound).slice(0, 200));
  const recent = JSON.parse(await c.callTool("search_repositories", { query: "tetris", sort: "updated", limit: 2 }));
  check("search_repositories sort by updated",
    Array.isArray(recent.repos) && recent.repos.length > 0 && Boolean(recent.repos[0].updated_at));
});

await testServer("iptv-check", "servers/iptv-check/index.js", async (c) => {
  // Local server for deterministic 200/404 answers (the sandbox's
  // egress proxy makes Node fetch to some hosts hang; curl answers
  // the same URLs in 0.3s, so this is an environment quirk, not a bug).
  const srv = http.createServer((req, res) => {
    if (req.url === "/live.m3u8") {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      res.end("#EXTM3U\n");
    } else {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const localLive = JSON.parse(await c.callTool("check_stream", { url: `${base}/live.m3u8` }));
    check("check_stream local 200 is live", localLive.status === "live", JSON.stringify(localLive));
    const localDead = JSON.parse(await c.callTool("check_stream", { url: `${base}/nope.m3u8` }));
    check("check_stream local 404 is dead", localDead.status === "dead", JSON.stringify(localDead));
    const live = JSON.parse(await c.callTool("check_stream", { url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }));
    check("check_stream mux is live (real network)", live.status === "live", JSON.stringify(live));
    const playlist = JSON.parse(await c.callTool("check_playlist", { m3u_text: SAMPLE_M3U(base) }));
    check("check_playlist summary", playlist.summary.total === 3 && playlist.summary.live === 1 && playlist.summary.dead === 1 && playlist.summary.duplicates === 1, JSON.stringify(playlist.summary));
    check("clean_m3u keeps live, drops dead, dedupes",
      playlist.clean_m3u.includes("test-streams.mux.dev") &&
      !playlist.clean_m3u.includes("/nope.m3u8") &&
      (playlist.clean_m3u.match(/test-streams\.mux\.dev/g) || []).length === 1);
  } finally {
    srv.close();
  }
});

await testServer("bangla-tools", "servers/bangla-tools/index.js", async (c) => {
  const bn = JSON.parse(await c.callTool("to_bangla_digits", { text: "2026" }));
  check("to_bangla_digits 2026 -> ২০২৬", bn.output === "২০২৬", bn.output);
  const en = JSON.parse(await c.callTool("to_english_digits", { text: "২০২৬" }));
  check("to_english_digits ২০২৬ -> 2026", en.output === "2026", en.output);
  const cases = [
    ["2026-02-21", "8 Falgun 1432", "৮ ফাল্গুন ১৪৩২"],
    ["2026-04-14", "1 Boishakh 1433", "১ বৈশাখ ১৪৩৩"],
    ["2026-12-16", "1 Poush 1433", "১ পৌষ ১৪৩৩"],
    ["2026-03-26", "12 Choitro 1432", "১২ চৈত্র ১৪৩২"],
    ["2024-02-29", "16 Falgun 1430", "১৬ ফাল্গুন ১৪৩০"],
    ["2026-02-15", "2 Falgun 1432", "২ ফাল্গুন ১৪৩২"],
    ["2026-02-04", "21 Magh 1432", "২১ মাঘ ১৪৩২"],
  ];
  for (const [date, enExpected, bnExpected] of cases) {
    const d = JSON.parse(await c.callTool("bangla_date", { date }));
    check(`bangla_date ${date} -> ${enExpected}`, d.formatted_en === enExpected && d.formatted_bn === bnExpected, `${d.formatted_en} / ${d.formatted_bn}`);
  }
});

await testServer("web-fetch", "servers/web-fetch/index.js", async (c) => {
  const page = JSON.parse(await c.callTool("fetch_url", { url: "https://example.com" }));
  check("fetch_url example.com", page.status === 200 && page.text.includes("Example Domain"), page.text.slice(0, 120));
});

await testServer("trending", "servers/trending/index.js", async (c) => {
  const today = JSON.parse(await c.callTool("get_trending_today", { per_page: 3 }));
  check("get_trending_today returns repos", Array.isArray(today.repos) && today.repos.length > 0 && Boolean(today.repos[0].full_name), JSON.stringify(today).slice(0, 200));
  check("get_trending_today has no NSFW repos", !today.repos.some((r) => /nsfw|uncensored/i.test(`${r.full_name} ${r.description || ""}`)));
  const rust = JSON.parse(await c.callTool("get_trending_by_language", { language: "Rust", per_page: 2 }));
  check("get_trending_by_language Rust", rust.language === "Rust" && Array.isArray(rust.repos));
  const week = JSON.parse(await c.callTool("get_trending_week", { per_page: 3 }));
  check("get_trending_week returns repos", Array.isArray(week.repos) && week.repos.length > 0 && week.window === "last 7 days");
});

console.log(`\n${passed} passed, ${failed} failed.`);
if (failures.length) {
  console.log("Failures:", failures.join("; "));
  process.exit(1);
}
