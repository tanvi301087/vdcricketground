import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { BRAND } from '../config/brand';

const APP_NAME = BRAND.shortName;

interface PageTitleValue {
  title: string;
  setTitle: (title: string) => void;
}

const PageTitleContext = createContext<PageTitleValue | null>(null);

/** Holds the title shown in the top bar (and the browser tab), like ViewData["Title"]. */
export function PageTitleProvider({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState('');
  return <PageTitleContext.Provider value={{ title, setTitle }}>{children}</PageTitleContext.Provider>;
}

export function usePageTitleValue(): string {
  return useContext(PageTitleContext)?.title ?? '';
}

/** Sets the page title: "Bookings" → top bar "Bookings", browser tab "Bookings - Party Plot Booking". */
export function usePageTitle(title: string) {
  const ctx = useContext(PageTitleContext);
  const setTitle = ctx?.setTitle;
  useEffect(() => {
    setTitle?.(title);
    document.title = title ? `${title} - ${APP_NAME}` : APP_NAME;
  }, [title, setTitle]);
}
