// Temporary: reports only shape checks of the sync env vars, never their values.
export default function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const s = String(process.env.FGT_SYNC_WEBHOOK_SECRET || "").trim();
  const u = String(process.env.FGT_SYNC_WEBHOOK_URL || "");
  res.statusCode = 200;
  res.end(JSON.stringify({
    secretSet: s.length > 0,
    secretLength: s.length,
    secretIsHex64: /^[0-9a-fA-F]{64}$/.test(s),
    secretIsPlaceholder: s.startsWith("$file:"),
    urlMatches: u === "https://api2.cursor.sh/automations/webhook/209cf780-a357-52ab-9aa1-9e7c6fedd33a",
  }));
}
