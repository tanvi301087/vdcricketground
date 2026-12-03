import { ArcElement, BarElement, CategoryScale, Chart as ChartJS, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import type { Dashboard, FinanceSummary } from '../../types/api';
import { money } from '../../utils/format';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, PointElement, LineElement, Filler, Tooltip, Legend);

const rupeeTick = (v: string | number) => `₹${Number(v).toLocaleString('en-IN')}`;
const rupeeTooltip = { callbacks: { label: (c: { dataset: { label?: string }; raw: unknown }) =>
  `${c.dataset.label ? `${c.dataset.label}: ` : ''}${money(Number(c.raw) || 0)}` } };
const PALETTE = ['#4f46e5', '#0ea5e9', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];

/** Monthly bar chart: active vs cancelled bookings (same colours and options as before). */
export function MonthlyChart({ data }: { data: Dashboard }) {
  return (
    <div style={{ height: 300 }}>
      <Bar
        id="monthlyChart"
        data={{
          labels: data.monthlySummary.map((m) => m.monthName),
          datasets: [
            { label: 'Active bookings', data: data.monthlySummary.map((m) => m.bookings), backgroundColor: '#4f46e5', borderRadius: 4 },
            { label: 'Cancelled', data: data.monthlySummary.map((m) => m.cancelled), backgroundColor: '#adb5bd', borderRadius: 4 },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        }}
      />
    </div>
  );
}

/** Booking status doughnut. */
export function StatusChart({ data }: { data: Dashboard }) {
  return (
    <div style={{ height: 180 }}>
      <Doughnut
        id="statusChart"
        data={{
          labels: ['Confirmed', 'Pending', 'Completed', 'Cancelled'],
          datasets: [
            {
              data: [data.confirmedBookings, data.pendingBookings, data.completedBookings, data.cancelledBookings],
              backgroundColor: ['#0d6efd', '#ffc107', '#198754', '#adb5bd'],
            },
          ],
        }}
        options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, cutout: '65%' }}
      />
    </div>
  );
}

/** Monthly money in (credits) vs money out (debits) for the chosen year. */
export function IncomeExpenseChart({ finance }: { finance: FinanceSummary }) {
  return (
    <div style={{ height: 280 }}>
      <Bar
        id="incomeExpenseChart"
        data={{
          labels: finance.monthly.map((m) => m.monthName),
          datasets: [
            { label: 'Income', data: finance.monthly.map((m) => m.income), backgroundColor: '#198754', borderRadius: 4 },
            { label: 'Expenses', data: finance.monthly.map((m) => m.expenses), backgroundColor: '#dc3545', borderRadius: 4 },
          ],
        }}
        options={{
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' }, tooltip: rupeeTooltip },
          scales: { y: { beginAtZero: true, ticks: { callback: rupeeTick } } },
        }}
      />
    </div>
  );
}

/** Expenses by category for the chosen year. */
export function ExpenseCategoryChart({ finance }: { finance: FinanceSummary }) {
  if (finance.expenseCategories.length === 0) return <div className="text-center text-muted py-5 small">No expenses recorded this year.</div>;
  return (
    <div style={{ height: 240 }}>
      <Doughnut
        id="expenseCategoryChart"
        data={{
          labels: finance.expenseCategories.map((c) => c.category),
          datasets: [{ data: finance.expenseCategories.map((c) => c.amount), backgroundColor: finance.expenseCategories.map((_, i) => PALETTE[i % PALETTE.length]) }],
        }}
        options={{ maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } }, tooltip: rupeeTooltip } }}
      />
    </div>
  );
}

/** Net booking collections per day for the last 30 days. */
export function CollectionTrendChart({ finance }: { finance: FinanceSummary }) {
  return (
    <div style={{ height: 240 }}>
      <Line
        id="collectionTrendChart"
        data={{
          labels: finance.collectionTrend.map((d) => d.date.slice(8, 10) + '/' + d.date.slice(5, 7)),
          datasets: [{ label: 'Collected', data: finance.collectionTrend.map((d) => d.collected), borderColor: '#4f46e5', backgroundColor: 'rgba(79,70,229,0.12)', fill: true, tension: 0.3, pointRadius: 2 }],
        }}
        options={{
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: rupeeTooltip },
          scales: { y: { beginAtZero: true, ticks: { callback: rupeeTick } }, x: { ticks: { maxTicksLimit: 10 } } },
        }}
      />
    </div>
  );
}

/** Booking payment status: Paid / Partially Paid / Unpaid. */
export function PaymentStatusChart({ finance }: { finance: FinanceSummary }) {
  return (
    <div style={{ height: 180 }}>
      <Doughnut
        id="paymentStatusChart"
        data={{
          labels: finance.paymentStatus.map((s) => s.status),
          datasets: [{ data: finance.paymentStatus.map((s) => s.bookings), backgroundColor: ['#198754', '#ffc107', '#dc3545'] }],
        }}
        options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, cutout: '65%' }}
      />
    </div>
  );
}
