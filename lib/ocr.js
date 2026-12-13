'use strict';

/**
 * OCR in the browser with tesseract.js. Nothing leaves the page.
 *
 * Three passes, same as the Node version:
 *   1. ara+eng, page segmentation 4
 *   2. ara+eng, page segmentation 6
 *   3. eng only — the Arabic model reads INV-2026-0173 as "1117-2026-0173"
 *
 * The two Arabic passes share one worker (the model is loaded once); the English
 * pass gets its own worker afterwards, so only one model set is in memory at a time.
 */
window.InvoiceOcr = (() => {
  const PATHS = {
    workerPath: 'vendor/tesseract/worker.min.js',
    corePath: 'vendor/tesseract',
    langPath: 'vendor/tessdata',
  };

  async function makeWorker(langs, onProgress) {
    return Tesseract.createWorker(langs, 1, {
      ...PATHS,
      gzip: false,
      logger: (message) => {
        if (onProgress && message && message.status) onProgress(message);
      },
    });
  }

  async function recognize(worker, image, psm) {
    await worker.setParameters({ tessedit_pageseg_mode: String(psm) });
    const { data } = await worker.recognize(image, {}, { tsv: true, text: true });
    return data.tsv || '';
  }

  const filled = (value) => value != null && value !== '';

  function score(invoice) {
    let value = 0;
    if (filled(invoice.number)) value += 1;
    if (filled(invoice.date)) value += 1;
    if (filled(invoice.seller.name)) value += 1;
    if (filled(invoice.buyer.name)) value += 1;
    if (filled(invoice.seller.vat)) value += 1;
    if (filled(invoice.buyer.vat)) value += 1;
    value += [invoice.subtotal, invoice.vatAmount, invoice.total].filter((v) => v != null).length;
    if (invoice.check && invoice.check.sumsMatch) value += 3;
    if (invoice.items && invoice.items.length) value += 1;
    return value;
  }

  function mergeResults(results) {
    const sorted = [...results].sort((a, b) => score(b.invoice) - score(a.invoice));
    const base = sorted[0];
    const other = sorted[1];
    if (!other) return base;

    const invoice = JSON.parse(JSON.stringify(base.invoice));
    for (const [get, set] of [
      [(inv) => inv.number, (inv, v) => { inv.number = v; }],
      [(inv) => inv.date, (inv, v) => { inv.date = v; }],
      [(inv) => inv.seller.name, (inv, v) => { inv.seller.name = v; }],
      [(inv) => inv.buyer.name, (inv, v) => { inv.buyer.name = v; }],
      [(inv) => inv.seller.vat, (inv, v) => { inv.seller.vat = v; }],
      [(inv) => inv.buyer.vat, (inv, v) => { inv.buyer.vat = v; }],
    ]) {
      const missing = get(invoice);
      const replacement = get(other.invoice);
      if ((missing == null || missing === '') && filled(replacement)) set(invoice, replacement);
    }

    if (!(invoice.check && invoice.check.sumsMatch) && other.invoice.check && other.invoice.check.sumsMatch) {
      invoice.subtotal = other.invoice.subtotal;
      invoice.vatAmount = other.invoice.vatAmount;
      invoice.total = other.invoice.total;
    } else {
      if (invoice.subtotal == null) invoice.subtotal = other.invoice.subtotal;
      if (invoice.vatAmount == null) invoice.vatAmount = other.invoice.vatAmount;
      if (invoice.total == null) invoice.total = other.invoice.total;
    }

    if ((invoice.items || []).length < (other.invoice.items || []).length) invoice.items = other.invoice.items;

    const sum = (invoice.subtotal || 0) + (invoice.vatAmount || 0);
    const difference = invoice.total == null ? null : Math.round((sum - invoice.total) * 100) / 100;
    invoice.check = { sumsMatch: difference != null && Math.abs(difference) <= 0.02, difference };

    const notes = [...new Set([...base.notes, ...other.notes])].filter((note) => {
      if (/الخانات دي مقروتش/.test(note)) return false;
      if (/مقدرتش أقرا البنود/.test(note) && (invoice.items || []).length) return false;
      return true;
    });
    return { invoice, notes, raw: base.raw };
  }

  function applyLatinPass(merged, latin) {
    if (!latin) return;
    const invoice = merged.invoice;
    const latinNumber = latin.invoice.number || '';
    if (/^[A-Za-z]{2,4}/.test(latinNumber) && !/^[A-Za-z]{2,4}/.test(invoice.number || '')) {
      invoice.number = latinNumber;
    }
    if (!invoice.date && latin.invoice.date) invoice.date = latin.invoice.date;
    if (!invoice.seller.vat && latin.invoice.seller.vat) invoice.seller.vat = latin.invoice.seller.vat;
    if (!invoice.buyer.vat && latin.invoice.buyer.vat) invoice.buyer.vat = latin.invoice.buyer.vat;
  }

  async function extract(image, onProgress) {
    const arabic = [];
    const worker = await makeWorker(['ara', 'eng'], onProgress);
    try {
      for (const psm of [4, 6]) {
        const tsv = await recognize(worker, image, psm);
        if (tsv.trim()) arabic.push(InvoiceParse.parseTsvInvoice(tsv));
      }
    } finally {
      await worker.terminate();
    }
    if (!arabic.length) throw new Error('OCR مارجّعش نص. جرّب صورة أوضح.');

    // the English model is only worth its download when an identifier is missing
    const merged = mergeResults(arabic);
    const needLatin = !merged.invoice.number
      || !/^[A-Za-z]{2,4}/.test(merged.invoice.number)
      || !merged.invoice.date
      || !merged.invoice.seller.vat
      || !merged.invoice.buyer.vat;
    let latin = null;
    try {
      if (!needLatin) throw new Error('skip');
      const engWorker = await makeWorker(['eng'], onProgress);
      try {
        const tsv = await recognize(engWorker, image, 6);
        if (tsv.trim()) latin = InvoiceParse.parseTsvInvoice(tsv);
      } finally {
        await engWorker.terminate();
      }
    } catch (error) {
      latin = null;
    }

    applyLatinPass(merged, latin);

    const invoice = merged.invoice;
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
    if (missing.length) merged.notes.push(`الخانات دي مقروتش من الصورة: ${missing.join('، ')}.`);

    return { mode: 'ocr', engine: 'tesseract.js ara+eng', invoice, notes: merged.notes, raw: merged.raw };
  }

  return { extract };
})();
