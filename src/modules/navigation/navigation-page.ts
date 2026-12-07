import { readFile } from 'node:fs/promises';

export function getNavigationPage(): Promise<string> {
  return readFile(new URL('../../../public/navigation.html', import.meta.url), 'utf8');
}

export function getNavigationServiceWorker(): Promise<string> {
  return readFile(new URL('../../../public/navigation-sw.js', import.meta.url), 'utf8');
}
