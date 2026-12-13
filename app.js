'use strict';

const $ = (id) => document.getElementById(id);
const fileInput = $('file');
const dropZone = $('drop');
const statusEl = $('status');
const resultEl = $('result');
const modeEl = $('mode');
const previewEl = $('preview');
const fieldsEl = $('fields');
const itemsEl = $('items');
const checkEl = $('check');
const notesEl = $('notes');
const downloadBtn = $('download');
const uploadCard = $('uploadCard');
const rawBox = $('rawBox');
const rawText = $('rawText');

const MAX_WIDTH = 1600;
let current = null;

const money = (value) =>
  value == null ? '—' : new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

function setStatus(text, kind = 'busy') {
  if (!text) {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.className = 'status';
    return;
  }
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
}

/** Photos from a phone are 4000px wide; OCR on that is slow and no more accurate. */
function toCanvas(source, width, height) {
  const scale = Math.min(1, MAX_WIDTH / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function canvasFromFile(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = toCanvas(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return canvas;
}

function field(label, value) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value && String(value).trim() ? String(value) : '—';
  wrap.append(dt, dd);
  return wrap;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function render(data, previewUrl) {
  current = data.invoice;

  modeEl.textContent = 'قراءة على الجهاز — Tesseract OCR';
  modeEl.className = 'mode ocr';

  if (previewUrl) {
    previewEl.src = previewUrl;
    previewEl.hidden = false;
  }

  const inv = data.invoice;
  fieldsEl.replaceChildren(
    field('رقم الفاتورة', inv.number),
    field('التاريخ', inv.date),
    field('البائع', inv.seller.name),
    field('الرقم الضريبي للبائع', inv.seller.vat),
    field('المشتري', inv.buyer.name),
    field('الرقم الضريبي للمشتري', inv.buyer.vat),
    field('الإجمالي قبل الضريبة', money(inv.subtotal) + ' ' + inv.currency),
    field('ضريبة القيمة المضافة', money(inv.vatAmount) + ' ' + inv.currency),
    field('الإجمالي المستحق', money(inv.total) + ' ' + inv.currency)
  );

  if (inv.items && inv.items.length) {
    const head = document.createElement('thead');
    head.innerHTML = '<tr><th>الوصف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr>';
    const body = document.createElement('tbody');
    for (const item of inv.items) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${escapeHtml(item.description || '')}</td><td>${item.qty ?? '—'}</td><td>${money(item.unitPrice)}</td><td>${money(item.lineTotal)}</td>`;
      body.append(tr);
    }
    itemsEl.replaceChildren(head, body);
    itemsEl.hidden = false;
  } else {
    itemsEl.hidden = true;
  }

  if (inv.check && inv.check.sumsMatch) {
    checkEl.textContent = '✓ الإجمالي مطابق: قبل الضريبة + الضريبة = الإجمالي';
    checkEl.className = 'check ok';
  } else if (inv.check && inv.check.difference != null) {
    checkEl.textContent = `⚠ فرق في الحساب: ${money(inv.check.difference)} — راجع الأرقام قبل ما تستخدمها`;
    checkEl.className = 'check bad';
  } else {
    checkEl.textContent = '';
    checkEl.className = 'check';
  }

  notesEl.replaceChildren(
    ...(data.notes || []).map((note) => {
      const li = document.createElement('li');
      li.textContent = note;
      return li;
    })
  );
  notesEl.hidden = !(data.notes && data.notes.length);

  rawText.textContent = data.raw || '';
  rawBox.hidden = !data.raw;

  resultEl.hidden = false;
  uploadCard.classList.add('compact');
  setStatus('');
}

async function runOn(canvas, previewUrl) {
  const started = Date.now();
  const result = await InvoiceOcr.extract(canvas, (message) => {
    if (message.status && message.status.includes('recognizing')) {
      setStatus(`بقرا الصورة... ${Math.round((message.progress || 0) * 100)}%`);
    } else if (message.status && message.status.includes('loading language')) {
      setStatus('بحمّل موديل اللغة... أول مرة بس، بعدها بيبقى محفوظ.');
    }
  });
  result.seconds = Math.round((Date.now() - started) / 100) / 10;
  render(result, previewUrl);
  return result;
}

async function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('الملف لازم يكون صورة (JPG أو PNG).', 'error');
    return;
  }
  resultEl.hidden = true;
  uploadCard.classList.remove('compact');
  setStatus('بجهّز الصورة...');

  try {
    const canvas = await canvasFromFile(file);
    const previewUrl = canvas.toDataURL('image/jpeg', 0.7);
    setStatus('بحمّل موديل اللغة... أول مرة بس، بعدها بيبقى محفوظ.');
    await runOn(canvas, previewUrl);
  } catch (error) {
    console.error(error);
    setStatus(error.message || 'حصل خطأ.', 'error');
  }
}

fileInput.addEventListener('change', () => handleFile(fileInput.files && fileInput.files[0]));

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropZone.classList.add('over');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('over'));
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropZone.classList.remove('over');
  handleFile(event.dataTransfer.files && event.dataTransfer.files[0]);
});

downloadBtn.addEventListener('click', () => {
  if (!current) return;
  const bytes = InvoiceXlsx.buildXlsx(current);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `invoice-${current.number || 'x'}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  const label = downloadBtn.textContent;
  downloadBtn.textContent = 'تم التنزيل ✓';
  setTimeout(() => { downloadBtn.textContent = label; }, 3200);
});

// used by scripts/accuracy.mjs (headless browser) — no effect on the page
window.extractFromUrl = async (url) => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error(`failed to load ${url}`));
    image.src = url;
  });
  const canvas = toCanvas(image, image.naturalWidth, image.naturalHeight);
  const result = await InvoiceOcr.extract(canvas);
  return { invoice: result.invoice, notes: result.notes };
};
