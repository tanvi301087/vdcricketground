// @ts-check
/**
 * Shared PDF building blocks: fonts (DejaVu Sans has ₹; Noto Sans Gujarati for Gujarati letters), mixed-script text,
 * the branded header (logo + company name + contact details) and page footers. Used by reports, the ledger and receipts.
 */
import PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import { BRAND, LOGO, LOGO_ASPECT, contactLines } from './brand.js';
import { fmtDateTime, now } from './dates.js';

const FONTS = {
  regular: readFileSync(new URL('./fonts/DejaVuSans.ttf', import.meta.url)),
  bold: readFileSync(new URL('./fonts/DejaVuSans-Bold.ttf', import.meta.url)),
  gujarati: readFileSync(new URL('./fonts/NotoSansGujarati.woff', import.meta.url)),
};
const GUJARATI = /[઀-૿]+/g;

export const money = (/** @type {number} */ v) => (v < 0 ? '-₹ ' : '₹ ') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * New document with the fonts registered. `done` resolves to the finished file once `doc.end()` is called.
 * @param {{ title: string, layout?: 'portrait' | 'landscape', size?: string | number[], margin?: number }} o
 */
export function createPdf(o) {
  const doc = new PDFDocument({ size: o.size ?? 'A4', layout: o.layout ?? 'portrait', margin: o.margin ?? 36, bufferPages: true,
    info: { Title: o.title, Author: BRAND.name } });
  doc.registerFont('regular', FONTS.regular);
  doc.registerFont('bold', FONTS.bold);
  doc.registerFont('gujarati', FONTS.gujarati);
  const chunks = /** @type {Buffer[]} */ ([]);
  doc.on('data', (c) => chunks.push(c));
  const done = /** @type {Promise<Buffer>} */ (new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks)))));
  return { doc, done };
}

/** Draws text that may mix Latin and Gujarati, cut with "…" to fit the width. */
export function drawText(/** @type {PDFKit.PDFDocument} */ doc, /** @type {string} */ text, /** @type {number} */ x, /** @type {number} */ y,
  /** @type {number} */ width, /** @type {{ bold?: boolean, align?: 'left' | 'right' | 'center', size?: number, color?: string }} */ o = {}) {
  const base = o.bold ? 'bold' : 'regular';
  doc.fontSize(o.size ?? 8).fillColor(o.color ?? '#000');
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
  let cx = o.align === 'right' ? x + width - widthOf() : o.align === 'center' ? x + (width - widthOf()) / 2 : x;
  for (const r of runs) {
    doc.font(r.font).text(r.t, cx, y, { lineBreak: false });
    cx += doc.widthOfString(r.t);
  }
  doc.fillColor('#000');
}

/**
 * Branded header: the logo on the left (on its own dark background, never stretched), company name and contact
 * details beside it, then the document title on the right. Returns the y position below the header.
 * @param {PDFKit.PDFDocument} doc
 * @param {{ title: string, subtitle?: string }} o
 */
export function drawHeader(doc, o) {
  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  const top = doc.page.margins.top;
  const logoH = 62;
  const logoW = logoH * LOGO_ASPECT;
  doc.image(LOGO, left, top, { width: logoW, height: logoH });

  const textX = left + logoW + 14;
  const titleW = Math.min(190, usable * 0.34);
  const infoW = usable - logoW - 14 - titleW - 10;
  let y = top + 4;
  // Company name: largest size (13 → 9pt) that fits beside the logo
  let nameSize = 13;
  while (nameSize > 9 && doc.font('bold').fontSize(nameSize).widthOfString(BRAND.name) > infoW) nameSize -= 0.5;
  drawText(doc, BRAND.name, textX, y, infoW, { bold: true, size: nameSize, color: BRAND.colors.navy }); y += nameSize + 5;
  if (BRAND.tagline) { drawText(doc, BRAND.tagline, textX, y, infoW, { size: 8, color: '#555' }); y += 12; }
  for (const line of contactLines()) { drawText(doc, line, textX, y, infoW, { size: 8, color: '#333' }); y += 11; }

  const tx = left + usable - titleW;
  let titleSize = 14;
  while (titleSize > 9 && doc.font('bold').fontSize(titleSize).widthOfString(o.title) > titleW) titleSize -= 0.5;
  drawText(doc, o.title, tx, top + 6, titleW, { bold: true, size: titleSize, align: 'right', color: BRAND.colors.navy });
  if (o.subtitle) drawText(doc, o.subtitle, tx, top + 26, titleW, { size: 8.5, align: 'right', color: '#333' });

  const lineY = Math.max(top + logoH, y) + 8;
  doc.rect(left, lineY, usable, 2.5).fill(BRAND.colors.gold);
  doc.fillColor('#000');
  return lineY + 14;
}

/** Footer on every page: company name, generated time and "Page x of y". Call just before doc.end(). */
export function drawFooters(/** @type {PDFKit.PDFDocument} */ doc) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    const left = doc.page.margins.left;
    const usable = doc.page.width - left - doc.page.margins.right;
    const y = doc.page.height - doc.page.margins.bottom - 8;
    doc.moveTo(left, y - 4).lineTo(left + usable, y - 4).lineWidth(0.5).strokeColor('#bbb').stroke();
    drawText(doc, `${BRAND.name}  ·  Generated ${fmtDateTime(now())}`, left, y, usable * 0.7, { size: 7, color: '#666' });
    drawText(doc, `Page ${i + 1} of ${range.count}`, left, y, usable, { size: 7, align: 'right', color: '#666' });
  }
}
