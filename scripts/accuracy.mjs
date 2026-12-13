#!/usr/bin/env node
/**
 * Dev-only: measures the accuracy of the browser version.
 * Needs Playwright installed (`npm i -D playwright`) and Chrome.
 *
 *   node scripts/accuracy.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('محتاج Playwright: npm i -D playwright');
  process.exit(1);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.traineddata': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
const port = 8123;
await new Promise((resolve) => server.listen(port, resolve));

const clean = (value) => String(value == null ? '' : value)
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim().toLowerCase();
const textMatch = (got, want) => {
  const a = clean(got); const b = clean(want);
  return Boolean(a && b) && (a === b || a.includes(b) || b.includes(a));
};
const nameMatch = (got, want) => {
  const a = clean(got).split(' ').filter(Boolean);
  const b = clean(want).split(' ').filter(Boolean);
  if (!a.length || !b.length) return false;
  return b.every((word) => a.includes(word)) && a.filter((word) => !b.includes(word)).length <= 1;
};
const moneyMatch = (got, want) => got != null && want != null && Math.abs(Number(got) - Number(want)) <= 0.02;

const FIELDS = [
  ['رقم الفاتورة', (inv) => inv.number, (t) => t.number, textMatch],
  ['التاريخ', (inv) => inv.date, (t) => t.date, textMatch],
  ['البائع', (inv) => inv.seller.name, (t) => t.sellerName, nameMatch],
  ['المشتري', (inv) => inv.buyer.name, (t) => t.buyerName, nameMatch],
  ['ضريبي البائع', (inv) => inv.seller.vat, (t) => t.sellerVat, textMatch],
  ['ضريبي المشتري', (inv) => inv.buyer.vat, (t) => t.buyerVat, textMatch],
  ['قبل الضريبة', (inv) => inv.subtotal, (t) => t.subtotal, moneyMatch],
  ['الضريبة', (inv) => inv.vatAmount, (t) => t.vatAmount, moneyMatch],
  ['الإجمالي', (inv) => inv.total, (t) => t.total, moneyMatch],
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
await page.goto(`http://localhost:${port}`, { waitUntil: 'load' });

const dir = path.join(ROOT, 'test/invoices');
const files = fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f)).sort();
const totals = FIELDS.map(() => 0);

for (const file of files) {
  const name = file.replace(/\.jpe?g$/i, '');
  const truth = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/truth', `${name}.json`), 'utf8'));
  const started = Date.now();
  const result = await page.evaluate(async (url) => window.extractFromUrl(url), `test/invoices/${file}`);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const marks = FIELDS.map(([, get, want, cmp], i) => {
    const ok = cmp(get(result.invoice), want(truth));
    if (ok) totals[i] += 1;
    return ok ? '✓' : '✗';
  });
  const items = `${(result.invoice.items || []).length}/${truth.itemsCount}`;
  console.log(`${file}  ${seconds}s  ${marks.join(' ')}  items ${items}`);
}

const n = files.length;
FIELDS.forEach(([label], i) => console.log(`${label}: ${totals[i]}/${n}`));
const all = totals.reduce((a, b) => a + b, 0);
console.log(`إجمالي الخانات: ${all}/${n * FIELDS.length} (${Math.round((all / (n * FIELDS.length)) * 100)}%)`);

await browser.close();
server.close();
