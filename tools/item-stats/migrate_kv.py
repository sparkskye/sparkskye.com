"""One-time KV migration. Run locally; never upload your API token."""
import getpass
import json
import pathlib
import re
import time
import urllib.parse
import urllib.request

BASE = "https://api.cloudflare.com/client/v4"
SITE = "https://sparkskye.com"
ID = re.compile(r"^[A-Za-z0-9_-]{1,240}$")

def main():
    account = input("Cloudflare account ID: ").strip()
    namespace = input("DOWNLOAD_COUNTS KV namespace ID: ").strip()
    database = input("Shared D1 database ID (sparkskye-stats-testing): ").strip()
    if not all(ID.fullmatch(x) for x in (account, namespace, database)):
        raise SystemExit("Invalid ID")
    token = getpass.getpass("Temporary Cloudflare API token (hidden): ").strip()
    if not token:
        raise SystemExit("Missing API token")

    def request(url, payload=None, private=False, raw=False):
        headers = {"User-Agent": "sparkskye-stats-migration/1.0"}
        if private:
            headers["Authorization"] = "Bearer " + token
        if payload is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
        with urllib.request.urlopen(req, timeout=90) as res:
            data = res.read().decode()
        if raw:
            return data
        result = json.loads(data)
        if private and not result.get("success"):
            raise RuntimeError(str(result.get("errors")))
        return result

    kv = f"{BASE}/accounts/{account}/storage/kv/namespaces/{namespace}"
    d1 = f"{BASE}/accounts/{account}/d1/database/{database}"
    def query(sql, params=None):
        result = request(d1 + "/query", {"sql": sql, "params": params or []}, private=True)["result"]
        if not result or any(not r.get("success") for r in result):
            raise RuntimeError("D1 statement failed")
        return result

    info = request(d1, private=True)["result"]
    print("Target database:", info.get("name"))
    query("SELECT item_key, views, downloads FROM item_stats LIMIT 1")
    keys = []
    cursor = ""
    while True:
        params = {"limit": 1000}
        if cursor:
            params["cursor"] = cursor
        page = request(kv + "/keys?" + urllib.parse.urlencode(params), private=True)
        keys.extend(x["name"] for x in page["result"])
        nxt = page.get("result_info", {}).get("cursor") or ""
        if not nxt:
            break
        if nxt == cursor:
            raise RuntimeError("KV pagination did not advance")
        cursor = nxt
    keys = sorted(set(keys))
    backup = {}
    for i, key in enumerate(keys, 1):
        backup[key] = request(kv + "/values/" + urllib.parse.quote(key, safe=""), private=True, raw=True)
        if i % 50 == 0 or i == len(keys):
            print(f"Read {i}/{len(keys)} KV entries", flush=True)
    out = pathlib.Path("kv-download-backup-" + str(time.time_ns()) + ".json")
    out.write_text(json.dumps({"namespace": namespace, "entries": backup}, indent=2), encoding="utf-8")
    print("Full backup:", out.resolve())

    # Match minimap PNG IDs to actual GLB IDs, never by display name.
    thumb_targets = {}
    games = request(SITE + "/api/maps?list=1")["games"]
    for game in games:
        g = game["key"] if isinstance(game, dict) else game
        payload = request(SITE + "/api/maps?" + urllib.parse.urlencode({"game": g}))
        if not isinstance(payload.get("groups"), list):
            raise RuntimeError("Missing groups for " + g)
        for group in payload["groups"]:
            for item in group.get("items", []):
                glb = next((item.get(k) for k in ("glbId","modelId","mapId","id","fileId","assetId") if item.get(k)), None)
                thumb = next((item.get(k) for k in ("thumbId","pngId","imageId","minimapId","thumbnailId","previewId") if item.get(k)), None)
                if thumb and ID.fullmatch(str(thumb)):
                    target = str(glb or thumb)
                    if ID.fullmatch(target):
                        thumb_targets.setdefault(str(thumb), set()).add(target)
        print("Matched maps:", g, flush=True)
    rows, unmatched = [], {}
    for key, value in backup.items():
        match = re.fullmatch(r"download:(map-glb|map-png|model-gltf):([A-Za-z0-9_-]{1,240})", key)
        if not match:
            continue
        kind, file_id = match.groups()
        try:
            count = int(value)
            if count < 0 or count > 9007199254740991:
                raise ValueError()
        except ValueError:
            unmatched[key] = value
            continue
        if kind == "map-png":
            targets = thumb_targets.get(file_id, set())
            if len(targets) != 1:
                unmatched[key] = value
                continue
            target = "maps:" + next(iter(targets))
        else:
            target = ("maps:" if kind == "map-glb" else "models:") + file_id
        rows.append((namespace + ":" + key, target, count))
    report = out.with_name(out.stem + "-unmatched.json")
    report.write_text(json.dumps(unmatched, indent=2), encoding="utf-8")
    print(f"Matched {len(rows)} keys, {sum(r[2] for r in rows):,} historical downloads.")
    print(f"Unmatched {len(unmatched)} keys; retained in {report}.")
    print("Aggregate keys are not imported, to avoid double counting.")
    if not rows or input("Type IMPORT to add these historical counts to D1: ") != "IMPORT":
        raise SystemExit("No database changes made.")

    # A unique source key and atomic trigger make retries safe.
    query("""CREATE TABLE IF NOT EXISTS legacy_download_imports (
      source_key TEXT PRIMARY KEY NOT NULL,
      item_key TEXT NOT NULL,
      downloads INTEGER NOT NULL CHECK(downloads >= 0)
    ) WITHOUT ROWID""")
    query("""CREATE TRIGGER IF NOT EXISTS apply_legacy_download_import
    AFTER INSERT ON legacy_download_imports
    BEGIN
      INSERT INTO item_stats(item_key,views,downloads,updated_at)
      VALUES(NEW.item_key,0,NEW.downloads,CAST(strftime('%s','now') AS INTEGER)*1000)
      ON CONFLICT(item_key) DO UPDATE SET
        downloads=item_stats.downloads+excluded.downloads,
        updated_at=excluded.updated_at;
    END;""")
    for i in range(0, len(rows), 25):
        batch = rows[i:i+25]
        query("INSERT INTO legacy_download_imports(source_key,item_key,downloads) VALUES " +
              ",".join(["(?,?,?)"] * len(batch)) + " ON CONFLICT(source_key) DO NOTHING",
              [v for row in batch for v in row])
        print(f"Processed {min(i+25,len(rows))}/{len(rows)} keys", flush=True)
    result = query("SELECT COUNT(*) AS imported_keys, COALESCE(SUM(downloads),0) AS imported_downloads FROM legacy_download_imports WHERE source_key LIKE ?", [namespace + ":%"])
    print("Verified import ledger:", result[0]["results"])
    print("Keep the original KV namespace until the website counts and backup are verified.")

if __name__ == "__main__":
    main()
