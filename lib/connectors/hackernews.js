import { safeFetch, makeResult } from "../utils.js";
import { makeProfile, hrefsOf } from "../profile.js";

export const name = "Hacker News";
export const kinds = ["username"];

// HN escapes slashes inside href attributes.
const stripEntities = (s) => String(s || "").replace(/&#x2F;/gi, "/");

export async function run(parts) {
  if (!parts.username) return [];

  const res = await safeFetch(
    `https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(parts.username)}.json`
  );
  if (!res.ok) return [];
  const u = await res.json();
  if (!u || !u.id) return [];

  return [
    makeResult({
      source: name,
      title: u.id,
      subtitle: `Karma : ${u.karma} · inscrit le ${new Date(
        u.created * 1000
      ).toLocaleDateString("fr-FR")}`,
      url: `https://news.ycombinator.com/user?id=${encodeURIComponent(u.id)}`,
      confidence: "high",
      account: { platform: "Hacker News", handle: u.id },
      profile: makeProfile({ bio: u.about, links: hrefsOf(stripEntities(u.about)) }),
      fields: {
        about: u.about ? u.about.replace(/<[^>]+>/g, "").slice(0, 200) : null,
        submitted: (u.submitted || []).length,
      },
    }),
  ];
}
