/* trending — what's hot on GitHub right now, over MCP. No token needed.
 * Uses the public Search API (unauthenticated: 10 search requests/minute).
 * "Trending" honestly means most-starred NEW repositories — GitHub has no
 * official trending API. An NSFW content filter (same word list as
 * github-trending-daily) keeps every list shareable.
 * Tools: get_trending_today, get_trending_by_language, get_trending_week.
 */
import { z } from "zod";
import { createServer as newMcpServer, text, serveStdio, isMainModule } from "../../shared/mcp.js";

const API = "https://api.github.com/search/repositories";
const HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "mcp-server-pack/trending",
};

const NSFW_PATTERNS = [
  /nsfw/i,
  /uncensored/i,
  /\bporn\b/i,
  /\bhentai\b/i,
  /\berotic\b/i,
  /\badult\b/i,
  /\bxxx\b/i,
];

const LANGUAGES = [
  "JavaScript",
  "Python",
  "TypeScript",
  "Go",
  "Rust",
  "Java",
  "C",
  "C++",
  "C#",
  "Ruby",
  "PHP",
  "Kotlin",
  "Swift",
  "Dart",
  "HTML",
  "CSS",
  "Shell",
];

function isNsfwRepo(r) {
  const haystack = `${r.full_name || ""} ${r.description || ""}`;
  return NSFW_PATTERNS.some((p) => p.test(haystack));
}

function daysAgoISO(days) {
  return new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

async function searchNewRepos({ since, language, perPage }) {
  const parts = [`created:>=${since}`];
  if (language) parts.push(`language:${language}`);
  const url = `${API}?q=${encodeURIComponent(parts.join(" "))}&sort=stars&order=desc&per_page=${Math.min(30, perPage + 10)}`;
  const res = await fetch(url, { headers: HEADERS });
  if (res.status === 403) {
    throw new Error(
      "GitHub Search API rate limit reached (10 unauthenticated searches/minute). Wait a minute and try again.",
    );
  }
  if (!res.ok) throw new Error(`GitHub Search API error: HTTP ${res.status}`);
  const data = await res.json();
  const clean = (data.items || []).filter((r) => !isNsfwRepo(r)).slice(0, perPage);
  return clean.map((r) => ({
    full_name: r.full_name,
    description: r.description,
    language: r.language,
    stars: r.stargazers_count,
    created_at: r.created_at,
    html_url: r.html_url,
  }));
}

export function createServer() {
  const server = newMcpServer("trending", "1.0.0");

  server.tool(
    "get_trending_today",
    "Today's most-starred NEW GitHub repositories (created in the last 24 hours), most-starred first. NSFW repos are filtered out.",
    {
      per_page: z.number().int().min(1).max(10).default(10).describe("How many repos (1-10)"),
    },
    async ({ per_page }) => {
      const repos = await searchNewRepos({ since: daysAgoISO(1), perPage: per_page });
      return text({ date: daysAgoISO(0), window: "last 24 hours", count: repos.length, repos });
    },
  );

  server.tool(
    "get_trending_by_language",
    "Most-starred NEW GitHub repositories in one programming language (created in the last 24 hours). NSFW repos are filtered out.",
    {
      language: z.enum(LANGUAGES).describe("Programming language"),
      per_page: z.number().int().min(1).max(10).default(5).describe("How many repos (1-10)"),
    },
    async ({ language, per_page }) => {
      const repos = await searchNewRepos({ since: daysAgoISO(1), language, perPage: per_page });
      return text({ date: daysAgoISO(0), language, window: "last 24 hours", count: repos.length, repos });
    },
  );

  server.tool(
    "get_trending_week",
    "This week's most-starred NEW GitHub repositories (created in the last 7 days), most-starred first. NSFW repos are filtered out.",
    {
      per_page: z.number().int().min(1).max(10).default(10).describe("How many repos (1-10)"),
    },
    async ({ per_page }) => {
      const repos = await searchNewRepos({ since: daysAgoISO(7), perPage: per_page });
      return text({ date: daysAgoISO(0), window: "last 7 days", count: repos.length, repos });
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
