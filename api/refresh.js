// Public, read-only lookups for fun guitar tabs! social accounts. No secrets used.
const TIMEOUT_MS = 5000;
const DEFAULT_HANDLE = "funguitartabs";
const UA = "FunGuitarTabsTracker/1.0 (read-only public stats; +https://fun-guitar-tabs-tracker.vercel.app)";
const BROWSER_UA = "Mozilla/5.0 (compatible; FunGuitarTabsTracker/1.0)";

const DEFAULT_ACCOUNTS = [
  { id: "youtube", platform: "YouTube", handle: DEFAULT_HANDLE, url: "https://www.youtube.com/@funguitartabs", channelId: "UCM2fH5v7rDUpHLt-FE_I2Eg" },
  { id: "patreon", platform: "Patreon", handle: DEFAULT_HANDLE, url: "https://www.patreon.com/funguitartabs", channelId: "" },
  { id: "tiktok", platform: "TikTok", handle: "fun.guitar.tabs", url: "https://www.tiktok.com/@fun.guitar.tabs", channelId: "" },
  { id: "instagram", platform: "Instagram", handle: DEFAULT_HANDLE, url: "https://www.instagram.com/funguitartabs", channelId: "" },
  { id: "bluesky", platform: "Bluesky", handle: DEFAULT_HANDLE, url: "https://bsky.app/profile/funguitartabs.bsky.social", channelId: "" },
  { id: "x", platform: "X", handle: DEFAULT_HANDLE, url: "https://x.com/funguitartabs", channelId: "" },
  { id: "reddit", platform: "Reddit", handle: DEFAULT_HANDLE, url: "https://www.reddit.com/user/funguitartabs", channelId: "" },
  { id: "threads", platform: "Threads", handle: DEFAULT_HANDLE, url: "https://www.threads.net/@funguitartabs", channelId: "" },
  { id: "facebook", platform: "Facebook", handle: DEFAULT_HANDLE, url: "https://www.facebook.com/funguitartabs/", channelId: "" },
];

const cleanHandle = (h) => String(h || DEFAULT_HANDLE).trim().replace(/^@/, "").replace(/[^A-Za-z0-9._-]/g, "") || DEFAULT_HANDLE;
const keyOf = (a) => String(a.id || a.platform || "").toLowerCase().replace(/[^a-z]/g, "");

async function get(url, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9", ...headers }, signal: ctrl.signal, redirect: "follow" });
    const text = await res.text().catch(() => "");
    return { status: res.status, ok: res.ok, text, finalUrl: res.url };
  } finally {
    clearTimeout(t);
  }
}

function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

function parseCount(s) {
  if (!s) return null;
  const m = String(s).replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const suf = (m[2] || "").toUpperCase();
  if (suf === "K") n *= 1e3; else if (suf === "M") n *= 1e6; else if (suf === "B") n *= 1e9;
  return isFinite(n) ? Math.round(n) : null;
}

async function bluesky(a) {
  let actor = cleanHandle(a.handle);
  if (!actor.includes(".")) actor += ".bsky.social";
  const base = { id: a.id, platform: "Bluesky", autoSupported: true, actor };
  const r = await get("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + encodeURIComponent(actor), { Accept: "application/json" });
  if (r.status === 400 || r.status === 404) return { ...base, exists: false, message: "Profile not found" };
  if (!r.ok) return { ...base, exists: null, message: "Bluesky check failed (HTTP " + r.status + ")" };
  let p;
  try { p = JSON.parse(r.text); } catch { return { ...base, exists: null, message: "Bad Bluesky response" }; }
  const out = { ...base, exists: true, followers: typeof p.followersCount === "number" ? p.followersCount : null, postsCount: typeof p.postsCount === "number" ? p.postsCount : null, displayName: p.displayName || null, recentPosts: [] };
  try {
    const f = await get("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + encodeURIComponent(actor) + "&limit=5&filter=posts_no_replies", { Accept: "application/json" });
    if (f.ok) {
      const j = JSON.parse(f.text);
      out.recentPosts = (j.feed || []).slice(0, 5).map((it) => {
        const post = it.post || {};
        const rkey = String(post.uri || "").split("/").pop();
        const text = (post.record && post.record.text) || "";
        return {
          platform: "bluesky",
          title: text.split("\n")[0].slice(0, 120) || "Bluesky post",
          url: "https://bsky.app/profile/" + actor + "/post/" + rkey,
          date: (post.record && post.record.createdAt) || post.indexedAt || null,
          likes: typeof post.likeCount === "number" ? post.likeCount : 0,
          views: null,
        };
      });
    }
  } catch { /* feed optional */ }
  return out;
}

async function youtubeFeed(channelId) {
  const f = await get("https://www.youtube.com/feeds/videos.xml?channel_id=" + encodeURIComponent(channelId), { Accept: "application/atom+xml" });
  if (!f.ok) return [];
  const entries = f.text.split("<entry>").slice(1, 6);
  return entries.map((e) => {
    const vid = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    const title = decodeEntities((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "YouTube video");
    const published = (e.match(/<published>([^<]+)<\/published>/) || [])[1] || null;
    const views = (e.match(/<media:statistics[^>]*views="(\d+)"/) || [])[1];
    const likes = (e.match(/<media:starRating[^>]*count="(\d+)"/) || [])[1];
    return { platform: "youtube", title, url: vid ? "https://www.youtube.com/watch?v=" + vid : null, date: published, views: views ? Number(views) : null, likes: likes ? Number(likes) : null };
  }).filter((v) => v.url);
}

async function youtube(a) {
  const handle = cleanHandle(a.handle);
  const base = { id: a.id, platform: "YouTube", autoSupported: true };
  let channelId = /^UC[\w-]{20,}$/.test(String(a.channelId || "")) ? a.channelId : null;
  const r = await get("https://www.youtube.com/@" + encodeURIComponent(handle));
  let exists = null;
  if (r.status === 404) exists = false;
  else if (r.ok) {
    const canon = (r.text.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || "";
    exists = /\/channel\/UC|\/@/.test(canon) || /"channelId":"UC/.test(r.text) ? true : null;
    if (!channelId) {
      channelId = (r.text.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)"/) || [])[1]
        || (r.text.match(/"externalId":"(UC[\w-]+)"/) || [])[1]
        || (r.text.match(/"channelId":"(UC[\w-]+)"/) || [])[1] || null;
    }
  }
  if (exists === false && !channelId) return { ...base, exists: false, message: "Channel not found" };
  const subsText = (r.text.match(/"([\d.,]+[KMB]? subscribers?)"/) || [])[1] || null;
  const out = { ...base, exists: exists === null && channelId ? true : exists, channelId, subscribers: parseCount(subsText), followers: parseCount(subsText), recentPosts: [] };
  if (channelId) {
    try {
      out.recentPosts = await youtubeFeed(channelId);
      if (out.recentPosts.length && out.exists !== true) out.exists = true;
    } catch { /* feed optional */ }
  }
  if (out.exists === null) out.message = "Couldn't confirm channel (HTTP " + r.status + ")";
  return out;
}

async function reddit(a) {
  const handle = cleanHandle(a.handle);
  const base = { id: a.id, platform: "Reddit", autoSupported: true };
  const r = await get("https://www.reddit.com/user/" + encodeURIComponent(handle) + "/about.json", { "User-Agent": UA, Accept: "application/json" });
  if (r.status === 404) return { ...base, exists: false, message: "User not found" };
  if (!r.ok) return { ...base, exists: null, message: "Reddit check unavailable (HTTP " + r.status + ")" };
  let j;
  try { j = JSON.parse(r.text); } catch { return { ...base, exists: null, message: "Reddit returned a non-JSON page" }; }
  const d = j && j.data;
  if (!d || j.error) return { ...base, exists: false, message: "User not found" };
  const karma = (typeof d.total_karma === "number" ? d.total_karma : (d.link_karma || 0) + (d.comment_karma || 0));
  return { ...base, exists: true, karma, followers: null };
}

async function patreon(a) {
  const handle = cleanHandle(a.handle);
  const base = { id: a.id, platform: "Patreon", autoSupported: true };
  const r = await get("https://www.patreon.com/" + encodeURIComponent(handle));
  if (r.status === 404) return { ...base, exists: false, message: "Page not found" };
  if (r.status === 200) {
    const notFound = /Page not found|couldn.t find that page/i.test(r.text.slice(0, 200000)) && !new RegExp('"vanity"\\s*:\\s*"' + handle + '"', "i").test(r.text);
    return { ...base, exists: notFound ? false : true, message: notFound ? "Page not found" : "Page reachable" };
  }
  return { ...base, exists: null, message: "Patreon check unavailable (HTTP " + r.status + ")" };
}

function manual(a) {
  return { id: a.id, platform: a.platform || a.id, autoSupported: false, status: "manual", message: "Manual update" };
}

async function check(a) {
  const k = keyOf(a);
  try {
    if (k === "bluesky") return await bluesky(a);
    if (k === "youtube") return await youtube(a);
    if (k === "reddit") return await reddit(a);
    if (k === "patreon") return await patreon(a);
    return manual(a);
  } catch (e) {
    const timedOut = e && e.name === "AbortError";
    return { id: a.id, platform: a.platform || a.id, autoSupported: true, exists: null, message: timedOut ? "Timed out" : "Check failed" };
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString("utf8");
  try { return s ? JSON.parse(s) : {}; } catch { return {}; }
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  try {
    let accounts = DEFAULT_ACCOUNTS;
    if (req.method === "POST") {
      const body = await readBody(req);
      if (body && Array.isArray(body.accounts) && body.accounts.length) {
        accounts = body.accounts.filter((a) => a && typeof a === "object").slice(0, 12).map((a, i) => ({
          id: String(a.id || a.platform || "acct" + i).toLowerCase(),
          platform: String(a.platform || a.id || ""),
          handle: cleanHandle(a.handle),
          url: typeof a.url === "string" ? a.url : "",
          channelId: typeof a.channelId === "string" ? a.channelId : "",
        }));
      }
    }
    const results = await Promise.all(accounts.map(check));
    const recentPosts = results.flatMap((r) => (Array.isArray(r.recentPosts) ? r.recentPosts : []));
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), results, recentPosts }));
  } catch (e) {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), results: [], recentPosts: [], error: "refresh failed" }));
  }
}
