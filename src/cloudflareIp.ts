// The caller's address when mcp.cituna.com is behind Cloudflare's proxy. The hop
// our edge sees is then a Cloudflare address, so every caller would share one
// refusal budget per Cloudflare location. Same rule as api/src/cloudflareIp.ts.
import { isIP } from "node:net";

// Pinned 2026-11-28 from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6.
// CLOUDFLARE_IP_RANGES (comma-separated CIDRs) replaces the list.
export const CLOUDFLARE_RANGES_AS_OF = "2026-11-28";
export const CLOUDFLARE_IP_RANGES: readonly string[] = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

type Cidr = { bytes: Uint8Array; bits: number };

function v4Bytes(s: string): Uint8Array | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    if (!/^(0|[1-9]\d{0,2})$/.test(parts[i])) return null;
    const n = Number(parts[i]);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function v6Bytes(input: string): Uint8Array | null {
  let s = input;
  const last = s.lastIndexOf(":");
  if (s.slice(last + 1).includes(".")) {
    const v4 = v4Bytes(s.slice(last + 1));
    if (!v4) return null;
    s = `${s.slice(0, last + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 2 && head.length + tail.length > 7) return null;
  const groups = halves.length === 2 ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/i.test(groups[i])) return null;
    const n = parseInt(groups[i], 16);
    out[2 * i] = n >> 8;
    out[2 * i + 1] = n & 0xff;
  }
  return out;
}

/** Trimmed, zone id dropped, and an IPv4-mapped IPv6 address (::ffff:a.b.c.d) as plain IPv4. */
export function normalizeIp(ip: unknown): string {
  const s = String(ip ?? "").trim().replace(/%.*$/, "");
  const b = s.includes(":") ? v6Bytes(s) : null;
  if (b && b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
  return s;
}

function parseCidr(s: string): Cidr | null {
  const [addr, bitsText, extra] = s.trim().split("/");
  if (extra !== undefined || !addr) return null;
  const bytes = addr.includes(":") ? v6Bytes(addr) : v4Bytes(addr);
  if (!bytes) return null;
  const bits = bitsText === undefined ? bytes.length * 8 : /^\d{1,3}$/.test(bitsText) ? Number(bitsText) : -1;
  return bits >= 0 && bits <= bytes.length * 8 ? { bytes, bits } : null;
}

let cache: { source: string; ranges: Cidr[] } | null = null;
function ranges(): Cidr[] {
  const source = String(process.env.CLOUDFLARE_IP_RANGES || "").trim();
  if (cache?.source === source) return cache.ranges;
  let parsed = source ? source.split(",").filter((s) => s.trim()).map(parseCidr).filter((c): c is Cidr => !!c) : [];
  if (source && !parsed.length) console.warn("[clientIp] CLOUDFLARE_IP_RANGES has no valid CIDR; using the pinned list");
  if (!parsed.length) parsed = CLOUDFLARE_IP_RANGES.map(parseCidr).filter((c): c is Cidr => !!c);
  cache = { source, ranges: parsed };
  return parsed;
}

export function isCloudflareIp(ip: string): boolean {
  const v = normalizeIp(ip);
  const bytes = v.includes(":") ? v6Bytes(v) : v4Bytes(v);
  if (!bytes) return false;
  return ranges().some((c) => {
    if (c.bytes.length !== bytes.length) return false;
    for (let i = 0, left = c.bits; left > 0; i++, left -= 8) {
      const mask = left >= 8 ? 0xff : (0xff << (8 - left)) & 0xff;
      if ((bytes[i] & mask) !== (c.bytes[i] & mask)) return false;
    }
    return true;
  });
}

/** CF-Connecting-IP when `peer` (the hop our own edge saw) is a Cloudflare address
 *  and the header holds one valid IP; `peer` unchanged otherwise. */
export function clientIpBehindCloudflare(peer: string, cfConnectingIp: string | string[] | undefined): string {
  if (!isCloudflareIp(peer)) return peer;
  const cf = normalizeIp(Array.isArray(cfConnectingIp) ? cfConnectingIp.join(",") : cfConnectingIp);
  return isIP(cf) ? cf : peer;
}
