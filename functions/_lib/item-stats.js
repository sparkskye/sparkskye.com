export function validItemKey(key) {
  return typeof key === "string" && /^(art|design|animations|editing|maps|models|journal):[A-Za-z0-9_:-]{1,240}$/.test(key);
}

export function isBot(request) {
  return !request.headers.get("User-Agent") || /bot|crawler|spider|headless|preview|slurp|facebookexternalhit/i.test(request.headers.get("User-Agent"));
}

export async function incrementItem(db, key, metric) {
  if (!db || !validItemKey(key) || !["views","downloads"].includes(metric)) return null;
  const views = metric === "views" ? 1 : 0;
  const downloads = metric === "downloads" ? 1 : 0;
  return await db.prepare(
    "INSERT INTO item_stats (item_key,views,downloads,updated_at) VALUES (?,?,?,?) "+
    "ON CONFLICT(item_key) DO UPDATE SET views=views+excluded.views,downloads=downloads+excluded.downloads,updated_at=excluded.updated_at "+
    "RETURNING views,downloads"
  ).bind(key,views,downloads,Date.now()).first();
}
