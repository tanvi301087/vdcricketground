import { ArcElement, BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip } from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import type { Dashboard } from '../../types/api';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend);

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
