const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { isBot, fromRequest, withDetails } = require('./classify');
const { q, breakdown, totals, GROUPS } = require('./db');
const geo = require('./geo');

const PORT = Number(process.env.PORT) || 5050;
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
// Exact-location popup on the redirect page. Off: LOCATION_PROMPT=off. Wait: how long to wait for an answer.
const LOCATION_PROMPT = !/^(off|false|0|no)$/i.test(process.env.LOCATION_PROMPT || 'on');
const LOCATION_WAIT_MS = Math.min(Math.max(Number(process.env.LOCATION_WAIT_SECONDS) || 10, 2), 60) * 1000;

// Key that protects the analytics pages. Set ADMIN_KEY, or one is generated once and kept in .admin-key.
const KEY_FILE = path.join(__dirname, '.admin-key');
const ADMIN_KEY =
  process.env.ADMIN_KEY ||
  (fs.existsSync(KEY_FILE)
    ? fs.readFileSync(KEY_FILE, 'utf8').trim()
    : (() => {
        const k = crypto.randomBytes(12).toString('base64url');
        fs.writeFileSync(KEY_FILE, k + '\n', { mode: 0o600 });
        return k;
      })());

// First run: create the kritara link.
if (!q.listLinks.all().length) q.addLink.run('kritara', 'https://kritara.in/', Date.now());

const app = express();
app.set('trust proxy', true); // behind ngrok / cloudflare, so req.secure is right
app.disable('x-powered-by');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// JSON that is safe inside a <script> tag.
const jsonInScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

// ---------- Link 1: the shareable redirect ----------

app.get('/go/:slug', (req, res) => {
  const link = q.getLink.get(req.params.slug);
  if (!link) return res.status(404).type('text').send('Link not found');

  res.set('Cache-Control', 'no-store');
  const ua = req.get('user-agent') || '';
  if (isBot(ua)) return res.redirect(302, link.target); // link previews: follow through, don't count

  const visitorId = (/(?:^|;\s*)vid=([\w-]{8,64})/.exec(req.get('cookie') || '') || [])[1] || crypto.randomUUID();
  const token = crypto.randomBytes(9).toString('base64url');
  const device = fromRequest(req);
  // Cloudflare sends the visitor's IP in cf-connecting-ip; otherwise req.ip (X-Forwarded-For via trust proxy).
  const place = geo.lookup(req.get('cf-connecting-ip') || req.ip);
  const { lastInsertRowid } = q.addClick.run({
    token,
    slug: link.slug,
    created_at: Date.now(),
    visitor_id: visitorId,
    ...device,
    ...place,
    country: place.country || device.country,
  });

  res.cookie('vid', visitorId, { maxAge: 365 * 24 * 3600 * 1000, httpOnly: true, sameSite: 'lax', secure: req.secure });
  // Ask Chromium to send the real phone model on later requests too.
  res.set('Accept-CH', 'Sec-CH-UA-Model, Sec-CH-UA-Platform-Version');

  const host = new URL(link.target).hostname.replace(/^www\./, '');
  res.type('html').send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<noscript><meta http-equiv="refresh" content="0;url=${esc(link.target)}"></noscript>
<title>Opening ${esc(host)}…</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#444;background:#fff;text-align:center;padding:16px;box-sizing:border-box}
  .hint{font-size:14px;color:#777;margin-top:12px}
  button{font:inherit;font-size:14px;margin-top:12px;padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:transparent;color:inherit;cursor:pointer}
  [hidden]{display:none}
  @media (prefers-color-scheme:dark){body{background:#111;color:#ccc}.hint{color:#999}button{border-color:#444}}
</style>
</head><body><div>
<p>Opening <a href="${esc(link.target)}">${esc(host)}</a>…</p>
<div id="ask" hidden>
  <div class="hint">Your browser will ask to share your location.</div>
  <button id="skip">Continue without sharing</button>
</div>
</div>
<script>
(function () {
  var target = ${jsonInScript(link.target)};
  var detailsUrl = ${jsonInScript(`/go/c/${lastInsertRowid}?t=${token}`)};
  var locUrl = ${jsonInScript(`/go/l/${lastInsertRowid}?t=${token}`)};
  var askLocation = ${LOCATION_PROMPT ? 'true' : 'false'};
  var waitMs = ${LOCATION_WAIT_MS};

  function post(url, d) {
    try {
      var body = JSON.stringify(d);
      if (!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' })))) {
        fetch(url, { method: 'POST', body: body, keepalive: true });
      }
    } catch (e) {}
  }

  // Redirect once the device details are sent AND the location step is over.
  var detailsSent = false, locationDone = false, gone = false;
  function maybeGo() {
    if (gone || !detailsSent || !locationDone) return;
    gone = true;
    location.replace(target);
  }

  // 1. Device details (screen, real phone model via client hints).
  function sendDetails(d) {
    if (detailsSent) return;
    detailsSent = true;
    post(detailsUrl, d);
    maybeGo();
  }
  var d = { screenW: screen.width, screenH: screen.height, dpr: window.devicePixelRatio || 1,
            touchPoints: navigator.maxTouchPoints || 0 };
  try { d.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {}
  var h = navigator.userAgentData;
  if (h && h.getHighEntropyValues) {
    d.uaMobile = h.mobile;
    setTimeout(function () { sendDetails(d); }, 400);
    h.getHighEntropyValues(['model', 'platformVersion']).then(function (v) {
      d.uaModel = v.model; d.uaPlatformVersion = v.platformVersion; sendDetails(d);
    }, function () { sendDetails(d); });
  } else {
    sendDetails(d);
  }

  // 2. Exact location popup. Anything but "Allow" leaves the IP-based rough location in place.
  function finishLocation(result) {
    if (locationDone) return;
    locationDone = true;
    if (result) post(locUrl, result);
    maybeGo();
  }
  if (!askLocation) return finishLocation(null);
  if (!navigator.geolocation || !window.isSecureContext) return finishLocation({ status: 'unsupported' });

  document.getElementById('skip').onclick = function () { finishLocation({ status: 'skipped' }); };
  setTimeout(function () { finishLocation({ status: 'no_response' }); }, waitMs);

  function request() {
    document.getElementById('ask').hidden = false;
    navigator.geolocation.getCurrentPosition(
      function (p) {
        finishLocation({ status: 'granted', lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      function (err) { finishLocation({ status: err.code === 1 ? 'denied' : 'error' }); },
      { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000 } // no timeout: the page's own timer decides
    );
  }
  // Already blocked earlier → don't wait on a popup that won't appear.
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then(function (s) {
      if (s.state === 'denied') finishLocation({ status: 'denied' });
      else request();
    }, request);
  } else {
    request();
  }
})();
</script></body></html>`);
});

const LOC_STATUSES = new Set(['granted', 'denied', 'no_response', 'skipped', 'unsupported', 'error']);
const inRange = (v, lim) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? v : null);

app.post('/go/l/:id', express.text({ type: '*/*', limit: '1kb' }), (req, res) => {
  const click = q.getClick.get(Number(req.params.id), String(req.query.t || ''));
  if (!click || click.loc_status) return res.sendStatus(204);
  let d;
  try {
    d = JSON.parse(req.body || '{}');
  } catch {
    return res.sendStatus(400);
  }
  if (!LOC_STATUSES.has(d.status)) return res.sendStatus(400);
  const lat = inRange(d.lat, 90);
  const lng = inRange(d.lng, 180);
  const granted = d.status === 'granted' && lat !== null && lng !== null;
  q.setLocation.run({
    id: click.id,
    loc_status: d.status === 'granted' && !granted ? 'error' : d.status,
    gps_lat: granted ? lat : null,
    gps_lng: granted ? lng : null,
    gps_accuracy: granted ? inRange(d.accuracy, 1e7) : null,
  });
  res.sendStatus(204);
});

app.post('/go/c/:id', express.text({ type: '*/*', limit: '4kb' }), (req, res) => {
  const click = q.getClick.get(Number(req.params.id), String(req.query.t || ''));
  if (!click || click.js_details) return res.sendStatus(204);
  let d;
  try {
    d = JSON.parse(req.body || '{}');
  } catch {
    return res.sendStatus(400);
  }
  q.updateClick.run({ id: click.id, ...withDetails(click, d) });
  res.sendStatus(204);
});

// ---------- Link 2: analytics (needs ?key=) ----------

function requireKey(req, res, next) {
  if (req.query.key === ADMIN_KEY) return next();
  res.status(401).type('text').send('Missing or wrong key');
}

const page = (file) => (req, res) => res.sendFile(path.join(__dirname, 'public', file));
app.get('/', (req, res) => res.redirect(`/admin${req.query.key ? `?key=${encodeURIComponent(req.query.key)}` : ''}`));
app.get('/admin', requireKey, page('admin.html'));
app.get('/stats/:slug', requireKey, page('stats.html'));

app.get('/api/links', requireKey, (req, res) => res.json({ publicUrl: PUBLIC_URL, links: q.listLinks.all() }));

app.post('/api/links', requireKey, express.json(), (req, res) => {
  const slug = String(req.body.slug || '').trim().toLowerCase();
  const target = String(req.body.target || '').trim();
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return res.status(400).json({ error: 'Name: 2–40 letters, numbers or dashes' });
  let url;
  try {
    url = new URL(target);
  } catch {
    return res.status(400).json({ error: 'Target must be a full URL like https://kritara.in/' });
  }
  if (!/^https?:$/.test(url.protocol)) return res.status(400).json({ error: 'Target must be http(s)' });
  if (q.getLink.get(slug)) return res.status(409).json({ error: 'That name is taken' });
  q.addLink.run(slug, url.href, Date.now());
  res.status(201).json({ slug });
});

app.get('/api/links/:slug/stats', requireKey, (req, res) => {
  const link = q.getLink.get(req.params.slug);
  if (!link) return res.status(404).json({ error: 'not found' });
  const groups = {};
  for (const g of Object.keys(GROUPS)) groups[g] = breakdown(link.slug, g);
  res.json({
    publicUrl: PUBLIC_URL,
    link,
    totals: totals(link.slug),
    groups,
    clicks: q.clicks.all(link.slug).slice(0, 500),
  });
});

const CSV_COLS = ['created_at', 'visitor_id', 'device_type', 'brand', 'model', 'os', 'os_version', 'browser',
  'browser_version', 'screen_w', 'screen_h', 'dpr', 'lang', 'tz', 'country', 'region', 'city', 'lat', 'lng', 'loc_status', 'gps_lat', 'gps_lng', 'gps_accuracy', 'referrer',
  'user_agent'];
const csvCell = (v) => {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // stop Excel treating it as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

app.get('/api/links/:slug/clicks.csv', requireKey, (req, res) => {
  const link = q.getLink.get(req.params.slug);
  if (!link) return res.status(404).send('not found');
  const rows = q.clicks.all(link.slug).map((c) =>
    CSV_COLS.map((k) => csvCell(k === 'created_at' ? new Date(c[k]).toISOString() : c[k])).join(',')
  );
  res.attachment(`${link.slug}-clicks.csv`).type('text/csv').send([CSV_COLS.join(','), ...rows].join('\n'));
});

app.listen(PORT, () => {
  console.log(`device-analytics on port ${PORT}\n`);
  for (const l of q.listLinks.all()) {
    console.log(`  ${l.slug} → ${l.target}`);
    console.log(`    share:     ${PUBLIC_URL}/go/${l.slug}`);
    console.log(`    analytics: ${PUBLIC_URL}/stats/${l.slug}?key=${ADMIN_KEY}\n`);
  }
  console.log(`  all links:   ${PUBLIC_URL}/admin?key=${ADMIN_KEY}`);
  console.log(`  IP location: ${geo.enabled() ? 'on' : 'off (run npm run geo:update)'}`);
  console.log(`  GPS popup:   ${LOCATION_PROMPT ? `on, waits ${LOCATION_WAIT_MS / 1000}s` : 'off'}`);
});
