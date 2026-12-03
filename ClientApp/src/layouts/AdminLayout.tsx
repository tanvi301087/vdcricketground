import { useState } from 'react';
import { Dropdown } from 'react-bootstrap';
import { Link, Outlet, useLocation } from 'react-router';
import { BrandLogo, PrintHeader } from '../components/common/Brand';
import { FlashAlert } from '../components/common/Feedback';
import { BRAND } from '../config/brand';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { usePageTitleValue } from '../context/PageTitleContext';
import { MENU } from '../routes/menu';
import { todayIso } from '../utils/dates';
import { longDate } from '../utils/format';

/** Admin panel layout: left sidebar, top bar, flash messages, page content (same markup as _Layout.cshtml). */
export function AdminLayout() {
  const { user, logout, hasRole } = useAuth();
  const confirm = useConfirm();
  const title = usePageTitleValue();
  const location = useLocation();
  const { canInstall, install } = useInstallPrompt();
  // The mobile menu stays open only on the page where it was opened, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const sidebarOpen = openOn === location.pathname;
  const setSidebarOpen = (open: boolean) => setOpenOn(open ? location.pathname : null);

  const confirmLogout = async () => {
    if (await confirm({ message: 'Are you sure you want to log out?', confirmText: 'Logout', variant: 'primary' })) await logout();
  };

  return (
    <div className="app-wrapper">
      <aside className={`sidebar ${sidebarOpen ? 'show' : ''}`} id="sidebar">
        <Link className="sidebar-brand" to="/">
          <BrandLogo height={56} />
          <span>
            {BRAND.shortName}<small>Booking Manager</small>
          </span>
        </Link>
        <nav className="sidebar-nav">
          {MENU.filter((item) => hasRole(...item.roles)).map((item) => (
            <Link key={item.to} className={`sidebar-link ${item.match(location.pathname) ? 'active' : ''}`} to={item.to}>
              <i className={`bi ${item.icon}`}></i> {item.label}
            </Link>
          ))}
          <button type="button" className="sidebar-link w-100 text-start border-0 bg-transparent mt-2" onClick={confirmLogout}>
            <i className="bi bi-box-arrow-right"></i> Logout
          </button>
        </nav>
        <div className="sidebar-footer">
          <Link to="/bookings/new" className="btn btn-primary w-100">
            <i className="bi bi-plus-lg"></i> New Booking
          </Link>
        </div>
      </aside>
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'show' : ''}`}
        id="sidebarBackdrop"
        onClick={() => setSidebarOpen(false)}
      ></div>

      <div className="main">
        <header className="topbar">
          <button
            className="btn btn-light d-lg-none me-2"
            id="sidebarToggle"
            type="button"
            aria-label="Open menu"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <i className="bi bi-list fs-5"></i>
          </button>
          <Link to="/" className="d-lg-none me-2 topbar-logo" aria-label={BRAND.name}><BrandLogo height={34} /></Link>
          <h1 className="page-title">{title}</h1>
          <div className="ms-auto d-flex align-items-center gap-3">
            <span className="text-muted small d-none d-md-inline">
              <i className="bi bi-calendar-event"></i> {longDate(todayIso())}
            </span>
            <Dropdown align="end">
              <Dropdown.Toggle variant="light">
                <i className="bi bi-person-circle"></i> <span className="d-none d-sm-inline">{user?.fullName}</span>
              </Dropdown.Toggle>
              <Dropdown.Menu>
                <Dropdown.ItemText className="small text-muted">Signed in as Admin</Dropdown.ItemText>
                <Dropdown.Divider />
                {canInstall && (
                  <Dropdown.Item as="button" onClick={() => void install()}>
                    <i className="bi bi-download"></i> Install app
                  </Dropdown.Item>
                )}
                <Dropdown.Item as="button" onClick={() => void logout()}>
                  <i className="bi bi-box-arrow-right"></i> Logout
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
          </div>
        </header>

        <main className="content">
          <PrintHeader />
          <FlashAlert />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
