// IP → city / state / country, looked up locally (no visitor IP leaves this server, and none is stored).
// IP location data by DB-IP.com (https://db-ip.com), CC BY 4.0.
const fs = require('fs');
const path = require('path');
const { Reader } = require('maxmind');

const FILE = path.join(__dirname, 'geo', 'dbip-city-lite.mmdb');
let reader = null;

if (fs.existsSync(FILE)) {
  reader = new Reader(fs.readFileSync(FILE));
} else {
  console.warn('geo: no IP database, so clicks get no location. Run `npm run geo:update`.');
}

const EMPTY = { country: null, region: null, city: null, lat: null, lng: null };

function lookup(ip) {
  if (!reader || !ip) return EMPTY;
  const addr = ip.replace(/^::ffff:/, '');
  let r;
  try {
    r = reader.get(addr);
  } catch {
    return EMPTY;
  }
  if (!r) return EMPTY;
  return {
    country: r.country?.iso_code || null,
    region: r.subdivisions?.[0]?.names?.en || null,
    city: r.city?.names?.en || null,
    // City-centre coordinates of the IP's city, not the visitor's position.
    lat: r.location?.latitude ?? null,
    lng: r.location?.longitude ?? null,
  };
}

module.exports = { lookup, enabled: () => !!reader };
