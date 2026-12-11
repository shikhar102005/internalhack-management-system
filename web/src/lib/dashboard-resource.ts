import { useEffect, useState } from 'react';
import { apiRequest } from './api.ts';
import { usePageLog } from '../components/PageLog.tsx';

export function useDashboardResource<T>(path: string, revision = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; failed?: true }>();
  const log = usePageLog();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void apiRequest<T>(path, { signal }).then((data) => {
      if (!signal.aborted) setResult({ path, data });
    }).catch(() => {
      if (!signal.aborted) {
        setResult({ path, failed: true });
        const resource = path.split('?')[0].split('/').at(-1)?.replaceAll('-', ' ') ?? 'dashboard data';
        log({ text: `Could not load ${resource}.`, error: true });
      }
    });
    return () => controller.abort();
  }, [path, revision, log]);
  const current = result?.path === path ? result : undefined;
  return { ...current, loading: !current };
}
