// list_keywords, list_audits and competitor_discovery against the shapes the API
// really answers with, a failed read included.
// Run: cd mcp && npx tsx src/keywordsAndRivals.test.ts
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { CitunaClient } from "./client.js";
import { TOOLS, createCitunaServer, rivalNamesIn } from "./tools.js";

let passed = 0;
const failures: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log("  PASS " + name); }
  catch (e) { failures.push(name); console.error("  FAIL " + name + "\n    " + (e as Error).message); }
}

type Reply = { status?: number; body: unknown } | ((init: any) => unknown);
const hits: { path: string; body: any }[] = [];
let routes: Record<string, Reply> = {};
const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: any, init: any) => {
  const path = new URL(String(url)).pathname;
  const body = init?.body ? JSON.parse(init.body) : undefined;
  hits.push({ path, body });
  const r = routes[path];
  const out = typeof r === "function" ? { body: r(body) } : r ?? { status: 404, body: { error: "Cannot reach " + path } };
  return new Response(JSON.stringify(out.body), { status: (out as any).status ?? 200, headers: { "content-type": "application/json" } });
};
const backend = new CitunaClient({ baseUrl: "http://backend.test", apiKey: "cituna_sk_test" });
const server = createCitunaServer(backend, { apiUrl: "http://backend.test", noCredentialsMessage: "no creds" });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const mcp = new Client({ name: "keywords-test", version: "0" });
await server.connect(serverTransport);
await mcp.connect(clientTransport);
async function raw(name: string, args: Record<string, unknown>) {
  hits.length = 0;
  return (await mcp.callTool({ name, arguments: args })) as any;
}
async function call(name: string, args: Record<string, unknown>) {
  const res = await raw(name, args);
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
  return JSON.parse(res.content[0].text);
}
const paths = () => hits.map((h) => h.path);

// What GET /api/seo/snapshots answers: each reading sits under `data` (api seoSnapshots.toView).
const rank = (keyword: string, position: number | null) => ({ keyword, data: { keyword, position, url: position ? `https://acme.com/${position}` : null }, fetchedAt: "2026-12-20T00:00:00.000Z", previous: null });
const snapshots = (ranks: unknown[] = [], items: unknown[] | null = null) => ({
  body: { domain: "acme.com", authority: null, backlinks: null, keywords: items ? { data: { items }, fetchedAt: "2026-12-01T00:00:00.000Z", previous: null } : null, rank: ranks },
});
const board = (queries: unknown[]) => ({ body: { configured: true, connected: true, state: "ok", queries } });
const q = (query: string, impressions: number, position = 30, aiStyle: string | null = null) => ({ query, impressions, clicks: 0, position, aiStyle });
const noStates = () => ({ states: {} });

try {
  console.log("\nlist_keywords");

  await test("a stored rank check is reported with its position, page and day", async () => {
    routes = { "/api/seo/snapshots": snapshots([rank("crm for dentists", 3), rank("dental crm", null)]), "/api/seo/keywords-gsc": board([]), "/api/seo/keyword-state": noStates };
    const out = await call("list_keywords", { domain: "acme.com" });
    const [ranked, absent] = out.keywords;
    assert.equal(ranked.ranking, "#3");
    assert.equal(ranked.position, 3);
    assert.equal(ranked.url, "https://acme.com/3");
    assert.equal(ranked.positionCheckedAt, "2026-12-20T00:00:00.000Z");
    assert.equal(absent.position, null);
    assert.match(absent.ranking, /^not in top 20, and no Search Console impressions/);
  });

  await test("the Keywords page's Search Console searches are listed, most searched first", async () => {
    routes = {
      "/api/seo/snapshots": snapshots(),
      "/api/seo/keywords-gsc": board([q("dental crm", 40, 22.44), q("crm for dentists", 300), q("rare search", 2), q("yes please", 90, 9, "short_reply")]),
      "/api/seo/keyword-state": () => ({ states: { "crm for dentists": { stage: "none", existingUrl: "https://acme.com/crm" }, "dental crm": { stage: "none" } } }),
    };
    const out = await call("list_keywords", { domain: "acme.com" });
    assert.deepEqual(out.keywords.map((k: any) => k.keyword), ["crm for dentists", "dental crm"]);
    assert.deepEqual(out.keywords[1].searchConsole, { position: 22.4, impressions: 40, clicks: 0 });
    assert.equal(out.keywords[1].ranking, "#22.4 (Search Console, 28-day average)");
    assert.equal(out.chatStyleSearches, 1, "a chat message is counted, not offered as a keyword");
    assert.ok(!paths().includes("/api/integrations/gsc/query"), "the daily copy is enough: no extra metered read");
    const gaps = await call("list_keywords", { domain: "acme.com", stage: "none" });
    assert.deepEqual(gaps.keywords.map((k: any) => k.keyword), ["dental crm", "crm for dentists"], "a search with a page behind it goes last");
  });

  await test("a stored keyword past the board's cap still gets its Search Console position", async () => {
    routes = {
      "/api/seo/snapshots": snapshots([rank("deep term", null)]),
      "/api/seo/keywords-gsc": board(Array.from({ length: 250 }, (_, i) => q(`term ${i}`, 500 - i))),
      "/api/integrations/gsc/query": () => ({ configured: true, rows: [{ query: "deep term", position: 75.2, impressions: 6, clicks: 0 }], range: { startDate: "", endDate: "" } }),
      "/api/seo/keyword-state": (body: any) => ({ states: Object.fromEntries(body.keywords.map((k: string) => [k, { stage: "queued" }])) }),
    };
    const out = await call("list_keywords", { domain: "acme.com", stage: "queued" });
    const states = hits.filter((h) => h.path === "/api/seo/keyword-state");
    assert.deepEqual(states.map((h) => h.body.keywords.length), [250, 1], "the API answers 250 keywords a call, so the rest go in a second one");
    assert.equal(out.count, 251, "no keyword is left at a stage nobody looked up");
    assert.equal(out.keywords.length, 100);
    assert.match(out.truncated, /251 keywords match; showing 100\. Pass limit/);
    const all = await call("list_keywords", { domain: "acme.com", limit: 250 });
    assert.equal(all.keywords[0].keyword, "deep term", "without a stage, checked keywords lead");
    assert.equal(all.keywords[0].ranking, "#75.2 (Search Console, 28-day average)");
    assert.match(all.truncated, /showing 250\. Pass stage/, "never asks for a limit already at its most");
  });

  await test("without Search Console the stored rows are still listed, and the note says why", async () => {
    for (const reply of [
      { body: { configured: true, connected: false, state: "not_connected", queries: [], message: "Google Search Console is not connected for this workspace." } },
      { body: { configured: false, connected: false, state: "fetch_failed", queries: [] } },
      { status: 402, body: { error: "limit", reason: "limit_reached", tool: "gsc", used: 5, limit: 5 } },
      { status: 403, body: { error: "This connection cannot use that." } },
    ]) {
      routes = { "/api/seo/snapshots": snapshots([rank("dental crm", null)]), "/api/seo/keywords-gsc": reply, "/api/seo/keyword-state": noStates };
      const out = await call("list_keywords", { domain: "acme.com" });
      assert.equal(out.count, 1);
      assert.equal(out.keywords[0].ranking, "not in top 20", "nobody looked at Search Console, so nothing is said about it");
      assert.match(out.searchConsoleNote, /searches are missing/);
      if ((reply.body as any).state === "fetch_failed") assert.match(out.searchConsoleNote, /could not be read just now/, "an outage is not a missing connection");
    }
  });

  await test("includeSearchConsole:false reads stored data only", async () => {
    routes = { "/api/seo/snapshots": snapshots([rank("dental crm", 7)]), "/api/seo/keyword-state": noStates };
    const out = await call("list_keywords", { domain: "acme.com", includeSearchConsole: false });
    assert.deepEqual(paths(), ["/api/seo/snapshots", "/api/seo/keyword-state"]);
    assert.equal(out.searchConsoleJoined, null);
  });

  await test("an empty board says what is missing and never points at a control the app does not have", async () => {
    routes = { "/api/seo/snapshots": snapshots(), "/api/seo/keywords-gsc": board([]) };
    const out = await call("list_keywords", { domain: "acme.com" });
    assert.equal(out.count, 0);
    assert.match(out.message, /No rank check or search volume is stored/);
    assert.match(out.message, /no search with 5 or more impressions/);
    assert.doesNotMatch(out.message, /Add them/);
    const stored = await call("list_keywords", { domain: "acme.com", includeSearchConsole: false });
    assert.match(stored.message, /built from Search Console/);
    routes = { "/api/seo/snapshots": snapshots(), "/api/seo/keywords-gsc": board([q("yes please", 90, 9, "short_reply")]) };
    const chat = await call("list_keywords", { domain: "acme.com" });
    assert.match(chat.message, /no other search with 5 or more impressions .* than the 1 worded like a chat message/);
  });

  await test("a stored read that failed is an error, not an empty board", async () => {
    routes = { "/api/seo/snapshots": { status: 500, body: { error: "Could not load the stored rank and keyword readings right now. Please try again in a moment." } } };
    const res = await raw("list_keywords", { domain: "acme.com" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /Could not load the stored rank/);
  });

  console.log("\nlist_audits");

  await test("one brand's audits come from its own history, newest first, without pitch scans", async () => {
    routes = {
      "/api/history": { body: { configured: true, ok: true, scans: Array.from({ length: 30 }, (_, i) => ({ _id: "a" + i, domain: "client-a.com" })) } },
      "/api/history/client-b.com": { body: { configured: true, ok: true, scans: [{ _id: "b1", domain: "client-b.com", score: 40 }, { _id: "b2", domain: "client-b.com", score: 61 }, { _id: "p1", domain: "client-b.com", prospect: true }] } },
    };
    const one = await call("list_audits", { domain: "https://www.client-b.com/" });
    assert.deepEqual(one.audits.map((a: any) => a.scanId), ["b2", "b1"]);
    assert.equal(one.count, 2);
    assert.equal((await call("list_audits", {})).count, 30);
  });

  await test("a history the server could not read is an error, never zero audits", async () => {
    const failed = { body: { configured: true, ok: false, scans: [], message: "Couldn't load your audit history." } };
    routes = { "/api/history": failed, "/api/history/client-b.com": failed };
    for (const args of [{}, { domain: "client-b.com" }]) {
      const res = await raw("list_audits", args);
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /Couldn't load your audit history/);
    }
  });

  console.log("\ncompetitor_discovery");

  const LONG = "how do i check whether chatgpt cites my competitors instead of my own product pages?";
  const rivals = (history: Reply, queries: string[]): typeof routes => ({
    "/api/projects": { body: { brands: [{ domain: "client-b.com", name: "Client B", competitors: ["Semrush"] }] } },
    "/api/entity-roles": { body: { roles: [] } },
    "/api/history": { body: { configured: true, ok: true, scans: [{ _id: "a1", domain: "client-a.com" }] } },
    "/api/history/client-b.com": history,
    "/api/scan/b2": { body: { result: { stage1: { competitors_cited: [{ brand: "Peec AI", count: 4 }] } } } },
    "/api/integrations/gsc/query": { body: { configured: true, rows: queries.map((query) => ({ query, impressions: 16, clicks: 0, position: 9 })), range: { startDate: "", endDate: "" } } },
  });

  await test("names come whole from short comparison searches, and never from a sentence", () => {
    assert.deepEqual(rivalNamesIn(LONG), []);
    assert.deepEqual(rivalNamesIn("rank math alternatives"), ["rank math"]);
    assert.deepEqual(rivalNamesIn("otterly vs profound"), ["otterly", "profound"]);
    assert.deepEqual(rivalNamesIn("best free alternatives to otterly.ai 2026"), ["otterly"]);
    assert.deepEqual(rivalNamesIn("who are the competitors of hubspot?"), ["hubspot"]);
    assert.deepEqual(rivalNamesIn("rank math alternatives for agencies"), ["rank math"]);
    assert.deepEqual(rivalNamesIn("profound compared to chatgpt"), ["profound"], "an engine is not a rival");
    assert.deepEqual(rivalNamesIn("alternatives to ahrefs for agencies"), ["ahrefs"], "who it is for is not part of the name");
    assert.deepEqual(rivalNamesIn("best crm for dentists vs hubspot"), ["hubspot"]);
    assert.deepEqual(rivalNamesIn("copy ai alternatives"), ["copy ai"], "never the bare word the name starts with");
    for (const generic of ["seo tool alternatives", "find competitors", "free competitor analysis tool", "alternatives for small business", "gemini vs claude", "my competitors", "crm software"]) {
      assert.deepEqual(rivalNamesIn(generic), [], generic);
    }
  });

  await test("the newest audit of the brand itself is read, however many other brands were scanned since", async () => {
    routes = rivals({ body: { configured: true, ok: true, scans: [{ _id: "b1" }, { _id: "b2" }] } }, [LONG, "rank math alternatives", "semrush vs profound", "peec ai alternatives"]);
    const out = await call("competitor_discovery", { domain: "client-b.com" });
    assert.deepEqual(out.sourcesRead, ["engine answers", "search queries"]);
    assert.deepEqual(out.candidates.map((c: any) => c.name).sort(), ["Peec AI", "profound", "rank math"]);
    assert.deepEqual(out.candidates.find((c: any) => c.name === "Peec AI").seenIn, ["engine answers", "search queries"], "one company, one row");
  });

  await test("audits that could not be read say so, and do not send anyone to run a scan", async () => {
    routes = rivals({ body: { configured: true, ok: false, scans: [], message: "Couldn't load this brand's scan history." } }, []);
    const failed = await call("competitor_discovery", { domain: "client-b.com" });
    assert.match(failed.partialNote, /could not be read just now/);
    assert.doesNotMatch(failed.partialNote, /run a scan first/);
    routes = rivals({ body: { configured: true, ok: true, scans: [] } }, []);
    const none = await call("competitor_discovery", { domain: "client-b.com" });
    assert.match(none.partialNote, /run a scan first/);
  });
  console.log("\nWhat clients are told about how old an answer is");

  await test("the grid tools explain answered_on, and no tool says every engine is asked daily", () => {
    const about = (name: string) => TOOLS.find((t) => t.name === name)!;
    for (const name of ["get_visibility", "get_engine_answers"]) assert.match(about(name).description!, /`answered_on`/, name);
    assert.doesNotMatch(about("set_prompts").description!, /every day/);
    const engine = (about("get_engine_answers").inputSchema.properties as any).engine.description as string;
    assert.match(engine, /Grok, Google AI Overviews or Google AI Mode\. /, "each engine is listed once");
  });
} finally {
  await mcp.close();
  await server.close();
  globalThis.fetch = realFetch;
}
console.log("\n" + passed + " passed, " + failures.length + " failed");
if (failures.length) process.exit(1);
