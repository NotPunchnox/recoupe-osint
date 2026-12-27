// Follows the links people put in their own profiles: "my Twitter is…" in a
// bio, declared social accounts, link-in-bio pages. Each cited account becomes
// a result, checked through the platform's API when one exists, and its own bio
// is read in turn. The origin is always stated: a citation is a claim made by
// the citing profile, not proof that both accounts belong to one person.

import { safeFetch, makeResult } from "./utils.js";
import { accountFromUrl } from "./profile.js";
import { platformsAgree } from "./correlate.js";
import { SITES, accountResult } from "./connectors/username-presence.js";
import { GITHUB_SITE, ghHeaders } from "./connectors/github.js";

export const LINKED_NAME = "Comptes liés (bios)";

const MAX_DEPTH = 2;
const MAX_ACCOUNTS = 25;
const BUDGET_MS = 20000; // no new round starts past this
const VERIFIERS = new Map([GITHUB_SITE, ...SITES].map((s) => [s.label, s]));

const HANDLE = "[a-z0-9][a-z0-9._-]{1,38}";
const URLS = /(?:https?:\/\/|(?<![\w@.\/-]))(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"'()\[\],|]+/gi;

const LABELS = [
  ["instagram|insta|ig", "Instagram", (h) => `https://www.instagram.com/${h}`],
  ["twitter|x", "X / Twitter", (h) => `https://x.com/${h}`],
  ["tiktok", "TikTok", (h) => `https://www.tiktok.com/@${h}`],
  ["twitch", "Twitch", (h) => `https://www.twitch.tv/${h}`],
  ["youtube|yt", "YouTube", (h) => `https://www.youtube.com/@${h}`],
  ["github|gh", "GitHub", (h) => `https://github.com/${h}`],
  ["gitlab", "GitLab", (h) => `https://gitlab.com/${h}`],
  ["telegram|tg", "Telegram", (h) => `https://t.me/${h}`],
  ["reddit", "Reddit", (h) => `https://www.reddit.com/user/${h}`],
  ["snapchat|snap", "Snapchat", (h) => `https://www.snapchat.com/add/${h}`],
  ["bluesky|bsky", "Bluesky", (h) => `https://bsky.app/profile/${h.includes(".") ? h : `${h}.bsky.social`}`],
].map(([names, platform, url]) => ({
  platform,
  url,
  // "ig @bob" anywhere, or "ig: bob" when nothing else follows ("github: open
  // source fan" is a sentence, not a handle).
  re: new RegExp(
    `(?<![\\w@./-])(?:${names})\\s*(?:[:=→>|-]\\s*)?@(${HANDLE})` +
      (names === "twitter|x" ? "" : `|(?<![\\w@./-])(?:${names})\\s*[:=→]\\s*(${HANDLE})(?=\\s*(?:$|[|,;•·/]))`),
    "gi"
  ),
}));

// "alt: @bob", "compte principal @bob": another account on the same platform.
const ALT = new RegExp(
  `\\b(?:alt|main|backup|aka|old|second(?:ary)?|(?:autre|ancien|nouveau|second) compte|compte (?:principal|secondaire))` +
    `(?:\\s+(?:account|acct?|compte))?\\s*(?:is|est)?\\s*[:=→>-]?\\s*@(${HANDLE})`,
  "gi"
);
const BARE = new RegExp(`(?<![\\w@./-])@(${HANDLE})(?![\\w@])`, "gi");

const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Handle without usual decorations: notpunchnox, punchnox5827 → punchnox. */
function core(s) {
  const full = squash(s);
  const bare = full.replace(/^(?:the|real|its|not|official|mr)/, "").replace(/(?:official|real)?\d*$/, "");
  return bare.length >= 4 ? bare : full;
}

/** Handles that look like tweaks of one another (punchnox / notpunchnox / punch_nox1). */
export function similarHandles(a, b) {
  if (core(a) && core(a) === core(b)) return true;
  const [x, y] = [squash(a), squash(b)].sort((p, q) => p.length - q.length);
  if (x.length < 4) return x.length > 0 && x === y;
  return y.includes(x) && y.length - x.length <= 8;
}

/**
 * Accounts cited by a profile.
 * @param {object|null} profile
 * @param {{ platform: string, handle: string }} owner the account the profile belongs to
 * @returns {{ platform: string, handle: string, url: string, how: "lien"|"mention" }[]}
 */
export function citedAccounts(profile, owner) {
  if (!profile) return [];
  const out = new Map();
  const add = (platform, rawHandle, url, how) => {
    const handle = String(rawHandle || "").replace(/[._-]+$/, "");
    if (handle.length < 2) return;
    const account = { platform, handle, url, how };
    if (sameAccount(account, owner)) return;
    const key = keyOf(account);
    if (!out.has(key)) out.set(key, account);
  };

  const text = [profile.bio, profile.website].filter(Boolean).join(" \n ");
  const urls = [profile.website, ...(profile.links || []), ...(text.match(URLS) || [])];
  for (const raw of urls) {
    const a = raw && accountFromUrl(String(raw).replace(/[.,;:!?]+$/, ""));
    if (a?.handle) add(a.platform, a.handle, a.url, "lien");
  }

  const bio = profile.bio || "";
  const labelled = new Set();
  for (const l of LABELS) {
    for (const m of bio.matchAll(l.re)) {
      const h = (m[1] || m[2]).replace(/[._-]+$/, "");
      labelled.add(h.toLowerCase());
      add(l.platform, h, l.url(h), "mention");
    }
  }
  // A bare @name is usually an employer or a friend: kept only when announced
  // as another account, or when it resembles the owner's handle.
  const local = [
    ...[...bio.matchAll(ALT)].map((m) => m[1]),
    ...[...bio.matchAll(BARE)].map((m) => m[1]).filter((h) => similarHandles(h, owner.handle)),
  ];
  for (const raw of local) {
    const h = raw.replace(/[._-]+$/, "");
    if (labelled.has(h.toLowerCase())) continue;
    add(owner.platform, h, VERIFIERS.get(owner.platform)?.profile(h) || null, "mention");
  }
  return [...out.values()];
}

const keyOf = (a) => `${a.platform.toLowerCase()}:${a.handle.toLowerCase()}`;

/** Same account, allowing for the platform names other tools use. */
export function sameAccount(a, b) {
  if (!a || !b || a.handle.toLowerCase() !== b.handle.toLowerCase()) return false;
  const [p, q] = [a.platform.toLowerCase(), b.platform.toLowerCase()];
  // Two Mastodon instances are two platforms.
  if (p.startsWith("mastodon (") && q.startsWith("mastodon (")) return p === q;
  return platformsAgree(a.platform, b.platform);
}

// --- Extra links held outside the profile itself -----------------------------

// Fixed hosts only: these URLs come from strangers' bios, so an arbitrary one
// must never be fetched by the server.
const HUB = /^(?:(?:www\.)?(?:linktr\.ee|about\.me|bio\.link|lnk\.bio)|[a-z0-9-]+\.carrd\.co)$/i;

/** Link-in-bio pages cited by a profile. */
export function hubUrls(profile) {
  const text = [profile?.bio, profile?.website, ...(profile?.links || [])].filter(Boolean).join(" ");
  const out = new Set();
  for (const m of text.matchAll(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(\/[a-z0-9._@-]*)?/gi)) {
    const host = m[1].toLowerCase();
    if (!HUB.test(host)) continue;
    const path = m[2] && m[2] !== "/" ? m[2] : "";
    if (path || host.endsWith(".carrd.co")) out.add(`https://${host}${path}`);
  }
  return [...out].slice(0, 2);
}

/** Social account URLs inside a link-in-bio page, minus the hub's own accounts. */
export function hubLinks(html, hubUrl) {
  const brand = squash(new URL(hubUrl).hostname.split(".").slice(-2).join("."));
  const stem = squash(new URL(hubUrl).hostname.split(".").slice(-2)[0]);
  const found = String(html).replace(/\\u002F/gi, "/").replace(/\\\//g, "/").match(/https?:\/\/[^\s<>"'\\()]+/gi) || [];
  const out = new Map();
  for (const raw of found) {
    const a = accountFromUrl(raw.replace(/&amp;/g, "&"));
    const h = squash(a?.handle);
    if (!h || h === brand || h === stem) continue;
    if (!out.has(keyOf(a))) out.set(keyOf(a), a.url);
  }
  return [...out.values()].slice(0, 15);
}

async function extraLinks(account, profile) {
  const jobs = hubUrls(profile).map(async (url) => {
    const res = await safeFetch(url, { headers: { Accept: "text/html" } });
    return res.ok ? hubLinks(await res.text(), url) : [];
  });
  if (account.platform === "GitHub") {
    jobs.push(
      safeFetch(`https://api.github.com/users/${encodeURIComponent(account.handle)}/social_accounts`, {
        headers: ghHeaders(),
      }).then(async (res) => (res.ok ? (await res.json()).map((s) => s.url) : []))
    );
  }
  const settled = await Promise.allSettled(jobs);
  return settled.flatMap((s) => (s.status === "fulfilled" ? s.value : [])).filter(Boolean);
}

/** The profile completed in place, so that cross-source scoring sees the links too. */
async function enrich(result) {
  const links = await extraLinks(result.account, result.profile);
  if (!links.length) return;
  result.profile = {
    ...(result.profile || {}),
    links: [...new Set([...(result.profile?.links || []), ...links])].slice(0, 40),
  };
}

// --- Crawl -------------------------------------------------------------------

const labelOf = (a) => `${a.platform} (${a.handle})`;

async function resolve(cited, searched) {
  const site = VERIFIERS.get(cited.platform);
  const verified = site ? await site.verify(cited.handle).catch(() => false) : false;
  const from = labelOf(cited.from);
  const near = searched.find((h) => similarHandles(h, cited.handle));
  const extra = {
    title: `${cited.platform} · @${cited.handle}`,
    subtitle: `${cited.how === "lien" ? "Lien" : "Mention"} dans le profil ${from}`,
    // Ownership is claimed by one side only; raised when the link is mutual.
    confidence: verified || cited.how === "lien" ? "medium" : "low",
    fields: {
      "cité par": from,
      existence: verified ? "confirmée" : site ? "non confirmée" : "non vérifiable automatiquement",
      pseudo: !near
        ? "différent du pseudo cherché"
        : squash(near) === squash(cited.handle) ? "identique" : "similaire",
    },
  };
  if (verified) {
    return accountResult(LINKED_NAME, site, cited.handle, verified, extra);
  }
  return makeResult({
    source: LINKED_NAME,
    title: extra.title,
    subtitle: extra.subtitle,
    url: cited.url,
    confidence: extra.confidence,
    account: { platform: cited.platform, handle: cited.handle },
    fields: extra.fields,
  });
}

/**
 * Follow the accounts cited by confirmed accounts, then by those in turn.
 * @param {object[]} results results already found (their profiles may be completed)
 * @param {{ searched?: string[], stopped?: () => boolean }} [opts]
 * @returns {Promise<object[]>} the accounts not found yet
 */
export async function followLinkedAccounts(results, { searched = [], stopped = () => false } = {}) {
  const deadline = Date.now() + BUDGET_MS;
  const known = results.filter((r) => r.account?.handle && r.account.platform);
  const found = [];
  let layer = known;

  for (let depth = 0; depth < MAX_DEPTH && layer.length; depth++) {
    if (stopped() || Date.now() > deadline) break;
    await Promise.allSettled(layer.map(enrich));

    const next = [];
    for (const r of layer) {
      for (const c of citedAccounts(r.profile, r.account)) {
        const seen = [...known, ...found].some((k) => sameAccount(k.account, c)) || next.some((n) => sameAccount(n, c));
        if (!seen && found.length + next.length < MAX_ACCOUNTS) next.push({ ...c, from: r.account });
      }
    }
    if (stopped() || Date.now() > deadline) break;
    layer = await Promise.all(next.map((c) => resolve(c, searched)));
    found.push(...layer);
  }

  // A link in both directions is the strongest sign of a single owner.
  const all = [...known, ...found];
  for (const r of found) {
    const back = citedAccounts(r.profile, r.account).map((c) => all.find((o) => sameAccount(o.account, c))).filter(Boolean);
    const mutual = back.find((o) => citedAccounts(o.profile, o.account).some((c) => sameAccount(c, r.account)));
    if (!mutual) continue;
    r.confidence = "high";
    r.fields["lien réciproque"] = labelOf(mutual.account);
  }
  return found;
}

/**
 * Why a similar username is tied to the searched accounts, or null.
 * @param {{ variant: string, platforms: { label: string, profile?: object|null }[] }} v
 * @param {object[]} results
 */
export function variantEvidence(v, results) {
  const accounts = v.platforms.map((p) => ({ platform: p.label, handle: v.variant, profile: p.profile }));
  const known = results.filter((r) => r.account?.handle);
  for (const a of accounts) {
    const by = known.find((r) => citedAccounts(r.profile, r.account).some((c) => sameAccount(c, a)));
    if (by) return `cité par ${labelOf(by.account)}`;
    // Not when the target is itself an account of the variant.
    const to = citedAccounts(a.profile, a)
      .map((c) => known.find((r) => sameAccount(r.account, c)))
      .find((r) => r && r.account.handle.toLowerCase() !== v.variant.toLowerCase());
    if (to) return `${labelOf(a)} renvoie vers ${labelOf(to.account)}`;
  }
  return null;
}
