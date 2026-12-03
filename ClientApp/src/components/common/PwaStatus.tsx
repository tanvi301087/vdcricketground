import { useEffect, useState } from 'react';
import { Button, Toast, ToastContainer } from 'react-bootstrap';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { BRAND } from '../../config/brand';

/** How often an open app checks the server for a new version (admins often leave it open all day). */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

/**
 * Registers the service worker and shows:
 * - an "offline" bar while there is no connection (pages open from the cache, but data needs the server);
 * - a "new version" prompt when an update is ready. The admin chooses when to reload, so a form
 *   being filled in is never lost.
 */
export function PwaStatus() {
  const online = useOnline();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine && !registration.installing) void registration.update();
      }, UPDATE_CHECK_MS);
    },
  });

  return (
    <>
      {!online && (
        <div className="offline-bar" role="status">
          <i className="bi bi-wifi-off"></i> You are offline. Bookings and customers can't be loaded or saved
          until the connection is back.
        </div>
      )}

      <ToastContainer position="bottom-end" className="p-3 pwa-toast">
        <Toast show={needRefresh} onClose={() => setNeedRefresh(false)}>
          <Toast.Header>
            <i className="bi bi-arrow-repeat me-2 text-primary"></i>
            <strong className="me-auto">Update available</strong>
          </Toast.Header>
          <Toast.Body>
            <p className="mb-2">A new version of {BRAND.shortName} is ready. Save your work, then reload.</p>
            <div className="d-flex gap-2 justify-content-end">
              <Button size="sm" variant="light" onClick={() => setNeedRefresh(false)}>
                Later
              </Button>
              <Button size="sm" variant="primary" onClick={() => void updateServiceWorker(true)}>
                Reload
              </Button>
            </div>
          </Toast.Body>
        </Toast>
      </ToastContainer>
    </>
  );
}
