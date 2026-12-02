import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AppRouter } from './router';
import { applyThemeToDocument, useAppearance } from './store/appearance';
import { useAuth } from './store/auth';
import { shellTheme, usePrefersReducedMotion } from './theme';

export function App() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
  );
  const themeMode = useAppearance((s) => s.themeMode);
  const reducedMotion = usePrefersReducedMotion();
  const theme = useMemo(() => shellTheme(reducedMotion, themeMode), [reducedMotion, themeMode]);
  const loadMe = useAuth((s) => s.loadMe);

  useEffect(() => {
    applyThemeToDocument(themeMode);
  }, [themeMode]);

  useLayoutEffect(() => {
    applyThemeToDocument(themeMode);
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      if (root.dataset.theme !== themeMode || root.style.colorScheme !== themeMode) {
        applyThemeToDocument(themeMode);
      }
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    return () => observer.disconnect();
  }, [themeMode]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  return (
    <ConfigProvider locale={zhCN} theme={theme}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AppRouter />
        </BrowserRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
