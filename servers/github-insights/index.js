/* github-insights — public GitHub data over MCP. No token needed.
 * Uses the public REST API (unauthenticated: 60 requests/hour per IP;
 * repository search uses the Search API: 10 searches/minute).
 * Tools: get_user_profile, list_repos, get_repo_stats, search_repositories.
 */
import { z } from "zod";
import { createServer as newMcpServer, text, serveStdio, isMainModule } from "../../shared/mcp.js";

const API = "https://api.github.com";
const HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "mcp-server-pack/github-insights",
};

async function gh(
  path,
  rateLimitMessage = "GitHub rate limit reached (60 unauthenticated requests/hour). Wait a while or run with a token.",
) {
  const res = await fetch(API + path, { headers: HEADERS });
  if (res.status === 404) throw new Error("Not found on GitHub (check the name and spelling).");
  if (res.status === 403) {
    throw new Error(rateLimitMessage);
  }
  if (!res.ok) throw new Error(`GitHub API error: HTTP ${res.status}`);
  return res.json();
}

export function createServer() {
  const server = newMcpServer("github-insights", "1.0.0");

  server.tool(
    "get_user_profile",
    "Get a GitHub user's public profile: name, bio, public repo count, followers, following, account age.",
    { username: z.string().min(1).describe("GitHub username, e.g. octocat") },
    async ({ username }) => {
      const u = await gh(`/users/${encodeURIComponent(username)}`);
      return text({
        login: u.login,
        name: u.name,
        bio: u.bio,
        company: u.company,
        location: u.location,
        blog: u.blog,
        public_repos: u.public_repos,
        followers: u.followers,
        following: u.following,
        created_at: u.created_at,
        html_url: u.html_url,
        avatar_url: u.avatar_url,
      });
    },
  );

  server.tool(
    "list_repos",
    "List a user's public repositories, newest activity first.",
    {
      username: z.string().min(1).describe("GitHub username, e.g. octocat"),
      per_page: z.number().int().min(1).max(100).default(30).describe("How many repos (1-100)"),
      sort: z.enum(["created", "updated", "pushed", "full_name"]).default("updated"),
    },
    async ({ username, per_page, sort }) => {
      const repos = await gh(
        `/users/${encodeURIComponent(username)}/repos?per_page=${per_page}&sort=${sort}`,
      );
      return text(
        repos.map((r) => ({
          name: r.name,
          full_name: r.full_name,
          description: r.description,
          language: r.language,
          stars: r.stargazers_count,
          forks: r.forks_count,
          open_issues: r.open_issues_count,
          updated_at: r.updated_at,
          html_url: r.html_url,
          topics: r.topics,
        })),
      );
    },
  );

  server.tool(
    "get_repo_stats",
    "Full stats for one public repository: stars, forks, watchers, open issues, license, languages, topics.",
    {
      owner: z.string().min(1).describe("Repository owner, e.g. octocat"),
      repo: z.string().min(1).describe("Repository name, e.g. Spoon-Knife"),
    },
    async ({ owner, repo }) => {
      const [r, languages] = await Promise.all([
        gh(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`),
        gh(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`),
      ]);
      return text({
        full_name: r.full_name,
        description: r.description,
        homepage: r.homepage,
        stars: r.stargazers_count,
        forks: r.forks_count,
        watchers: r.watchers_count,
        open_issues: r.open_issues_count,
        license: r.license ? r.license.spdx_id : null,
        default_branch: r.default_branch,
        created_at: r.created_at,
        updated_at: r.updated_at,
        pushed_at: r.pushed_at,
        size_kb: r.size,
        languages,
        topics: r.topics,
        html_url: r.html_url,
      });
    },
  );

  server.tool(
    "search_repositories",
    "Search public GitHub repositories by keyword (public Search API, no token needed). Optional language filter; sort by stars or recent update.",
    {
      query: z.string().min(1).describe("Search keywords, e.g. 'mcp server' or 'tetris'"),
      language: z
        .string()
        .min(1)
        .optional()
        .describe("Optional language filter, e.g. Rust, TypeScript, C++"),
      sort: z.enum(["stars", "updated"]).default("stars").describe("Sort order"),
      limit: z.number().int().min(1).max(10).default(10).describe("How many repos (1-10)"),
    },
    async ({ query, language, sort, limit }) => {
      const parts = [query];
      if (language) {
        // Quote multi-word languages ("Jupyter Notebook") for GitHub's syntax.
        parts.push(language.includes(" ") ? `language:"${language}"` : `language:${language}`);
      }
      const data = await gh(
        `/search/repositories?q=${encodeURIComponent(parts.join(" "))}&sort=${sort}&order=desc&per_page=${limit}`,
        "GitHub Search API rate limit reached (10 unauthenticated searches/minute). Wait a minute and try again.",
      );
      const repos = (data.items || []).map((r) => ({
        name: r.name,
        full_name: r.full_name,
        description: r.description,
        language: r.language,
        stars: r.stargazers_count,
        updated_at: r.updated_at,
        html_url: r.html_url,
      }));
      return text({ total_count: data.total_count, count: repos.length, repos });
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
