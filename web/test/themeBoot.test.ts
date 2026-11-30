import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpsScanUrl } from '../src/lib/secureScan.js';

// The inline script from index.html, run as the browser would before the app loads.
const html = fs.readFileSync(path.resolve(import.meta.dirname, '../index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];

function boot({ url = '/', stored, systemDark = false }: { url?: string; stored?: string; systemDark?: boolean }) {
  window.history.replaceState(null, '', url);
  if (stored) localStorage.setItem('mattervault-theme', stored);
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q: string) => ({ matches: q.includes('dark') && systemDark, media: q }) as MediaQueryList
  );
  document.documentElement.className = '';
  new Function(script!)();
  return document.documentElement;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
});

describe('theme before first paint (index.html)', () => {
  it('exists in index.html', () => {
    expect(script).toContain('mattervault-theme');
  });

  it('follows the system setting when nothing is saved', () => {
    expect(boot({ systemDark: true }).classList.contains('dark')).toBe(true);
    expect(boot({ systemDark: false }).classList.contains('dark')).toBe(false);
  });

  it('a saved choice beats the system setting', () => {
    const root = boot({ stored: 'dark', systemDark: false });
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');
    expect(boot({ stored: 'light', systemDark: true }).classList.contains('dark')).toBe(false);
  });

  it('a theme passed by the HTTPS switch is applied, saved, and removed from the address', () => {
    const root = boot({ url: '/?scan=camera&theme=dark', stored: 'light' });
    expect(root.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('mattervault-theme')).toBe('dark');
    // The scan flag is left for the app, which opens the scanner and removes it.
    expect(window.location.search).toBe('?scan=camera');
  });

  it('ignores anything but light or dark in the address', () => {
    const root = boot({ url: '/?theme=<script>', stored: 'light', systemDark: true });
    expect(root.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('mattervault-theme')).toBe('light');
  });
});

describe('the HTTPS switch link carries an explicit theme choice', () => {
  const loc = { hostname: 'tower.local', pathname: '/' };
  it('adds dark or light, and nothing for "system" or no choice', () => {
    expect(httpsScanUrl(8443, loc, 'dark')).toBe('https://tower.local:8443/?scan=camera&theme=dark');
    expect(httpsScanUrl(8443, loc, 'light')).toBe('https://tower.local:8443/?scan=camera&theme=light');
    expect(httpsScanUrl(8443, loc, 'system')).toBe('https://tower.local:8443/?scan=camera');
    expect(httpsScanUrl(8443, loc, null)).toBe('https://tower.local:8443/?scan=camera');
  });

  it('reads the saved choice by default', () => {
    localStorage.setItem('mattervault-theme', 'dark');
    expect(httpsScanUrl(8443, loc)).toBe('https://tower.local:8443/?scan=camera&theme=dark');
  });
});
