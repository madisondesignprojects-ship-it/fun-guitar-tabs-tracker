export type Status = "pending" | "live" | "blocked" | "needs_user";
export type Tier = "core" | "secondary";

export interface Account {
  id: string;
  platform: string;
  tier: Tier;
  status: Status;
  handle: string;
  url: string;
  channelId: string;
  followers: number;
  views: number;
  posts: number;
  notes: string;
  autoSupported: boolean;
  lastChecked?: string | null;
  autoNote?: string;
}

export interface PipelineItem {
  id: string;
  title: string;
  format: "short" | "long";
  stage: "idea" | "production" | "ready" | "posted";
  songType: string;
  hook: string;
  length: number | null;
  crosspost: string[];
  createdAt: string;
}

export interface Post {
  id: string;
  title: string;
  platform: string; // platform id or "manual"
  url: string;
  date: string; // YYYY-MM-DD
  views: number;
  likes: number;
  songType: string;
  hook: string;
  length: number | null;
  source: "manual" | "auto";
}

export interface Snapshot {
  id: string;
  date: string; // YYYY-MM-DD
  takenAt: string;
  followers: Record<string, number>;
  totalFollowers: number;
  totalViews: number;
  patreonMembers: number;
  patreonRevenue: number;
}

export interface Review {
  id: string;
  month: string; // YYYY-MM
  notes: string;
  createdAt: string;
}

export interface Patreon {
  members: number;
  revenue: number;
  funnel: { profileLinks: boolean; firstSubscriber: boolean };
}

export interface AppData {
  version: 1;
  accounts: Account[];
  postedDays: string[];
  longFormWeeks: string[]; // YYYY-MM-DD of Monday
  pipeline: PipelineItem[];
  posts: Post[];
  autoPosts: Post[];
  snapshots: Snapshot[];
  reviews: Review[];
  patreon: Patreon;
  lastRefreshed: string | null;
}

export const CROSSPOST = [
  ["tiktok", "TikTok"],
  ["instagram", "IG Reels"],
  ["youtube", "YT Shorts"],
  ["x", "X"],
  ["reddit", "Reddit"],
  ["facebook", "Facebook"],
  ["threads", "Threads"],
  ["bluesky", "Bluesky"],
] as const;

export const STATUS_LABEL: Record<Status, string> = {
  pending: "Pending",
  live: "Live",
  blocked: "Blocked",
  needs_user: "Needs User",
};

const H = "funguitartabs";
export function defaultAccounts(): Account[] {
  const mk = (id: string, platform: string, tier: Tier, url: string, auto: boolean): Account => ({
    id, platform, tier, status: "pending", handle: H, url, channelId: "",
    followers: 0, views: 0, posts: 0, notes: "", autoSupported: auto, lastChecked: null,
  });
  return [
    { ...mk("youtube", "YouTube", "core", `https://www.youtube.com/@${H}`, true), status: "live", channelId: "UCM2fH5v7rDUpHLt-FE_I2Eg" },
    { ...mk("patreon", "Patreon", "core", "https://www.patreon.com/c/funguitartabs", true), status: "live" },
    { ...mk("tiktok", "TikTok", "core", "https://www.tiktok.com/@fun.guitar.tabs", false), handle: "fun.guitar.tabs", status: "live" },
    mk("instagram", "Instagram", "core", `https://www.instagram.com/${H}`, false),
    mk("bluesky", "Bluesky", "secondary", `https://bsky.app/profile/${H}.bsky.social`, true),
    mk("x", "X", "secondary", `https://x.com/${H}`, false),
    mk("reddit", "Reddit", "secondary", `https://www.reddit.com/user/${H}`, true),
    mk("threads", "Threads", "secondary", `https://www.threads.net/@${H}`, false),
    { ...mk("facebook", "Facebook", "secondary", "https://www.facebook.com/funguitartabs/", false), status: "live" },
  ];
}

export function defaultData(): AppData {
  return {
    version: 1,
    accounts: defaultAccounts(),
    postedDays: [],
    longFormWeeks: [],
    pipeline: [],
    posts: [],
    autoPosts: [],
    snapshots: [],
    reviews: [],
    patreon: { members: 0, revenue: 0, funnel: { profileLinks: false, firstSubscriber: false } },
    lastRefreshed: null,
  };
}

const KEY = "fgt-tracker-v1";

export function loadData(): AppData {
  const base = defaultData();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    return mergeData(base, JSON.parse(raw));
  } catch {
    return base;
  }
}

export function saveData(d: AppData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* storage unavailable */
  }
}

const arr = <T,>(v: unknown, fallback: T[]): T[] => (Array.isArray(v) ? (v as T[]) : fallback);
const num = (v: unknown, f = 0) => (typeof v === "number" && isFinite(v) ? v : f);
const STATUSES: Status[] = ["pending", "live", "blocked", "needs_user"];

/** Merge arbitrary (possibly imported) data onto defaults, keeping the 9 fixed accounts. */
export function mergeData(base: AppData, raw: any): AppData {
  if (!raw || typeof raw !== "object") return base;
  const accounts = base.accounts.map((a) => {
    const r = arr<any>(raw.accounts, []).find((x) => x && x.id === a.id);
    if (!r) return a;
    return {
      ...a,
      status: STATUSES.includes(r.status) ? r.status : a.status,
      url: typeof r.url === "string" && r.url ? r.url : a.url,
      channelId: typeof r.channelId === "string" ? r.channelId : a.channelId,
      followers: num(r.followers),
      views: num(r.views),
      posts: num(r.posts),
      notes: typeof r.notes === "string" ? r.notes : "",
      lastChecked: typeof r.lastChecked === "string" ? r.lastChecked : null,
      autoNote: typeof r.autoNote === "string" ? r.autoNote : undefined,
    };
  });
  const p = raw.patreon && typeof raw.patreon === "object" ? raw.patreon : {};
  return {
    version: 1,
    accounts,
    postedDays: arr<string>(raw.postedDays, []).filter((d) => typeof d === "string"),
    longFormWeeks: arr<string>(raw.longFormWeeks, []).filter((d) => typeof d === "string"),
    pipeline: arr<PipelineItem>(raw.pipeline, []),
    posts: arr<Post>(raw.posts, []),
    autoPosts: arr<Post>(raw.autoPosts, []),
    snapshots: arr<Snapshot>(raw.snapshots, []),
    reviews: arr<Review>(raw.reviews, []),
    patreon: {
      members: num(p.members),
      revenue: num(p.revenue),
      funnel: {
        profileLinks: !!(p.funnel && p.funnel.profileLinks),
        firstSubscriber: !!(p.funnel && p.funnel.firstSubscriber),
      },
    },
    lastRefreshed: typeof raw.lastRefreshed === "string" ? raw.lastRefreshed : null,
  };
}

// ---- dates (local time) ----
export function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function addDays(s: string, n: number): string {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
export function mondayOf(s: string): string {
  const d = parseYmd(s);
  const dow = (d.getDay() + 6) % 7; // Mon=0
  d.setDate(d.getDate() - dow);
  return ymd(d);
}
export function fmtDate(s: string): string {
  try {
    return parseYmd(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return s;
  }
}
export function fmtDateTime(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "Never";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
export function fmtNum(n: number): string {
  return (n || 0).toLocaleString();
}
export function fmtMoney(n: number): string {
  return "$" + (n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
}
export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Current streak: consecutive posted days ending today, or ending yesterday if today not yet posted. */
export function currentStreak(days: string[], today: string): number {
  const set = new Set(days);
  let cur = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cur)) {
    n++;
    cur = addDays(cur, -1);
  }
  return n;
}

export function allPosts(d: AppData): Post[] {
  const manualUrls = new Set(d.posts.map((p) => p.url).filter(Boolean));
  return [...d.posts, ...d.autoPosts.filter((p) => !manualUrls.has(p.url))];
}

export function videosLive(d: AppData): number {
  const posted = allPosts(d).length;
  const pipe = d.pipeline.filter((p) => p.stage === "posted").length;
  return Math.max(posted, pipe);
}

export function sortedSnapshots(d: AppData): Snapshot[] {
  return [...d.snapshots].sort((a, b) => (a.takenAt < b.takenAt ? -1 : 1));
}
