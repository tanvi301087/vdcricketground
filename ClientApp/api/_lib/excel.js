// @ts-check
/** Branded top of every Excel export: the logo, company name and contact details, then the report's own lines. */
import { BRAND, LOGO, LOGO_ASPECT, LOGO_EXT, contactLines } from './brand.js';

/**
 * Writes the header and returns the first free row (1-based) for the report body.
 * @param {import('exceljs').Workbook} wb
 * @param {import('exceljs').Worksheet} ws
 * @param {string} title
 * @param {string[]} lines e.g. ["Period: …", "Generated: …"]
 */
export function excelHeader(wb, ws, title, lines) {
  const logoH = 84;
  const imageId = wb.addImage({ buffer: /** @type {any} */ (LOGO), extension: LOGO_EXT });
  // Rows 1-4 hold the logo (4 × 21pt ≈ 112px tall); its size is set in pixels, so column widths can't distort it.
  for (let r = 1; r <= 4; r++) ws.getRow(r).height = 21;
  ws.addImage(imageId, { tl: { col: 0, row: 0 }, ext: { width: Math.round(logoH * LOGO_ASPECT), height: logoH }, editAs: 'oneCell' });

  let row = 6;
  ws.getCell(row, 1).value = BRAND.name;
  ws.getCell(row++, 1).font = { bold: true, size: 14, color: { argb: 'FF' + BRAND.colors.navy.slice(1).toUpperCase() } };
  for (const line of contactLines()) ws.getCell(row++, 1).value = line;
  ws.getCell(row, 1).value = title;
  ws.getCell(row++, 1).font = { bold: true, size: 13 };
  for (const line of lines) ws.getCell(row++, 1).value = line;
  ws.pageSetup = { ...ws.pageSetup, fitToPage: true, fitToWidth: 1, fitToHeight: 0, orientation: 'landscape' };
  return row + 1;
}

/** Column widths from the body only (the long header lines would otherwise widen column A). */
export function autoWidth(/** @type {import('exceljs').Worksheet} */ ws, /** @type {number} */ fromRow, max = 50) {
  ws.columns.forEach((col) => {
    let width = 10;
    col.eachCell?.({ includeEmpty: false }, (c) => {
      if (Number(c.row) < fromRow) return;
      width = Math.max(width, String(c.value instanceof Date ? 'dd-mmm-yyyy hh:mm AM' : c.value ?? '').length + 2);
    });
    col.width = Math.min(width, max);
  });
}
