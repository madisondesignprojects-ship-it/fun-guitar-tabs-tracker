// Triggers the on-demand full sync routine (Instagram, TikTok, Facebook, Threads + the rest)
// through a signed webhook. The signing secret stays server-side in env vars.
import crypto from "node:crypto";

const COOLDOWN_MS = 90 * 1000;
let lastTriggeredAt = 0;

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: "Method not allowed. Use POST." }));
    return;
  }

  const url = process.env.FGT_SYNC_WEBHOOK_URL;
  const secret = process.env.FGT_SYNC_WEBHOOK_SECRET;
  if (!url || !secret) {
    res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: "Full live sync isn't configured on the server yet." }));
    return;
  }

  const nowMs = Date.now();
  if (nowMs - lastTriggeredAt < COOLDOWN_MS) {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, alreadyRunning: true, message: "Full sync was just triggered — check back in a minute." }));
    return;
  }
  lastTriggeredAt = nowMs;

  try {
    const body = JSON.stringify({ source: "fun-guitar-tabs-tracker", trigger: "full-sync-button", requestedAt: new Date().toISOString() });
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac("sha256", secret).update(t + "." + body).digest("hex");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    let upstream;
    try {
      upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-FGT-Signature": "t=" + t + ",v1=" + v1 },
        body,
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (upstream.status >= 200 && upstream.status < 300) {
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, triggeredAt: new Date().toISOString() }));
      return;
    }
    lastTriggeredAt = 0; // let the user retry after a failed trigger
    res.statusCode = 502;
    res.end(JSON.stringify({ ok: false, error: "Sync service responded with HTTP " + upstream.status }));
  } catch (e) {
    lastTriggeredAt = 0;
    res.statusCode = 502;
    res.end(JSON.stringify({ ok: false, error: e && e.name === "AbortError" ? "Sync service timed out" : "Couldn't reach the sync service" }));
  }
}
