import { safeFetch, makeResult } from "../utils.js";

export const name = "Certificats (Cert Spotter)";
export const kinds = ["domain"];

// Second view on the Certificate Transparency logs: crt.sh is often overloaded.
// Keyless, limited to unexpired certificates and a small hourly quota.

/** Issuances → sorted unique host names under the domain. */
export function parseIssuances(rows, domain) {
  const out = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    for (const n of r.dns_names || []) {
      const host = String(n).toLowerCase().replace(/^\*\./, "");
      if (host === domain || host.endsWith(`.${domain}`)) out.add(host);
    }
  }
  return [...out].sort();
}

export async function run(parts) {
  if (!parts.domain) return [];
  const res = await safeFetch(
    `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(
      parts.domain
    )}&include_subdomains=true&expand=dns_names`,
    { timeout: 12000 }
  );
  if (!res.ok) return [];
  const hosts = parseIssuances(await res.json().catch(() => null), parts.domain);
  if (!hosts.length) return [];
  return [
    makeResult({
      source: name,
      title: `${hosts.length} nom(s) dans les certificats valides`,
      subtitle: `Certificats TLS en cours pour ${parts.domain}`,
      url: `https://sslmate.com/certspotter/`,
      confidence: "high",
      fields: { subdomains: hosts.slice(0, 100).join(", ") },
    }),
  ];
}
