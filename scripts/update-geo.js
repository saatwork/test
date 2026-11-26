// Downloads DB-IP's free "IP to City Lite" database (CC BY 4.0, updated monthly) to geo/dbip-city-lite.mmdb.
// Run: npm run geo:update   (once after install, then monthly)
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');

const DIR = path.join(__dirname, '..', 'geo');
const OUT = path.join(DIR, 'dbip-city-lite.mmdb');

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => (res.statusCode === 200 ? resolve(res) : (res.resume(), reject(new Error(`${res.statusCode} ${url}`))))).on('error', reject);
  });
}

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  const d = new Date();
  // This month's file appears early in the month; fall back to last month's.
  const months = [0, 1].map((back) => {
    const m = new Date(d.getFullYear(), d.getMonth() - back, 1);
    return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
  });
  for (const month of months) {
    const url = `https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`;
    try {
      const res = await get(url);
      const tmp = OUT + '.tmp';
      console.log(`downloading ${url}`);
      await pipeline(res, zlib.createGunzip(), fs.createWriteStream(tmp));
      fs.renameSync(tmp, OUT);
      console.log(`saved ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(0)} MB). Restart the server to use it.`);
      return;
    } catch (e) {
      console.warn(`  ${e.message}`);
    }
  }
  process.exitCode = 1;
}

main();
