const UAParser = require('ua-parser-js');

// Link-preview fetchers (WhatsApp, Telegram, Slack, …) and crawlers. They are redirected but never counted.
const BOT_RE =
  /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|facebookcatalog|whatsapp|telegram|slack|discord|skype|linkedin|embedly|curl|wget|python|axios|go-http|java\//i;

const isBot = (ua) => !ua || BOT_RE.test(ua);

const clean = (v, max = 120) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));

const VENDOR_NAMES = { Vivo: 'vivo', OnePlus: 'OnePlus', Oppo: 'OPPO', Xiaomi: 'Xiaomi' };

/**
 * Brand from an Android model code ("SM-S918B" → Samsung). ua-parser knows most codes;
 * the regexes cover the common Indian-market ones it misses.
 */
function brandFromModel(model) {
  if (!model) return null;
  const fake = `Mozilla/5.0 (Linux; Android 14; ${model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36`;
  const vendor = new UAParser(fake).getDevice().vendor;
  if (vendor) return VENDOR_NAMES[vendor] || vendor;
  if (/^V\d{4}/i.test(model)) return 'vivo';
  if (/^I\d{4}/i.test(model)) return 'iQOO';
  if (/^(KB|NE|LE|IN|HD|GM|AC|PJ|PH|PG)\d{3,4}/i.test(model)) return 'OnePlus';
  if (/^\d{5}[A-Z0-9]{2,6}$/i.test(model)) return 'Xiaomi'; // e.g. 24069PN19I (Xiaomi / Redmi / POCO)
  if (/^RMX\d/i.test(model)) return 'Realme';
  if (/^CPH\d/i.test(model)) return 'OPPO'; // note: newer OnePlus phones also use CPH codes
  return null;
}

/** First pass, from the request alone (works even if the browser runs no JavaScript). */
function fromRequest(req) {
  const ua = req.get('user-agent') || '';
  const r = new UAParser(ua).getResult();

  // Chromium sends the real model here once we've asked for it (Accept-CH) on an earlier visit.
  const hintModel = clean((req.get('sec-ch-ua-model') || '').replace(/"/g, ''));
  let model = hintModel || clean(r.device.model);
  if (model === 'K') model = null; // Chrome's frozen placeholder model
  let brand = clean(r.device.vendor);
  brand = brand ? VENDOR_NAMES[brand] || brand : brandFromModel(model);

  let deviceType = r.device.type;
  if (!deviceType) deviceType = r.os.name === 'Android' ? 'mobile' : 'desktop';
  else if (!['mobile', 'tablet'].includes(deviceType)) deviceType = 'other';
  if (deviceType === 'desktop' && r.os.name === 'Mac OS') brand = 'Apple';

  return {
    device_type: deviceType,
    brand,
    model,
    os: clean(r.os.name),
    os_version: clean(r.os.version),
    browser: clean(r.browser.name),
    browser_version: clean(r.browser.major),
    lang: clean((req.get('accept-language') || '').split(',')[0], 20),
    // Set by Cloudflare / ngrok-with-cloudflare etc. when present.
    country: clean(req.get('cf-ipcountry') || req.get('x-vercel-ip-country'), 5),
    referrer: clean(req.get('referer'), 300),
    user_agent: clean(ua, 400),
  };
}

/** Second pass, merging what the page's JavaScript reported (screen, real model, touchscreen). */
function withDetails(click, d) {
  const out = {
    device_type: click.device_type,
    brand: click.brand,
    model: click.model,
    os: click.os,
    os_version: click.os_version,
    screen_w: Number.isFinite(+d.screenW) ? +d.screenW : null,
    screen_h: Number.isFinite(+d.screenH) ? +d.screenH : null,
    dpr: Number.isFinite(+d.dpr) ? +d.dpr : null,
    tz: clean(d.tz, 60),
  };
  const uaModel = clean(d.uaModel);
  if (uaModel) {
    out.model = uaModel;
    out.brand = brandFromModel(uaModel) || out.brand;
  }
  if (clean(d.uaPlatformVersion)) out.os_version = clean(d.uaPlatformVersion);
  // iPadOS reports itself as a Mac; a Mac with a touchscreen is an iPad.
  if (click.os === 'Mac OS' && +d.touchPoints > 1) {
    out.device_type = 'tablet';
    out.brand = 'Apple';
    out.model = 'iPad';
    out.os = 'iPadOS';
    out.os_version = null; // the Mac version it reports is fake
  }
  if (d.uaMobile === true && out.device_type === 'desktop') out.device_type = 'mobile';
  return out;
}

module.exports = { isBot, fromRequest, withDetails, brandFromModel };
