import { BRAND, LOGO_URL, contactLines } from '../../config/brand';
import { usePageTitleValue } from '../../context/PageTitleContext';
import { longDate } from '../../utils/format';
import { todayIso } from '../../utils/dates';

/** The company logo at a fixed height; the width follows the image, so it is never stretched. */
export function BrandLogo({ height, className = '' }: { height: number; className?: string }) {
  return <img src={LOGO_URL} alt={BRAND.name} className={`brand-logo ${className}`.trim()} style={{ height }} />;
}

/** Letterhead printed at the top of every page (hidden on screen): logo, company name and contact details. */
export function PrintHeader() {
  const title = usePageTitleValue();
  return (
    <div className="print-only print-brand" aria-hidden="true">
      <BrandLogo height={70} />
      <div>
        <div className="print-brand-name">{BRAND.name}</div>
        {BRAND.tagline && <div className="print-brand-line">{BRAND.tagline}</div>}
        {contactLines().map((line) => <div key={line} className="print-brand-line">{line}</div>)}
      </div>
      <div className="print-brand-title">
        <div>{title}</div>
        <small>Printed {longDate(todayIso())}</small>
      </div>
    </div>
  );
}
