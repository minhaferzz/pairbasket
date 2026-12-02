// Third-party license notices: which npm packages a build actually ships, and their
// license and NOTICE texts. Used by the web app's Vite build (web/vite.config.ts) and the
// mobile app's generator (mobile/scripts/licenses.mjs). Plain Node, no dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LICENSE_FILE = /^(licen[cs]e|copying)([-._].*)?$/i;
const NOTICE_FILE = /^notice([-._].*)?$/i;

/**
 * The package folder a bundled file came from, or null for the project's own code. Works
 * for paths with any number of nested node_modules: the last one decides.
 */
export function packageDirOf(file) {
  const normalized = file.replace(/\\/g, '/');
  const marker = '/node_modules/';
  const at = normalized.lastIndexOf(marker);
  if (at === -1) return null;
  const rest = normalized.slice(at + marker.length).split('/');
  const name = rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
  if (!name) return null;
  return normalized.slice(0, at + marker.length) + name;
}

function readFirst(dir, pattern) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  // LICENSE before LICENSE-MIT.txt and friends; any one is enough.
  const file = names.filter((n) => pattern.test(n)).sort((a, b) => a.length - b.length)[0];
  if (!file) return null;
  try {
    return fs.readFileSync(path.join(dir, file), 'utf8').trim();
  } catch {
    return null;
  }
}

function licenseOf(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(' OR ');
  return 'UNKNOWN';
}

function urlOf(pkg) {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const raw = pkg.homepage || repo || null;
  if (!raw) return null;
  return raw
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '')
    .replace(/#readme$/, '');
}

/** `github.com/owner/repo` for a package's repository, to match packages from one monorepo. */
export function repoKey(pkg) {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const m = repo?.match(/github(?:\.com)?[:/]([^/]+)\/([^/#.]+)/i);
  return m ? `github.com/${m[1]}/${m[2]}`.toLowerCase() : null;
}

/**
 * License texts by repository, from every package installed under these node_modules folders.
 * Packages published from a monorepo often leave the license file at the repository's root,
 * so a package without one borrows it from a sibling that has it (react-native, expo, metro).
 */
function licensesByRepo(nodeModulesDirs) {
  const byRepo = new Map();
  const visit = (dir) => {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      return;
    }
    const key = repoKey(pkg);
    if (!key || byRepo.has(key)) return;
    const text = readFirst(dir, LICENSE_FILE);
    if (text) byRepo.set(key, { text, from: pkg.name });
  };
  for (const root of nodeModulesDirs) {
    let names = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      if (name.startsWith('@')) {
        for (const sub of fs.readdirSync(path.join(root, name))) visit(path.join(root, name, sub));
      } else {
        visit(path.join(root, name));
      }
    }
  }
  return byRepo;
}

/**
 * One entry per shipped package: name, version, license, url, and the package's own license
 * and NOTICE texts. Packages in `exclude` (the project's own, by name) are left out. A package
 * without a license file takes its repository's from a sibling package under `searchIn`
 * (node_modules folders). `missing` collects packages still without one, for the caller to
 * report or fill.
 */
export function collectPackages(packageDirs, { exclude = [], missing = [], searchIn = [] } = {}) {
  let siblings = null;
  const byKey = new Map();
  for (const dir of packageDirs) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!pkg.name || exclude.includes(pkg.name)) continue;
    const key = `${pkg.name}@${pkg.version}`;
    if (byKey.has(key)) continue;
    let text = readFirst(dir, LICENSE_FILE);
    let licenseFrom;
    if (!text && repoKey(pkg)) {
      siblings ??= licensesByRepo(searchIn);
      const sibling = siblings.get(repoKey(pkg));
      if (sibling) {
        text = sibling.text;
        licenseFrom = sibling.from;
      }
    }
    if (!text) missing.push(key);
    byKey.set(key, {
      name: pkg.name,
      version: pkg.version ?? '',
      license: licenseOf(pkg),
      url: urlOf(pkg),
      repo: repoKey(pkg),
      text,
      ...(licenseFrom ? { licenseFrom } : {}),
      notice: readFirst(dir, NOTICE_FILE),
    });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The packages behind a set of bundled file paths. */
export function packagesFromFiles(files, options) {
  const dirs = new Set();
  for (const file of files) {
    const dir = packageDirOf(file);
    if (dir) dirs.add(dir);
  }
  return collectPackages(dirs, options);
}

/** Plain-text notices file, as the web app serves it. */
export function formatNotices(title, packages) {
  const parts = [
    title,
    '',
    'This software includes the following third-party packages. Each one\'s license and',
    'notice texts follow.',
    '',
  ];
  for (const p of packages) {
    parts.push('='.repeat(78), `${p.name} ${p.version}`.trim(), `License: ${p.license}`);
    if (p.via) parts.push(`Included in: ${p.via}`);
    if (p.url) parts.push(p.url);
    parts.push('');
    parts.push(p.text ?? `(No license file is included in this package. Its declared license is ${p.license}.)`);
    if (p.notice) parts.push('', p.notice);
    parts.push('');
  }
  return parts.join('\n');
}

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Libraries compiled into a package or native binary that ship without their own license
 * file (embedded-libraries.json), for one app: 'web', 'ios' or 'android'. Their texts are
 * stored in embedded-licenses/ by fetch-embedded-licenses.mjs.
 */
export function embeddedFor(app) {
  const { libraries } = JSON.parse(fs.readFileSync(path.join(here, 'embedded-libraries.json'), 'utf8'));
  return libraries
    .filter((lib) => lib.in.includes(app))
    .map((lib) => {
      const file = path.join(here, 'embedded-licenses', `${lib.name.replace(/[^A-Za-z0-9._-]/g, '')}.txt`);
      if (!fs.existsSync(file)) {
        throw new Error(`No license text for ${lib.name}: run node scripts/fetch-embedded-licenses.mjs`);
      }
      return {
        name: lib.name,
        version: '',
        license: lib.license,
        url: lib.url,
        via: lib.via,
        text: fs.readFileSync(file, 'utf8').trim(),
        notice: null,
      };
    });
}
