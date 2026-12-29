// What a connected chat is told when the API turns a scan down on purpose: a 429 with a
// code (cadenceVerdict in api/server.ts). Worded as a rate limit, it invited a retry that
// could only be refused again.
import { planRefusal } from "./planRefusal.js";

const utc = (v: unknown): string | null => {
  const at = new Date(typeof v === "string" ? v : NaN);
  return Number.isNaN(at.getTime()) ? null : `${at.toISOString().replace("T", " ").slice(0, 16)} UTC`;
};

/** The refusal in plain words, or null when the 429 is a real rate limit. */
export function scanRefusal(body: any): string | null {
  if (body?.code === "ondemand_exhausted") {
    return `Scan refused (ondemand_exhausted), nothing was used: ${planRefusal(body, "")}`;
  }
  if (body?.code !== "cadence_scan_done") return null;
  const last = utc(body.lastScannedAt);
  const next = utc(body.nextRunAt);
  return [
    `Scan refused (cadence_scan_done), nothing was used: this brand was already scanned ${last ? `at ${last}` : "in the last 12 hours"} and its prompts and market have not changed since.`,
    `A retry gets the same answer. The finished audit is in list_audits${next ? `, and the next scheduled scan is ${next}` : ""}.`,
    "A fresh reading sooner than that is started in the Cituna app and uses one on-demand scan.",
  ].join(" ");
}
