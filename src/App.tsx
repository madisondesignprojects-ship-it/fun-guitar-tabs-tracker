import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type Account, type AppData, type PipelineItem, type Post, type Review, type Snapshot, type Status,
  CROSSPOST, STATUS_LABEL, addDays, allPosts, currentStreak, defaultData, fmtDate, fmtDateTime, fmtMoney, fmtNum,
  loadData, mergeData, mondayOf, uid, videosLive, ymd, sortedSnapshots,
} from "./model";

type Tab = "accounts" | "schedule" | "posts" | "patreon";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "accounts", label: "Accounts", icon: "◉" },
  { id: "schedule", label: "Schedule", icon: "▦" },
  { id: "posts", label: "Posts", icon: "▶" },
  { id: "patreon", label: "Patreon", icon: "★" },
];

const PLATFORM_COLOR: Record<string, string> = {
  youtube: "#ff4e45", patreon: "#ff8a5b", tiktok: "#25f4ee", instagram: "#e15aa8", bluesky: "#4aa3ff",
  x: "#e8e1d8", reddit: "#ff6a33", threads: "#d8cfc4", facebook: "#5b8cff", manual: "#d9a441",
};
const platformName = (id: string) =>
  ({ youtube: "YouTube", patreon: "Patreon", tiktok: "TikTok", instagram: "Instagram", bluesky: "Bluesky", x: "X",
     reddit: "Reddit", threads: "Threads", facebook: "Facebook" } as Record<string, string>)[id] || id;

function safeUrl(u: string): string | null {
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
  } catch {
    return null;
  }
}

type Update = (fn: (d: AppData) => AppData) => void;

export default function App() {
  const [data, setData] = useState<AppData>(() => loadData());
  const [tab, setTab] = useState<Tab>("accounts");
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const today = ymd(new Date());

  useEffect(() => {
    try { localStorage.setItem("fgt-tracker-v1", JSON.stringify(data)); } catch { /* ignore */ }
  }, [data]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const update: Update = (fn) => setData((d) => fn(d));

  async function refreshStats() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch("/api/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accounts: data.accounts.map((a) => ({ id: a.id, platform: a.platform, handle: a.handle, url: a.url, channelId: a.channelId })),
        }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const j = await res.json();
      const results: any[] = Array.isArray(j.results) ? j.results : [];
      const recent: any[] = Array.isArray(j.recentPosts) ? j.recentPosts : [];
      const liveFound = results.filter((x) => x && x.exists === true).length;
      update((d) => {
        const accounts = d.accounts.map((a) => {
          const r = results.find((x) => x && (x.id === a.id || String(x.platform).toLowerCase() === a.id));
          if (!r) return a;
          const next: Account = { ...a, lastChecked: j.fetchedAt || new Date().toISOString() };
          if (r.autoSupported === false) {
            next.autoNote = "Manual update";
            return next;
          }
          if (r.exists === true) {
            if (a.status === "pending") next.status = "live";
            if (typeof r.followers === "number") next.followers = r.followers;
            if (typeof r.postsCount === "number") next.posts = r.postsCount;
            if (typeof r.channelId === "string" && r.channelId && !a.channelId) next.channelId = r.channelId;
            next.autoNote = typeof r.message === "string" ? r.message : "Found online";
            if (typeof r.karma === "number") next.autoNote = "Karma " + fmtNum(r.karma);
          } else if (r.exists === false) {
            next.autoNote = "Not found yet";
          } else {
            next.autoNote = typeof r.message === "string" ? r.message : "Couldn't check";
          }
          return next;
        });
        // Patreon members come from the Patreon account card if auto-synced there
        const autoPosts: Post[] = recent
          .filter((p) => p && p.url)
          .map((p) => ({
            id: "auto-" + p.url,
            title: String(p.title || "Untitled"),
            platform: String(p.platform || "").toLowerCase(),
            url: String(p.url),
            date: typeof p.date === "string" && p.date ? p.date.slice(0, 10) : today,
            views: typeof p.views === "number" ? p.views : 0,
            likes: typeof p.likes === "number" ? p.likes : 0,
            songType: "", hook: "", length: null, source: "auto" as const,
          }));
        return { ...d, accounts, autoPosts: autoPosts.length ? autoPosts : d.autoPosts, lastRefreshed: j.fetchedAt || new Date().toISOString() };
      });
      setToast(liveFound ? "Checked platforms · " + liveFound + " found online" : "Checked platforms · none found online yet");
    } catch {
      setToast("Refresh failed. Check your connection and try again.");
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true">🎸</span>
          <div className="brand-text">
            <h1>fun guitar tabs!</h1>
            <span className="handle">@funguitartabs</span>
          </div>
        </div>
        <div className="actions">
          <button className="btn primary" onClick={refreshStats} disabled={refreshing}>
            {refreshing ? <span className="spinner" aria-hidden="true" /> : <span aria-hidden="true">↻</span>}
            <span>{refreshing ? "Refreshing…" : "Refresh Stats"}</span>
          </button>
          <button className="btn" onClick={() => setBackupOpen(true)}>
            <span aria-hidden="true">⇅</span>
            <span>Backup / Restore</span>
          </button>
        </div>
        <div className="refreshed">Last refreshed: {fmtDateTime(data.lastRefreshed)}</div>
      </header>

      <KpiStrip data={data} today={today} update={update} onToast={setToast} goTab={setTab} />

      <nav className="tabs" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} className={"tab" + (tab === t.id ? " active" : "")} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}>
            <span className="tab-icon" aria-hidden="true">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <main className="main">
        {tab === "accounts" && <AccountsTab data={data} update={update} onToast={setToast} />}
        {tab === "schedule" && <ScheduleTab data={data} today={today} update={update} onToast={setToast} />}
        {tab === "posts" && <PostsTab data={data} today={today} update={update} onToast={setToast} />}
        {tab === "patreon" && <PatreonTab data={data} today={today} update={update} onToast={setToast} />}
      </main>

      <footer className="foot">Your entries are saved in this browser. Use Backup / Restore to move them between phone and desktop.</footer>

      {backupOpen && <BackupModal data={data} setData={setData} onClose={() => setBackupOpen(false)} onToast={setToast} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

// ---------------- KPI ----------------
function KpiStrip({ data, today, update, onToast, goTab }: { data: AppData; today: string; update: Update; onToast: (s: string) => void; goTab: (t: Tab) => void }) {
  const live = data.accounts.filter((a) => a.status === "live").length;
  const coreLive = data.accounts.filter((a) => a.status === "live" && a.tier === "core").length;
  const totalFollowers = data.accounts.reduce((s, a) => s + (a.followers || 0), 0);
  const snaps = sortedSnapshots(data);
  const last = snaps[snaps.length - 1];
  const delta = last ? totalFollowers - last.totalFollowers : null;
  const streak = currentStreak(data.postedDays, today);
  const thisWeek = mondayOf(today);
  const longDone = data.longFormWeeks.includes(thisWeek);
  const todayDone = data.postedDays.includes(today);
  const breakouts = allPosts(data).filter((p) => (p.views || 0) >= 100000).length;
  const vids = Math.min(videosLive(data), 5);

  return (
    <section className="kpis" aria-label="Summary">
      <button className="kpi" onClick={() => goTab("accounts")}>
        <span className="kpi-label">Accounts Live</span>
        <span className="kpi-value">{live} <small>/ 9</small></span>
        <span className="kpi-sub">{coreLive} / 4 core</span>
      </button>
      <div className="kpi">
        <span className="kpi-label">Total Followers</span>
        <span className="kpi-value">{fmtNum(totalFollowers)}</span>
        <span className="kpi-sub">{delta === null ? "No weekly snapshot yet" : <Delta n={delta} suffix="vs last snapshot" />}</span>
      </div>
      <div className="kpi">
        <span className="kpi-label">90-Day Streak</span>
        <span className="kpi-value">{Math.min(streak, 90)} <small>/ 90</small></span>
        <div className="kpi-row">
          <button className={"mini" + (todayDone ? " done" : "")} onClick={() => {
            update((d) => ({ ...d, postedDays: todayDone ? d.postedDays.filter((x) => x !== today) : [...d.postedDays, today] }));
            onToast(todayDone ? "Removed today's post" : "Logged today's short-form post");
          }}>{todayDone ? "✓ Today logged" : "Log Today"}</button>
          <button className={"chip-btn" + (longDone ? " done" : "")} title="Weekly YouTube long-form" onClick={() => goTab("schedule")}>
            YT long-form {longDone ? "✓" : "–"}
          </button>
        </div>
      </div>
      <button className="kpi" onClick={() => goTab("patreon")}>
        <span className="kpi-label">Patreon</span>
        <span className="kpi-value">{fmtNum(data.patreon.members)} <small>members</small></span>
        <span className="kpi-sub">{fmtMoney(data.patreon.revenue)}/mo · Launch {vids} / 5 videos</span>
      </button>
      <button className="kpi" onClick={() => goTab("posts")}>
        <span className="kpi-label">Breakouts (&gt;100k)</span>
        <span className="kpi-value">{breakouts}</span>
        <span className="kpi-sub">videos with 100k+ views</span>
      </button>
    </section>
  );
}

function Delta({ n, suffix }: { n: number; suffix?: string }) {
  const cls = n > 0 ? "up" : n < 0 ? "down" : "flat";
  return <span className={"delta " + cls}>{n > 0 ? "+" : ""}{fmtNum(n)}{suffix ? " " + suffix : ""}</span>;
}

// ---------------- Modal ----------------
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", h);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function Empty({ text }: { text: string }) {
  return <div className="empty"><span aria-hidden="true">♪</span><p>{text}</p></div>;
}

// ---------------- Accounts ----------------
function AccountsTab({ data, update, onToast }: { data: AppData; update: Update; onToast: (s: string) => void }) {
  const [editing, setEditing] = useState<Account | null>(null);
  const snaps = sortedSnapshots(data);
  const last = snaps[snaps.length - 1];
  const groups: { tier: "core" | "secondary"; title: string }[] = [
    { tier: "core", title: "Core" },
    { tier: "secondary", title: "Secondary" },
  ];
  return (
    <>
      {groups.map((g) => {
        const list = data.accounts.filter((a) => a.tier === g.tier);
        const live = list.filter((a) => a.status === "live").length;
        return (
          <section key={g.tier} className="section">
            <div className="section-head">
              <h2>{g.title}</h2>
              <span className="muted">{live} / {list.length} live</span>
            </div>
            <div className="cards">
              {list.map((a) => {
                const prev = last ? last.followers[a.id] : undefined;
                const d = typeof prev === "number" ? a.followers - prev : null;
                const url = safeUrl(a.url);
                return (
                  <article key={a.id} className="card account" style={{ ["--accent" as any]: PLATFORM_COLOR[a.id] }}>
                    <div className="acc-top">
                      <span className="badge"><i className="dot" />{a.platform}</span>
                      <span className={"pill " + a.status}>{STATUS_LABEL[a.status]}</span>
                    </div>
                    <div className="acc-handle">@{a.handle}</div>
                    {url ? (
                      <a className="acc-url" href={url} target="_blank" rel="noopener noreferrer">{a.url.replace(/^https?:\/\/(www\.)?/, "")} ↗</a>
                    ) : <span className="acc-url muted">{a.url}</span>}
                    <div className="stats">
                      <div><span className="stat-label">{a.id === "youtube" ? "Subscribers" : a.id === "patreon" ? "Members" : "Followers"}</span>
                        <span className="stat-value">{fmtNum(a.followers)} {d !== null && <Delta n={d} />}</span></div>
                      <div><span className="stat-label">Views</span><span className="stat-value">{fmtNum(a.views)}</span></div>
                      <div><span className="stat-label">Posts</span><span className="stat-value">{fmtNum(a.posts)}</span></div>
                    </div>
                    {a.notes && <p className="note">{a.notes}</p>}
                    <div className="acc-foot">
                      <span className={"sync " + (a.autoSupported ? "auto" : "manual")}>{a.autoSupported ? "Auto-sync" : "Manual"}{a.autoNote ? " · " + a.autoNote : ""}</span>
                      <button className="btn small" onClick={() => setEditing(a)}>Edit</button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {editing && (
        <AccountEditor account={editing} onClose={() => setEditing(null)} onSave={(next) => {
          update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === next.id ? next : a)) }));
          setEditing(null);
          onToast(next.platform + " saved");
        }} />
      )}
    </>
  );
}

function AccountEditor({ account, onClose, onSave }: { account: Account; onClose: () => void; onSave: (a: Account) => void }) {
  const [f, setF] = useState({ ...account });
  const n = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  return (
    <Modal title={"Edit " + account.platform} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
        <Field label="Status">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Status })}>
            {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </Field>
        <Field label="Profile URL"><input type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
        {account.id === "youtube" && (
          <Field label="YouTube Channel ID (UC…, for the video feed)">
            <input value={f.channelId} placeholder="UC…" onChange={(e) => setF({ ...f, channelId: e.target.value.trim() })} />
          </Field>
        )}
        <div className="form-row3">
          <Field label={account.id === "youtube" ? "Subscribers" : account.id === "patreon" ? "Members" : "Followers"}>
            <input type="number" inputMode="numeric" min={0} value={f.followers} onChange={(e) => setF({ ...f, followers: n(e.target.value) })} />
          </Field>
          <Field label="Views"><input type="number" inputMode="numeric" min={0} value={f.views} onChange={(e) => setF({ ...f, views: n(e.target.value) })} /></Field>
          <Field label="Posts"><input type="number" inputMode="numeric" min={0} value={f.posts} onChange={(e) => setF({ ...f, posts: n(e.target.value) })} /></Field>
        </div>
        <Field label="Notes"><textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------- Schedule ----------------
function ScheduleTab({ data, today, update, onToast }: { data: AppData; today: string; update: Update; onToast: (s: string) => void }) {
  const posted = new Set(data.postedDays);
  const streak = currentStreak(data.postedDays, today);
  const start = useMemo(() => {
    const earliest = [...data.postedDays].sort()[0];
    if (earliest && earliest < today && today <= addDays(earliest, 89)) return earliest;
    return today;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const days = Array.from({ length: 90 }, (_, i) => addDays(start, i));
  const sd = new Date(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, Number(start.slice(8, 10)));
  const lead = (sd.getDay() + 6) % 7;
  const inWindow = days.filter((d) => posted.has(d)).length;
  const todayDone = posted.has(today);

  const toggleDay = (d: string) => {
    if (d > today) return;
    update((x) => ({ ...x, postedDays: x.postedDays.includes(d) ? x.postedDays.filter((y) => y !== d) : [...x.postedDays, d] }));
  };

  const weeks = Array.from({ length: 8 }, (_, i) => addDays(mondayOf(today), -7 * i));
  const [pipeEdit, setPipeEdit] = useState<PipelineItem | "new" | null>(null);

  return (
    <>
      <section className="section panel">
        <div className="section-head">
          <h2>90-Day Daily Short-Form Streak</h2>
          <span className="streak-count">{streak} <small>day{streak === 1 ? "" : "s"} in a row</small></span>
        </div>
        <p className="muted small-text">Tap a day to mark it posted. Window starts {fmtDate(start)} · {inWindow} / 90 posted in this window · {data.postedDays.length} total.</p>
        <div className="dow">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="grid90">
          {Array.from({ length: lead }, (_, i) => <span key={"b" + i} className="day blank" />)}
          {days.map((d, i) => {
            const future = d > today;
            return (
              <button key={d} className={"day" + (posted.has(d) ? " posted" : "") + (d === today ? " today" : "") + (future ? " future" : "")}
                onClick={() => toggleDay(d)} disabled={future} aria-pressed={posted.has(d)} title={d}
                aria-label={"Day " + (i + 1) + ", " + d + (posted.has(d) ? ", posted" : "")}>
                {i + 1}
              </button>
            );
          })}
        </div>
        <div className="row-actions">
          <button className={"btn" + (todayDone ? "" : " primary")} onClick={() => {
            update((x) => ({ ...x, postedDays: todayDone ? x.postedDays.filter((y) => y !== today) : [...x.postedDays, today] }));
            onToast(todayDone ? "Removed today's post" : "Marked today posted");
          }}>{todayDone ? "✓ Today posted (tap to undo)" : "Mark Today Posted"}</button>
        </div>
      </section>

      <section className="section panel">
        <div className="section-head">
          <h2>Weekly YouTube Long-Form</h2>
          <span className="muted">Target: 1 / week</span>
        </div>
        <p className="muted small-text">Learning journey, lesson breakdown, or behind-the-scenes.</p>
        <ul className="weeks">
          {weeks.map((w, i) => {
            const done = data.longFormWeeks.includes(w);
            return (
              <li key={w}>
                <label className={"week" + (done ? " done" : "")}>
                  <input type="checkbox" checked={done} onChange={() => update((x) => ({ ...x, longFormWeeks: done ? x.longFormWeeks.filter((y) => y !== w) : [...x.longFormWeeks, w] }))} />
                  <span>{i === 0 ? "This week" : i === 1 ? "Last week" : "Week of " + fmtDate(w)}</span>
                  <span className="muted">{i <= 1 ? "week of " + fmtDate(w) : ""}</span>
                  <span className="week-state">{done ? "✓ Posted" : "Not yet"}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="section panel">
        <div className="section-head">
          <h2>Content Pipeline</h2>
          <button className="btn small primary" onClick={() => setPipeEdit("new")}>+ Add idea</button>
        </div>
        {data.pipeline.length === 0 ? (
          <Empty text="No video ideas yet. Add your first idea to start the pipeline." />
        ) : (
          <div className="stages">
            {(["idea", "production", "ready", "posted"] as const).map((st) => {
              const items = data.pipeline.filter((p) => p.stage === st);
              return (
                <div key={st} className="stage">
                  <h3>{{ idea: "Idea", production: "Production", ready: "Ready", posted: "Posted" }[st]} <span className="muted">{items.length}</span></h3>
                  {items.map((p) => (
                    <article key={p.id} className="pipe">
                      <div className="pipe-title">{p.title}</div>
                      <div className="pipe-meta">
                        <span className="tag">{p.format === "long" ? "Long-Form YouTube" : "Short-Form 3D Note-Drop"}</span>
                        {p.songType && <span className="tag">{p.songType}</span>}
                        {p.length ? <span className="tag">{p.length}s</span> : null}
                      </div>
                      {p.hook && <div className="muted small-text">Hook: {p.hook}</div>}
                      {p.crosspost.length > 0 && (
                        <div className="muted small-text">Cross-post: {p.crosspost.map((c) => CROSSPOST.find((x) => x[0] === c)?.[1] || c).join(", ")}</div>
                      )}
                      <div className="pipe-actions">
                        <button className="btn small" onClick={() => setPipeEdit(p)}>Edit</button>
                        <button className="btn small danger" onClick={() => {
                          if (confirm("Delete “" + p.title + "”?")) update((x) => ({ ...x, pipeline: x.pipeline.filter((y) => y.id !== p.id) }));
                        }}>Delete</button>
                      </div>
                    </article>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {pipeEdit && (
        <PipelineEditor item={pipeEdit === "new" ? null : pipeEdit} onClose={() => setPipeEdit(null)} onSave={(item) => {
          update((x) => ({ ...x, pipeline: x.pipeline.some((p) => p.id === item.id) ? x.pipeline.map((p) => (p.id === item.id ? item : p)) : [...x.pipeline, item] }));
          setPipeEdit(null);
          onToast("Pipeline saved");
        }} />
      )}
    </>
  );
}

function PipelineEditor({ item, onClose, onSave }: { item: PipelineItem | null; onClose: () => void; onSave: (p: PipelineItem) => void }) {
  const [f, setF] = useState<PipelineItem>(item || { id: uid(), title: "", format: "short", stage: "idea", songType: "", hook: "", length: null, crosspost: [], createdAt: new Date().toISOString() });
  return (
    <Modal title={item ? "Edit video" : "Add video idea"} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) onSave({ ...f, title: f.title.trim() }); }}>
        <Field label="Title"><input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="form-row2">
          <Field label="Format">
            <select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as PipelineItem["format"] })}>
              <option value="short">Short-Form 3D Note-Drop</option>
              <option value="long">Long-Form YouTube</option>
            </select>
          </Field>
          <Field label="Stage">
            <select value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value as PipelineItem["stage"] })}>
              <option value="idea">Idea</option><option value="production">Production</option><option value="ready">Ready</option><option value="posted">Posted</option>
            </select>
          </Field>
        </div>
        <div className="form-row2">
          <Field label="Song Type / Genre"><input value={f.songType} onChange={(e) => setF({ ...f, songType: e.target.value })} /></Field>
          <Field label="Length (sec)"><input type="number" inputMode="numeric" min={0} value={f.length ?? ""} onChange={(e) => setF({ ...f, length: e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0) })} /></Field>
        </div>
        <Field label="Hook"><input value={f.hook} onChange={(e) => setF({ ...f, hook: e.target.value })} /></Field>
        <div className="field"><span>Cross-post to</span>
          <div className="checks">
            {CROSSPOST.map(([id, label]) => (
              <label key={id} className="check">
                <input type="checkbox" checked={f.crosspost.includes(id)} onChange={(e) => setF({ ...f, crosspost: e.target.checked ? [...f.crosspost, id] : f.crosspost.filter((c) => c !== id) })} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------- Posts ----------------
function PostsTab({ data, today, update, onToast }: { data: AppData; today: string; update: Update; onToast: (s: string) => void }) {
  const [edit, setEdit] = useState<Post | "new" | null>(null);
  const posts = [...allPosts(data)].sort((a, b) => (a.date < b.date ? 1 : -1));
  const groupBy = (fn: (p: Post) => string) => {
    const m = new Map<string, { n: number; views: number }>();
    for (const p of posts) {
      const k = fn(p).trim();
      if (!k) continue;
      const c = m.get(k) || { n: 0, views: 0 };
      c.n++; c.views += p.views || 0;
      m.set(k, c);
    }
    return [...m.entries()].map(([k, v]) => ({ k, n: v.n, avg: Math.round(v.views / v.n) })).sort((a, b) => b.avg - a.avg);
  };
  const bySong = groupBy((p) => p.songType || "");
  const byHook = groupBy((p) => p.hook || "");
  const byLen = groupBy((p) => (p.length == null ? "" : p.length <= 15 ? "≤15s" : p.length <= 30 ? "16–30s" : p.length <= 60 ? "31–60s" : ">60s"));

  return (
    <>
      <section className="section panel">
        <div className="section-head">
          <h2>Posts & Feed</h2>
          <button className="btn small primary" onClick={() => setEdit("new")}>+ Log Post / Video</button>
        </div>
        <p className="muted small-text">{posts.length} post{posts.length === 1 ? "" : "s"} · auto-pulled from Bluesky and YouTube once those accounts are live, plus anything you log yourself.</p>
        {posts.length === 0 ? (
          <Empty text="No posts yet. Auto-pulled posts appear after Refresh Stats finds live accounts; log videos manually any time." />
        ) : (
          <ul className="posts">
            {posts.map((p) => {
              const url = safeUrl(p.url);
              const brk = (p.views || 0) >= 100000;
              return (
                <li key={p.id} className={"post" + (brk ? " breakout" : "")}>
                  <div className="post-main">
                    <div className="post-title">{url ? <a href={url} target="_blank" rel="noopener noreferrer">{p.title} ↗</a> : p.title}</div>
                    <div className="post-meta">
                      <span className="badge sm" style={{ ["--accent" as any]: PLATFORM_COLOR[p.platform] || PLATFORM_COLOR.manual }}><i className="dot" />{platformName(p.platform)}</span>
                      <span>{fmtDate(p.date)}</span>
                      <span>{p.source === "auto" ? "Auto" : "Manual"}</span>
                      {p.songType && <span className="tag">{p.songType}</span>}
                      {p.length ? <span className="tag">{p.length}s</span> : null}
                      {brk && <span className="brk">🔥 &gt;100k Breakout</span>}
                    </div>
                  </div>
                  <div className="post-stats">
                    <div><b>{fmtNum(p.views)}</b><span>views</span></div>
                    <div><b>{fmtNum(p.likes)}</b><span>likes</span></div>
                  </div>
                  {p.source === "manual" && (
                    <div className="post-actions">
                      <button className="btn small" onClick={() => setEdit(p)}>Edit</button>
                      <button className="btn small danger" onClick={() => { if (confirm("Delete “" + p.title + "”?")) update((x) => ({ ...x, posts: x.posts.filter((y) => y.id !== p.id) })); }}>Delete</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="section panel">
        <div className="section-head"><h2>Format & Song Type Breakdown</h2></div>
        {posts.length === 0 ? (
          <Empty text="Average views by song type, hook, and length will show here once posts are logged." />
        ) : (
          <div className="breakdown">
            <BreakdownTable title="By song type" rows={bySong} />
            <BreakdownTable title="By hook" rows={byHook} />
            <BreakdownTable title="By length" rows={byLen} />
          </div>
        )}
        {posts.length > 0 && posts.length < 10 && <p className="muted small-text">Tip: test 10+ posts before killing a format ({posts.length} / 10 so far).</p>}
      </section>

      {edit && (
        <PostEditor post={edit === "new" ? null : edit} today={today} onClose={() => setEdit(null)} onSave={(p) => {
          update((x) => ({ ...x, posts: x.posts.some((y) => y.id === p.id) ? x.posts.map((y) => (y.id === p.id ? p : y)) : [...x.posts, p] }));
          setEdit(null);
          onToast("Post saved");
        }} />
      )}
    </>
  );
}

function BreakdownTable({ title, rows }: { title: string; rows: { k: string; n: number; avg: number }[] }) {
  return (
    <div className="btable">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted small-text">No tagged posts yet.</p> : (
        <table>
          <thead><tr><th>Name</th><th>Posts</th><th>Avg views</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.k}><td>{r.k}</td><td>{r.n}</td><td>{fmtNum(r.avg)}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

function PostEditor({ post, today, onClose, onSave }: { post: Post | null; today: string; onClose: () => void; onSave: (p: Post) => void }) {
  const [f, setF] = useState<Post>(post || { id: uid(), title: "", platform: "tiktok", url: "", date: today, views: 0, likes: 0, songType: "", hook: "", length: null, source: "manual" });
  const n = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  return (
    <Modal title={post ? "Edit post" : "Log Post / Video"} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) onSave({ ...f, title: f.title.trim(), source: "manual" }); }}>
        <Field label="Title"><input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="form-row2">
          <Field label="Platform">
            <select value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>
              {["tiktok", "instagram", "youtube", "x", "reddit", "facebook", "threads", "bluesky", "patreon"].map((p) => <option key={p} value={p}>{platformName(p)}</option>)}
            </select>
          </Field>
          <Field label="Date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <Field label="URL"><input type="url" value={f.url} placeholder="https://" onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
        <div className="form-row3">
          <Field label="Views"><input type="number" inputMode="numeric" min={0} value={f.views} onChange={(e) => setF({ ...f, views: n(e.target.value) })} /></Field>
          <Field label="Likes"><input type="number" inputMode="numeric" min={0} value={f.likes} onChange={(e) => setF({ ...f, likes: n(e.target.value) })} /></Field>
          <Field label="Length (sec)"><input type="number" inputMode="numeric" min={0} value={f.length ?? ""} onChange={(e) => setF({ ...f, length: e.target.value === "" ? null : n(e.target.value) })} /></Field>
        </div>
        <div className="form-row2">
          <Field label="Song Type"><input value={f.songType} onChange={(e) => setF({ ...f, songType: e.target.value })} /></Field>
          <Field label="Hook"><input value={f.hook} onChange={(e) => setF({ ...f, hook: e.target.value })} /></Field>
        </div>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------- Patreon & Reviews ----------------
function PatreonTab({ data, today, update, onToast }: { data: AppData; today: string; update: Update; onToast: (s: string) => void }) {
  const [editP, setEditP] = useState(false);
  const [reviewEdit, setReviewEdit] = useState<Review | "new" | null>(null);
  const vids = videosLive(data);
  const snaps = [...sortedSnapshots(data)].reverse();
  const tiers = ["Tabs for every video", "Lesson breakdowns", "Song requests", "Early access"];
  const funnel: { label: string; done: boolean; toggle?: () => void }[] = [
    { label: "Every profile links to Patreon + YouTube", done: data.patreon.funnel.profileLinks, toggle: () => update((d) => ({ ...d, patreon: { ...d.patreon, funnel: { ...d.patreon.funnel, profileLinks: !d.patreon.funnel.profileLinks } } })) },
    { label: "5+ videos live before launch post (" + Math.min(vids, 5) + " / 5)", done: vids >= 5 },
    { label: "First organic Patreon subscriber", done: data.patreon.funnel.firstSubscriber || data.patreon.members > 0, toggle: () => update((d) => ({ ...d, patreon: { ...d.patreon, funnel: { ...d.patreon.funnel, firstSubscriber: !d.patreon.funnel.firstSubscriber } } })) },
  ];

  function saveSnapshot() {
    const now = new Date();
    const followers: Record<string, number> = {};
    data.accounts.forEach((a) => (followers[a.id] = a.followers || 0));
    const snap: Snapshot = {
      id: uid(), date: ymd(now), takenAt: now.toISOString(), followers,
      totalFollowers: data.accounts.reduce((s, a) => s + (a.followers || 0), 0),
      totalViews: data.accounts.reduce((s, a) => s + (a.views || 0), 0),
      patreonMembers: data.patreon.members, patreonRevenue: data.patreon.revenue,
    };
    update((d) => ({ ...d, snapshots: [...d.snapshots, snap] }));
    onToast("Weekly snapshot saved");
  }

  return (
    <>
      <section className="section panel">
        <div className="section-head">
          <h2>Patreon</h2>
          <button className="btn small" onClick={() => setEditP(true)}>Quick Edit</button>
        </div>
        <div className="pat-stats">
          <div><span className="stat-label">Members</span><span className="stat-big">{fmtNum(data.patreon.members)}</span></div>
          <div><span className="stat-label">Monthly revenue</span><span className="stat-big">{fmtMoney(data.patreon.revenue)}<small>/mo</small></span></div>
          <div><span className="stat-label">Launch gate</span><span className="stat-big">{Math.min(vids, 5)} <small>/ 5 videos</small></span>
            <div className="bar"><i style={{ width: Math.min(100, (vids / 5) * 100) + "%" }} /></div></div>
        </div>
        <h3 className="sub">Funnel checklist</h3>
        <ul className="funnel">
          {funnel.map((f) => (
            <li key={f.label}>
              {f.toggle ? (
                <label className={"week" + (f.done ? " done" : "")}><input type="checkbox" checked={f.done} onChange={f.toggle} /><span>{f.label}</span></label>
              ) : (
                <div className={"week static" + (f.done ? " done" : "")}><span className="box">{f.done ? "✓" : ""}</span><span>{f.label}</span></div>
              )}
            </li>
          ))}
        </ul>
        <h3 className="sub">Tiers overview</h3>
        <ul className="tiers">{tiers.map((t) => <li key={t}>♪ {t}</li>)}</ul>
      </section>

      <section className="section panel">
        <div className="section-head">
          <h2>Weekly Snapshots</h2>
          <button className="btn small primary" onClick={saveSnapshot}>Save Weekly Snapshot</button>
        </div>
        {snaps.length === 0 ? (
          <Empty text="No snapshots yet. Save one each week to track follower and Patreon changes automatically." />
        ) : (
          <div className="table-wrap">
            <table className="snaps">
              <thead><tr><th>Date</th><th>Followers</th><th>Δ</th><th>Views</th><th>Patreon</th></tr></thead>
              <tbody>
                {snaps.map((s, i) => {
                  const prev = snaps[i + 1];
                  return (
                    <tr key={s.id}>
                      <td>{fmtDate(s.date)}</td>
                      <td>{fmtNum(s.totalFollowers)}</td>
                      <td>{prev ? <Delta n={s.totalFollowers - prev.totalFollowers} /> : "–"}</td>
                      <td>{fmtNum(s.totalViews)}</td>
                      <td>{fmtNum(s.patreonMembers)} · {fmtMoney(s.patreonRevenue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section panel">
        <div className="section-head">
          <h2>Monthly Honest Review</h2>
          <button className="btn small" onClick={() => setReviewEdit("new")}>+ Add review</button>
        </div>
        {data.reviews.length === 0 ? (
          <Empty text="No reviews yet. At the end of each month, write down what worked and what to change." />
        ) : (
          <ul className="reviews">
            {[...data.reviews].sort((a, b) => (a.month < b.month ? 1 : -1)).map((r) => (
              <li key={r.id}>
                <div className="review-head"><b>{r.month}</b>
                  <span>
                    <button className="btn small" onClick={() => setReviewEdit(r)}>Edit</button>{" "}
                    <button className="btn small danger" onClick={() => { if (confirm("Delete this review?")) update((x) => ({ ...x, reviews: x.reviews.filter((y) => y.id !== r.id) })); }}>Delete</button>
                  </span>
                </div>
                <p>{r.notes}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editP && <PatreonEditor data={data} onClose={() => setEditP(false)} onSave={(members, revenue) => { update((d) => ({ ...d, patreon: { ...d.patreon, members, revenue } })); setEditP(false); onToast("Patreon updated"); }} />}
      {reviewEdit && <ReviewEditor review={reviewEdit === "new" ? null : reviewEdit} today={today} onClose={() => setReviewEdit(null)} onSave={(r) => {
        update((x) => ({ ...x, reviews: x.reviews.some((y) => y.id === r.id) ? x.reviews.map((y) => (y.id === r.id ? r : y)) : [...x.reviews, r] }));
        setReviewEdit(null); onToast("Review saved");
      }} />}
    </>
  );
}

function PatreonEditor({ data, onClose, onSave }: { data: AppData; onClose: () => void; onSave: (m: number, r: number) => void }) {
  const [m, setM] = useState(String(data.patreon.members));
  const [r, setR] = useState(String(data.patreon.revenue));
  return (
    <Modal title="Edit Patreon" onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave(Math.max(0, Math.floor(Number(m) || 0)), Math.max(0, Number(r) || 0)); }}>
        <div className="form-row2">
          <Field label="Members"><input type="number" inputMode="numeric" min={0} value={m} onChange={(e) => setM(e.target.value)} /></Field>
          <Field label="Monthly revenue ($)"><input type="number" inputMode="decimal" min={0} step="0.01" value={r} onChange={(e) => setR(e.target.value)} /></Field>
        </div>
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}

function ReviewEditor({ review, today, onClose, onSave }: { review: Review | null; today: string; onClose: () => void; onSave: (r: Review) => void }) {
  const [month, setMonth] = useState(review?.month || today.slice(0, 7));
  const [notes, setNotes] = useState(review?.notes || "");
  return (
    <Modal title={review ? "Edit review" : "Monthly Honest Review"} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (notes.trim()) onSave({ id: review?.id || uid(), month, notes: notes.trim(), createdAt: review?.createdAt || new Date().toISOString() }); }}>
        <Field label="Month"><input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        <Field label="Notes"><textarea rows={6} required value={notes} placeholder="What worked? What flopped? What will you change?" onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn primary">Save</button></div>
      </form>
    </Modal>
  );
}

// ---------------- Backup ----------------
function BackupModal({ data, setData, onClose, onToast }: { data: AppData; setData: (d: AppData) => void; onClose: () => void; onToast: (s: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const json = JSON.stringify({ app: "fun-guitar-tabs-tracker", exportedAt: new Date().toISOString(), data }, null, 2);

  function download() {
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "funguitartabs-tracker-" + ymd(new Date()) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(json); onToast("Backup copied to clipboard"); } catch { setErr("Couldn't copy. Use Download instead."); }
  }
  function apply(text: string) {
    try {
      const parsed = JSON.parse(text);
      const payload = parsed && parsed.data ? parsed.data : parsed;
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.accounts)) throw new Error("bad");
      if (!confirm("Replace the data on this device with the backup?")) return;
      setData(mergeData(defaultData(), payload));
      onToast("Backup restored");
      onClose();
    } catch {
      setErr("That isn't a valid tracker backup.");
    }
  }
  return (
    <Modal title="Backup / Restore" onClose={onClose}>
      <div className="form">
        <p className="muted small-text">Your data lives in this browser only. Export a backup and import it on your other device to sync phone and desktop.</p>
        <h3 className="sub">Export</h3>
        <div className="row-actions">
          <button className="btn primary" onClick={download}>Download backup (.json)</button>
          <button className="btn" onClick={copy}>Copy backup text</button>
        </div>
        <h3 className="sub">Restore</h3>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) f.text().then(apply);
          e.target.value = "";
        }} />
        <div className="row-actions"><button className="btn" onClick={() => fileRef.current?.click()}>Import backup file</button></div>
        <Field label="Or paste backup text">
          <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
        </Field>
        <div className="row-actions"><button className="btn" disabled={!paste.trim()} onClick={() => apply(paste)}>Restore from pasted text</button></div>
        {err && <p className="error">{err}</p>}
      </div>
    </Modal>
  );
}
