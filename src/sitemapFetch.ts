// Reads a brand's own sitemap and robots.txt for gsc_coverage_gap. The hosted MCP
// runs this for any caller, and a sitemap or robots.txt can name any URL, so every
// hop must stay on the brand's own public host: no other host, port or private address.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isInternalIp } from "./refusalLimit.js";

const MAX_HOPS = 3;
const MAX_BYTES = 20 * 1024 * 1024;

type Resolve = (hostname: string) => Promise<string[]>;
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const resolveAll: Resolve = async (hostname) => (await lookup(hostname, { all: true })).map((a) => a.address);

// Private, loopback, link-local, CGNAT and unspecified (isInternalIp), plus multicast,
// broadcast, benchmarking and documentation ranges, and IPv4-mapped IPv6 in hex form.
export function blockedAddress(ip: string): boolean {
  if (isInternalIp(ip)) return true;
  const v = String(ip).trim().toLowerCase();
  if (v.includes(":")) return v === "::" || v.startsWith("::ffff:") || v.startsWith("ff") || v.startsWith("2001:db8");
  const p = v.split(".").map(Number);
  return p[0] >= 224 || (p[0] === 198 && (p[1] === 18 || p[1] === 19));
}

/** The brand's host, or one of its subdomains, on the default port over http(s). */
export function onBrandHost(url: URL, host: string): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.port || url.username || url.password) return false;
  const h = url.hostname.toLowerCase().replace(/^www\./, "");
  return !!host && (h === host || h.endsWith(`.${host}`));
}

async function resolvesPublic(hostname: string, resolve: Resolve): Promise<boolean> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  try {
    const addrs = isIP(bare) ? [bare] : await resolve(bare);
    return addrs.length > 0 && !addrs.some(blockedAddress);
  } catch {
    return false;
  }
}

async function readCapped(r: Response, max: number): Promise<string> {
  if (!r.body) return "";
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= max) { await reader.cancel().catch(() => {}); break; }
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, max));
}

/** GETs `url` as text when it and every redirect hop is on `host`; "" otherwise. */
export async function fetchOwnSiteText(
  url: string,
  host: string,
  opts: { userAgent: string; timeoutMs?: number; resolve?: Resolve; fetchImpl?: FetchLike },
): Promise<string> {
  const resolve = opts.resolve ?? resolveAll;
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init));
  let current: URL;
  try { current = new URL(url); } catch { return ""; }
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!onBrandHost(current, host) || !(await resolvesPublic(current.hostname, resolve))) return "";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10000);
    try {
      const r = await fetchImpl(current.href, { redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": opts.userAgent } });
      if (r.status >= 300 && r.status < 400) {
        const location = r.headers.get("location");
        if (!location) return "";
        current = new URL(location, current);
        continue;
      }
      return r.ok ? await readCapped(r, MAX_BYTES) : "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}
