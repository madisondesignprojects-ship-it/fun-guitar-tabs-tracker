// Public, read-only live lookups for fun guitar tabs! social accounts. No secrets used.
// GET /api/refresh returns fresh public numbers for the platforms reachable from Vercel
// (YouTube, Bluesky, Patreon, and Reddit when Reddit allows it). Only fields that were
// genuinely fetched live are returned, so the dashboard never overwrites saved snapshot
// numbers with 0/null when a platform blocks the server or leaves a field out.

const REQ_TIMEOUT_MS = 4500;
const BUDGET_MS = 8000; // stay well under the 10s Vercel Hobby function limit
const HANDLE = "funguitartabs";
const YT_CHANNEL = "UCM2fH5v7rDUpHLt-FE_I2Eg";
const BSKY_ACTOR = "funguitartabs.bsky.social";
const PATREON_CAMPAIGN = "17355956";
const UA = "FunGuitarTabsTracker/1.0 (read-only public stats; +https://fun-guitar-tabs-tracker.vercel.app)";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const started = () => Date.now();

async function get(url, headers = {}, deadline = Infinity) {
  const remaining = deadline - Date.now();
  if (remaining <= 200) throw Object.assign(new Error("budget"), { name: "AbortError" });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), Math.min(REQ_TIMEOUT_MS, remaining));
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9", ...headers },
      signal: ctrl.signal,
      redirect: "follow",
    });
    const text = await res.text().catch(() => "");
    return { status: res.status, ok: res.ok, text };
  } finally {
    clearTimeout(t);
  }
}

async function getJson(url, headers, deadline) {
  const r = await get(url, { Accept: "application/json", ...(headers || {}) }, deadline);
  if (!r.ok) return { status: r.status, json: null };
  try { return { status: r.status, json: JSON.parse(r.text) }; } catch { return { status: r.status, json: null }; }
}

function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

function parseCount(s) {
  if (s == null) return null;
  const m = String(s).replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const suf = (m[2] || "").toUpperCase();
  if (suf === "K") n *= 1e3; else if (suf === "M") n *= 1e6; else if (suf === "B") n *= 1e9;
  return isFinite(n) ? Math.round(n) : null;
}

const isNum = (v) => typeof v === "number" && isFinite(v);
const sum = (arr) => arr.reduce((a, b) => a + (b || 0), 0);

// Drop null/undefined fields so callers only see genuinely fetched values.
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== null && v !== undefined) out[k] = v;
  return out;
}

// ---------------- YouTube ----------------
function parseRss(xml) {
  const map = new Map();
  for (const e of String(xml).split("<entry>").slice(1)) {
    const id = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    if (!id) continue;
    const views = (e.match(/<media:statistics[^>]*views="(\d+)"/) || [])[1];
    const likes = (e.match(/<media:starRating[^>]*count="(\d+)"/) || [])[1];
    map.set(id, {
      id,
      title: decodeEntities((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "YouTube video"),
      date: ((e.match(/<published>([^<]+)<\/published>/) || [])[1] || "").slice(0, 10) || null,
      views: views != null ? Number(views) : null,
      likes: likes != null ? Number(likes) : null,
    });
  }
  return map;
}

function parseWatch(html, id) {
  const out = { id };
  const vc = (html.match(/"videoDetails":\{[\s\S]{0,4000}?"viewCount":"(\d+)"/) || html.match(/"viewCount":"(\d+)"/) || [])[1];
  if (vc != null) out.views = Number(vc);
  const lk = (html.match(/"likeCount":"(\d+)"/) || [])[1];
  if (lk != null) out.likes = Number(lk);
  const cc = (html.match(/"engagementPanelTitleHeaderRenderer":\{"title":\{"runs":\[\{"text":"Comments"\}\]\},"contextualInfo":\{"runs":\[\{"text":"([\d,.KMB]+)"/) || [])[1];
  if (cc != null) out.comments = parseCount(cc);
  else if (/Comments are turned off\.(?!["'])/.test(html) && /"commentsEntryPointHeaderRenderer"|"engagementPanelTitleHeaderRenderer"/.test(html) === false && /commenting is turned off|Comments are turned off for this video/i.test(html)) out.comments = 0;
  const title = (html.match(/"videoDetails":\{[\s\S]{0,2000}?"title":"((?:[^"\\]|\\.)*)"/) || [])[1];
  if (title) { try { out.title = JSON.parse('"' + title + '"'); } catch { /* ignore */ } }
  const pd = (html.match(/"publishDate":"(\d{4}-\d{2}-\d{2})/) || html.match(/"uploadDate":"(\d{4}-\d{2}-\d{2})/) || [])[1];
  if (pd) out.date = pd;
  return out;
}

async function youtube(deadline) {
  const notes = [];
  const [channel, shorts, videosTab, rss] = await Promise.allSettled([
    get("https://www.youtube.com/@" + HANDLE, {}, deadline),
    get("https://www.youtube.com/@" + HANDLE + "/shorts", {}, deadline),
    get("https://www.youtube.com/@" + HANDLE + "/videos", {}, deadline),
    get("https://www.youtube.com/feeds/videos.xml?channel_id=" + YT_CHANNEL, { Accept: "application/atom+xml" }, deadline),
  ]);
  const val = (p) => (p.status === "fulfilled" && p.value && p.value.ok ? p.value.text : "");
  const channelHtml = val(channel) || val(shorts);
  const app = { id: "youtube" };
  const metrics = {};

  const subsText = (channelHtml.match(/([\d.,]+[KMB]?)\s+subscribers?/i) || [])[1];
  if (subsText) app.followers = parseCount(subsText);

  const rssMap = rss.status === "fulfilled" && rss.value.ok ? parseRss(rss.value.text) : new Map();
  const ids = new Set(rssMap.keys());
  for (const html of [val(shorts), val(videosTab)]) {
    for (const m of html.matchAll(/\/shorts\/([\w-]{11})/g)) ids.add(m[1]);
    for (const m of html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"/g)) ids.add(m[1]);
  }
  const idList = [...ids];
  if (idList.length) app.posts = idList.length;

  // Per-video pages give exact views, likes and comment counts.
  const pages = await Promise.allSettled(idList.map(async (id) => {
    const r = await get("https://www.youtube.com/watch?v=" + id + "&hl=en", {}, deadline);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return parseWatch(r.text, id);
  }));
  const pageMap = new Map();
  pages.forEach((p) => { if (p.status === "fulfilled") pageMap.set(p.value.id, p.value); });

  const posts = idList.map((id) => {
    const r = rssMap.get(id) || {};
    const w = pageMap.get(id) || {};
    return compact({
      id,
      title: r.title || w.title || "YouTube video",
      url: "https://www.youtube.com/watch?v=" + id,
      date: r.date || w.date || null,
      views: isNum(w.views) ? w.views : r.views,
      likes: isNum(w.likes) ? w.likes : r.likes,
      comments: isNum(w.comments) ? w.comments : null,
    });
  });

  if (posts.length) {
    const allHave = (k) => posts.every((p) => isNum(p[k]));
    if (allHave("views")) metrics.views = sum(posts.map((p) => p.views));
    if (allHave("likes")) metrics.likes = sum(posts.map((p) => p.likes));
    if (allHave("comments")) metrics.comments = sum(posts.map((p) => p.comments));
    posts.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    app.recentPosts = posts;
    if (pageMap.size < idList.length) notes.push((idList.length - pageMap.size) + " video page(s) not read");
  } else {
    notes.push("No video list returned");
  }
  if (Object.keys(metrics).length) app.metrics = metrics;
  const live = app.followers != null || app.posts != null || Object.keys(metrics).length > 0;
  return { app: live ? app : null, note: notes.join("; ") || null };
}

// ---------------- Bluesky ----------------
async function bluesky(deadline) {
  const p = await getJson("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=" + BSKY_ACTOR, {}, deadline);
  if (!p.json) return { app: null, note: "Bluesky unavailable (HTTP " + p.status + ")" };
  const app = { id: "bluesky" };
  if (isNum(p.json.followersCount)) app.followers = p.json.followersCount;
  if (isNum(p.json.postsCount)) app.posts = p.json.postsCount;
  try {
    const f = await getJson("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=" + BSKY_ACTOR + "&limit=50&filter=posts_no_replies", {}, deadline);
    if (f.json && Array.isArray(f.json.feed)) {
      const posts = f.json.feed.map((x) => x.post).filter((x) => x && x.author && x.author.handle === BSKY_ACTOR);
      const metrics = {
        likes: sum(posts.map((x) => x.likeCount)),
        comments: sum(posts.map((x) => x.replyCount)),
        shares: sum(posts.map((x) => (x.repostCount || 0) + (x.quoteCount || 0))),
      };
      if (app.posts === 0) { metrics.likes = 0; metrics.comments = 0; metrics.shares = 0; }
      app.metrics = metrics;
      app.recentPosts = posts.slice(0, 10).map((x) => ({
        id: x.uri,
        title: ((x.record && x.record.text) || "").split("\n")[0].slice(0, 120) || "Bluesky post",
        url: "https://bsky.app/profile/" + BSKY_ACTOR + "/post/" + String(x.uri).split("/").pop(),
        date: (x.record && x.record.createdAt) || null,
        likes: x.likeCount ?? 0,
        comments: x.replyCount ?? 0,
        shares: (x.repostCount || 0) + (x.quoteCount || 0),
      }));
    }
  } catch { /* feed optional */ }
  const live = app.followers != null || app.posts != null;
  return { app: live ? app : null, note: null };
}

// ---------------- Reddit ----------------
async function reddit(deadline) {
  const headers = { "User-Agent": UA };
  const r = await getJson("https://www.reddit.com/user/" + HANDLE + "/about.json", headers, deadline);
  if (!r.json || !r.json.data) return { app: null, note: "Reddit unavailable (HTTP " + r.status + ")" };
  const d = r.json.data;
  const app = { id: "reddit" };
  const karma = isNum(d.total_karma) ? d.total_karma : (isNum(d.link_karma) || isNum(d.comment_karma) ? (d.link_karma || 0) + (d.comment_karma || 0) : null);
  if (karma != null) app.karma = karma;
  try {
    const s = await getJson("https://www.reddit.com/user/" + HANDLE + "/submitted.json?limit=100", headers, deadline);
    const children = s.json && s.json.data && Array.isArray(s.json.data.children) ? s.json.data.children : null;
    if (children) {
      const posts = children.map((c) => c.data).filter(Boolean);
      app.posts = posts.length;
      app.metrics = { likes: sum(posts.map((x) => x.score)), comments: sum(posts.map((x) => x.num_comments)) };
      app.recentPosts = posts.slice(0, 10).map((x) => compact({
        id: x.id, title: x.title, url: "https://www.reddit.com" + x.permalink,
        date: x.created_utc ? new Date(x.created_utc * 1000).toISOString().slice(0, 10) : null,
        likes: x.score, comments: x.num_comments,
      }));
    }
  } catch { /* posts optional */ }
  const live = app.karma != null || app.posts != null;
  return { app: live ? app : null, note: null };
}

// ---------------- Patreon ----------------
async function patreon(deadline) {
  const app = { id: "patreon" };
  const [c, p] = await Promise.allSettled([
    getJson("https://www.patreon.com/api/campaigns/" + PATREON_CAMPAIGN + "?fields%5Bcampaign%5D=patron_count,paid_member_count", {}, deadline),
    getJson("https://www.patreon.com/api/posts?filter%5Bcampaign_id%5D=" + PATREON_CAMPAIGN + "&fields%5Bpost%5D=title,like_count,comment_count,published_at,url&page%5Bcount%5D=50&sort=-published_at", {}, deadline),
  ]);
  if (c.status === "fulfilled" && c.value.json && c.value.json.data) {
    const at = c.value.json.data.attributes || {};
    if (isNum(at.patron_count)) app.followers = at.patron_count;
    if (isNum(at.paid_member_count)) app.paidMembers = at.paid_member_count;
  }
  if (p.status === "fulfilled" && p.value.json && Array.isArray(p.value.json.data)) {
    const posts = p.value.json.data;
    const more = p.value.json.meta && p.value.json.meta.pagination && p.value.json.meta.pagination.cursors && p.value.json.meta.pagination.cursors.next;
    if (!more) app.posts = posts.length;
    const metrics = {};
    if (!more && posts.every((x) => x.attributes && isNum(x.attributes.like_count))) metrics.likes = sum(posts.map((x) => x.attributes.like_count));
    if (!more && posts.every((x) => x.attributes && isNum(x.attributes.comment_count))) metrics.comments = sum(posts.map((x) => x.attributes.comment_count));
    if (Object.keys(metrics).length) app.metrics = metrics;
    app.recentPosts = posts.map((x) => compact({
      id: x.id, title: x.attributes && x.attributes.title, url: x.attributes && x.attributes.url,
      date: x.attributes && x.attributes.published_at,
      likes: x.attributes && x.attributes.like_count, comments: x.attributes && x.attributes.comment_count,
    }));
  }
  const live = app.followers != null || app.posts != null || !!app.metrics;
  return { app: live ? app : null, note: live ? null : "Patreon unavailable" };
}

const CHECKS = { youtube, bluesky, reddit, patreon };

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const t0 = started();
  const deadline = t0 + BUDGET_MS;
  const ids = Object.keys(CHECKS);
  const settled = await Promise.allSettled(ids.map((id) => CHECKS[id](deadline)));
  const apps = [];
  const livePlatforms = [];
  const skipped = {};
  settled.forEach((s, i) => {
    const id = ids[i];
    if (s.status === "fulfilled" && s.value && s.value.app) {
      const checkedAt = new Date().toISOString();
      apps.push({ ...s.value.app, checkedAt });
      livePlatforms.push(id);
      if (s.value.note) skipped[id] = s.value.note;
    } else {
      skipped[id] = s.status === "fulfilled" ? (s.value && s.value.note) || "unavailable" : (s.reason && s.reason.name === "AbortError" ? "timed out" : "check failed");
    }
  });
  res.statusCode = 200;
  res.end(JSON.stringify({
    ok: true,
    fetchedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    livePlatforms,
    apps,
    skipped,
    // Platforms that need the signed-in browser check; use Full Live Sync for these.
    browserOnlyPlatforms: ["instagram", "tiktok", "facebook", "threads"],
  }));
}
