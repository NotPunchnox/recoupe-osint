import { safeFetch, makeResult } from "../utils.js";

export const name = "urlscan.io";
export const kinds = ["domain", "ip"];

// Public scans already archived by urlscan.io (keyless search). Read-only: this
// never submits a new scan, so the target is not contacted.

const uniq = (list) => [...new Set(list.filter(Boolean))].slice(0, 15).join(", ");

/** Archived scans → one summary result. */
export function parseScans(data, target) {
  const scans = Array.isArray(data?.results) ? data.results : [];
  if (!scans.length) return [];
  const pages = scans.map((s) => s.page || {});
  const last = scans[0];
  const total = Number(data.total) || scans.length;
  return [
    makeResult({
      source: name,
      title: `${total.toLocaleString("fr-FR")}${data.has_more ? "+" : ""} scan(s) public(s) de ${target}`,
      subtitle: last.task?.time ? `Dernier scan le ${last.task.time.slice(0, 10)}` : null,
      url: last._id ? `https://urlscan.io/result/${last._id}/` : null,
      confidence: "high",
      fields: {
        domaines: uniq(pages.map((p) => p.domain)),
        "titres de page": uniq(pages.map((p) => p.title)),
        "adresses IP": uniq(pages.map((p) => p.ip)),
        hébergeur: uniq(pages.map((p) => p.asnname)),
        serveur: uniq(pages.map((p) => p.server)),
      },
    }),
  ];
}

export async function run(parts) {
  const target = parts.domain || parts.ip;
  if (!target) return [];
  const query = parts.domain ? `page.domain:"${target}"` : `page.ip:"${target}"`;
  const res = await safeFetch(
    `https://urlscan.io/api/v1/search/?q=${encodeURIComponent(query)}&size=50`,
    { timeout: 12000 }
  );
  if (!res.ok) return [];
  return parseScans(await res.json().catch(() => null), target);
}
