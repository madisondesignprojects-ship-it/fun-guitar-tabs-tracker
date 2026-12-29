import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Planner from "./Planner";
import { AppIcon, APP_NAME } from "./icons";

type Status = "pending" | "live" | "blocked" | "needs_user";
type MetricKey = "views" | "likes" | "comments" | "shares" | "saves";
const METRIC_KEYS: MetricKey[] = ["views", "likes", "comments", "shares", "saves"];
const METRIC_LABEL: Record<MetricKey, string> = { views: "Views", likes: "Likes", comments: "Comments", shares: "Shares", saves: "Saves / Bookmarks" };

interface Comment { author: string; text: string; likes: number; date: string | null; postTitle?: string; url?: string }
interface RecentPost { id: string; title: string; url: string; date: string | null; views?: number | null; likes?: number | null; comments?: number | null }
interface SnapApp {
  id: string; platform: string; handle: string; url: string; status: Status;
  followers: number | null; posts: number | null; paidMembers?: number | null; karma?: number | null;
  metrics: Record<MetricKey, number | null>;
  topComments: Comment[]; recentPosts: RecentPost[];
  autoTracked: boolean; needsBrowserCheck: boolean; trackingNote: string; checkedAt: string;
}
interface Snap { version: number; lastCheckedAt: string; liveCount: number; totals: Record<string, number>; apps: SnapApp[] }

type OverrideField = MetricKey | "followers";
interface Override { values: Partial<Record<OverrideField, number>>; updatedAt: string }
type Overrides = Record<string, Override>;
const OKEY = "fgt-app-overrides-v2";

const STATUS_LABEL: Record<Status, string> = { pending: "Pending", live: "Live", blocked: "Blocked", needs_user: "Needs User" };
const ORDER = ["youtube", "patreon", "tiktok", "instagram", "bluesky", "x", "reddit", "threads", "facebook"];

function loadOverrides(): Overrides {
  try { const r = localStorage.getItem(OKEY); return r ? JSON.parse(r) : {}; } catch { return {}; }
}
function saveOverrides(o: Overrides) { try { localStorage.setItem(OKEY, JSON.stringify(o)); } catch { /* ignore */ } }

const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString());
function fmtCT(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " CT";
}

interface EffApp extends SnapApp {
  eff: Record<MetricKey, number | null>;
  effFollowers: number | null;
  manualFields: OverrideField[];
  manualAt: string | null;
}

function effective(a: SnapApp, o?: Override): EffApp {
  const eff = { ...a.metrics };
  let effFollowers = a.followers;
  const manualFields: OverrideField[] = [];
  if (o && new Date(o.updatedAt).getTime() > new Date(a.checkedAt).getTime()) {
    for (const k of METRIC_KEYS) {
      const v = o.values[k];
      if (typeof v === "number") { eff[k] = v; manualFields.push(k); }
    }
    if (typeof o.values.followers === "number") { effFollowers = o.values.followers; manualFields.push("followers"); }
  }
  return { ...a, eff, effFollowers, manualFields, manualAt: manualFields.length ? o!.updatedAt : null };
}

interface LiveApp {
  id: string;
  followers?: number | null; posts?: number | null; paidMembers?: number | null; karma?: number | null;
  metrics?: Partial<Record<MetricKey, number | null>>;
  recentPosts?: RecentPost[];
  checkedAt?: string;
}
interface LiveResp { ok: boolean; fetchedAt?: string; livePlatforms?: string[]; apps?: LiveApp[] }

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Merge live posts into saved ones, keeping saved per-post fields the live check didn't return. */
function mergePosts(prev: RecentPost[], live: RecentPost[]): RecentPost[] {
  const prevList = prev || [];
  return live.map((p) => {
    const old = prevList.find((x) => (p.id && x.id === p.id) || (p.url && x.url === p.url));
    if (!old) return { ...p, date: p.date ?? null };
    const merged: Record<string, unknown> = { ...old };
    for (const [k, v] of Object.entries(p)) if (v !== null && v !== undefined) merged[k] = v;
    return merged as unknown as RecentPost;
  });
}

/** Overlay genuinely fetched live values onto the saved snapshot and recompute totals. */
function mergeLive(snap: Snap, live: LiveResp | null): { snap: Snap; platforms: string[] } {
  if (!live || !live.ok || !Array.isArray(live.apps)) return { snap, platforms: [] };
  const allowed = new Set(live.livePlatforms || live.apps.map((a) => a.id));
  const mergedIds: string[] = [];
  const apps = snap.apps.map((a) => {
    const l = live.apps!.find((x) => x.id === a.id);
    if (!l || !allowed.has(a.id)) return a;
    const next: SnapApp = { ...a, metrics: { ...a.metrics } };
    let touched = false;
    if (isNum(l.followers)) { next.followers = l.followers; touched = true; }
    if (isNum(l.posts)) { next.posts = l.posts; touched = true; }
    if (isNum(l.paidMembers)) next.paidMembers = l.paidMembers;
    if (isNum(l.karma)) next.karma = l.karma;
    if (l.metrics) for (const k of METRIC_KEYS) if (isNum(l.metrics[k])) { next.metrics[k] = l.metrics[k]!; touched = true; }
    if (Array.isArray(l.recentPosts) && (l.recentPosts.length > 0 || l.posts === 0)) { next.recentPosts = mergePosts(a.recentPosts, l.recentPosts); touched = true; }
    if (touched && l.checkedAt) next.checkedAt = l.checkedAt;
    if (touched) mergedIds.push(a.id);
    return next;
  });
  const totals: Record<string, number> = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, followers: 0 };
  for (const a of apps) {
    for (const k of METRIC_KEYS) totals[k] += a.metrics?.[k] || 0;
    totals.followers += a.followers || 0;
  }
  return { snap: { ...snap, apps, totals }, platforms: mergedIds };
}

async function fetchSnapshot(): Promise<Snap> {
  const r = await fetch("/data/tracker-snapshot.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = (await r.json()) as Snap;
  if (!j || !Array.isArray(j.apps)) throw new Error("bad snapshot");
  return j;
}

const FULL_SYNC_POLL_MS = 15000;
const FULL_SYNC_MAX_MS = 3.5 * 60 * 1000;
const PLATFORM_NAMES: Record<string, string> = { youtube: "YouTube", bluesky: "Bluesky", patreon: "Patreon", reddit: "Reddit" };

export default function App() {
  const [snap, setSnap] = useState<Snap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [overrides, setOverrides] = useState<Overrides>(() => loadOverrides());
  const [editing, setEditing] = useState<EffApp | null>(null);
  const [showPlanner, setShowPlanner] = useState(false);
  const [appFilter, setAppFilter] = useState<string>("all");
  const [sort, setSort] = useState<"likes" | "recent" | "app">("likes");

  const [snapshotAt, setSnapshotAt] = useState<string | null>(null);
  const [liveAt, setLiveAt] = useState<string | null>(null);
  const [livePlatforms, setLivePlatforms] = useState<string[]>([]);
  const [liveFailed, setLiveFailed] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ text: string; kind: "info" | "ok" | "warn" } | null>(null);
  const pollTimer = useRef<number | null>(null);
  const loadSeq = useRef(0);

  const stopPolling = useCallback(() => {
    if (pollTimer.current != null) { window.clearInterval(pollTimer.current); pollTimer.current = null; }
  }, []);
  useEffect(() => stopPolling, [stopPolling]);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const base = await fetchSnapshot();
      if (seq !== loadSeq.current) return;
      setSnapshotAt(base.lastCheckedAt);
      setSnap(base);
      setErr(null);
      // Live public check (YouTube, Bluesky, Patreon, Reddit) straight from the server.
      try {
        const lr = await fetch("/api/refresh?t=" + Date.now(), { cache: "no-store" });
        if (!lr.ok) throw new Error("HTTP " + lr.status);
        const live = (await lr.json()) as LiveResp;
        if (seq !== loadSeq.current) return;
        const merged = mergeLive(base, live);
        setSnap(merged.snap);
        setLivePlatforms(merged.platforms);
        setLiveAt(merged.platforms.length ? live.fetchedAt || new Date().toISOString() : null);
        setLiveFailed(merged.platforms.length === 0);
      } catch {
        if (seq !== loadSeq.current) return;
        setLiveFailed(true);
        setLivePlatforms([]);
      }
    } catch {
      if (seq === loadSeq.current) setErr("Couldn't load the latest tracking data. Try Refresh again.");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const startPolling = useCallback((baseline: string | null) => {
    stopPolling();
    const startedAt = Date.now();
    const baseMs = baseline ? new Date(baseline).getTime() : 0;
    pollTimer.current = window.setInterval(async () => {
      if (Date.now() - startedAt > FULL_SYNC_MAX_MS) {
        stopPolling();
        setSyncBusy(false);
        setSyncMsg({ text: "Full live sync is taking longer than usual. Tap Refresh in a minute to check for new numbers.", kind: "warn" });
        return;
      }
      try {
        const fresh = await fetchSnapshot();
        if (new Date(fresh.lastCheckedAt).getTime() > baseMs) {
          stopPolling();
          loadSeq.current++;
          setSnap(fresh);
          setSnapshotAt(fresh.lastCheckedAt);
          setLiveAt(null);
          setLivePlatforms([]);
          setLiveFailed(false);
          setLoading(false);
          setSyncBusy(false);
          setSyncMsg({ text: "Full live sync complete!", kind: "ok" });
        }
      } catch { /* try again on the next poll */ }
    }, FULL_SYNC_POLL_MS);
  }, [stopPolling]);

  const fullSync = useCallback(async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    setSyncMsg(null);
    let baseline = snapshotAt;
    try { baseline = (await fetchSnapshot()).lastCheckedAt; } catch { /* use what the page already shows */ }
    try {
      const r = await fetch("/api/full-sync", { method: "POST", cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; alreadyRunning?: boolean; message?: string; error?: string };
      if (!r.ok || !j.ok) throw new Error(j.error || "HTTP " + r.status);
      setSyncMsg({
        text: j.alreadyRunning && j.message
          ? j.message
          : "Full live sync started for Instagram, TikTok, Facebook & Threads — takes about 1–2 minutes. This page will update automatically when it finishes.",
        kind: "info",
      });
      startPolling(baseline);
    } catch (e) {
      setSyncBusy(false);
      setSyncMsg({ text: "Couldn't start the full live sync" + (e instanceof Error && e.message ? " (" + e.message + ")" : "") + ". Try again in a minute.", kind: "warn" });
    }
  }, [syncBusy, snapshotAt, startPolling]);

  useEffect(() => saveOverrides(overrides), [overrides]);

  const apps: EffApp[] = useMemo(() => {
    if (!snap) return [];
    const list = snap.apps.map((a) => effective(a, overrides[a.id]));
    return list.sort((a, b) => {
      const la = a.status === "live" ? 0 : 1, lb = b.status === "live" ? 0 : 1;
      return la - lb || ORDER.indexOf(a.id) - ORDER.indexOf(b.id);
    });
  }, [snap, overrides]);

  const totals = useMemo(() => {
    const t: Record<MetricKey | "followers", number> = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, followers: 0 };
    const known: Record<MetricKey, number> = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0 };
    for (const a of apps) {
      for (const k of METRIC_KEYS) if (a.eff[k] != null) { t[k] += a.eff[k]!; known[k]++; }
      t.followers += a.effFollowers || 0;
    }
    return { t, known };
  }, [apps]);

  const liveCount = apps.filter((a) => a.status === "live").length;

  const allComments = useMemo(() => {
    const list = apps.flatMap((a) => (a.topComments || []).map((c) => ({ ...c, app: a.id })));
    const filtered = appFilter === "all" ? list : list.filter((c) => c.app === appFilter);
    return filtered.sort((a, b) => {
      if (sort === "recent") return String(b.date || "").localeCompare(String(a.date || ""));
      if (sort === "app") return ORDER.indexOf(a.app) - ORDER.indexOf(b.app) || b.likes - a.likes;
      return b.likes - a.likes || String(b.date || "").localeCompare(String(a.date || ""));
    });
  }, [apps, appFilter, sort]);

  const jump = (id: string) => document.getElementById("app-" + id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="app v2">
      <header className="topbar v2-head">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <img src="/favicon.svg" width="42" height="42" alt="" />
          </span>
          <div className="brand-text">
            <h1>fun guitar tabs!</h1>
            <span className="handle">Social Media Tracker · @funguitartabs</span>
          </div>
        </div>
        <div className="head-right">
          <div className="refreshed">
            Last full sync: {fmtCT(snapshotAt ?? snap?.lastCheckedAt)} · Live check: {liveAt ? fmtCT(liveAt) : liveFailed ? "unavailable" : "…"}
            {livePlatforms.length > 0 && <span className="live-apps"> ({livePlatforms.map((p) => PLATFORM_NAMES[p] || p).join(", ")})</span>}
            {loading && snap ? " · updating…" : ""}
          </div>
          <div className="head-actions">
            <button className="btn primary" onClick={load} disabled={loading}>
              {loading ? <span className="spinner" aria-hidden="true" /> : <span aria-hidden="true">↻</span>}
              <span>Refresh</span>
            </button>
            <button className="btn" onClick={fullSync} disabled={syncBusy} title="Sync Instagram, TikTok, Facebook & Threads (about 1–2 minutes)">
              {syncBusy ? <span className="spinner dark" aria-hidden="true" /> : <span aria-hidden="true">⟳</span>}
              <span>{syncBusy ? "Syncing…" : "Full Live Sync"}</span>
            </button>
          </div>
        </div>
      </header>

      {err && <div className="banner">{err}</div>}
      {syncMsg && (
        <div className={"banner sync-banner " + syncMsg.kind} role="status">
          <span>{syncMsg.text}</span>
          <button className="icon-btn" onClick={() => setSyncMsg(null)} aria-label="Dismiss">✕</button>
        </div>
      )}

      {/* ---------- Dashboard ---------- */}
      <section className="dash" aria-label="Dashboard">
        <div className="dash-title">
          <h2>Dashboard</h2>
          <div className="dash-pills">
            <span className="pill live">{liveCount} / {apps.length || 9} Live</span>
            <span className="pill neutral">{fmt(totals.t.followers)} followers</span>
          </div>
        </div>
        <div className="metric-cards">
          {METRIC_KEYS.map((k) => (
            <div key={k} className={"mcard m-" + k}>
              <span className="kpi-label">{k === "saves" ? "Saves / Bookmarks" : "Total " + METRIC_LABEL[k]}</span>
              <span className="kpi-value">{fmt(totals.t[k])}</span>
              <span className="kpi-sub">{totals.known[k]} of {apps.length || 9} apps reporting</span>
            </div>
          ))}
        </div>

        <div className="panel comments-panel">
          <div className="section-head">
            <h2>Top Comments Across All Apps</h2>
            <label className="sort">Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                <option value="likes">Highest likes</option>
                <option value="recent">Most recent</option>
                <option value="app">App</option>
              </select>
            </label>
          </div>
          <div className="filter-pills" role="tablist" aria-label="Filter comments by app">
            <button className={"fpill" + (appFilter === "all" ? " active" : "")} onClick={() => setAppFilter("all")}>All Apps</button>
            {ORDER.map((id) => (
              <button key={id} className={"fpill" + (appFilter === id ? " active" : "")} onClick={() => setAppFilter(id)} aria-label={APP_NAME[id]}>
                <AppIcon id={id} size={18} /><span>{APP_NAME[id]}</span>
              </button>
            ))}
          </div>
          {allComments.length === 0 ? (
            <div className="empty"><span aria-hidden="true">💬</span><p>No comments tracked yet—comments will appear here ranked by likes as videos go up.</p></div>
          ) : (
            <ol className="comments">
              {allComments.map((c, i) => <CommentRow key={c.app + i + c.text} c={c} app={c.app} rank={i + 1} />)}
            </ol>
          )}
        </div>
      </section>

      {/* ---------- Quick jump ---------- */}
      <nav className="jump" aria-label="Jump to app">
        {apps.map((a) => (
          <button key={a.id} className="jump-pill" onClick={() => jump(a.id)}>
            <AppIcon id={a.id} size={20} /><span>{a.platform}</span><i className={"sdot " + a.status} title={STATUS_LABEL[a.status]} />
          </button>
        ))}
      </nav>

      {/* ---------- Per-app sections ---------- */}
      <section className="apps" aria-label="Apps">
        <div className="section-head"><h2>Each App</h2><span className="muted small-text">Live apps first</span></div>
        {apps.length === 0 && !loading && <div className="empty"><p>No tracking data yet.</p></div>}
        <div className="app-grid">
          {apps.map((a) => <AppSection key={a.id} a={a} onEdit={() => setEditing(a)} />)}
        </div>
      </section>

      <section className="planner-wrap">
        <button className="planner-toggle" onClick={() => setShowPlanner((s) => !s)} aria-expanded={showPlanner}>
          <span>Planning tools: streak, pipeline, posts log, Patreon, backup</span><span aria-hidden="true">{showPlanner ? "▲" : "▼"}</span>
        </button>
        {showPlanner && <div className="planner-body"><Planner /></div>}
      </section>

      <footer className="foot">Checked automatically twice a day (10 AM &amp; 10 PM CT). Refresh also pulls live YouTube, Bluesky, Patreon and Reddit numbers; Full Live Sync updates Instagram, TikTok, Facebook &amp; Threads. Numbers marked — aren't publicly available for that app. Manual edits are kept until the next automatic check.</footer>

      {editing && (
        <EditMetrics app={editing} current={overrides[editing.id]} onClose={() => setEditing(null)} onSave={(vals) => {
          setOverrides((o) => ({ ...o, [editing.id]: { values: vals, updatedAt: new Date().toISOString() } }));
          setEditing(null);
        }} onClear={() => { setOverrides((o) => { const n = { ...o }; delete n[editing.id]; return n; }); setEditing(null); }} />
      )}
    </div>
  );
}

function CommentRow({ c, app, rank }: { c: Comment; app: string; rank?: number }) {
  return (
    <li className="comment">
      {rank != null && <span className="rank">{rank}</span>}
      <AppIcon id={app} size={24} />
      <div className="comment-body">
        <div className="comment-top"><b>{c.author || "Unknown"}</b><span className="muted"> · {APP_NAME[app]}</span></div>
        <div className="comment-text">{c.text}</div>
        {c.postTitle && <div className="muted small-text comment-post">on {c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{c.postTitle}</a> : c.postTitle}</div>}
      </div>
      <span className="like-count" title="Likes">♥ {fmt(c.likes)}</span>
    </li>
  );
}

function AppSection({ a, onEdit }: { a: EffApp; onEdit: () => void }) {
  const top = [...(a.topComments || [])].sort((x, y) => y.likes - x.likes).slice(0, 5);
  const followerLabel = a.id === "youtube" ? "subscribers" : a.id === "patreon" ? "members" : "followers";
  return (
    <article id={"app-" + a.id} className="panel app-card">
      <div className="app-head">
        <AppIcon id={a.id} size={40} />
        <div className="app-title">
          <div className="app-name">{a.platform} <span className={"pill " + a.status}>{STATUS_LABEL[a.status]}</span></div>
          <div className="muted small-text">
            {a.handle} · <a href={a.url} target="_blank" rel="noopener noreferrer">Open profile ↗</a>
          </div>
        </div>
        <button className="btn small" onClick={onEdit}>Edit</button>
      </div>
      <div className="app-sub muted small-text">
        {fmt(a.effFollowers)} {followerLabel}{a.posts != null ? " · " + fmt(a.posts) + " post" + (a.posts === 1 ? "" : "s") : ""}
        {a.id === "patreon" && a.paidMembers != null ? " · " + a.paidMembers + " paid" : ""}
        {a.manualFields.length > 0 && <span className="manual-tag"> · manual edit {fmtCT(a.manualAt)}</span>}
      </div>

      <div className="metrics">
        {METRIC_KEYS.map((k) => (
          <div key={k} className={"metric" + (a.manualFields.includes(k) ? " manual" : "")}>
            <span className="stat-label">{METRIC_LABEL[k]}</span>
            <span className="stat-value">{fmt(a.eff[k])}</span>
          </div>
        ))}
      </div>

      <h3 className="sub">Top 5 Comments <span className="muted small-text">by likes</span></h3>
      {top.length === 0 ? (
        <div className="empty small"><p>No comments tracked yet.</p></div>
      ) : (
        <ol className="comments">{top.map((c, i) => <CommentRow key={i} c={c} app={a.id} />)}</ol>
      )}

      {a.recentPosts && a.recentPosts.length > 0 && (
        <details className="recent">
          <summary>Recent posts ({a.recentPosts.length})</summary>
          <ul>
            {a.recentPosts.slice(0, 5).map((p) => (
              <li key={p.id}>
                <a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a>
                <span className="muted small-text"> {p.views != null ? " · " + fmt(p.views) + " views" : ""}{p.likes != null ? " · " + fmt(p.likes) + " likes" : ""}{p.comments != null ? " · " + fmt(p.comments) + " comments" : ""}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="track-note muted small-text">{a.trackingNote} · Last checked {fmtCT(a.checkedAt)}</div>
    </article>
  );
}

function EditMetrics({ app, current, onClose, onSave, onClear }: { app: EffApp; current?: Override; onClose: () => void; onSave: (v: Partial<Record<OverrideField, number>>) => void; onClear: () => void }) {
  const init = (k: OverrideField) => {
    const v = k === "followers" ? app.effFollowers : app.eff[k];
    return v == null ? "" : String(v);
  };
  const [vals, setVals] = useState<Record<OverrideField, string>>({
    followers: init("followers"), views: init("views"), likes: init("likes"), comments: init("comments"), shares: init("shares"), saves: init("saves"),
  });
  const fields: OverrideField[] = ["followers", ...METRIC_KEYS];
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={"Edit " + app.platform}>
        <div className="modal-head"><h2>Edit {app.platform} numbers</h2><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="modal-body">
          <form className="form" onSubmit={(e) => {
            e.preventDefault();
            const out: Partial<Record<OverrideField, number>> = {};
            for (const k of fields) {
              if (vals[k].trim() === "") continue;
              const n = Math.max(0, Math.floor(Number(vals[k]) || 0));
              const orig = k === "followers" ? app.followers : app.metrics[k];
              // only store fields that differ from the tracked value, or were previously overridden
              if (n !== orig || (current && typeof current.values[k] === "number")) out[k] = n;
            }
            onSave(out);
          }}>
            <p className="muted small-text">Use this for numbers the automatic check can't see (for example saves or shares). Leave a field blank if it's unknown. Manual numbers stay until the next automatic check updates this app.</p>
            <div className="form-row2">
              {fields.map((k) => (
                <label key={k} className="field"><span>{k === "followers" ? "Followers" : METRIC_LABEL[k]}</span>
                  <input type="number" inputMode="numeric" min={0} value={vals[k]} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} placeholder="—" />
                </label>
              ))}
            </div>
            <div className="form-actions">
              {current && <button type="button" className="btn" onClick={onClear}>Use tracked numbers</button>}
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn primary">Save</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
