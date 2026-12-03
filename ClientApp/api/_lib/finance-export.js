// @ts-check
/**
 * Excel and PDF files for the financial reports (and the ledger), drawn from the same report structure the screen
 * shows. PDF text uses DejaVu Sans (has ₹) and Noto Sans Gujarati for Gujarati letters (api/_lib/fonts).
 */
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import { fmtDate, fmtDateTime, now, parseDate } from './dates.js';

const FONTS = {
  regular: readFileSync(new URL('./fonts/DejaVuSans.ttf', import.meta.url)),
  bold: readFileSync(new URL('./fonts/DejaVuSans-Bold.ttf', import.meta.url)),
  gujarati: readFileSync(new URL('./fonts/NotoSansGujarati.woff', import.meta.url)),
};
const GUJARATI = /[઀-૿]+/g;

/**
 * @typedef {import('./finance-reports.js').Column} Column
 * @typedef {{ title: string, periodText: string, summary: { label: string, value: number | string, type?: string }[],
 *   sections: { title: string, columns: Column[], rows: Record<string, unknown>[], totals?: Record<string, unknown> }[], note?: string }} Report
 */

const money = (/** @type {number} */ v) => (v < 0 ? '-₹ ' : '₹ ') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateText = (/** @type {unknown} */ v) => {
  const d = typeof v === 'string' ? parseDate(v) : null;
  return d ? fmtDate(d) : String(v ?? '');
};
/** Cell value as text, formatted by column type. */
function cellText(/** @type {Column} */ c, /** @type {unknown} */ v) {
  if (v == null || v === '') return '';
  if (c.type === 'money' && typeof v === 'number') return money(v);
  if (c.type === 'date') return dateText(v);
  return String(v);
}
const fileStamp = () => {
  const s = now().toISOString();
  return `${s.slice(0, 10).replaceAll('-', '')}-${s.slice(11, 16).replace(':', '')}`;
};
export const fileName = (/** @type {string} */ base, /** @type {'xlsx' | 'pdf'} */ ext) => `${base}-${fileStamp()}.${ext}`;

// ---------------- Excel ----------------

export async function toExcel(/** @type {Report} */ r) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Report');
  ws.getCell(1, 1).value = 'Party Plot Booking - ' + r.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = 'Period: ' + r.periodText;
  ws.getCell(3, 1).value = 'Generated: ' + fmtDateTime(now());
  let row = 5;
  for (const s of r.summary) {
    ws.getCell(row, 1).value = s.label;
    ws.getCell(row, 1).font = { bold: true };
    ws.getCell(row, 2).value = s.value;
    if (s.type === 'money') ws.getCell(row, 2).numFmt = '#,##0.00';
    row++;
  }
  if (r.note) ws.getCell(row++, 1).value = r.note;

  for (const section of r.sections) {
    row++;
    ws.getCell(row, 1).value = section.title;
    ws.getCell(row, 1).font = { bold: true, size: 12 };
    row++;
    section.columns.forEach((c, i) => {
      const cell = ws.getCell(row, i + 1);
      cell.value = c.label;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9ECEF' } };
    });
    row++;
    const write = (/** @type {Record<string, unknown>} */ data, /** @type {boolean} */ bold) => {
      section.columns.forEach((c, i) => {
        const cell = ws.getCell(row, i + 1);
        const v = data[c.key];
        if (c.type === 'money' && typeof v === 'number') { cell.value = v; cell.numFmt = '#,##0.00'; }
        else if (c.type === 'number' && typeof v === 'number') cell.value = v;
        else if (c.type === 'date' && typeof v === 'string' && parseDate(v)) { cell.value = parseDate(v); cell.numFmt = 'dd-mmm-yyyy'; }
        else cell.value = v == null ? '' : String(v);
        if (bold) cell.font = { bold: true };
      });
      row++;
    };
    if (section.rows.length === 0) ws.getCell(row++, 1).value = 'No records found.';
    for (const data of section.rows) write(data, false);
    if (section.totals) write(section.totals, true);
  }
  ws.columns.forEach((col) => {
    let width = 10;
    col.eachCell?.({ includeEmpty: false }, (c) => { width = Math.max(width, String(c.value instanceof Date ? 'dd-mmm-yyyy' : c.value ?? '').length + 2); });
    col.width = Math.min(width, 50);
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------- PDF ----------------

/** Draws text that may mix Latin and Gujarati, cut with "…" to fit the width. Returns nothing. */
function drawText(/** @type {PDFKit.PDFDocument} */ doc, /** @type {string} */ text, /** @type {number} */ x, /** @type {number} */ y,
  /** @type {number} */ width, /** @type {{ bold?: boolean, align?: 'left' | 'right', size?: number }} */ o = {}) {
  const base = o.bold ? 'bold' : 'regular';
  doc.fontSize(o.size ?? 8);
  /** @type {{ t: string, font: string }[]} */
  const runs = [];
  let last = 0;
  for (const m of text.matchAll(GUJARATI)) {
    if (m.index > last) runs.push({ t: text.slice(last, m.index), font: base });
    runs.push({ t: m[0], font: 'gujarati' });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ t: text.slice(last), font: base });
  const widthOf = () => runs.reduce((s, r) => s + doc.font(r.font).widthOfString(r.t), 0);
  if (widthOf() > width) {
    while (runs.length && widthOf() + doc.font(base).widthOfString('…') > width) {
      const lastRun = runs[runs.length - 1];
      lastRun.t = [...lastRun.t].slice(0, -1).join('');
      if (!lastRun.t) runs.pop();
    }
    runs.push({ t: '…', font: base });
  }
  let cx = o.align === 'right' ? x + width - widthOf() : x;
  for (const r of runs) {
    doc.font(r.font).text(r.t, cx, y, { lineBreak: false });
    cx += doc.widthOfString(r.t);
  }
}

export function toPdf(/** @type {Report} */ r) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, info: { Title: r.title } });
  doc.registerFont('regular', FONTS.regular);
  doc.registerFont('bold', FONTS.bold);
  doc.registerFont('gujarati', FONTS.gujarati);
  const chunks = /** @type {Buffer[]} */ ([]);
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 20;
  let y = doc.page.margins.top;
  const newPage = () => { doc.addPage(); y = doc.page.margins.top; };
  const need = (/** @type {number} */ h) => { if (y + h > bottom()) newPage(); };

  drawText(doc, 'Party Plot Booking - ' + r.title, left, y, usable, { bold: true, size: 15 }); y += 22;
  drawText(doc, `Period: ${r.periodText}     Generated: ${fmtDateTime(now())}`, left, y, usable, { size: 9 }); y += 18;

  // Summary as label/value pairs, three per line
  const colW = usable / 3;
  r.summary.forEach((s, i) => {
    if (i % 3 === 0) { need(26); if (i) y += 26; }
    const x = left + (i % 3) * colW;
    drawText(doc, s.label, x, y, colW - 10, { size: 8 });
    drawText(doc, s.type === 'money' && typeof s.value === 'number' ? money(s.value) : String(s.value), x, y + 10, colW - 10, { bold: true, size: 10 });
  });
  y += 34;
  if (r.note) { drawText(doc, r.note, left, y, usable, { size: 8 }); y += 14; }

  for (const section of r.sections) {
    need(50);
    drawText(doc, section.title, left, y, usable, { bold: true, size: 11 }); y += 16;
    // Column widths: money/number/date narrow, text shares the rest
    const fixed = (/** @type {Column} */ c) => (c.type === 'money' ? 80 : c.type === 'number' ? 55 : c.type === 'date' ? 65 : 0);
    const textCols = section.columns.filter((c) => !fixed(c)).length || 1;
    const rest = Math.max(60, (usable - section.columns.reduce((s, c) => s + fixed(c), 0)) / textCols);
    const widths = section.columns.map((c) => fixed(c) || rest);
    const header = () => {
      doc.rect(left, y - 2, usable, 14).fill('#e9ecef').fillColor('#000');
      let x = left;
      section.columns.forEach((c, i) => {
        drawText(doc, c.label, x + 2, y, widths[i] - 4, { bold: true, align: fixed(c) && c.type !== 'date' ? 'right' : 'left' });
        x += widths[i];
      });
      y += 15;
    };
    header();
    const line = (/** @type {Record<string, unknown>} */ data, /** @type {boolean} */ bold) => {
      if (y + 12 > bottom()) { newPage(); header(); }
      let x = left;
      section.columns.forEach((c, i) => {
        drawText(doc, cellText(c, data[c.key]), x + 2, y, widths[i] - 4, { bold, align: fixed(c) && c.type !== 'date' ? 'right' : 'left' });
        x += widths[i];
      });
      y += 12;
    };
    if (section.rows.length === 0) { drawText(doc, 'No records found.', left + 2, y, usable); y += 12; }
    for (const data of section.rows) line(data, false);
    if (section.totals) { doc.moveTo(left, y - 1).lineTo(left + usable, y - 1).strokeColor('#999').stroke(); line(section.totals, true); }
    y += 12;
  }

  // Page numbers
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    drawText(doc, `Page ${i + 1} of ${range.count}`, left, doc.page.height - doc.page.margins.bottom - 8, usable, { size: 7, align: 'right' });
  }
  doc.end();
  return /** @type {Promise<Buffer>} */ (done);
}
