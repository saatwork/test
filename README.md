# device-analytics (MVP)

A trackable link. Share **link 1**; whoever opens it is sent on to the target site (e.g. https://kritara.in/)
and their device is recorded. **Link 2** shows the analytics: device type, **brand**, model, OS, browser/app, screen.

## Run

```bash
npm install
npm run geo:update                                # IP → city database (127 MB), re-run monthly
PUBLIC_URL=https://your-public-host npm start     # default http://localhost:5050
```

On start it prints both links for every tracked link:

```
kritara → https://kritara.in/
  share:     https://your-public-host/go/kritara
  analytics: https://your-public-host/stats/kritara?key=XXXX
all links:   https://your-public-host/admin?key=XXXX
```

The `key` protects the analytics pages. Set `ADMIN_KEY`, or one is generated on first run and kept in `.admin-key`.
The `kritara` link is created on first run; more can be added from `/admin`.
Data is in `links.db` (SQLite via Node's built-in `node:sqlite`; needs Node ≥ 22.13). Delete it to wipe all data.

## The tester's phone must reach this server

`localhost` only works on this machine. Either deploy it (any Node host with a disk), or tunnel it:

```bash
cloudflared tunnel --url http://localhost:5050   # free, no warning page
# then restart with PUBLIC_URL set to the https URL it prints
```

(Free ngrok shows a "You are about to visit…" warning page before the redirect.)

## How a click is recorded

1. `GET /go/<name>`: the server stores the click from the user-agent (device type, OS, browser, brand when visible)
   and sets a `vid` cookie so repeat opens from the same browser count as one visitor.
2. The response is a blank page whose script reports screen size, timezone and, on Chrome/Edge/Samsung Internet,
   the real phone model via client hints (e.g. `SM-S918B` → Samsung), then immediately redirects.
   If JavaScript is off, a meta refresh redirects after 3s.
3. **Location popup**: the same page asks the browser for the visitor's exact location.
   - *Allow* → the GPS pin (lat/lng + accuracy in metres) is saved; the analytics page links it to Google Maps.
   - *Block*, *Continue without sharing*, or no answer within 10 s → redirect anyway; the IP-based city/state stays.
   - Every click records the answer (`loc_status`), so you can see what share of people allow it.
   - Settings: `LOCATION_PROMPT=off` disables it, `LOCATION_WAIT_SECONDS=10` sets the wait (2–60).
   - Browsers only show the popup on **https** (or localhost); over plain http it is skipped.
4. Link-preview bots (WhatsApp, Telegram, Facebook, Slack…) are redirected straight away and not counted.

## Limits

- **iPhones never reveal their model**: the brand is Apple, and screen size hints at the size class only.
- Firefox on Android doesn't share the model, so its brand shows as Unknown.
- Newer OnePlus phones use the same `CPH…` model codes as OPPO and are counted as OPPO.
- **Location is from the IP address**: country and state are reliable; city is good on broadband/Wi-Fi, but on
  mobile data (Jio, Airtel, Vi) it can show the operator's hub city instead of the user's. No GPS, no permission
  popup, and the IP itself is never stored, only the city/state/country (and that city's centre lat/lng).
  Lookup is local, using DB-IP's free database: [IP Geolocation by DB-IP](https://db-ip.com), CC BY 4.0. The
  attribution link on the analytics page is required by that licence.
- Behind a tunnel or proxy the real visitor IP comes from `CF-Connecting-IP` / `X-Forwarded-For`. Without one in front,
  those headers could be faked by the client.
# test
