import { useEffect, useState } from 'react';
import { apiRequest } from './api.ts';

export function useDashboardResource<T>(path: string, revision = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; failed?: true }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void apiRequest<T>(path, { signal }).then((data) => {
      if (!signal.aborted) setResult({ path, data });
    }).catch(() => {
      if (!signal.aborted) setResult({ path, failed: true });
    });
    return () => controller.abort();
  }, [path, revision]);
  const current = result?.path === path ? result : undefined;
  return { ...current, loading: !current };
}
