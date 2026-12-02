import { Link } from 'react-router';
import type { ReactNode } from 'react';

interface StatCardProps {
  to: string;
  icon: string;
  /** Bootstrap colour name: primary, info, danger, warning, success, secondary. */
  color: string;
  value: number;
  label: ReactNode;
}

/** Dashboard statistic card (clickable, like the original). */
export function StatCard({ to, icon, color, value, label }: StatCardProps) {
  return (
    <Link to={to} className="stat-card">
      <div className={`stat-icon bg-${color}-subtle text-${color}`}>
        <i className={`bi ${icon}`}></i>
      </div>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}</div>
      </div>
    </Link>
  );
}

export function MoneyBox({ label, value, className = '' }: { label: string; value: string | number; className?: string }) {
  return (
    <div className={`pay-box ${className}`.trim()}>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}
