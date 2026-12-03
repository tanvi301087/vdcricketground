// @ts-check
/**
 * Printable PDF receipts with the company logo:
 *  - Booking Receipt: the booking, its amounts and every payment so far.
 *  - Payment receipts: "Advance Payment Receipt" (advance taken with the booking), "Pending Payment Receipt" (money
 *    collected later against the balance) and "Refund Voucher". Each shows the balance after that payment.
 * A voided payment's receipt is marked VOID.
 */
import { collections } from './db.js';
import { daysBetween, fmtDate, fmtDateTime, fmtTimeRange, now, timeOfDay } from './dates.js';
import { BRAND } from './brand.js';
import { notFound } from './http.js';
import { GROUND_TYPES, PAYMENT_MODES, paymentStatusOf, PAYMENT_STATUS, toPaise, toRupees } from './model.js';
import { createPdf, drawFooters, drawHeader, drawText, money } from './pdf.js';

const KIND_TITLE = { Advance: 'Advance Payment Receipt', Collection: 'Pending Payment Receipt', Refund: 'Refund Voucher' };

// ---------------- amount in words (Indian numbering) ----------------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function upTo99(/** @type {number} */ n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
function upTo999(/** @type {number} */ n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? ONES[h] + ' Hundred' : '', r ? upTo99(r) : ''].filter(Boolean).join(' ');
}
/** 125050.5 → "Rupees One Lakh Twenty Five Thousand Fifty and Fifty Paise Only" */
export function amountInWords(/** @type {number} */ rupees) {
  const paise = Math.round(Math.abs(rupees) * 100);
  let n = Math.floor(paise / 100);
  const p = paise % 100;
  if (n === 0 && p === 0) return 'Rupees Zero Only';
  const parts = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(upTo999(crore) + ' Crore');
  if (lakh) parts.push(upTo99(lakh) + ' Lakh');
  if (thousand) parts.push(upTo99(thousand) + ' Thousand');
  if (n) parts.push(upTo999(n));
  const words = parts.join(' ');
  return `Rupees ${words || 'Zero'}${p ? ` and ${upTo99(p)} Paise` : ''} Only`;
}

// ---------------- shared drawing ----------------

/** Two-column "label: value" block. Returns the new y. */
function infoBlock(/** @type {PDFKit.PDFDocument} */ doc, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width,
  /** @type {string} */ title, /** @type {[string, string][]} */ rows) {
  drawText(doc, title.toUpperCase(), x, y, width, { bold: true, size: 8, color: BRAND.colors.navy });
  y += 13;
  for (const [label, value] of rows) {
    drawText(doc, label, x, y, 95, { size: 8.5, color: '#555' });
    drawText(doc, value || '-', x + 98, y, width - 98, { size: 8.5 });
    y += 13;
  }
  return y;
}

function signatures(/** @type {PDFKit.PDFDocument} */ doc, /** @type {number} */ y, /** @type {string} */ leftLabel) {
  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  y += 36;
  doc.moveTo(left, y).lineTo(left + 170, y).moveTo(left + usable - 170, y).lineTo(left + usable, y).lineWidth(0.7).strokeColor('#666').stroke();
  drawText(doc, leftLabel, left, y + 4, 170, { size: 8, align: 'center', color: '#444' });
  drawText(doc, 'For ' + BRAND.name, left + usable - 170, y + 4, 170, { size: 8, align: 'center', color: '#444' });
  return y + 20;
}

function watermark(/** @type {PDFKit.PDFDocument} */ doc, /** @type {string} */ text) {
  const cx = doc.page.width / 2;
  const cy = doc.page.height / 2;
  // Size the word to about 70% of the page width so it never wraps
  doc.font('bold').fontSize(100);
  const size = Math.min(110, 100 * (doc.page.width * 0.7) / doc.widthOfString(text));
  doc.fontSize(size);
  const w = doc.widthOfString(text);
  doc.save();
  doc.rotate(-30, { origin: [cx, cy] });
  doc.fillColor('#dc3545').fillOpacity(0.12).text(text, cx - w / 2, cy - size / 2, { lineBreak: false });
  doc.restore();
  doc.fillOpacity(1).fillColor('#000');
}

function eventWhen(/** @type {import('./model.js').BookingDoc} */ b) {
  const days = daysBetween(b.startDateTime, b.endDateTime) + 1;
  const times = fmtTimeRange(timeOfDay(b.startDateTime), timeOfDay(b.endDateTime));
  return days > 1 && timeOfDay(b.endDateTime) > 0
    ? `${fmtDate(b.startDateTime)} – ${fmtDate(b.endDateTime)} (${days} days), ${times}`
    : `${fmtDate(b.startDateTime)}, ${times}`;
}

async function load(/** @type {number} */ bookingId) {
  const { bookings, customers, payments } = await collections();
  const booking = await bookings.findOne({ _id: bookingId });
  if (!booking) throw notFound();
  const customer = await customers.findOne({ _id: booking.customerId });
  const list = await payments.find({ bookingId }).sort({ paymentDate: 1, _id: 1 }).toArray();
  return { booking, customer, list };
}

// ---------------- Booking receipt ----------------

export async function bookingReceipt(/** @type {number} */ id) {
  const { booking: b, customer: c, list } = await load(id);
  const { doc, done } = createPdf({ title: `Booking Receipt ${b.bookingNumber}` });
  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  let y = drawHeader(doc, { title: 'Booking Receipt', subtitle: `${b.bookingNumber}   ·   ${fmtDate(now())}` });

  const half = (usable - 20) / 2;
  const y1 = infoBlock(doc, left, y, half, 'Customer', [
    ['Name', c?.customerName ?? ''], ['Mobile', c?.mobileNumber ?? ''], ['Email', c?.email ?? ''],
    ['Address', [c?.address, c?.city].filter(Boolean).join(', ')],
  ]);
  const y2 = infoBlock(doc, left + half + 20, y, half, 'Booking', [
    ['Booking No.', b.bookingNumber], ['Event', b.eventName], ['Date & Time', eventWhen(b)],
    ['Ground', GROUND_TYPES[b.groundType ?? 'FullGround'] ?? ''], ['Status', b.status], ['Booked on', fmtDate(b.createdDate)],
  ]);
  y = Math.max(y1, y2) + 8;

  // Amount boxes
  const total = toPaise(b.totalAmount);
  const received = toPaise(b.advanceAmount);
  const pending = toPaise(b.remainingAmount);
  const boxes = /** @type {[string, number, string][]} */ ([['Total Amount', total, '#000'], ['Received', received, '#198754'], ['Balance Due', pending, '#dc3545']]);
  const bw = (usable - 20) / 3;
  boxes.forEach(([label, v, color], i) => {
    const x = left + i * (bw + 10);
    doc.roundedRect(x, y, bw, 40, 4).fillAndStroke('#f6f7fb', '#e3e6ee');
    drawText(doc, label, x, y + 7, bw, { size: 8, align: 'center', color: '#555' });
    drawText(doc, money(toRupees(v)), x, y + 20, bw, { bold: true, size: 12, align: 'center', color });
  });
  y += 50;
  const statusText = /** @type {Record<string, string>} */ (PAYMENT_STATUS)[b.paymentStatus ?? paymentStatusOf(total, received)] ?? '';
  drawText(doc, `Payment status: ${statusText}${b.status === 'Cancelled' ? '   ·   This booking is cancelled.' : ''}`, left, y, usable, { size: 8.5 });
  y += 18;

  // Payments table
  drawText(doc, 'PAYMENTS', left, y, usable, { bold: true, size: 8, color: BRAND.colors.navy }); y += 13;
  const cols = /** @type {[string, number, 'left' | 'right'][]} */ ([['Receipt No.', 82, 'left'], ['Date', 66, 'left'], ['Type', 58, 'left'],
    ['Mode', 62, 'left'], ['Reference', 80, 'left'], ['Received By', usable - 82 - 66 - 58 - 62 - 80 - 80, 'left'], ['Amount', 80, 'right']]);
  doc.rect(left, y - 2, usable, 14).fill('#e9ecef');
  let x = left;
  for (const [label, w, align] of cols) { drawText(doc, label, x + 3, y + 1, w - 6, { bold: true, size: 8, align }); x += w; }
  y += 15;
  const active = list.filter((p) => !p.isVoided);
  if (active.length === 0) { drawText(doc, 'No payments recorded yet.', left + 3, y, usable, { size: 8.5, color: '#666' }); y += 13; }
  for (const p of active) {
    if (y > doc.page.height - 160) { doc.addPage(); y = doc.page.margins.top; }
    const amount = toRupees(toPaise(p.amount)) * (p.kind === 'Refund' ? -1 : 1);
    const cells = [p.receiptNumber, fmtDate(p.paymentDate), p.kind === 'Collection' ? 'Payment' : p.kind,
      PAYMENT_MODES[p.paymentMode] ?? p.paymentMode, p.referenceNumber ?? '', p.receivedBy, money(amount)];
    x = left;
    cols.forEach(([, w, align], i) => { drawText(doc, cells[i], x + 3, y, w - 6, { size: 8.5, align }); x += w; });
    y += 13;
    doc.moveTo(left, y - 2).lineTo(left + usable, y - 2).lineWidth(0.3).strokeColor('#ddd').stroke();
  }
  y += 4;
  drawText(doc, `Total received: ${money(toRupees(received))}  (${amountInWords(toRupees(received))})`, left, y, usable, { bold: true, size: 8.5 });
  y += 16;
  if (b.notes) { drawText(doc, 'Notes: ' + b.notes.replace(/\s+/g, ' '), left, y, usable, { size: 8, color: '#444' }); y += 14; }
  if (b.status === 'Cancelled') watermark(doc, 'CANCELLED');

  signatures(doc, Math.max(y, doc.page.height - 190), 'Customer Signature');
  drawFooters(doc);
  doc.end();
  return { content: await done, fileName: `booking-receipt-${b.bookingNumber}.pdf` };
}

// ---------------- Payment receipt (advance / pending payment / refund) ----------------

export async function paymentReceipt(/** @type {number} */ paymentId) {
  const { payments } = await collections();
  const p = await payments.findOne({ _id: paymentId });
  if (!p) throw notFound();
  const { booking: b, customer: c, list } = await load(p.bookingId);

  // Balance right after this payment: every active payment up to and including this one.
  const signed = (/** @type {import('./model.js').PaymentDoc} */ x) => (x.kind === 'Refund' ? -1 : 1) * toPaise(x.amount);
  const index = list.findIndex((x) => x._id === p._id);
  const receivedAfter = list.slice(0, index + 1).filter((x) => !x.isVoided || x._id === p._id).reduce((s, x) => s + signed(x), 0);
  const total = toPaise(b.totalAmount);
  const amount = toRupees(toPaise(p.amount));
  const title = KIND_TITLE[p.kind];
  const refund = p.kind === 'Refund';

  const { doc, done } = createPdf({ title: `${title} ${p.receiptNumber}`, size: 'A5', layout: 'landscape', margin: 28 });
  const left = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  let y = drawHeader(doc, { title, subtitle: `${p.receiptNumber}   ·   ${fmtDate(p.paymentDate)}` });

  const lead = refund ? 'Paid to' : 'Received with thanks from';
  drawText(doc, `${lead}  ${c?.customerName ?? ''}${c?.mobileNumber ? `  (${c.mobileNumber})` : ''}`, left, y, usable, { size: 10 });
  y += 16;
  drawText(doc, `the sum of  ${amountInWords(amount)}`, left, y, usable, { size: 9, color: '#333' });
  y += 14;
  drawText(doc, `${refund ? 'as a refund for' : 'towards'} booking ${b.bookingNumber}: ${b.eventName}, ${eventWhen(b)}, ${GROUND_TYPES[b.groundType ?? 'FullGround']}.`,
    left, y, usable, { size: 9, color: '#333' });
  y += 20;

  // Amount box + details
  const boxW = 170;
  doc.roundedRect(left, y, boxW, 52, 5).fillAndStroke(refund ? '#fdecec' : '#e9f7ef', refund ? '#f5c2c7' : '#badbcc');
  drawText(doc, refund ? 'Refund Amount' : 'Amount Received', left, y + 8, boxW, { size: 8, align: 'center', color: '#444' });
  drawText(doc, money(amount), left, y + 24, boxW, { bold: true, size: 16, align: 'center', color: refund ? '#dc3545' : '#198754' });
  const dx = left + boxW + 20;
  const dw = usable - boxW - 20;
  const half = dw / 2;
  infoBlock(doc, dx, y - 2, half - 8, 'Payment', [
    ['Mode', PAYMENT_MODES[p.paymentMode] ?? p.paymentMode], ['Reference', p.referenceNumber ?? ''],
    [refund ? 'Paid out by' : 'Received by', p.receivedBy], ['Date', fmtDate(p.paymentDate)],
  ]);
  infoBlock(doc, dx + half, y - 2, half, 'Booking account', [
    ['Booking total', money(toRupees(total))], ['Received to date', money(toRupees(receivedAfter))],
    ['Balance due', money(toRupees(Math.max(0, total - receivedAfter)))],
  ]);
  y += 64;
  if (p.notes) { drawText(doc, 'Notes: ' + p.notes, left, y, usable, { size: 8, color: '#444' }); y += 12; }
  if (p.isVoided) {
    drawText(doc, `VOIDED on ${p.voidedAt ? fmtDateTime(p.voidedAt) : ''} by ${p.voidedBy ?? ''}: ${p.voidedReason ?? ''}`, left, y, usable, { bold: true, size: 8.5, color: '#dc3545' });
    watermark(doc, 'VOID');
  }

  signatures(doc, Math.max(y, doc.page.height - 112), refund ? 'Received by Customer' : 'Customer Signature');
  drawFooters(doc);
  doc.end();
  return { content: await done, fileName: `${p.kind === 'Advance' ? 'advance' : refund ? 'refund' : 'payment'}-receipt-${p.receiptNumber}.pdf` };
}
