import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button, Modal } from 'react-bootstrap';

export interface ConfirmOptions {
  message: string;
  /** Text of the confirm button (default "Yes, continue"). */
  confirmText?: string;
  /** Bootstrap variant of the confirm button (default "danger"). */
  variant?: 'danger' | 'primary' | 'success';
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/** The "Please confirm" dialog used before delete, cancel, complete and logout (same as the old site.js dialog). */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((opts) => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (result: boolean) => {
    resolver.current?.(result);
    resolver.current = null;
    setOptions(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal show={options !== null} onHide={() => close(false)} centered>
        <Modal.Header closeButton>
          <Modal.Title as="h5">
            <i className="bi bi-question-circle text-primary"></i> Please confirm
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p className="confirm-message mb-0">{options?.message}</p>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={() => close(false)}>
            No, go back
          </Button>
          <Button variant={options?.variant ?? 'danger'} className="confirm-ok" onClick={() => close(true)}>
            {options?.confirmText ?? 'Yes, continue'}
          </Button>
        </Modal.Footer>
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside ConfirmProvider');
  return ctx;
}
