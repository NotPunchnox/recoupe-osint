// Offline unit tests: `npm test`. No network access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesName, extraNameWords, classifyQuery } from "../lib/utils.js";
import { deriveHandles } from "../lib/connectors/name-handles.js";
import { leadFromUrl, extractIdentifiers, makeProfile } from "../lib/profile.js";
import { dHashFromPixels, hamming } from "../lib/avatars.js";
import { correlate } from "../lib/correlate.js";
import { placesOf } from "../lib/geo.js";
import { citedAccounts, similarHandles, hubUrls, hubLinks, sameAccount, variantEvidence } from "../lib/linked-accounts.js";
import { categoryOf } from "../lib/categories.js";
import { parseStealers, parseDomain, lookupFor } from "../lib/connectors/hudsonrock.js";
import { parseHostSearch, parseReverseIp } from "../lib/connectors/hackertarget.js";
import { parseIssuances } from "../lib/connectors/certspotter.js";

test("matchesName requires every word, any order, accent-insensitive", () => {
  assert.ok(matchesName("Jean Dupont", "DUPONT Jean Marcel"));
  assert.ok(matchesName("Hélène Lefèvre", "helene LEFEVRE"));
  assert.ok(!matchesName("Jean Dupont", "Jean Dupond"));
  assert.ok(!matchesName("Jean Dupont", "Jeanne Dupont"));
  assert.ok(!matchesName("Victor Hugo", "Chad Lail"));
});

test("extraNameWords ranks the exact name first", () => {
  assert.equal(extraNameWords("Victor Hugo", "Victor Hugo"), 0);
  assert.equal(extraNameWords("Victor Hugo", "Victor Clement Hugo"), 1);
});

test("deriveHandles builds usual handle shapes from a full name", () => {
  const h = deriveHandles("Jean Dupont");
  for (const want of ["jeandupont", "jean.dupont", "jean_dupont", "jdupont", "dupontjean"]) {
    assert.ok(h.includes(want), want);
  }
  assert.deepEqual(deriveHandles("Cher"), []);
});

test("classifyQuery: email also yields a username, a full name is a name", () => {
  const e = classifyQuery("jane.doe@example.org");
  assert.deepEqual(e.kinds.sort(), ["email", "username"]);
  const n = classifyQuery("Jean Dupont 29200");
  assert.ok(n.kinds.includes("name"));
  assert.equal(n.parts.name, "Jean Dupont");
  assert.equal(n.parts.postalCode, "29200");
});

test("leadFromUrl tells social accounts from personal websites", () => {
  assert.deepEqual(leadFromUrl("https://github.com/octocat"), { type: "username", value: "octocat", platform: "GitHub" });
  assert.deepEqual(leadFromUrl("https://www.linkedin.com/in/jdupont/"), { type: "username", value: "jdupont", platform: "LinkedIn" });
  assert.equal(leadFromUrl("https://bsky.app/profile/alice.bsky.social").value, "alice");
  assert.equal(leadFromUrl("https://bsky.app/starter-pack/x/y"), null);
  assert.deepEqual(leadFromUrl("jdupont.fr"), { type: "domain", value: "jdupont.fr" });
  assert.equal(leadFromUrl("https://t.co/abc"), null);
  assert.equal(leadFromUrl("https://fosstodon.org/@jean").platform, "Mastodon (fosstodon.org)");
});

test("extractIdentifiers finds emails and links in a profile, skips noreply", () => {
  const ids = extractIdentifiers(
    makeProfile({
      bio: "Dev — contact: jean@dupont.fr — noreply@github.com",
      website: "https://dupont.fr",
      links: ["https://twitter.com/jdupont"],
    })
  );
  const keys = ids.map((i) => `${i.type}:${i.value}`).sort();
  assert.deepEqual(keys, ["domain:dupont.fr", "email:jean@dupont.fr", "username:jdupont"]);
});

test("dHash: same picture matches, flat placeholder is ignored", () => {
  const ramp = Array.from({ length: 72 }, (_, i) => (i * 37) % 256);
  const a = dHashFromPixels(ramp);
  const b = dHashFromPixels(ramp.map((v) => Math.min(255, v + 3))); // re-encoded copy
  assert.ok(a && b);
  assert.ok(hamming(a, b) <= 6);
  assert.equal(dHashFromPixels(new Array(72).fill(128)), null);
});

function item(id, result, seedIndex = 0) {
  return { id, seedIndex, group: result.source, result: { fields: {}, ...result } };
}

test("correlate rewards corroboration and context, explains every point", () => {
  const seeds = [{ parts: { name: "Jean Dupont" } }];
  const items = [
    item("gh", {
      source: "GitHub",
      title: "Jean Dupont",
      confidence: "medium",
      account: { platform: "GitHub", handle: "jdupont" },
      profile: makeProfile({ displayName: "Jean Dupont", location: "Brest, France", links: ["https://twitter.com/jdup29"] }),
    }),
    item("tw", {
      source: "Maigret",
      title: "Twitter",
      confidence: "medium",
      account: { platform: "Twitter", handle: "jdup29" },
      profile: makeProfile({ displayName: "Jean Dupont" }),
    }),
    item("other", {
      source: "Chess.com",
      title: "Chess.com",
      confidence: "medium",
      account: { platform: "Chess.com", handle: "jeandupont" },
      profile: makeProfile({ displayName: "J. D.", location: "Lyon" }),
    }),
  ];
  const { ranking, links } = correlate(items, {
    seeds,
    context: { city: "Brest" },
    avatarPairs: [{ a: "gh", b: "tw", distance: 0 }],
  });
  const score = Object.fromEntries(ranking.map((r) => [r.id, r.score]));
  assert.ok(score.gh > score.other && score.tw > score.other);
  assert.equal(ranking[0].id, "gh");
  assert.ok(ranking[0].evidence.some((e) => e.includes("Brest")));
  assert.ok(ranking.find((r) => r.id === "other").evidence.some((e) => e.startsWith("-10")));
  assert.ok(links.some((l) => l.label === "lien de profil"));
  assert.ok(links.some((l) => l.label === "même avatar"));
});

test("correlate: a single-word query is not treated as a confirmed full name", () => {
  const { ranking } = correlate(
    [item("a", { source: "x", title: "x", confidence: "high", account: { platform: "Dev.to", handle: "chris" }, profile: makeProfile({ displayName: "Chris" }) })],
    { seeds: [{ parts: { name: "chris", username: "chris" } }] }
  );
  assert.equal(ranking[0].score, 55);
});

test("placesOf keeps real places only", () => {
  assert.deepEqual(placesOf({ profile: { location: "Brest" }, fields: { "lieu de naissance": "Quimper 29000" } }), ["Brest", "Quimper 29000"]);
  assert.deepEqual(placesOf({ profile: { location: "Earth" }, fields: {} }), []);
});

// --- Username → identity ----------------------------------------------------
import {
  parsePatchAuthor,
  pgpUserIds,
  splitUserId,
} from "../lib/connectors/username-identity.js";
import { inferIdentity, nameKind } from "../lib/identity.js";

test("parsePatchAuthor reads the author and refuses merge patches", () => {
  const sha = "a".repeat(40);
  const patch = `From ${sha} Mon Sep 17 00:00:00 2001\nFrom: =?UTF-8?q?Ana=C3=AFs=20Martin?= <anais@example.fr>\nSubject: x\n`;
  assert.deepEqual(parsePatchAuthor(patch, sha), { name: "Anaïs Martin", email: "anais@example.fr" });
  // The .patch of a merge starts with another commit: its author is someone else.
  assert.equal(parsePatchAuthor(patch, "b".repeat(40)), null);
});

test("pgpUserIds reads user ID packets of an armored key", () => {
  const uid = Buffer.from("Jane Doe (work) <jane@doe.dev>", "utf8");
  // A fake key packet (tag 6, new format) followed by a user ID packet (tag 13).
  const bin = Buffer.concat([
    Buffer.from([0xc6, 3, 1, 2, 3]),
    Buffer.from([0xcd, uid.length]),
    uid,
  ]);
  const armored = `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${bin.toString("base64")}\n=abcd\n-----END PGP PUBLIC KEY BLOCK-----\n`;
  const ids = pgpUserIds(armored);
  assert.deepEqual(ids, ["Jane Doe (work) <jane@doe.dev>"]);
  assert.deepEqual(splitUserId(ids[0]), { name: "Jane Doe", email: "jane@doe.dev" });
});

test("nameKind keeps real names and rejects handles", () => {
  assert.equal(nameKind("Jane Doe", ["janedoe"]), "full"); // the handle is the name glued
  assert.equal(nameKind("janedoe", ["janedoe"]), null);
  assert.equal(nameKind("Jane", ["jd42"]), "single");
  assert.equal(nameKind("xX_jd42_Xx"), null);
  assert.equal(nameKind("admin"), null);
});

test("inferIdentity ranks values confirmed by several sources first", () => {
  const acc = (platform, displayName, extra = {}) => ({
    result: { account: { platform, handle: "jd" }, profile: { displayName }, fields: {}, ...extra },
  });
  const items = [
    acc("GitHub", "Jane Doe"),
    acc("GitLab", "Jane Doe"),
    acc("Bluesky", "Jean Dupont"),
    {
      result: {
        fields: { origine: "commits GitHub", nom: "Jane Doe", email: "jane.doe@mail.dev" },
        profile: { displayName: "Jane Doe", links: ["mailto:jane.doe@mail.dev"] },
      },
    },
    { result: { fields: { origine: "commits GitHub", email: "x@users.noreply.github.com" } } },
  ];
  const id = inferIdentity(items, [{ parts: { username: "jd" } }]);
  assert.equal(id.names[0].value, "Jane Doe");
  assert.equal(id.names[0].confidence, "high");
  assert.deepEqual(id.names[0].sources.sort(), ["GitHub", "GitLab", "commits GitHub"]);
  assert.equal(id.names[1].value, "Jean Dupont");
  assert.deepEqual(id.emails.map((e) => e.value), ["jane.doe@mail.dev"]); // noreply dropped
  assert.equal(id.emails[0].matchesName, "Jane Doe");
});

// --- LinkedIn through a search engine ----------------------------------------
import { parseLinkedInHit, linkedinQueries, run as linkedinRun } from "../lib/connectors/linkedin-search.js";

test("parseLinkedInHit reads name, headline, company and snippet fields", () => {
  const p = parseLinkedInHit({
    title: "Jane Doe - Ingénieure données - Acme | LinkedIn",
    url: "https://fr.linkedin.com/in/jane-doe-4b2a1c?trk=x",
    snippet: "Ingénieure données chez Acme · Expérience : Acme · Formation : INSA Lyon · Lieu : Lyon · 500+ relations",
  });
  assert.equal(p.slug, "jane-doe-4b2a1c");
  assert.equal(p.url, "https://www.linkedin.com/in/jane-doe-4b2a1c");
  assert.equal(p.displayName, "Jane Doe");
  assert.equal(p.headline, "Ingénieure données");
  assert.equal(p.company, "Acme");
  assert.equal(p.location, "Lyon");
  assert.equal(p.education, "INSA Lyon");
  // Not a profile (company page, post): ignored.
  assert.equal(parseLinkedInHit({ title: "Acme | LinkedIn", url: "https://www.linkedin.com/company/acme" }), null);
});

test("linkedinQueries uses site: syntax; no search key means no request", async () => {
  assert.deepEqual(linkedinQueries({ name: "Jane Doe", username: "janedoe" }), [
    { kind: "name", q: 'site:linkedin.com/in "Jane Doe"' },
    { kind: "username", q: "site:linkedin.com/in/janedoe" },
  ]);
  for (const k of ["SERPAPI_KEY", "GOOGLE_CSE_KEY", "GOOGLE_CSE_ID", "BRAVE_SEARCH_KEY"]) delete process.env[k];
  assert.deepEqual(await linkedinRun({ name: "Jane Doe" }), []);
});

test("deriveHandlePatterns: both orders, separators, initials, compound names", () => {
  const h = deriveHandles("Dupont Jean");
  for (const want of ["dupontjean", "jeandupont", "jean.dupont", "dupont_jean", "jean-dupont", "jdupont", "j.dupont", "jeand", "dupontj"]) {
    assert.ok(h.includes(want), want);
  }
  // Compound first name, and a surname with particles kept whole.
  assert.ok(deriveHandles("Jean-Pierre Dupont").includes("jeanpierre.dupont"));
  assert.ok(deriveHandles("Jean-Pierre Dupont").includes("jpdupont"));
  const tour = deriveHandles("Marie de La Tour");
  assert.ok(tour.includes("marie.delatour") && tour.includes("mdelatour"));
  assert.ok(!tour.some((x) => x.startsWith("mariedela.")));
  assert.ok(deriveHandles("Hélène Lefèvre").includes("helene.lefevre"));
  assert.ok(deriveHandles("Jean-Pierre Marie Dupont Durand").length <= 30);
});

test("hudsonrock keeps exposure metadata only, never credentials or identity", () => {
  const data = {
    stealers: [{
      total_corporate_services: 3, total_user_services: 237,
      date_compromised: "2026-01-02T03:04:05.000Z", stealer_family: "Lumma",
      computer_name: "PC (SecretName)", operating_system: "Windows 11", ip: "41.186.***.*",
      malware_path: "C:/Users/SecretName/x.exe",
      top_passwords: ["K***secretpw"], top_logins: ["s***@secretlogin.com"],
    }],
  };
  const [r] = parseStealers(data, "email");
  assert.equal(r.fields.malware, "Lumma");
  assert.equal(r.confidence, "high");
  assert.doesNotMatch(JSON.stringify(r), /secret|41\.186/i);
  assert.equal(parseStealers(data, "username")[0].confidence, "low");
  assert.deepEqual(parseStealers({ stealers: [] }, "email"), []);
  assert.deepEqual(parseDomain({ total: 0 }, "a.com"), []);
  assert.equal(lookupFor({ email: "a@b.com", username: "a" }).type, "email");
});

test("subdomain parsers reject foreign hosts and quota messages", () => {
  assert.deepEqual(
    parseHostSearch("www.a.com,1.2.3.4\nevila.com,1.2.3.4\nAPI count exceeded", "a.com"),
    [["www.a.com", "1.2.3.4"]]
  );
  assert.deepEqual(parseReverseIp("API count exceeded - Increase Quota"), []);
  assert.deepEqual(
    parseIssuances([{ dns_names: ["*.a.com", "x.a.com", "nota.com"] }], "a.com"),
    ["a.com", "x.a.com"]
  );
});

test("new sources land in the right category", () => {
  assert.equal(categoryOf("Infostealers (Hudson Rock)"), "breach");
  assert.equal(categoryOf("Fuites du site (HIBP)"), "breach");
  assert.equal(categoryOf("Sous-domaines & IP (HackerTarget)"), "host");
  assert.equal(categoryOf("Hacker News"), "account");
});

const cites = (bio, extra = {}) =>
  citedAccounts(makeProfile({ bio, ...extra }), { platform: "GitHub", handle: "punchnox" }).map(
    (c) => `${c.platform}:${c.handle}:${c.how}`
  );

test("citedAccounts reads links and labelled mentions, same handle included", () => {
  assert.deepEqual(cites("see github.com/other and https://x.com/punchnox."), ["GitHub:other:lien", "X / Twitter:punchnox:lien"]);
  assert.deepEqual(cites("insta: @bob.b | tiktok: bobby"), ["Instagram:bob.b:mention", "TikTok:bobby:mention"]);
  assert.deepEqual(cites("alt: @zed99"), ["GitHub:zed99:mention"]);
  assert.deepEqual(cites("also @notpunchnox"), ["GitHub:notpunchnox:mention"]);
  assert.deepEqual(cites("", { links: ["https://bsky.app/profile/bob.com"] }), ["Bluesky:bob.com:lien"]);
});

test("citedAccounts ignores employers, repositories, emails and itself", () => {
  for (const bio of [
    "Engineer @microsoft", "main dev of @facebook", "github: open source fan",
    "https://github.com/facebook/react", "https://reddit.com/r/linux", "https://linkedin.com/company/acme",
    "bob@instagram.com", "https://github.com/punchnox", "https://x.com/i/status/12",
  ]) assert.deepEqual(cites(bio), [], bio);
});

test("similarHandles and sameAccount", () => {
  assert.ok(similarHandles("punchnox", "NotPunch_nox1"));
  assert.ok(similarHandles("NotPunchnox", "punchnox5827"));
  assert.ok(!similarHandles("punchnox", "octocat"));
  assert.ok(!similarHandles("bob", "bobsleigh"));
  assert.ok(sameAccount({ platform: "X / Twitter", handle: "A" }, { platform: "Twitter", handle: "a" }));
  assert.ok(!sameAccount({ platform: "Mastodon (a.org)", handle: "a" }, { platform: "Mastodon (b.org)", handle: "a" }));
});

test("only known link-in-bio hosts are followed; their own accounts are dropped", () => {
  assert.deepEqual(
    hubUrls({ bio: "linktr.ee/bob http://169.254.169.254/x", links: ["https://evil-linktr.ee.attacker.com/a"] }),
    ["https://linktr.ee/bob"]
  );
  assert.deepEqual(
    hubLinks('{"url":"https:\\/\\/instagram.com\\/bob"} <a href="https://instagram.com/linktr.ee">', "https://linktr.ee/bob"),
    ["https://instagram.com/bob"]
  );
});

test("variantEvidence ties a similar username to a citing account", () => {
  const results = [{ account: { platform: "GitHub", handle: "punchnox" }, profile: { bio: "https://gitlab.com/notpunchnox" } }];
  assert.equal(variantEvidence({ variant: "notpunchnox", platforms: [{ label: "GitLab" }] }, results), "cité par GitHub (punchnox)");
  assert.equal(variantEvidence({ variant: "punchnoxx", platforms: [{ label: "GitLab" }] }, results), null);
  const back = [{ label: "Dev.to", profile: { links: ["https://github.com/punchnox"] } }];
  assert.equal(variantEvidence({ variant: "punchnox1", platforms: back }, results), "Dev.to (punchnox1) renvoie vers GitHub (punchnox)");
});
