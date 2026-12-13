
/**
 * Turns Tesseract's TSV output into invoice fields.
 *
 * It works on words with their boxes, not on one flat string: for every Arabic
 * label it finds on the page it looks for the value next to it (to the left on
 * the same line, or on the line below in the same column), then cross-checks the
 * money with arithmetic (subtotal + VAT = total) before trusting it.
 *
 * No model, no network — every number here comes from what OCR read off the
 * picture. When it can't read something it says so instead of guessing.
 */

/** Turn "1,437.50 ر.س" or "1437.5" into 1437.5; anything unreadable becomes null. */
function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^\d.,-]/g, '').replace(/,/g, '');
    if (!cleaned || cleaned === '-' || cleaned === '.') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(value) {
  return value == null ? '' : String(value).trim();
}

/**
 * One shape for both paths (demo sample and live model), so the UI and the
 * Excel export never have to care where the numbers came from.
 */
function normalizeInvoice(raw = {}) {
  const seller = raw.seller || {};
  const buyer = raw.buyer || {};
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => ({
        description: str(item.description),
        qty: num(item.qty),
        unitPrice: num(item.unitPrice),
        lineTotal: num(item.lineTotal),
      }))
    : [];

  const invoice = {
    number: str(raw.number),
    date: str(raw.date),
    currency: str(raw.currency) || 'SAR',
    seller: { name: str(seller.name), vat: str(seller.vat) },
    buyer: { name: str(buyer.name), vat: str(buyer.vat) },
    subtotal: num(raw.subtotal),
    vatAmount: num(raw.vatAmount),
    total: num(raw.total),
    items,
  };

  const sum = (invoice.subtotal || 0) + (invoice.vatAmount || 0);
  const difference = invoice.total == null ? null : Math.round((sum - invoice.total) * 100) / 100;
  invoice.check = {
    sumsMatch: difference != null && Math.abs(difference) <= 0.02,
    difference,
  };
  return invoice;
}

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function normalize(text) {
  return String(text)
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[«»"'`]/g, '')
    .toLowerCase()
    .replace(/[.,;:!?()[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[b.length];
}

/** OCR makes one-letter mistakes, not whole-word ones: keep the tolerance tight. */
function wordsMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  const distance = levenshtein(a, b);
  if (distance === 0) return true;
  if (distance === 1) return true;
  if (distance === 2 && a.length >= 9 && b.length >= 9 && a.slice(0, 3) === b.slice(0, 3)) return true;
  return false;
}

// ── TSV → tokens and lines ───────────────────────────────────────────────────
function parseTsv(tsv) {
  const rows = tsv.split(/\r?\n/);
  const header = rows[0].split('\t');
  // tesseract.js does not always print the column header, so fall back to the fixed order
  const hasHeader = header.includes('level') && header.includes('text');
  const col = hasHeader
    ? Object.fromEntries(header.map((name, i) => [name, i]))
    : { level: 0, page_num: 1, block_num: 2, par_num: 3, line_num: 4, word_num: 5, left: 6, top: 7, width: 8, height: 9, conf: 10, text: 11 };
  const tokens = [];
  for (let i = hasHeader ? 1 : 0; i < rows.length; i += 1) {
    const cells = rows[i].split('\t');
    if (cells.length < 12) continue;
    if (Number(cells[col.level]) !== 5) continue;
    const text = cells[col.text] || '';
    if (!text.trim()) continue;
    const conf = Number(cells[col.conf]);
    tokens.push({
      text,
      norm: normalize(text),
      num: text.replace(/[^\d.,\/\-]/g, ''),
      left: Number(cells[col.left]),
      top: Number(cells[col.top]),
      width: Number(cells[col.width]),
      height: Number(cells[col.height]),
      conf: Number.isFinite(conf) ? conf : 0,
      lineKey: `${cells[col.block_num]}-${cells[col.par_num]}-${cells[col.line_num]}`,
    });
  }

  const byLine = new Map();
  for (const token of tokens) {
    if (!byLine.has(token.lineKey)) byLine.set(token.lineKey, []);
    byLine.get(token.lineKey).push(token);
  }
  const lines = [];
  for (const [, words] of byLine) {
    words.sort((a, b) => a.left - b.left);
    const top = Math.min(...words.map((w) => w.top));
    const bottom = Math.max(...words.map((w) => w.top + w.height));
    const right = Math.max(...words.map((w) => w.left + w.width));
    const left = Math.min(...words.map((w) => w.left));
    const rtl = [...words].sort((a, b) => b.left - a.left);
    lines.push({ words, rtl, top, bottom, left, right, height: bottom - top, text: rtl.map((w) => w.text).join(' ') });
  }
  lines.sort((a, b) => a.top - b.top);
  return { tokens, lines };
}

// ── labels ───────────────────────────────────────────────────────────────────
const LABELS = [
  ['subtotal', ['الاجمالي قبل الضريبه', 'الاجمالي قبل ضريبه القيمه المضافه', 'المجموع قبل الضريبه', 'قبل الضريبه', 'subtotal', 'total before vat']],
  ['vatAmount', ['ضريبه القيمه المضافه', 'القيمه المضافه', 'مبلغ الضريبه', 'الضريبه', 'vat amount']],
  ['total', ['الاجمالي المستحق', 'المجموع الكلي', 'صافي الفاتوره', 'الاجمالي', 'grand total', 'total']],
  ['number', ['رقم الفاتوره', 'فاتوره رقم', 'invoice number', 'invoice no']],
  ['date', ['تاريخ الفاتوره', 'تاريخ الاصدار', 'التاريخ', 'invoice date']],
  ['seller', ['اسم البائع', 'البائع', 'المورد', 'seller']],
  ['buyer', ['اسم المشتري', 'المشتري', 'العميل', 'buyer']],
  ['vat', ['الرقم الضريبي', 'vat number', 'vat no']],
  ['currency', ['العملة', 'currency']],
].sort((a, b) => b[1].join('').length - a[1].join('').length);

function findLabels(lines) {
  const consumed = new Set();
  const hits = [];
  for (const [field, variants] of LABELS) {
    for (const variant of variants) {
      const words = normalize(variant).split(' ').filter(Boolean);
      for (const line of lines) {
        for (let i = 0; i + words.length <= line.rtl.length; i += 1) {
          const slice = line.rtl.slice(i, i + words.length);
          if (slice.some((w) => consumed.has(w))) continue;
          if (!words.every((want, k) => wordsMatch(slice[k].norm, want))) continue;
          // a money word inside the items table header is a column title, not a total
          const isMoneyField = ['subtotal', 'vatAmount', 'total'].includes(field);
          if (isMoneyField && /الوصف|البيان|الكميه|الكمية|سعر الوحده|سعر الوحدة|description|qty|unit price/i.test(line.text)) continue;
          slice.forEach((w) => consumed.add(w));
          hits.push({
            field,
            label: variant,
            line,
            left: Math.min(...slice.map((w) => w.left)),
            right: Math.max(...slice.map((w) => w.left + w.width)),
            top: Math.min(...slice.map((w) => w.top)),
            bottom: Math.max(...slice.map((w) => w.top + w.height)),
          });
        }
      }
    }
  }
  hits.sort((a, b) => a.top - b.top || b.left - a.left);
  return hits;
}

// ── value types ──────────────────────────────────────────────────────────────
const isAmount = (t) => /^\d{1,3}(?:,\d{3})+(?:[.,]\d{1,2})?$/.test(t) || /^\d+[.,]\d{2}$/.test(t);
const isLooseAmount = (t) => isAmount(t) || /^\d{4,}$/.test(t);
const isDate = (t) => /^\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}$/.test(t);
const isVat = (t) => /^\d{15}$/.test(t);
const isArabicWord = (t) => /[\u0600-\u06FF]{2,}/.test(t);

const STOPWORDS = new Set(
  ('رقم التاريخ بيانات تفاصيل العملة طريقه الدفع السجل التجاري هاتف العنوان الرقم الضريبي فاتوره ضريبه الاجمالي الاجمالى المجموع ' +
    'قبل بعد قيمه مضافه المستحق الاصدار الوقت الساعه الصفحه من في علي الي عن مع و او').split(/\s+/)
);

function toNumber(text) {
  let s = String(text).replace(/[^\d.,-]/g, '');
  if (!s || !/\d/.test(s)) return null;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && !hasDot) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) s = `${parts[0]}.${parts[1]}`;
    else s = s.replace(/,/g, '');
  } else {
    s = s.replace(/,/g, '');
  }
  const value = Number(s);
  return Number.isFinite(value) ? value : null;
}

// ── value search around a label ──────────────────────────────────────────────
function candidates(hit, lines) {
  const out = [];
  const sameLine = hit.line.rtl.filter((w) => w.left + w.width <= hit.left - 1).sort((a, b) => b.left - a.left);
  for (const word of sameLine) out.push({ ...word, where: 'same-line' });

  // tesseract often splits a row into two lines when the columns are far apart:
  // treat a word on the same visual row (same vertical band) as same-line too
  const band = { top: hit.top - hit.line.height * 0.35, bottom: hit.bottom + hit.line.height * 0.35 };
  for (const line of lines) {
    if (line === hit.line) continue;
    if (line.bottom < band.top || line.top > band.bottom) continue;
    for (const word of line.rtl) {
      if (word.left + word.width > hit.left - 1) continue;
      out.push({ ...word, where: 'same-line' });
    }
  }

  const index = lines.indexOf(hit.line);
  for (let k = 1; k <= 2 && index + k < lines.length; k += 1) {
    const line = lines[index + k];
    if (line.top - hit.bottom > hit.line.height * 1.6 * k) break;
    const inColumn = line.rtl.filter((w) => {
      const overlap = Math.min(w.left + w.width, hit.right) - Math.max(w.left, hit.left);
      return overlap > (hit.right - hit.left) * 0.25;
    });
    for (const word of inColumn) out.push({ ...word, where: 'below' });
  }
  return out;
}

function pickValue(hit, lines, ...predicates) {
  const list = candidates(hit, lines);
  // stacked totals blocks: a value one row down is usually the *next* total
  const sameLineOnly = predicates.some((predicate) => predicate.isMoney)
    && hit.line.words.some((word) => /^\d{1,3}(?:,\d{3})+(?:[.,]\d{1,2})?$/.test(word.num) || /^\d+[.,]\d{2}$/.test(word.num));
  for (const predicate of predicates) {
    for (const candidate of list) if (candidate.where === 'same-line' && predicate(candidate)) return candidate;
  }
  if (!sameLineOnly) {
    for (const predicate of predicates) {
      for (const candidate of list) if (candidate.where === 'below' && predicate(candidate)) return candidate;
    }
  }
  return null;
}

const LABEL_WORDS = new Set(['البائع', 'المشتري', 'العميل', 'المورد', 'اسم', 'seller', 'buyer']);

/** Split a line into runs separated by wide gaps: two names often share one line. */
function runsOf(words, lineHeight) {
  const runs = [];
  let current = [];
  for (const word of words) {
    if (!current.length) {
      current.push(word);
      continue;
    }
    const previous = current[current.length - 1];
    const gap = previous.left - (word.left + word.width);
    if (gap > lineHeight * 0.9) {
      runs.push(current);
      current = [word];
    } else {
      current.push(word);
    }
  }
  if (current.length) runs.push(current);
  return runs;
}

/** Names: pick the most name-like Arabic phrase near the label. */
function pickName(hit, lines) {
  const phrases = [];

  const sameLine = [];
  for (const word of hit.line.rtl) {
    if (word.left + word.width > hit.left - 1) continue;
    if (!isArabicWord(word.text)) break;
    sameLine.push(word);
    if (sameLine.length >= 6) break;
  }
  if (sameLine.length) phrases.push(sameLine.map((w) => w.text).join(' '));

  const index = lines.indexOf(hit.line);
  for (let k = 1; k <= 2 && index + k < lines.length; k += 1) {
    const line = lines[index + k];
    if (line.top - hit.bottom > hit.line.height * 3) break;
    const all = line.rtl.filter((w) => isArabicWord(w.text));
    if (!all.length) continue;
    const runs = runsOf(all, line.height);
    const scored = runs.map((run) => {
      const left = Math.min(...run.map((w) => w.left));
      const right = Math.max(...run.map((w) => w.left + w.width));
      const overlap = Math.min(right, hit.right) - Math.max(left, hit.left);
      return { run, overlap, text: run.map((w) => w.text).join(' ') };
    });
    scored.sort((a, b) => b.overlap - a.overlap);
    for (const item of scored.slice(0, 2)) phrases.push(item.text);
  }

  const score = (phrase) => {
    const words = phrase.split(/\s+/).filter(Boolean);
    if (!words.length) return -99;
    let value = words.length >= 2 ? 3 : 1;
    for (const word of words) {
      const norm = normalize(word);
      if (STOPWORDS.has(norm) || LABEL_WORDS.has(word)) value -= 3;
      if (/^\d/.test(word)) value -= 2;
      if (norm.length <= 2) value -= 1;
    }
    if (/^[a-z]/i.test(phrase)) value -= 2;
    return value + Math.min(words.length, 5) * 0.5;
  };

  let best = null;
  let bestScore = 0;
  for (const phrase of phrases) {
    const value = score(phrase);
    if (value > bestScore) {
      bestScore = value;
      best = phrase;
    }
  }
  return bestScore >= 1.5 ? best : null;
}

/** "0457-2026" is a 2026-0457 read right-to-left; put the year back in front. */
function fixRtlNumber(text) {
  const match = String(text).match(/^(\d{1,4})-(\d{4})$/);
  if (match && /^20\d{2}$/.test(match[2]) && !/^20\d{2}$/.test(match[1])) return `${match[2]}-${match[1]}`;
  return text;
}

function normalizeDate(text) {
  const parts = String(text).match(/\d+/g) || [];
  if (parts.length < 3) return text;
  let [a, b, c] = parts;
  if (a.length === 4) return `${a}-${b.padStart(2, '0')}-${c.padStart(2, '0')}`;
  if (c.length === 2) c = `20${c}`;
  return `${c}-${b.padStart(2, '0')}-${a.padStart(2, '0')}`;
}

// ── items ────────────────────────────────────────────────────────────────────
const ITEM_STOP = /الوصف|البيان|الكميه|الكمية|سعر|الاجمالي|الاجمالى|ضريبه|description|qty|price|total|amount/i;

function extractItems(lines, hits) {
  const header = lines.find((line) => /الوصف|البيان|description|item/i.test(line.text));
  const buyerHit = hits.find((hit) => hit.field === 'buyer');
  const startTop = header ? header.top + 4 : buyerHit ? buyerHit.bottom + 40 : 0;

  const totalsTop = Math.min(
    ...hits
      .filter((hit) => ['subtotal', 'vatAmount', 'total'].includes(hit.field) && hit.top > startTop)
      .filter((hit) => pickValue(hit, lines, (t) => isAmount(t.num)))
      .map((hit) => hit.top),
    Number.POSITIVE_INFINITY
  );

  const items = [];
  for (const line of lines) {
    if (line.top < startTop) continue;
    if (line.top >= totalsTop - 6) break;
    const amounts = line.words.filter((w) => isAmount(w.num)).sort((a, b) => a.left - b.left);
    const integers = line.words.filter((w) => /^\d{1,3}$/.test(w.num)).sort((a, b) => a.left - b.left);
    const arabic = line.rtl.filter((w) => isArabicWord(w.text) && !ITEM_STOP.test(w.norm) && !STOPWORDS.has(w.norm));
    if (amounts.length < 1 || arabic.length < 1) continue;
    if (amounts.length < 2 && integers.length < 1) continue;
    const description = arabic.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
    if (description.length < 3) continue;
    items.push({
      description,
      qty: integers.length ? Number(integers[0].num) : null,
      unitPrice: amounts.length >= 2 ? toNumber(amounts[1].text) : null,
      lineTotal: toNumber(amounts[0].text),
    });
    if (items.length >= 20) break;
  }
  return items;
}

// ── money reconciliation ─────────────────────────────────────────────────────
function reconcile(invoice, tokens, notes) {
  const round = (n) => Math.round(n * 100) / 100;
  const adds = (a, b, c) => a != null && b != null && c != null && Math.abs(a + b - c) <= 0.05;

  // Saudi VAT is 15%: if the two middle numbers are the wrong way round, put them back
  if (invoice.subtotal != null && invoice.vatAmount != null) {
    const nearRate = (sub, vat) => sub > 0 && vat > 0 && Math.abs(vat / sub - 0.15) < 0.08;
    if (!nearRate(invoice.subtotal, invoice.vatAmount) && nearRate(invoice.vatAmount, invoice.subtotal)) {
      const swapped = invoice.subtotal;
      invoice.subtotal = invoice.vatAmount;
      invoice.vatAmount = swapped;
      notes.push('الضريبة وقبل الضريبة كانوا متبادلين، فاتصلحوا (الضريبة ١٥٪).');
    }
  }

  if (adds(invoice.subtotal, invoice.vatAmount, invoice.total)) return;

  if (invoice.subtotal != null && invoice.vatAmount != null && invoice.total == null) {
    invoice.total = round(invoice.subtotal + invoice.vatAmount);
    notes.push('الإجمالي مش مقروء، فاتحسب من قبل الضريبة + الضريبة.');
    return;
  }
  if (invoice.subtotal != null && invoice.total != null && invoice.vatAmount == null) {
    invoice.vatAmount = round(invoice.total - invoice.subtotal);
    notes.push('الضريبة مش مقروءة، فاتحسبت من الإجمالي ناقص قبل الضريبة.');
    return;
  }
  if (invoice.vatAmount != null && invoice.total != null && invoice.subtotal == null) {
    invoice.subtotal = round(invoice.total - invoice.vatAmount);
    notes.push('قبل الضريبة مش مقروء، فاتحسب من الإجمالي ناقص الضريبة.');
    return;
  }

  const money = tokens
    .filter((t) => isAmount(t.num))
    .map((t) => ({ value: toNumber(t.text), top: t.top }))
    .filter((m) => m.value != null && m.value > 0)
    // bottom of the page first: the totals block sits below the item rows
    .sort((a, b) => b.top - a.top);
  for (let i = 0; i < money.length; i += 1) {
    for (let j = 0; j < money.length; j += 1) {
      for (let k = 0; k < money.length; k += 1) {
        if (i === j || j === k || i === k) continue;
        if (Math.abs(money[i].value + money[j].value - money[k].value) <= 0.05) {
          invoice.subtotal = money[i].value;
          invoice.vatAmount = money[j].value;
          invoice.total = money[k].value;
          notes.push('الأرقام اتظبطت من ثلاث قيم بيطابق مجموعها (قبل الضريبة + الضريبة = الإجمالي).');
          return;
        }
      }
    }
  }
}

// ── main ─────────────────────────────────────────────────────────────────────
function parseTsvInvoice(tsv) {
  const { tokens, lines } = parseTsv(tsv);
  const hits = findLabels(lines);
  const notes = [];
  const raw = lines.map((line) => line.text).join('\n');
  const of = (field) => hits.filter((hit) => hit.field === field);

  const invoice = { number: '', date: '', currency: '', seller: {}, buyer: {}, subtotal: null, vatAmount: null, total: null, items: [] };

  // invoice number
  const numberPattern = /[A-Za-z]{2,4}[-\/]?\d{3,}(?:[-\/]\d+)?|\d{3,}[-\/]\d{2,}(?:[-\/]\d+)?/;
  let numberText = null;
  for (const hit of of('number')) {
    const token = pickValue(hit, lines, (t) => numberPattern.test(t.text) && t.num.replace(/\D/g, '').length >= 4);
    if (token) {
      numberText = (token.text.match(numberPattern) || [token.text])[0];
      break;
    }
  }
  if (!numberText) {
    for (const token of tokens) {
      const match = token.text.match(numberPattern);
      if (match && match[0].replace(/\D/g, '').length >= 4) {
        numberText = match[0];
        break;
      }
    }
  }
  if (numberText) invoice.number = fixRtlNumber(numberText.replace(/[^\w\u0600-\u06FF\/-]/g, ''));

  // date
  let dateToken = null;
  for (const hit of of('date')) {
    dateToken = pickValue(hit, lines, (t) => isDate(t.num));
    if (dateToken) break;
  }
  if (!dateToken) dateToken = tokens.find((t) => isDate(t.num)) || null;
  if (dateToken) invoice.date = normalizeDate(dateToken.text);

  // currency
  const currencyHit = of('currency')[0];
  const currencyToken = currencyHit ? pickValue(currencyHit, lines, (t) => /sar|ر\.?س|ريال|usd|aed/.test(t.norm)) : null;
  invoice.currency = currencyToken ? (/sar|ريال|ر/.test(currencyToken.norm) ? 'SAR' : currencyToken.text.toUpperCase()) : 'SAR';

  // VAT numbers: the first one down the page belongs to the seller
  const vatValues = [];
  for (const hit of of('vat')) {
    const token = pickValue(hit, lines, (t) => isVat(t.num));
    if (token && !vatValues.includes(token.text)) vatValues.push(token.text);
  }
  if (vatValues.length < 2) {
    for (const token of tokens) if (isVat(token.num) && !vatValues.includes(token.text)) vatValues.push(token.text);
  }
  invoice.seller.vat = vatValues[0] || '';
  invoice.buyer.vat = vatValues[1] || '';

  // names
  for (const hit of of('seller')) {
    const name = pickName(hit, lines);
    if (name) { invoice.seller.name = name; break; }
  }
  for (const hit of of('buyer')) {
    const name = pickName(hit, lines);
    if (name) { invoice.buyer.name = name; break; }
  }

  // money
  const strictMoney = (t) => isAmount(t.num);
  strictMoney.isMoney = true;
  const looseMoney = (t) => isLooseAmount(t.num);
  looseMoney.isMoney = true;
  const moneyFrom = (hit) => {
    if (!hit) return null;
    const token = pickValue(hit, lines, strictMoney, looseMoney);
    return token ? toNumber(token.text) : null;
  };
  // pick the most specific label that actually has a value next to it: a bare
  // "الضريبة" can be a fragment of the subtotal row when OCR merges two labels
  const bestHit = (field) => {
    const withValue = of(field).filter((hit) => pickValue(hit, lines, strictMoney, looseMoney));
    if (!withValue.length) return of(field)[0];
    withValue.sort((a, b) => normalize(b.label).length - normalize(a.label).length || a.top - b.top);
    return withValue[0];
  };
  invoice.subtotal = moneyFrom(bestHit('subtotal'));
  invoice.vatAmount = moneyFrom(bestHit('vatAmount'));
  invoice.total = moneyFrom(bestHit('total'));

  reconcile(invoice, tokens, notes);
  invoice.items = extractItems(lines, hits);
  if (!invoice.items.length) notes.push('مقدرتش أقرا البنود من الصورة دي.');

  const missing = [];
  if (!invoice.number) missing.push('رقم الفاتورة');
  if (!invoice.date) missing.push('التاريخ');
  if (!invoice.seller.name) missing.push('اسم البائع');
  if (!invoice.buyer.name) missing.push('اسم المشتري');
  if (!invoice.seller.vat) missing.push('الرقم الضريبي للبائع');
  if (!invoice.buyer.vat) missing.push('الرقم الضريبي للمشتري');
  if (invoice.subtotal == null) missing.push('الإجمالي قبل الضريبة');
  if (invoice.vatAmount == null) missing.push('الضريبة');
  if (invoice.total == null) missing.push('الإجمالي');
  if (missing.length) notes.push(`الخانات دي مقروتش من الصورة: ${missing.join('، ')}.`);

  return { invoice: normalizeInvoice(invoice), notes, raw };
}

window.InvoiceParse = { parseTsvInvoice, parseTsv, findLabels };
