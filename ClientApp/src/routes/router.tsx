import { Navigate, Outlet, createBrowserRouter, useLocation, useParams, useRouteError } from 'react-router';
import { NotFoundPanel } from '../components/common/Feedback';
import { AuthProvider } from '../context/AuthContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { FlashProvider } from '../context/FlashContext';
import { PageTitleProvider, usePageTitle } from '../context/PageTitleContext';
import { AdminLayout } from '../layouts/AdminLayout';
import { DashboardPage } from '../pages/DashboardPage';
import { LoginPage } from '../pages/LoginPage';
import { ADMIN } from './menu';
import { RequireAuth } from './RequireAuth';

/** App-wide providers. They live inside the router because they navigate (login redirects, flash messages). */
function AppShell() {
  return (
    <FlashProvider>
      <AuthProvider>
        <ConfirmProvider>
          <PageTitleProvider>
            <Outlet />
          </PageTitleProvider>
        </ConfirmProvider>
      </AuthProvider>
    </FlashProvider>
  );
}

/** Keeps old MVC links and bookmarks working, e.g. /Bookings/Details/5 → /bookings/5 (query string kept). */
function LegacyRedirect({ to }: { to: (id?: string) => string }) {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate to={to(id) + search} replace />;
}

function NotFoundPage() {
  usePageTitle('Page not found');
  return <NotFoundPanel />;
}

/** Shown when a page crashes unexpectedly (replaces Home/Error). */
function ErrorPage() {
  const error = useRouteError();
  console.error(error);
  return (
    <div className="container py-5">
      <div className="card border-0 shadow-sm">
        <div className="card-body text-center py-5">
          <i className="bi bi-exclamation-octagon text-danger display-4"></i>
          <h2 className="h4 mt-3">Something went wrong</h2>
          <p className="text-muted">An unexpected error occurred while processing your request. Please try again.</p>
          <a href="/" className="btn btn-primary">Back to Dashboard</a>
        </div>
      </div>
    </div>
  );
}

const admin = (element: React.ReactNode) => <RequireAuth roles={[ADMIN]}>{element}</RequireAuth>;

// Module pages are downloaded when first opened (code splitting), keeping the first load small.
const page = (load: () => Promise<React.ComponentType>) => async () => ({ Component: await load() });
const customers = () => import('../pages/customers/CustomersListPage');
const customerEditors = () => import('../pages/customers/CustomerEditorPages');
const customerDetails = () => import('../pages/customers/CustomerDetailsPage');
const bookings = () => import('../pages/bookings/BookingsListPage');
const bookingEditors = () => import('../pages/bookings/BookingEditorPages');
const bookingDetails = () => import('../pages/bookings/BookingDetailsPage');
const calendarMonth = () => import('../pages/calendar/CalendarMonthPage');
const calendarYear = () => import('../pages/calendar/CalendarYearPage');
const reports = () => import('../pages/reports/ReportsPage');
const pendingPayments = () => import('../pages/finance/PendingPaymentsPage');
const expenses = () => import('../pages/finance/ExpensesPage');
const ledger = () => import('../pages/finance/LedgerPage');
const financeReports = () => import('../pages/finance/FinanceReportsPage');

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <ErrorPage />,
    children: [
      { path: 'login', element: <LoginPage /> },
      { path: 'account/login', element: <LegacyRedirect to={() => '/login'} /> },
      {
        element: admin(<AdminLayout />),
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'home', element: <Navigate to="/" replace /> },
          { path: 'home/index', element: <Navigate to="/" replace /> },

          { path: 'customers', lazy: page(async () => (await customers()).CustomersListPage) },
          { path: 'customers/new', lazy: page(async () => (await customerEditors()).CustomerCreatePage) },
          { path: 'customers/:id', lazy: page(async () => (await customerDetails()).CustomerDetailsPage) },
          { path: 'customers/:id/edit', lazy: page(async () => (await customerEditors()).CustomerEditPage) },
          { path: 'customers/index', element: <LegacyRedirect to={() => '/customers'} /> },
          { path: 'customers/create', element: <LegacyRedirect to={() => '/customers/new'} /> },
          { path: 'customers/details/:id', element: <LegacyRedirect to={(id) => `/customers/${id}`} /> },
          { path: 'customers/edit/:id', element: <LegacyRedirect to={(id) => `/customers/${id}/edit`} /> },

          { path: 'bookings', lazy: page(async () => (await bookings()).BookingsListPage) },
          { path: 'bookings/new', lazy: page(async () => (await bookingEditors()).BookingCreatePage) },
          { path: 'bookings/:id', lazy: page(async () => (await bookingDetails()).BookingDetailsPage) },
          { path: 'bookings/:id/edit', lazy: page(async () => (await bookingEditors()).BookingEditPage) },
          { path: 'bookings/index', element: <LegacyRedirect to={() => '/bookings'} /> },
          { path: 'bookings/create', element: <LegacyRedirect to={() => '/bookings/new'} /> },
          { path: 'bookings/details/:id', element: <LegacyRedirect to={(id) => `/bookings/${id}`} /> },
          { path: 'bookings/edit/:id', element: <LegacyRedirect to={(id) => `/bookings/${id}/edit`} /> },

          { path: 'calendar', lazy: page(async () => (await calendarMonth()).CalendarMonthPage) },
          { path: 'calendar/index', element: <LegacyRedirect to={() => '/calendar'} /> },
          { path: 'calendar/year', lazy: page(async () => (await calendarYear()).CalendarYearPage) },

          { path: 'reports', lazy: page(async () => (await reports()).ReportsPage) },
          { path: 'reports/index', element: <LegacyRedirect to={() => '/reports'} /> },

          { path: 'payments/pending', lazy: page(async () => (await pendingPayments()).PendingPaymentsPage) },
          { path: 'expenses', lazy: page(async () => (await expenses()).ExpensesPage) },
          { path: 'ledger', lazy: page(async () => (await ledger()).LedgerPage) },
          { path: 'finance-reports', lazy: page(async () => (await financeReports()).FinanceReportsPage) },

          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
