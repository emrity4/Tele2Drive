'use strict';
// Downloads and verifies the Windows helper binaries into vendor/.
//   node build/fetch-vendor.js [rclone|winfsp|all]
// rclone is checked against downloads.rclone.org/<version>/SHA256SUMS; WinFsp is pinned to a
// known release and checked against its SHA-256. Existing files with the right hash are kept.
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RCLONE_VERSION = '1.76.1';
const RCLONE_BASE = 'https://downloads.rclone.org';
const RCLONE_ZIP = `rclone-v${RCLONE_VERSION}-windows-amd64.zip`;

const WINFSP_VERSION = '2.2.26323';
const WINFSP_URL = `https://github.com/winfsp/winfsp/releases/download/v2.2/winfsp-${WINFSP_VERSION}.msi`;
const WINFSP_SHA256 = '36ce01f9eedbbe6842b7fb4bedc79d7d4f71983e8aceb6877b46a07b331c7e19';

const vendorDir = path.join(__dirname, '..', 'vendor');

function fetchText(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchText(new URL(res.headers.location, url).href).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} for ${url}`)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    }).on('error', reject);
  });
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(new URL(res.headers.location, url).href, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} for ${url}`)); }
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
      res.on('error', reject);
    }).on('error', reject);
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

function extractZip(zip, dest) {
  try {
    execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'pipe' });
  } catch (e) {
    // Linux/macOS fallback when GNU tar cannot read zip files
    execFileSync('unzip', ['-q', zip, '-d', dest], { stdio: 'pipe' });
  }
}

async function fetchRclone() {
  fs.mkdirSync(vendorDir, { recursive: true });
  const out = path.join(vendorDir, 'rclone.exe');
  const sums = await fetchText(`${RCLONE_BASE}/v${RCLONE_VERSION}/SHA256SUMS`);
  const line = sums.split(/\r?\n/).find((l) => l.trim().endsWith(RCLONE_ZIP));
  if (!line) throw new Error(`Checksum entry for ${RCLONE_ZIP} not found in SHA256SUMS`);
  const expected = line.trim().split(/\s+/)[0].toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error(`Invalid SHA-256 entry: ${line}`);
  if (fs.existsSync(out) && await sha256File(out) === expected) {
    console.log(`rclone.exe already present and verified (${expected})`);
    return;
  }
  const zip = path.join(vendorDir, RCLONE_ZIP);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't2d-rclone-'));
  try {
    console.log(`Downloading ${RCLONE_BASE}/v${RCLONE_VERSION}/${RCLONE_ZIP}...`);
    await download(`${RCLONE_BASE}/v${RCLONE_VERSION}/${RCLONE_ZIP}`, zip);
    const actual = await sha256File(zip);
    if (actual !== expected) throw new Error(`SHA-256 mismatch for ${RCLONE_ZIP}: expected ${expected}, got ${actual}`);
    extractZip(zip, tmp);
    const dirs = fs.readdirSync(tmp).filter((n) => n.startsWith('rclone-'));
    const src = dirs.length ? path.join(tmp, dirs[0], 'rclone.exe') : '';
    if (!src || !fs.existsSync(src)) throw new Error('rclone.exe not found in downloaded archive');
    fs.copyFileSync(src, out);
    console.log(`Saved ${out} (archive SHA-256 ${expected})`);
  } finally {
    fs.rmSync(zip, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function fetchWinfsp() {
  fs.mkdirSync(vendorDir, { recursive: true });
  const out = path.join(vendorDir, 'winfsp.msi');
  if (fs.existsSync(out) && await sha256File(out) === WINFSP_SHA256) {
    console.log(`winfsp.msi already present and verified (${WINFSP_SHA256})`);
    return;
  }
  const tmp = out + '.download';
  try {
    console.log(`Downloading ${WINFSP_URL}...`);
    await download(WINFSP_URL, tmp);
    const actual = await sha256File(tmp);
    if (actual !== WINFSP_SHA256) throw new Error(`SHA-256 mismatch for winfsp.msi: expected ${WINFSP_SHA256}, got ${actual}`);
    fs.renameSync(tmp, out);
    console.log(`Saved ${out} (SHA-256 ${WINFSP_SHA256})`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

(async () => {
  const what = (process.argv[2] || 'all').toLowerCase();
  if (!['rclone', 'winfsp', 'all'].includes(what)) {
    throw new Error(`Unknown target "${what}" (use rclone, winfsp, or all)`);
  }
  if (what === 'rclone' || what === 'all') await fetchRclone();
  if (what === 'winfsp' || what === 'all') await fetchWinfsp();
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
