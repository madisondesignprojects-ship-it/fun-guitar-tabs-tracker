#!/usr/bin/env node
// Checks every fun guitar tabs! account using public, read-only sources and writes
// public/data/tracker-snapshot.json. No logins, passwords, or secrets are used.
// Usage: node scripts/sync-metrics.mjs [--x-json path/to/x-result.json]
//   X needs an API lookup that only the assistant connector can do; pass its saved
//   result with --x-json ({ exists: bool, checkedAt, followers?, ... }) or the
//   previous X entry is carried over from the existing snapshot.
import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "data", "tracker-snapshot.json");
const STATUS_FILE = "/workspace/guitar-handles/accounts-status.json";
const HANDLE = "funguitartabs";
// TikTok uses a different handle (with dots).
const TIKTOK_HANDLE = "fun.guitar.tabs";
const TIKTOK_URL = "https://www.tiktok.com/@" + TIKTOK_HANDLE;
const FACEBOOK_URL = "https://www.facebook.com/funguitartabs/";
const YT_CHANNEL = "UCM2fH5v7rDUpHLt-FE_I2Eg";
const PATREON_CAMPAIGN = "17355956";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const PREVIEW_UA = "facebookexternalhit/1.1";
const TIMEOUT = 15000;

const now = () => new Date().toISOString();

async function get(url, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9", ...headers }, signal: ctrl.signal, redirect: "follow" });
    return { status: res.status, ok: res.ok, text: await res.text().catch(() => ""), url: res.url };
  } finally {
    clearTimeout(t);
  }
}
// curl fallback: some sites (Instagram) send Node fetch to a login page but serve curl the public preview.
async function curlGet(url, ua) {
  const r = await sh("curl", ["-s", "-L", "-A", ua, "--max-time", "20", url], 30000);
  return { ok: r.ok, text: r.stdout };
}
async function getPreview(url) {
  try {
    const r = await get(url, { "User-Agent": PREVIEW_UA });
    if (metaDesc(r.text)) return r.text;
  } catch { /* fall through */ }
  let last = "";
  for (let i = 0; i < 8; i++) {
    const c = await curlGet(url, PREVIEW_UA);
    last = c.text || last;
    if (metaDesc(last)) return last;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}
async function getJson(url, headers) {
  const r = await get(url, headers);
  if (!r.ok) return { status: r.status, json: null };
  try { return { status: r.status, json: JSON.parse(r.text) }; } catch { return { status: r.status, json: null }; }
}
function sh(cmd, args, timeout = 120000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || "") }));
  });
}
const unescapeHtml = (s) => String(s).replace(/&#064;/g, "@").replace(/&#x2022;/g, "•").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function metaDesc(html) {
  const m = html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]*)"/) || html.match(/<meta[^>]*name="description"[^>]*content="([^"]*)"/);
  return m ? unescapeHtml(m[1]) : "";
}
const parseNum = (s) => {
  if (s == null) return null;
  const m = String(s).replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const suf = (m[2] || "").toUpperCase();
  if (suf === "K") n *= 1e3; else if (suf === "M") n *= 1e6; else if (suf === "B") n *= 1e9;
  return Math.round(n);
};
const sum = (arr) => arr.reduce((a, b) => a + (b || 0), 0);
const topBy = (arr, key, n = 5) => [...arr].sort((a, b) => (b[key] || 0) - (a[key] || 0)).slice(0, n);

function base(id, platform, url, status) {
  return {
    id, platform, handle: "@" + HANDLE, url, status,
    followers: null, posts: null,
    metrics: { views: null, likes: null, comments: null, shares: null, saves: null },
    topComments: [], recentPosts: [],
    autoTracked: false, needsBrowserCheck: false, trackingNote: "", checkedAt: now(),
  };
}

// ---------------- YouTube ----------------
async function youtube(status) {
  const a = base("youtube", "YouTube", "https://www.youtube.com/@funguitartabs", status);
  a.channelId = YT_CHANNEL;
  try {
    const page = await get("https://www.youtube.com/@funguitartabs");
    if (page.status === 404) { a.status = "pending"; a.trackingNote = "Channel not found."; return a; }
    const subs = page.text.match(/([\d.,]+[KMB]?)\s+subscribers?/i);
    if (subs) a.followers = parseNum(subs[1]);

    const ids = new Set();
    for (const tab of ["shorts", "videos", "streams"]) {
      const r = await sh("yt-dlp", ["--flat-playlist", "-J", "https://www.youtube.com/@funguitartabs/" + tab], 90000);
      if (r.ok) {
        try { for (const e of JSON.parse(r.stdout).entries || []) if (e && e.id) ids.add(e.id); } catch { /* ignore */ }
      }
    }
    // RSS as a fallback / extra source (Shorts are not always listed there)
    try {
      const rss = await get("https://www.youtube.com/feeds/videos.xml?channel_id=" + YT_CHANNEL);
      if (rss.ok) for (const m of rss.text.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>/g)) ids.add(m[1]);
    } catch { /* ignore */ }

    const vids = [];
    const comments = [];
    for (const id of ids) {
      const r = await sh("yt-dlp", ["-J", "--skip-download", "--write-comments", "--extractor-args", "youtube:comment_sort=top", "https://www.youtube.com/watch?v=" + id], 150000);
      if (!r.ok) continue;
      let d; try { d = JSON.parse(r.stdout); } catch { continue; }
      vids.push({
        id, title: d.title || "YouTube video", url: d.webpage_url || "https://www.youtube.com/watch?v=" + id,
        date: d.upload_date ? d.upload_date.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : null,
        views: d.view_count ?? null, likes: d.like_count ?? null, comments: d.comment_count ?? null,
      });
      if (a.followers == null && typeof d.channel_follower_count === "number") a.followers = d.channel_follower_count;
      for (const c of d.comments || []) {
        comments.push({ author: c.author || "", text: c.text || "", likes: c.like_count || 0, date: c.timestamp ? new Date(c.timestamp * 1000).toISOString() : null, postTitle: d.title || "", url: "https://www.youtube.com/watch?v=" + id });
      }
    }
    a.posts = vids.length;
    if (ids.size === 0 || vids.length > 0) {
      a.metrics.views = sum(vids.map((v) => v.views));
      a.metrics.likes = sum(vids.map((v) => v.likes));
      a.metrics.comments = sum(vids.map((v) => v.comments));
    }
    a.recentPosts = vids.sort((x, y) => String(y.date).localeCompare(String(x.date)));
    a.topComments = topBy(comments, "likes");
    a.autoTracked = true;
    a.trackingNote = "Auto-synced from the public YouTube channel (video list, views, likes, comments). Shares and saves aren't public on YouTube.";
  } catch (e) {
    a.trackingNote = "YouTube check failed this run.";
  }
  return a;
}

// ---------------- Bluesky ----------------
async function bluesky(status) {
  const actor = HANDLE + ".bsky.social";
  const a = base("bluesky", "Bluesky", "https://bsky.app/profile/" + actor, status);
  try {
    const p = await getJson("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + actor);
    if (p.status === 400 || p.status === 404) { a.status = status === "live" ? "live" : "pending"; a.trackingNote = "Bluesky profile not found."; return a; }
    if (!p.json) { a.trackingNote = "Bluesky check failed (HTTP " + p.status + ")."; return a; }
    a.followers = p.json.followersCount ?? null;
    a.posts = p.json.postsCount ?? null;
    const feed = await getJson("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + actor + "&limit=50&filter=posts_no_replies");
    const posts = ((feed.json && feed.json.feed) || []).map((f) => f.post).filter((p) => p && p.author && p.author.handle === actor);
    a.metrics.likes = sum(posts.map((p) => p.likeCount));
    a.metrics.comments = sum(posts.map((p) => p.replyCount));
    a.metrics.shares = sum(posts.map((p) => (p.repostCount || 0) + (p.quoteCount || 0)));
    a.metrics.saves = null; // Bluesky doesn't expose saves publicly
    a.metrics.views = null; // Bluesky doesn't expose views
    if ((a.posts || 0) === 0) { a.metrics.likes = 0; a.metrics.comments = 0; a.metrics.shares = 0; }
    a.recentPosts = posts.slice(0, 10).map((p) => ({
      id: p.uri, title: ((p.record && p.record.text) || "").split("\n")[0].slice(0, 120) || "Bluesky post",
      url: "https://bsky.app/profile/" + actor + "/post/" + String(p.uri).split("/").pop(),
      date: (p.record && p.record.createdAt) || null, likes: p.likeCount ?? 0, comments: p.replyCount ?? 0, shares: (p.repostCount || 0) + (p.quoteCount || 0),
    }));
    const replies = [];
    for (const p of posts.slice(0, 20)) {
      if (!p.replyCount) continue;
      const th = await getJson("https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=" + encodeURIComponent(p.uri) + "&depth=2");
      const walk = (node) => {
        for (const r of (node && node.replies) || []) {
          if (r.post) replies.push({ author: "@" + r.post.author.handle, text: (r.post.record && r.post.record.text) || "", likes: r.post.likeCount || 0, date: (r.post.record && r.post.record.createdAt) || null, postTitle: ((p.record && p.record.text) || "").slice(0, 80), url: "https://bsky.app/profile/" + r.post.author.handle + "/post/" + String(r.post.uri).split("/").pop() });
          walk(r);
        }
      };
      walk(th.json && th.json.thread);
    }
    a.topComments = topBy(replies, "likes");
    a.autoTracked = true;
    a.trackingNote = "Auto-synced from the public Bluesky API. Bluesky doesn't show views or saves publicly.";
  } catch {
    a.trackingNote = "Bluesky check failed this run.";
  }
  return a;
}

// ---------------- Patreon ----------------
async function patreon(status) {
  const a = base("patreon", "Patreon", "https://www.patreon.com/c/funguitartabs", status);
  try {
    const page = await get("https://www.patreon.com/c/funguitartabs");
    if (page.status === 404) { a.trackingNote = "Patreon page not found."; return a; }
    const c = await getJson("https://www.patreon.com/api/campaigns/" + PATREON_CAMPAIGN + "?fields%5Bcampaign%5D=patron_count,paid_member_count");
    if (c.json && c.json.data) {
      const at = c.json.data.attributes || {};
      a.followers = typeof at.patron_count === "number" ? at.patron_count : null;
      a.paidMembers = typeof at.paid_member_count === "number" ? at.paid_member_count : null;
    }
    const p = await getJson("https://www.patreon.com/api/posts?filter%5Bcampaign_id%5D=" + PATREON_CAMPAIGN + "&fields%5Bpost%5D=title,like_count,comment_count,published_at,url&page%5Bcount%5D=50");
    const posts = (p.json && p.json.data) || [];
    if (p.json) {
      a.posts = posts.length;
      a.metrics.likes = sum(posts.map((x) => x.attributes.like_count));
      a.metrics.comments = sum(posts.map((x) => x.attributes.comment_count));
      a.recentPosts = posts.map((x) => ({ id: x.id, title: x.attributes.title, url: x.attributes.url, date: x.attributes.published_at, likes: x.attributes.like_count ?? 0, comments: x.attributes.comment_count ?? 0 }));
      a.autoTracked = true;
    }
    a.trackingNote = "Auto-synced from Patreon's public page data (members, posts, likes, comments). Views, shares and saves aren't public.";
  } catch {
    a.trackingNote = "Patreon check failed this run.";
  }
  return a;
}

// ---------------- Instagram / Threads (public preview meta only) ----------------
async function instagram(status) {
  const a = base("instagram", "Instagram", "https://www.instagram.com/funguitartabs/", status);
  a.needsBrowserCheck = true;
  try {
    const d = metaDesc(await getPreview("https://www.instagram.com/funguitartabs/"));
    const m = d.match(/([\d.,KMB]+)\s+Followers,\s*([\d.,KMB]+)\s+Following,\s*([\d.,KMB]+)\s+Posts/i);
    if (m) { a.followers = parseNum(m[1]); a.posts = parseNum(m[3]); a.autoTracked = true; }
    a.trackingNote = m
      ? "Followers and post count auto-synced from the public profile preview. Views, likes, comments, shares and saves need a browser check or manual entry."
      : "Instagram didn't return public profile data this run. Needs a browser check or manual entry.";
  } catch { a.trackingNote = "Instagram check failed this run. Needs a browser check or manual entry."; }
  return a;
}
async function threads(status) {
  const a = base("threads", "Threads", "https://www.threads.com/@funguitartabs", status);
  a.needsBrowserCheck = true;
  try {
    const d = metaDesc(await getPreview("https://www.threads.com/@funguitartabs"));
    const m = d.match(/([\d.,KMB]+)\s+Followers\s*•\s*([\d.,KMB]+)\s+Threads/i);
    if (m) { a.followers = parseNum(m[1]); a.posts = parseNum(m[2]); a.autoTracked = true; }
    a.trackingNote = m
      ? "Followers and thread count auto-synced from the public profile preview. Views, likes, replies, reposts and saves need a browser check or manual entry."
      : "Threads didn't return public profile data this run. Needs a browser check or manual entry.";
  } catch { a.trackingNote = "Threads check failed this run. Needs a browser check or manual entry."; }
  return a;
}

// ---------------- Reddit ----------------
async function reddit(status) {
  const a = base("reddit", "Reddit", "https://www.reddit.com/user/funguitartabs/", status);
  try {
    const r = await getJson("https://www.reddit.com/user/funguitartabs/about.json", { "User-Agent": "FunGuitarTabsTracker/1.0 (read-only public stats)" });
    if (r.json && r.json.data) {
      const d = r.json.data;
      a.karma = typeof d.total_karma === "number" ? d.total_karma : (d.link_karma || 0) + (d.comment_karma || 0);
      const s = await getJson("https://www.reddit.com/user/funguitartabs/submitted.json?limit=50", { "User-Agent": "FunGuitarTabsTracker/1.0 (read-only public stats)" });
      const posts = ((s.json && s.json.data && s.json.data.children) || []).map((c) => c.data);
      a.posts = posts.length;
      a.metrics.likes = sum(posts.map((p) => p.score));
      a.metrics.comments = sum(posts.map((p) => p.num_comments));
      a.autoTracked = true;
      a.trackingNote = "Auto-synced from Reddit's public JSON (score shown as likes). Views, shares and saves aren't public.";
    } else {
      a.needsBrowserCheck = true;
      a.trackingNote = "Reddit blocks automated server requests (HTTP " + r.status + "). Needs a browser check or manual entry.";
    }
  } catch {
    a.needsBrowserCheck = true;
    a.trackingNote = "Reddit check failed this run. Needs a browser check or manual entry.";
  }
  return a;
}

// ---------------- TikTok ----------------
async function tiktok(status) {
  const a = base("tiktok", "TikTok", TIKTOK_URL, status);
  a.handle = "@" + TIKTOK_HANDLE;
  try {
    const r = await get(TIKTOK_URL);
    const notFound = /"statusCode":10221/.test(r.text) || /Couldn.t find this account/.test(r.text);
    const m = r.text.match(/"stats":\{"followerCount":(\d+),"followingCount":\d+,"heart":\d+,"heartCount":(\d+),"videoCount":(\d+)/);
    if (notFound) {
      if (status !== "live") a.status = status; // keep blocked/pending from setup notes
      else a.needsBrowserCheck = true; // a live account the server can't see still needs the browser numbers kept
      a.trackingNote = "TikTok says this account doesn't exist yet.";
    } else if (m) {
      a.status = "live"; a.followers = Number(m[1]); a.metrics.likes = Number(m[2]); a.posts = Number(m[3]); a.autoTracked = true;
      a.needsBrowserCheck = true;
      a.trackingNote = "Profile totals auto-synced from TikTok. Per-video views, comments, shares and saves need a browser check.";
    } else {
      a.needsBrowserCheck = true;
      a.trackingNote = "TikTok didn't return public profile data this run.";
    }
  } catch { a.needsBrowserCheck = status === "live"; a.trackingNote = "TikTok check failed this run."; }
  return a;
}

// ---------------- X (filled by connector result if provided) ----------------
async function xacct(status, xJson, prev) {
  const a = base("x", "X", "https://x.com/funguitartabs", status);
  if (xJson) {
    a.checkedAt = xJson.checkedAt || now();
    if (xJson.exists === false) {
      a.trackingNote = "X reports no account with this handle.";
      return a;
    }
    a.status = "live";
    a.followers = xJson.followers ?? null;
    a.posts = xJson.posts ?? null;
    Object.assign(a.metrics, xJson.metrics || {});
    a.topComments = xJson.topComments || [];
    a.autoTracked = true;
    a.trackingNote = "Checked through the X API.";
    return a;
  }
  if (prev) return { ...prev, status: prev.status === "live" ? "live" : status };
  a.trackingNote = "X not checked yet.";
  return a;
}

// ---------------- Facebook ----------------
async function facebook(status) {
  const a = base("facebook", "Facebook", FACEBOOK_URL, status);
  a.needsBrowserCheck = status === "live";
  a.trackingNote = status === "live"
    ? "Facebook needs a browser check or manual entry."
    : "No Facebook Page yet (setup needs Jacob's personal Facebook).";
  return a;
}

// ---------------- Safeguard: never wipe browser-checked Insights numbers ----------------
// Server-side public fetches can't see per-post Insights on Instagram, Threads, Reddit, etc.
// When a run returns null for a metric (or can't read comments), keep the last known
// non-null value / top comments from the existing snapshot.
const METRIC_KEYS = ["views", "likes", "comments", "shares", "saves"];
function preserveKnown(apps, prev) {
  if (!prev || !Array.isArray(prev.apps)) return apps;
  for (const a of apps) {
    const p = prev.apps.find((x) => x.id === a.id);
    if (!p) continue;
    // An account that is confirmed not to exist has nothing to preserve.
    if (a.status !== "live" && p.status !== "live") continue;
    let kept = false;
    a.metrics = a.metrics || {};
    for (const k of METRIC_KEYS) {
      if ((a.metrics[k] === null || a.metrics[k] === undefined) && p.metrics && typeof p.metrics[k] === "number") {
        a.metrics[k] = p.metrics[k];
        kept = true;
      }
    }
    const commentsUnreadable = a.metrics.comments === null || a.metrics.comments === undefined || a.needsBrowserCheck || !a.autoTracked;
    if ((!a.topComments || a.topComments.length === 0) && Array.isArray(p.topComments) && p.topComments.length > 0 && (commentsUnreadable || typeof a.metrics.comments !== "number")) {
      a.topComments = p.topComments;
      kept = true;
    }
    if ((a.followers === null || a.followers === undefined) && typeof p.followers === "number") a.followers = p.followers;
    if ((a.posts === null || a.posts === undefined) && typeof p.posts === "number") a.posts = p.posts;
    if ((!a.recentPosts || a.recentPosts.length === 0) && Array.isArray(p.recentPosts) && p.recentPosts.length > 0 && p.browserCheckedAt) a.recentPosts = p.recentPosts;
    // TikTok and Facebook numbers come only from signed-in browser checks (TikTok Studio,
    // Meta Business Suite). A server-only run can't read them, so keep the browser-checked
    // values as they are instead of replacing them with partial public profile totals.
    if ((a.id === "tiktok" || a.id === "facebook") && p.browserCheckedAt && p.status === "live") {
      a.status = "live";
      for (const k of METRIC_KEYS) {
        if (p.metrics && typeof p.metrics[k] === "number") { a.metrics[k] = p.metrics[k]; kept = true; }
      }
      if (typeof p.followers === "number") a.followers = p.followers;
      if (typeof p.posts === "number") a.posts = p.posts;
      if (Array.isArray(p.recentPosts) && p.recentPosts.length > 0) a.recentPosts = p.recentPosts;
      if (Array.isArray(p.topComments)) a.topComments = p.topComments;
      if (p.handle) a.handle = p.handle;
      if (p.url) a.url = p.url;
    }
    if (p.browserCheckedAt) {
      a.browserCheckedAt = p.browserCheckedAt;
      // Public preview follower counts can lag; don't replace a newer browser-checked count
      // unless the server count is higher.
      if (typeof p.followers === "number" && (typeof a.followers !== "number" || a.followers < p.followers)) a.followers = p.followers;
      if (kept && p.trackingNote) a.trackingNote = p.trackingNote;
      if (kept) a.needsBrowserCheck = false;
    }
  }
  return apps;
}

async function main() {
  let statuses = {};
  try {
    const s = JSON.parse(await readFile(STATUS_FILE, "utf8"));
    for (const x of s.accounts || []) statuses[String(x.platform).toLowerCase()] = x.status;
  } catch { /* default below */ }
  const st = (k, d) => statuses[k] || d;
  let prev = null;
  try { prev = JSON.parse(await readFile(OUT, "utf8")); } catch { /* none */ }
  const xi = process.argv.indexOf("--x-json");
  let xJson = null;
  if (xi > 0 && process.argv[xi + 1]) { try { xJson = JSON.parse(await readFile(process.argv[xi + 1], "utf8")); } catch { /* ignore */ } }
  const prevX = prev && (prev.apps || []).find((p) => p.id === "x");

  const apps = await Promise.all([
    youtube(st("youtube", "live")),
    patreon(st("patreon", "live")),
    tiktok(st("tiktok", "pending")),
    instagram(st("instagram", "pending")),
    bluesky(st("bluesky", "pending")),
    xacct(st("x", "pending"), xJson, prevX),
    reddit(st("reddit", "pending")),
    threads(st("threads", "pending")),
    facebook(st("facebook", "pending")),
  ]);

  preserveKnown(apps, prev);

  const totals = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, followers: 0 };
  for (const a of apps) {
    for (const k of ["views", "likes", "comments", "shares", "saves"]) totals[k] += a.metrics[k] || 0;
    totals.followers += a.followers || 0;
  }
  const snapshot = {
    version: 2,
    lastCheckedAt: now(),
    liveCount: apps.filter((a) => a.status === "live").length,
    totals,
    apps,
  };
  const txt = JSON.stringify(snapshot, null, 2);
  if (/@gmail|password/i.test(txt)) throw new Error("refusing to write snapshot containing private info");
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, txt + "\n");
  console.log("wrote", OUT, snapshot.lastCheckedAt, "live", snapshot.liveCount);
  for (const a of apps) console.log(a.id, a.status, "followers", a.followers, "posts", a.posts, JSON.stringify(a.metrics), "topComments", a.topComments.length, "|", a.trackingNote);
}
main().catch((e) => { console.error("sync failed:", e && e.message); process.exit(1); });
