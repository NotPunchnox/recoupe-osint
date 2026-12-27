import { safeFetch, makeResult } from "../utils.js";

export const name = "Sous-domaines & IP (HackerTarget)";
export const kinds = ["domain", "ip"];

// Passive DNS database, keyless with a small daily quota per client. Errors and
// quota messages come back as plain text with HTTP 200, hence strict parsing.

const HOST = /^(?=.{1,253}$)[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i;
const MAX = 100;

/** "host,ip" lines → pairs under the domain. */
export function parseHostSearch(text, domain) {
  return String(text)
    .split("\n")
    .map((l) => l.trim().toLowerCase().split(","))
    .filter(
      ([host, ip, extra]) =>
        ip && extra === undefined && HOST.test(host) &&
        /^[0-9a-f.:]+$/.test(ip) &&
        (host === domain || host.endsWith(`.${domain}`))
    );
}

/** One host per line → hosts; any error text yields nothing. */
export function parseReverseIp(text) {
  return String(text).split("\n").map((l) => l.trim().toLowerCase()).filter((l) => HOST.test(l));
}

export async function run(parts) {
  const target = parts.domain || parts.ip;
  if (!target) return [];
  const tool = parts.domain ? "hostsearch" : "reverseiplookup";
  const res = await safeFetch(
    `https://api.hackertarget.com/${tool}/?q=${encodeURIComponent(target)}`,
    { timeout: 12000, headers: { Accept: "text/plain" } }
  );
  if (!res.ok) return [];
  const text = await res.text();
  const list = parts.domain
    ? parseHostSearch(text, target).map(([host, ip]) => `${host} (${ip})`)
    : parseReverseIp(text);
  if (!list.length) return [];
  return [
    makeResult({
      source: name,
      title: parts.domain
        ? `${list.length} hôte(s) sous ${target}`
        : `${list.length} domaine(s) hébergé(s) sur ${target}`,
      subtitle: "Base DNS passive : la cible n'est pas contactée",
      confidence: "medium",
      fields: { [parts.domain ? "hôtes" : "domaines"]: list.slice(0, MAX).join(", ") },
    }),
  ];
}
