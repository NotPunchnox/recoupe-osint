import { safeFetch, makeResult } from "../utils.js";

export const name = "Fuites du site (HIBP)";
export const kinds = ["domain"];

// Public breach catalogue of HaveIBeenPwned: no key needed. Lists the breaches
// the SITE itself suffered, without any information about its users.
export async function run(parts) {
  if (!parts.domain) return [];
  const res = await safeFetch(
    `https://haveibeenpwned.com/api/v3/breaches?domain=${encodeURIComponent(parts.domain)}`
  );
  if (!res.ok) return [];
  const list = await res.json().catch(() => null);
  if (!Array.isArray(list)) return [];
  return list.map((b) =>
    makeResult({
      source: name,
      title: b.Title,
      subtitle: `Fuite le ${b.BreachDate} · ${(Number(b.PwnCount) || 0).toLocaleString("fr-FR")} comptes`,
      url: `https://haveibeenpwned.com/PwnedWebsites#${encodeURIComponent(b.Name)}`,
      confidence: b.IsVerified ? "high" : "medium",
      fields: {
        "données exposées": (b.DataClasses || []).join(", "),
        vérifiée: b.IsVerified ? "oui" : "non",
      },
    })
  );
}
