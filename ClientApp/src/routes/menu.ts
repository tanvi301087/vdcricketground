/** Sidebar menu. `roles` controls visibility; today every page is for the Admin role, as before. */
export interface MenuItem {
  label: string;
  icon: string;
  to: string;
  /** Path prefix that marks the item active. */
  match: (pathname: string) => boolean;
  roles: string[];
}

export const ADMIN = 'Admin';

const startsWith = (prefix: string) => (p: string) => p === prefix || p.startsWith(prefix + '/');

export const MENU: MenuItem[] = [
  { label: 'Dashboard', icon: 'bi-speedometer2', to: '/', match: (p) => p === '/', roles: [ADMIN] },
  { label: 'Customers', icon: 'bi-people', to: '/customers', match: startsWith('/customers'), roles: [ADMIN] },
  { label: 'Bookings', icon: 'bi-journal-bookmark', to: '/bookings', match: startsWith('/bookings'), roles: [ADMIN] },
  { label: 'Booking Calendar', icon: 'bi-calendar3', to: '/calendar', match: startsWith('/calendar'), roles: [ADMIN] },
  { label: 'Reports', icon: 'bi-bar-chart-line', to: '/reports', match: startsWith('/reports'), roles: [ADMIN] },
];
