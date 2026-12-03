/**
 * Company branding for the whole app (sidebar, login, print layouts). It is read from the ONE shared place,
 * `ClientApp/brand/`: `brand.json` (name, address, phone, …) and the logo file it names. The API uses the same files
 * for receipts, PDF and Excel exports, so changing the logo there updates everything.
 */
import brand from '../../brand/brand.json';

const logos = import.meta.glob<string>('../../brand/*.{png,jpg,jpeg,webp,svg}', { eager: true, query: '?url', import: 'default' });

export const BRAND = brand;
export const LOGO_URL = logos[`../../brand/${brand.logoFile}`] ?? Object.values(logos)[0];

/** Filled-in contact details as display lines (address; phone · email · website; GSTIN). */
export function contactLines(): string[] {
  return [
    brand.address,
    [brand.phone && `Phone: ${brand.phone}`, brand.email, brand.website].filter(Boolean).join('  ·  '),
    brand.gstin && `GSTIN: ${brand.gstin}`,
  ].filter(Boolean);
}
