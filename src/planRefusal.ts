// What a connected chat is told when the plan blocks a call (HTTP 402). The API writes
// these for our own app, with prices and links to buy. OpenAI's plugin rules (5.1) let us
// say why something is unavailable, never show a price or promote an upgrade.
import { plainMessage } from "./plainError.js";

const SELLING = /[$€£]\s?\d|cituna\.com|\/pricing|\bupgrad(?:e|ing)\b|\b(?:choose|pick) a plan\b|\bstart your\b|\bno card needed\b|\bhigher plan\b/i;

/** The same message without its selling parts: "" when nothing else was said. */
export function withoutSelling(text: string): string {
  return text
    .replace(/,? or sooner on a higher plan/gi, "")
    .replace(/, or upgrade,/gi, "")
    // Not "remove a brand": a chat could act on it, and that deletes a customer's history.
    .replace(/\bUpgrade or remove a brand to add another\./g, "Brands are managed in the Cituna app.")
    .replace(/\bUpgrade or ([a-z])/g, (_, c: string) => c.toUpperCase())
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !SELLING.test(sentence))
    .join(" ")
    .trim();
}

/** `planNames` are the plans that include the feature, already in customer words. */
export function planRefusal(body: any, planNames: string): string {
  if (body?.reason === "no_plan") return "This Cituna account has no active plan yet, so this is not available. Its setup is finished in the Cituna app.";
  const said = withoutSelling(plainMessage(body?.error, ""));
  if (said && said !== "Premium plan required") return said;
  return planNames
    ? `This account's plan does not include this. It is part of ${planNames}.`
    : "This is not available on this account's current plan.";
}
