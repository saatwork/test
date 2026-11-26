const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'links.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS links (
    slug        TEXT PRIMARY KEY,
    target      TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS clicks (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    token           TEXT    NOT NULL,           -- lets the page post details for its own row only
    slug            TEXT    NOT NULL REFERENCES links(slug),
    created_at      INTEGER NOT NULL,
    visitor_id      TEXT    NOT NULL,           -- cookie: same browser opening the link twice = 1 visitor
    device_type     TEXT    NOT NULL,           -- mobile | tablet | desktop | other
    brand           TEXT,                       -- Samsung, Apple, Xiaomi, vivo, …
    model           TEXT,                       -- SM-S918B, iPhone, …
    os              TEXT,
    os_version      TEXT,
    browser         TEXT,                       -- Chrome, Mobile Safari, Instagram, Facebook, …
    browser_version TEXT,
    screen_w        INTEGER,
    screen_h        INTEGER,
    dpr             REAL,
    lang            TEXT,
    tz              TEXT,
    country         TEXT,                       -- ISO code, from the IP (or a CDN header)
    region          TEXT,                       -- state, from the IP
    city            TEXT,                       -- from the IP
    lat             REAL,                       -- city centre, not the visitor's exact position
    lng             REAL,
    loc_status      TEXT,                       -- GPS popup: granted | denied | no_response | skipped | unsupported | error
    gps_lat         REAL,                       -- exact position, only when the visitor allowed it
    gps_lng         REAL,
    gps_accuracy    REAL,                       -- metres
    referrer        TEXT,
    js_details      INTEGER NOT NULL DEFAULT 0, -- 1 once the browser reported screen/model
    user_agent      TEXT
  );
  CREATE INDEX IF NOT EXISTS clicks_slug_time ON clicks (slug, created_at);
`);

// Add columns introduced after a links.db was first created.
const have = new Set(db.prepare('PRAGMA table_info(clicks)').all().map((c) => c.name));
for (const [col, type] of [
  ['region', 'TEXT'], ['city', 'TEXT'], ['lat', 'REAL'], ['lng', 'REAL'],
  ['loc_status', 'TEXT'], ['gps_lat', 'REAL'], ['gps_lng', 'REAL'], ['gps_accuracy', 'REAL'],
]) {
  if (!have.has(col)) db.exec(`ALTER TABLE clicks ADD COLUMN ${col} ${type}`);
}

const q = {
  getLink: db.prepare('SELECT * FROM links WHERE slug = ?'),
  listLinks: db.prepare(`
    SELECT l.slug, l.target, l.created_at,
           COUNT(c.id) AS clicks, COUNT(DISTINCT c.visitor_id) AS visitors, MAX(c.created_at) AS last_click
      FROM links l LEFT JOIN clicks c ON c.slug = l.slug
     GROUP BY l.slug ORDER BY l.created_at DESC`),
  addLink: db.prepare('INSERT INTO links (slug, target, created_at) VALUES (?, ?, ?)'),
  addClick: db.prepare(`
    INSERT INTO clicks (token, slug, created_at, visitor_id, device_type, brand, model, os, os_version,
                        browser, browser_version, lang, country, region, city, lat, lng, referrer, user_agent)
    VALUES ($token, $slug, $created_at, $visitor_id, $device_type, $brand, $model, $os, $os_version,
            $browser, $browser_version, $lang, $country, $region, $city, $lat, $lng, $referrer, $user_agent)`),
  getClick: db.prepare('SELECT * FROM clicks WHERE id = ? AND token = ?'),
  updateClick: db.prepare(`
    UPDATE clicks SET device_type = $device_type, brand = $brand, model = $model, os = $os, os_version = $os_version,
                      screen_w = $screen_w, screen_h = $screen_h, dpr = $dpr, tz = $tz, js_details = 1
     WHERE id = $id`),
  setLocation: db.prepare(`
    UPDATE clicks SET loc_status = $loc_status, gps_lat = $gps_lat, gps_lng = $gps_lng, gps_accuracy = $gps_accuracy
     WHERE id = $id AND loc_status IS NULL`),
  clicks: db.prepare('SELECT * FROM clicks WHERE slug = ? ORDER BY created_at DESC'),
};

const GROUPS = {
  device_type: 'device_type',
  brand: "COALESCE(brand, CASE WHEN device_type = 'desktop' THEN 'PC (brand not shared)' ELSE 'Unknown' END)",
  model: "COALESCE(brand || ' ' || model, model, 'Unknown')",
  os: "COALESCE(os, 'Unknown')",
  browser: "COALESCE(browser, 'Unknown')",
  screen: "CASE WHEN screen_w IS NULL THEN 'Unknown' ELSE screen_w || '×' || screen_h END",
  country: "COALESCE(country, 'Unknown')",
  region: "COALESCE(region || ', ' || country, 'Unknown')",
  city: "COALESCE(city || ', ' || COALESCE(region, country), 'Unknown')",
  loc_status: "COALESCE(loc_status, 'not asked')",
};

function breakdown(slug, group) {
  return db
    .prepare(
      `SELECT ${GROUPS[group]} AS key, COUNT(*) AS clicks, COUNT(DISTINCT visitor_id) AS visitors
         FROM clicks WHERE slug = ? GROUP BY key ORDER BY visitors DESC, clicks DESC LIMIT 20`
    )
    .all(slug);
}

function totals(slug) {
  return db
    .prepare(`SELECT COUNT(*) AS clicks, COUNT(DISTINCT visitor_id) AS visitors,
            SUM(loc_status = 'granted') AS gps, SUM(loc_status IS NOT NULL) AS asked
       FROM clicks WHERE slug = ?`)
    .get(slug);
}

module.exports = { db, q, breakdown, totals, GROUPS };
