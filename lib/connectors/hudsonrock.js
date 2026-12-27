import { safeFetch, makeResult } from "../utils.js";

export const name = "Infostealers (Hudson Rock)";
export const kinds = ["email", "username", "domain", "ip"];

// Free, keyless exposure-NOTIFICATION API: tells whether an identifier was seen
// on a computer infected by an info-stealer. The API also returns partially
// masked passwords and logins, the machine's name (often the victim's real
// name) and its IP: those are dropped here on purpose and never leave this file.

const API = "https://cavalier.hudsonrock.com/api/json/v2/osint-tools";
const INFO_URL = "https://www.hudsonrock.com/free-tools";
const MAX = 10;

const known = (v) => (v && v !== "Not Found" ? String(v) : null);
const count = (v) => (Number(v) || 0).toLocaleString("fr-FR");

/** Which lookup to run: an email also carries a guessed username, too weak to use. */
export function lookupFor(parts) {
  for (const type of ["email", "domain", "ip", "username"]) {
    if (parts[type]) return { type, value: parts[type] };
  }
  return null;
}

/** Infected machines → results holding exposure metadata only. */
export function parseStealers(data, type) {
  const list = Array.isArray(data?.stealers) ? data.stealers : [];
  // An email is unique; the same username or IP can belong to several people.
  const shared = type !== "email";
  return [...list]
    .sort((a, b) =>
      String(b.date_compromised || "").localeCompare(String(a.date_compromised || ""))
    )
    .slice(0, MAX)
    .map((s, i) => {
      const date = known(s.date_compromised)?.slice(0, 10);
      return makeResult({
        source: name,
        // Numbered: the graph identifies a node by its title.
        title: `Machine infectée n° ${i + 1}${date ? ` · ${date}` : ""}`,
        subtitle: shared
          ? "Identifiant vu sur ce poste : peut concerner un homonyme"
          : "Email enregistré sur un poste infecté par un infostealer",
        url: INFO_URL,
        confidence: shared ? "low" : "high",
        fields: {
          malware: known(s.stealer_family),
          système: known(s.operating_system),
          "services personnels exposés": count(s.total_user_services),
          "services professionnels exposés": count(s.total_corporate_services),
        },
      });
    });
}

/** Domain totals → one summary result (none when the domain was never seen). */
export function parseDomain(data, domain) {
  if (!(Number(data?.total) > 0)) return [];
  return [
    makeResult({
      source: name,
      title: `${count(data.total)} machine(s) infectée(s) liée(s) à ${domain}`,
      subtitle: "Postes où des identifiants pour ce domaine étaient enregistrés",
      url: INFO_URL,
      confidence: "high",
      fields: {
        employés: count(data.employees),
        utilisateurs: count(data.users),
        tiers: count(data.third_parties),
      },
    }),
  ];
}

export async function run(parts) {
  const q = lookupFor(parts);
  if (!q) return [];
  const res = await safeFetch(
    `${API}/search-by-${q.type}?${q.type}=${encodeURIComponent(q.value)}`,
    { timeout: 15000 }
  );
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  return q.type === "domain" ? parseDomain(data, q.value) : parseStealers(data, q.type);
}
