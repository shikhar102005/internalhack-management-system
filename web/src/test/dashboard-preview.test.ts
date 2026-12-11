import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../lib/api.ts';
import { initializeDashboardPreview, isDashboardPreview } from '../lib/dashboard-preview.ts';

afterEach(() => {
  window.history.replaceState(null, '', '/?preview=0');
  initializeDashboardPreview();
  window.history.replaceState(null, '', '/');
});

it('keeps the page usable when browser storage is denied', () => {
  const denyStorage = () => { throw new DOMException('Storage denied', 'SecurityError'); };
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denyStorage);
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denyStorage);
  try {
    window.history.replaceState(null, '', '/?preview=1');
    expect(initializeDashboardPreview).not.toThrow();
    expect(isDashboardPreview()).toBe(true);
  } finally {
    get.mockRestore();
    set.mockRestore();
  }
});

it('uses preview records across routes while keeping auth requests and live mode on the existing API', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'));
  const notesPath = '/api/v1/academics/notes';
  const authPath = '/api/v1/auth/config';

  window.history.replaceState(null, '', '/?preview=1');
  initializeDashboardPreview();
  window.history.replaceState(null, '', '/dashboard/academics');

  await expect(apiRequest(notesPath)).resolves.toMatchObject({
    notes: [{ title: 'SQL joins and indexing' }, { title: 'Search strategies' }],
  });
  await expect(apiRequest(notesPath, { method: 'POST' })).rejects.toThrow('unavailable with preview data');
  expect(fetch).not.toHaveBeenCalled();

  await apiRequest(authPath);
  expect(fetch).toHaveBeenLastCalledWith(authPath, expect.any(Object));

  window.history.replaceState(null, '', '/?preview=0');
  initializeDashboardPreview();
  await apiRequest(notesPath);
  expect(fetch).toHaveBeenLastCalledWith(notesPath, expect.any(Object));
});
