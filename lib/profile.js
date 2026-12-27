// Public profile data read from confirmed accounts, and the identifiers it
// reveals (a website, an email in a bio, a link to another social account).
// These become new leads: shown to the user and, in deep mode, searched in turn.

/**
 * @typedef {{ displayName?: string|null, bio?: string|null, location?: string|null,
 *   company?: string|null, website?: string|null, avatar?: string|null,
 *   links?: string[] }} Profile
 */

/** Build a profile, dropping empty values; returns null when nothing is known. */
export function makeProfile(p) {
  const out = {};
  for (const k of ["displayName", "bio", "location", "company", "website", "avatar"]) {
    const v = typeof p[k] === "string" ? stripHtml(p[k]).trim() : null;
    if (v) out[k] = v.slice(0, 400);
  }
  const links = [...new Set((p.links || []).filter((l) => typeof l === "string" && l.trim()))];
  if (links.length) out.links = links.slice(0, 20);
  return Object.keys(out).length ? out : null;
}

export function stripHtml(s) {
  return String(s || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x([0-9a-f]{1,5});|&#(\d{1,6});/gi, (m, h, d) => {
      const code = h ? parseInt(h, 16) : Number(d);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/\s+/g, " ");
}

/** href targets inside an HTML fragment (Mastodon bios and profile fields). */
export function hrefsOf(html) {
  return [...String(html || "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
}

// Profile URLs on these hosts point to an account (→ username lead), not to a
// personal website (→ domain lead).
const SOCIAL = [
  [/^(?:www\.)?github\.com$/, "GitHub"],
  [/^(?:www\.)?gitlab\.com$/, "GitLab"],
  [/^(?:www\.|mobile\.)?(?:twitter|x)\.com$/, "X / Twitter"],
  [/^(?:www\.)?instagram\.com$/, "Instagram"],
  [/^(?:[a-z]{2,3}\.|www\.)?linkedin\.com$/, "LinkedIn"],
  [/^(?:www\.)?youtube\.com$/, "YouTube"],
  [/^(?:www\.)?twitch\.tv$/, "Twitch"],
  [/^(?:www\.)?reddit\.com$/, "Reddit"],
  [/^t\.me$/, "Telegram"],
  [/^(?:www\.)?tiktok\.com$/, "TikTok"],
  [/^(?:www\.)?facebook\.com$/, "Facebook"],
  [/^bsky\.app$/, "Bluesky"],
  [/^(?:www\.)?codeberg\.org$/, "Codeberg"],
  [/^keybase\.io$/, "Keybase"],
  [/^(?:www\.)?medium\.com$/, "Medium"],
  [/^dev\.to$/, "Dev.to"],
  [/^(?:www\.)?kaggle\.com$/, "Kaggle"],
  [/^huggingface\.co$/, "Hugging Face"],
  [/^(?:www\.)?threads\.(?:net|com)$/, "Threads"],
  [/^(?:www\.)?snapchat\.com$/, "Snapchat"],
  [/^(?:www\.)?soundcloud\.com$/, "SoundCloud"],
  [/^(?:www\.)?mixcloud\.com$/, "Mixcloud"],
  [/^(?:www\.)?npmjs\.com$/, "npm"],
  [/^hub\.docker\.com$/, "Docker Hub"],
  [/^(?:www\.)?chess\.com$/, "Chess.com"],
  [/^lichess\.org$/, "Lichess"],
  [/^(?:www\.)?codewars\.com$/, "Codewars"],
];

// Path segments that are site sections, not handles.
const NOT_HANDLES = new Set([
  "in", "user", "users", "u", "c", "channel", "profile", "people", "pub",
  "about", "home", "share", "intent", "status", "hashtag", "search", "orgs",
  "company", "watch", "p", "r", "settings", "login", "signup", "explore",
  "member", "add", "i", "package", "starter-pack", "lists", "feed", "post", "posts", "gist", "sponsors",
]);

// First segments introducing a community, company or single post, not a person.
const NOT_A_PERSON = new Set([
  "r", "company", "school", "orgs", "groups", "pages", "events", "p", "reel", "watch",
  "status", "hashtag", "search", "share", "intent", "sharer", "sharer.php", "share.php",
  "package", "starter-pack", "i", "playlist", "shorts", "gist", "login", "signup", "explore",
]);
// On code hosts, more path after the handle means a repository, often someone else's.
const CODE_HOSTS = new Set(["GitHub", "GitLab", "Codeberg", "Hugging Face", "Docker Hub"]);

// Shorteners, chat invites and big platforms: a link there is not a personal site.
const GENERIC_DOMAINS = /(^|\.)(t\.co|bit\.ly|goo\.gl|tinyurl\.com|linktr\.ee|lnkd\.in|discord\.(gg|com)|slack\.com|google\.com|apple\.com|microsoft\.com|amazon\.[a-z.]+|ycombinator\.com|wikipedia\.org|patreon\.com|ko-fi\.com|buymeacoffee\.com|paypal\.(me|com)|spotify\.com|soundcloud\.com|medium\.com|substack\.com|mastodon\.social|bsky\.social|gravatar\.com|keybase\.pub|about\.me|carrd\.co|beacons\.ai)$/i;

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"')]+/gi;
const HANDLE_RE = /^[a-z0-9][a-z0-9._-]{1,38}$/i;

function parseUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s);
  } catch {
    return null;
  }
}

/**
 * The social account a URL points to, or null (post, repository, company, other site).
 * A known network without a usable account gives `handle: null`.
 * @returns {{ platform: string, handle: string|null, url: string } | null}
 */
export function accountFromUrl(raw) {
  const u = parseUrl(raw);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const segs = u.pathname.split("/").map((s) => s.replace(/^[@~]/, "")).filter(Boolean);
  for (const [re, platform] of SOCIAL) {
    if (!re.test(host)) continue;
    const none = { platform, handle: null, url: u.href };
    if (!segs.length || NOT_A_PERSON.has(segs[0].toLowerCase())) return none;
    const rest = segs.filter((s) => !NOT_HANDLES.has(s.toLowerCase()));
    if (!rest.length || (CODE_HOSTS.has(platform) && rest.length > 1)) return none;
    const handle = platform === "Bluesky" ? rest[0].replace(/\.bsky\.social$/i, "") : rest[0];
    return { ...none, handle: HANDLE_RE.test(handle) ? handle : null };
  }
  // Mastodon-style https://instance/@handle
  const at = u.pathname.match(/^\/@([a-z0-9._-]+)\/?$/i);
  return at ? { platform: `Mastodon (${host})`, handle: at[1], url: u.href } : null;
}

/**
 * Turn one URL into a lead: an account on a known social network, or the
 * domain of a personal website.
 * @returns {{ type: "username"|"domain", value: string, platform?: string } | null}
 */
export function leadFromUrl(raw) {
  const u = parseUrl(raw);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const account = accountFromUrl(raw);
  if (account) {
    const { handle, platform } = account;
    // A custom-domain Bluesky handle would be searched as a domain: not a username lead.
    if (!handle || (platform === "Bluesky" && handle.includes("."))) return null;
    return { type: "username", value: handle, platform };
  }
  if (!host.includes(".") || /^\d+(\.\d+){3}$/.test(host) || GENERIC_DOMAINS.test(host)) return null;
  return { type: "domain", value: host.replace(/^www\./, "") };
}

/**
 * Every identifier a profile reveals, deduplicated.
 * @param {Profile|null} profile
 * @returns {{ type: "email"|"domain"|"username", value: string, platform?: string }[]}
 */
export function extractIdentifiers(profile) {
  if (!profile) return [];
  const out = new Map();
  const add = (lead) => {
    if (!lead?.value) return;
    // The same handle on two networks is two accounts.
    const key = `${lead.type}:${lead.value.toLowerCase()}:${lead.platform || ""}`;
    if (!out.has(key)) out.set(key, lead);
  };
  const text = [profile.bio, profile.website, profile.company, ...(profile.links || [])]
    .filter(Boolean)
    .join(" ");
  for (const m of text.match(EMAIL_IN_TEXT) || []) {
    // Placeholder addresses carry no information.
    if (!/noreply|no-reply|example\.(com|org)/i.test(m)) add({ type: "email", value: m.toLowerCase() });
  }
  const urls = [
    profile.website,
    ...(profile.links || []),
    ...(String(profile.bio || "").match(URL_IN_TEXT) || []),
  ].filter(Boolean);
  for (const u of urls) add(leadFromUrl(u));
  return [...out.values()];
}
