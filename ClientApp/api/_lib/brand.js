// @ts-check
/**
 * Company branding for every generated document (PDF, Excel). The ONE place to change the logo or company details is
 * the `ClientApp/brand/` folder: `brand.json` (name, address, phone, …) and the logo file it names. The React app reads
 * the same two files, so screens, print layouts, receipts and exports always match.
 */
import { readFileSync } from 'node:fs';

/**
 * @typedef {{ name: string, shortName: string, tagline: string, address: string, phone: string, email: string,
 *   website: string, gstin: string, logoFile: string, colors: { navy: string, gold: string } }} Brand
 */

/** @type {Brand} */
export const BRAND = JSON.parse(readFileSync(new URL('../../brand/brand.json', import.meta.url), 'utf8'));

/** The logo image (PNG or JPEG, as PDF and Excel support). */
export const LOGO = readFileSync(new URL('../../brand/' + BRAND.logoFile, import.meta.url));
export const LOGO_EXT = /** @type {'png' | 'jpeg'} */ (LOGO[0] === 0x89 ? 'png' : 'jpeg');

/** Width ÷ height read from the image itself, so a new logo is never stretched. */
export const LOGO_ASPECT = (() => {
  if (LOGO_EXT === 'png') return LOGO.readUInt32BE(16) / LOGO.readUInt32BE(20);
  // JPEG: find the start-of-frame marker
  for (let i = 2; i < LOGO.length - 9;) {
    const marker = LOGO[i + 1];
    const length = LOGO.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return LOGO.readUInt16BE(i + 7) / LOGO.readUInt16BE(i + 5);
    i += 2 + length;
  }
  return 1.5;
})();

/** Contact details that are filled in, e.g. ["Address…", "Phone: 98…", "info@…"]. */
export function contactLines() {
  return [
    BRAND.address,
    [BRAND.phone && 'Phone: ' + BRAND.phone, BRAND.email, BRAND.website].filter(Boolean).join('   ·   '),
    BRAND.gstin && 'GSTIN: ' + BRAND.gstin,
  ].filter(Boolean);
}
