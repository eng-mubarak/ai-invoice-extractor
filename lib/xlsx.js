
/**
 * A very small .xlsx writer, so the project has zero dependencies.
 * One sheet, right-to-left, with the invoice header, the line items and the
 * totals — a real Excel file that opens in Excel, LibreOffice and Google Sheets.
 */

const enc = (text) => new TextEncoder().encode(text);

// ── zip (deflate, no library) ────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const nameBuf = enc(file.name);
    const data = file.data;
    const crc = crc32(data);
    const head = new Uint8Array(30 + nameBuf.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(6, 0x0800, true);
    hv.setUint16(8, 0, true);
    hv.setUint32(14, crc, true);
    hv.setUint32(18, data.length, true);
    hv.setUint32(22, data.length, true);
    hv.setUint16(26, nameBuf.length, true);
    head.set(nameBuf, 30);

    const dir = new Uint8Array(46 + nameBuf.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0x0800, true);
    dv.setUint16(10, 0, true);
    dv.setUint32(16, crc, true);
    dv.setUint32(20, data.length, true);
    dv.setUint32(24, data.length, true);
    dv.setUint16(28, nameBuf.length, true);
    dv.setUint32(42, offset, true);
    dir.set(nameBuf, 46);

    local.push(head, data);
    central.push(dir);
    offset += head.length + data.length;
  }
  const centralLength = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralLength, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralLength + 22);
  let at = 0;
  for (const chunk of [...local, ...central, end]) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// ── sheet ────────────────────────────────────────────────────────────────────
function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(n) {
  let name = '';
  let i = n;
  while (i > 0) {
    const m = (i - 1) % 26;
    name = String.fromCharCode(65 + m) + name;
    i = Math.floor((i - 1) / 26);
  }
  return name;
}

const S = (value, style = 0) => ({ t: 's', v: value == null ? '' : String(value), s: style });
const N = (value, style = 0) => (value == null || value === '' ? null : { t: 'n', v: Number(value), s: style });

// style ids from styles.xml below
const TITLE = 7;
const BOLD = 1;
const HEAD = 2;
const MONEY = 3;
const MONEY_BOLD = 4;
const BOXED = 5;
const BOXED_MONEY = 6;

function rowsFor(invoice) {
  const rows = [];
  const push = (...cells) => rows.push(cells);

  push(S('فاتورة ضريبية', TITLE));
  push();
  push(S('رقم الفاتورة', BOLD), S(invoice.number));
  push(S('التاريخ', BOLD), S(invoice.date));
  push(S('العملة', BOLD), S(invoice.currency));
  push(S('البائع', BOLD), S(invoice.seller && invoice.seller.name));
  push(S('الرقم الضريبي للبائع', BOLD), S(invoice.seller && invoice.seller.vat));
  push(S('المشتري', BOLD), S(invoice.buyer && invoice.buyer.name));
  push(S('الرقم الضريبي للمشتري', BOLD), S(invoice.buyer && invoice.buyer.vat));
  push();
  push(S('الوصف', HEAD), S('الكمية', HEAD), S('سعر الوحدة', HEAD), S('الإجمالي', HEAD));
  for (const item of invoice.items || []) {
    push(S(item.description, BOXED), N(item.qty, BOXED), N(item.unitPrice, BOXED_MONEY), N(item.lineTotal, BOXED_MONEY));
  }
  push();
  push(S('الإجمالي قبل الضريبة', BOLD), null, null, N(invoice.subtotal, MONEY));
  push(S('ضريبة القيمة المضافة', BOLD), null, null, N(invoice.vatAmount, MONEY));
  push(S('الإجمالي المستحق', BOLD), null, null, N(invoice.total, MONEY_BOLD));
  return rows;
}

function sheetXml(rows) {
  const body = rows
    .map((cells, rowIndex) => {
      const r = rowIndex + 1;
      const parts = cells
        .map((cell, colIndex) => {
          if (!cell) return '';
          const ref = colName(colIndex + 1) + r;
          if (cell.t === 'n') {
            if (cell.v == null || Number.isNaN(cell.v)) return '';
            return `<c r="${ref}" s="${cell.s}"><v>${cell.v}</v></c>`;
          }
          return `<c r="${ref}" s="${cell.s}" t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r}">${parts}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols><col min="1" max="1" width="52" customWidth="1"/><col min="2" max="2" width="34" customWidth="1"/><col min="3" max="3" width="20" customWidth="1"/><col min="4" max="4" width="18" customWidth="1"/></cols><sheetData>${body}</sheetData></worksheet>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

const WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="الفاتورة" sheetId="1" r:id="rId1"/></sheets></workbook>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDF2F1"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function buildXlsx(invoice) {
  return zip([
    { name: '[Content_Types].xml', data: enc(CONTENT_TYPES) },
    { name: '_rels/.rels', data: enc(ROOT_RELS) },
    { name: 'xl/workbook.xml', data: enc(WORKBOOK) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc(WORKBOOK_RELS) },
    { name: 'xl/styles.xml', data: enc(STYLES) },
    { name: 'xl/worksheets/sheet1.xml', data: enc(sheetXml(rowsFor(invoice))) },
  ]);
}

window.InvoiceXlsx = { buildXlsx };
