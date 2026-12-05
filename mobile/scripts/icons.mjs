#!/usr/bin/env node
/**
 * Draws the PairBasket icons from the pear-and-basket mark, at the sizes below: the app's
 * icons, the web app's Add to Home Screen icon, and the one the Unraid template shows.
 *
 *   node scripts/icons.mjs           (CHROME=/path/to/chrome to choose the browser)
 *
 * Renders with a headless Chrome or Chromium: Google Chrome if installed, else the newest
 * Chromium Playwright has downloaded. The iOS icon is the Icon Composer file
 * assets/expo.icon, whose layer scale (icon.json) matches MARK_HEIGHT.icon below.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mark = path.join(root, 'assets/expo.icon/Assets/pairbasket-mark.svg');
const out = (name) => path.join(root, 'assets/images', name);
const repo = path.resolve(root, '..');

/** The mark's height as a share of each image. */
export const MARK_HEIGHT = {
  // The square icons (Android's fallback, stores, the web app): the mark reads at
  // home-screen size.
  icon: 0.7,
  // The round Unraid icon: slightly smaller so the top leaf and bottom corners keep breathing room.
  circle: 0.64,
  // Android's adaptive icon is a 108dp canvas of which about 72dp shows, and the mark must stay
  // in the 66dp circle every launcher shape keeps. 0.46 of the canvas is ~69% of what shows.
  adaptive: 0.46,
};

/** The brand green, lighter at the top, as Icon Composer's automatic gradient draws it. */
const GREEN = 'linear-gradient(#22a85a, #15803d)';

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const installed = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fs.existsSync(installed)) return installed;
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const builds = fs.existsSync(cache)
    ? fs
        .readdirSync(cache)
        .filter((d) => d.startsWith('chromium-'))
        .sort()
        .reverse()
    : [];
  for (const b of builds) {
    const app = path.join(
      cache,
      b,
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    );
    if (fs.existsSync(app)) return app;
  }
  throw new Error('No Chrome or Chromium found. Set CHROME to one.');
}

/** Renders the mark, centred at `height` of a `size`-pixel square (or circle), over `background`. */
function render(chrome, file, size, height, background, { circle = false } = {}) {
  const svg = fs.readFileSync(mark, 'utf8');
  const markDiv = `<div style="height:${Math.round(size * height)}px;aspect-ratio:480/591">${svg.replace('<svg ', '<svg style="width:100%;height:100%" ')}</div>`;
  const bodyBackground = circle ? 'transparent' : background;
  const content = circle
    ? `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${background};display:flex;align-items:center;justify-content:center">${markDiv}</div>`
    : markDiv;
  const html = `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${bodyBackground};
    display:flex;align-items:center;justify-content:center">
    ${content}
    </body></html>`;
  const page = path.join(os.tmpdir(), `pairbasket-icon-${process.pid}.html`);
  // Chrome writes to a temporary file, copied into place: it may not be allowed to write in
  // the repo (.github, for one).
  const shot = path.join(os.tmpdir(), `pairbasket-icon-${process.pid}.png`);
  // A profile of its own, so it runs alongside a Chrome that's already open.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-icon-profile-'));
  fs.writeFileSync(page, html);
  try {
    execFileSync(
      chrome,
      [
        '--headless=new',
        `--user-data-dir=${profile}`,
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        '--default-background-color=00000000',
        `--window-size=${size},${size}`,
        `--screenshot=${shot}`,
        `file://${page}`,
      ],
      { stdio: 'ignore' }
    );
    fs.copyFileSync(shot, file);
  } finally {
    fs.rmSync(page, { force: true });
    fs.rmSync(shot, { force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
  console.log(`Wrote ${path.relative(repo, file)} (${size}px, mark at ${Math.round(height * 100)}% height)`);
}

const chrome = findChrome();
render(chrome, out('icon.png'), 1024, MARK_HEIGHT.icon, GREEN);
// Foreground and monochrome are the same white mark on transparent; Android tints the latter.
render(chrome, out('android-icon-foreground.png'), 512, MARK_HEIGHT.adaptive, 'transparent');
fs.copyFileSync(out('android-icon-foreground.png'), out('android-icon-monochrome.png'));
console.log('Wrote mobile/assets/images/android-icon-monochrome.png (same as the foreground)');
// iOS rounds the web app's icon itself; Unraid shows its Docker icon unmasked, so render a circle.
render(chrome, path.join(repo, 'web/public/apple-touch-icon.png'), 180, MARK_HEIGHT.icon, GREEN);
render(chrome, path.join(repo, '.github/assets/pairbasket-icon.png'), 256, MARK_HEIGHT.circle, GREEN, { circle: true });
