// Generates src/generated/licenses.json: the open-source notices for what the app ships,
// shown in Settings › About › Open source licenses. Run it after changing dependencies:
//
//   npm run licenses
//
// It needs node_modules, the Android project (android/, from a build) and the network for
// POM files Gradle hasn't cached. It collects:
//  - JavaScript: the npm packages in the real iOS and Android bundles (from their source
//    maps), with each package's own license and NOTICE files;
//  - Android: every library in the release runtime classpath, with the license its Maven
//    POM declares;
//  - libraries compiled into native binaries without a license file of their own
//    (../scripts/embedded-libraries.json), with their stored license texts.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { embeddedFor, packagesFromFiles } from '../../scripts/oss-licenses.mjs';

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(mobileDir, 'src/generated/licenses.json');
// Loaded only when someone opens it, on Android: an asset (.txt), not part of the bundle.
const googleFile = path.join(mobileDir, 'src/generated/google-notices.txt');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-licenses-'));

/** The lockfile's hash: the app's test fails when dependencies change without regenerating. */
export function lockHash(dir = mobileDir) {
  return crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(dir, 'package-lock.json')))
    .digest('hex');
}

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
    maxBuffer: 64 * 1024 * 1024,
  });
}

// ---------------------------------------------------------------- JavaScript

function bundledFiles() {
  const files = new Set();
  for (const platform of ['ios', 'android']) {
    const out = path.join(work, platform);
    console.log(`Bundling for ${platform}…`);
    run('npx', ['expo', 'export', '--platform', platform, '--source-maps', '--output-dir', out], mobileDir);
    const maps = run('find', [out, '-name', '*.map']).trim().split('\n').filter(Boolean);
    for (const map of maps) {
      for (const source of JSON.parse(fs.readFileSync(map, 'utf8')).sources) {
        // Sources are relative to the project root, with a leading slash.
        files.add(path.isAbsolute(source) && fs.existsSync(source) ? source : path.join(mobileDir, source));
      }
    }
  }
  return [...files];
}

// ---------------------------------------------------------------- Android

// group:artifact:version, group:artifact:requested -> resolved, or a substitution:
// group:artifact -> other.group:other-artifact:version (React Native's own artifacts).
const COORD = /([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)(?::([^\s:]+))?(?: -> ([^\s]+))?/;

function androidArtifacts() {
  console.log('Listing Android libraries…');
  const tree = run(
    './gradlew',
    [':app:dependencies', '--configuration', 'releaseRuntimeClasspath', '--console=plain', '-q'],
    path.join(mobileDir, 'android')
  );
  const artifacts = new Map();
  for (const line of tree.split('\n')) {
    if (!/^[|+\\ ]*[+\\]--- /.test(line) || line.includes('--- project ')) continue;
    const m = COORD.exec(line.replace(/^[|+\\ -]*/, ''));
    if (!m) continue;
    let [group, artifact, version] = [m[1], m[2], m[4] ?? m[3]];
    if (m[4]?.includes(':')) [group, artifact, version] = m[4].split(':');
    if (!version || version.startsWith('{')) continue;
    artifacts.set(`${group}:${artifact}`, { group, artifact, version });
  }
  return [...artifacts.values()];
}

const gradleCache = path.join(os.homedir(), '.gradle/caches/modules-2/files-2.1');
let localPoms = null;

async function readPom(group, artifact, version) {
  const name = `${artifact}-${version}.pom`;
  const cached = path.join(gradleCache, group, artifact, version);
  if (fs.existsSync(cached)) {
    for (const hash of fs.readdirSync(cached)) {
      const file = path.join(cached, hash, name);
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    }
  }
  // React Native's own artifacts come from a Maven folder inside node_modules.
  localPoms ??= run('find', [path.join(mobileDir, 'node_modules'), '-name', '*.pom'])
    .trim()
    .split('\n');
  const local = localPoms.find((p) => p.endsWith(`/${group.replace(/\./g, '/')}/${artifact}/${version}/${name}`));
  if (local) return fs.readFileSync(local, 'utf8');
  for (const base of ['https://dl.google.com/dl/android/maven2', 'https://repo1.maven.org/maven2']) {
    const res = await fetch(`${base}/${group.replace(/\./g, '/')}/${artifact}/${version}/${name}`);
    if (res.ok) return res.text();
  }
  return null;
}

const tag = (xml, name) => xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1] ?? null;

/** The licenses a POM declares, following parent POMs until one does. */
async function pomLicenses(group, artifact, version, depth = 0) {
  const pom = await readPom(group, artifact, version);
  if (!pom) return { licenses: [], url: null };
  const block = pom.match(/<licenses>([\s\S]*?)<\/licenses>/)?.[1];
  const url = tag(pom.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<licenses>[\s\S]*?<\/licenses>/, ''), 'url');
  if (block) {
    const licenses = [...block.matchAll(/<license>([\s\S]*?)<\/license>/g)].map((m) => ({
      name: tag(m[1], 'name'),
      url: tag(m[1], 'url'),
    }));
    if (licenses.length) return { licenses, url };
  }
  const parent = pom.match(/<parent>([\s\S]*?)<\/parent>/)?.[1];
  if (parent && depth < 4) {
    const inherited = await pomLicenses(
      tag(parent, 'groupId'),
      tag(parent, 'artifactId'),
      tag(parent, 'version'),
      depth + 1
    );
    return { licenses: inherited.licenses, url: url ?? inherited.url };
  }
  return { licenses: [], url };
}

/**
 * Google's own SDKs (Play services, ML Kit) aren't open source: they come under Google's
 * terms, which the screen lists apart from the open-source libraries.
 */
const GOOGLE_TERMS = /ML Kit Terms of Service|Android Software Development Kit License/i;

/** The artifact file Gradle downloaded (an .aar or a .jar), or null. */
function artifactFile(group, artifact, version) {
  const dir = path.join(gradleCache, group, artifact, version);
  if (!fs.existsSync(dir)) return null;
  for (const hash of fs.readdirSync(dir)) {
    for (const ext of ['aar', 'jar']) {
      const file = path.join(dir, hash, `${artifact}-${version}.${ext}`);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

const LICENSE_FILE = /(^|\/)(LICEN[CS]E|COPYING)(\.(txt|md))?$/i;
const NOTICE_FILE = /(^|\/)NOTICE(\.(txt|md))?$/i;

function zipEntries(file) {
  try {
    return run('unzip', ['-Z1', file]).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** The LICENSE and NOTICE files an artifact carries in META-INF (an .aar's in its classes.jar). */
function artifactTexts(file) {
  let jar = file;
  if (file.endsWith('.aar')) {
    if (!zipEntries(file).includes('classes.jar')) return { text: null, notice: null };
    jar = path.join(work, `${path.basename(file)}.classes.jar`);
    fs.writeFileSync(jar, execFileSync('unzip', ['-p', file, 'classes.jar'], { maxBuffer: 256 * 1024 * 1024 }));
  }
  const inMeta = zipEntries(jar).filter((e) => e.startsWith('META-INF/') && !e.endsWith('/'));
  const read = (re) => {
    const found = inMeta.filter((e) => re.test(e));
    if (!found.length) return null;
    return found.map((e) => run('unzip', ['-p', jar, e]).trim()).join('\n\n');
  };
  return { text: read(LICENSE_FILE), notice: read(NOTICE_FILE) };
}

/** A GitHub token, when there is one, so the repositories' licenses don't hit the rate limit. */
const githubToken = (() => {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return run('gh', ['auth', 'token']).trim() || null;
  } catch {
    return null;
  }
})();

const repoLicenses = new Map();

/** A GitHub repository's license text, from its default branch; one request per repository. */
async function githubLicense(repo) {
  if (!repoLicenses.has(repo)) {
    // `owner/repo@ref` reads the license at that tag, for a library whose license has changed since.
    const [name, ref] = repo.split('@');
    const res = await fetch(`https://api.github.com/repos/${name}/license${ref ? `?ref=${ref}` : ''}`, {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
      },
    });
    repoLicenses.set(repo, res.ok ? (await res.text()).trim() : null);
  }
  return repoLicenses.get(repo);
}

/**
 * Libraries whose POM points at a website rather than their GitHub repository. Reactive Streams
 * 1.0.3 (from react-native-ble-plx, through RxJava) is CC0; the project moved to MIT-0 later.
 */
const REPOS = {
  'org.brotli:dec': 'google/brotli',
  'org.reactivestreams:reactive-streams': 'reactive-streams/reactive-streams-jvm@v1.0.3',
};

/** owner/repo from a GitHub URL, or null. */
function githubRepo(...urls) {
  for (const url of urls) {
    const m = url?.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/);
    if (m) return `${m[1]}/${m[2].replace(/\.git$/, '')}`;
  }
  return null;
}

/** A short, stable name for the common licenses; anything else keeps the POM's own name. */
function shortLicense({ name, url }) {
  const both = `${name ?? ''} ${url ?? ''}`;
  if (/apache/i.test(both)) return 'Apache-2.0';
  if (/\bMIT\b/i.test(both)) return 'MIT';
  if (/bsd/i.test(both)) return /2-clause|simplified/i.test(both) ? 'BSD-2-Clause' : 'BSD-3-Clause';
  if (/eclipse public license.*2|EPL-2/i.test(both)) return 'EPL-2.0';
  return name ?? url ?? 'UNKNOWN';
}

/** Shared license texts, by key: the Apache License, and each GitHub repository's license. */
const texts = { 'Apache-2.0': fs.readFileSync(path.join(mobileDir, '../LICENSE'), 'utf8').trim() };

/** Google's SDKs, with their downloaded files, for the notices they carry (googleNotices). */
const googleArtifacts = [];

async function androidLibraries() {
  const out = [];
  const unknown = [];
  const textless = [];
  for (const { group, artifact, version } of androidArtifacts()) {
    let { licenses, url } = await pomLicenses(group, artifact, version);
    // React Native publishes react-android and hermes-android without a license in the POM.
    // Both are React Native's own code (MIT), listed with the react-native package and Hermes.
    if (!licenses.length && /^com\.facebook\.(react|hermes)$/.test(group)) {
      licenses = [{ name: 'MIT', url: 'https://github.com/facebook/react-native/blob/main/LICENSE' }];
      url ??= 'https://reactnative.dev';
    }
    if (!licenses.length) unknown.push(`${group}:${artifact}:${version}`);
    const license = licenses.length ? [...new Set(licenses.map(shortLicense))].join(' OR ') : 'UNKNOWN';
    const licenseUrl = licenses.find((l) => l.url)?.url ?? null;
    const google = GOOGLE_TERMS.test(license);
    // The text: the artifact's own LICENSE file; else the Apache License, for a library under
    // it (alone or as one choice); else its GitHub repository's license. Google's SDKs link
    // to their terms instead.
    if (google) googleArtifacts.push({ name: `${group}:${artifact}`, file: artifactFile(group, artifact, version) });
    const file = google ? null : artifactFile(group, artifact, version);
    const own = file ? artifactTexts(file) : { text: null, notice: null };
    let textKey = null;
    if (!own.text && !google) {
      if (/\bApache-2\.0\b/.test(license)) textKey = 'Apache-2.0';
      else {
        const repo = REPOS[`${group}:${artifact}`] ?? githubRepo(licenseUrl, url);
        const text = repo ? await githubLicense(repo) : null;
        if (text) {
          textKey = `github:${repo}`;
          texts[textKey] = text;
        }
      }
    }
    if (!google && !own.text && !textKey) textless.push(`${group}:${artifact}:${version}`);
    out.push({
      name: `${group}:${artifact}`,
      version,
      license,
      url: url ?? null,
      licenseUrl,
      ...(google ? { google: true } : {}),
      ...(textKey ? { textKey } : {}),
      text: own.text,
      notice: own.notice,
    });
  }
  if (unknown.length) console.warn(`No license in the POM of: ${unknown.join(', ')}`);
  if (textless.length) console.warn(`No license text for: ${textless.join(', ')}`);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The open-source components compiled into Google's SDKs, from the third_party_licenses.json
 * and .txt each one carries (what Google's oss-licenses plugin shows). Each text is kept once.
 */
function googleNotices() {
  const texts = [];
  const textIndex = new Map();
  const components = new Map();
  const missing = [];
  for (const { name, file } of googleArtifacts) {
    const entries = file ? zipEntries(file) : [];
    if (!entries.includes('third_party_licenses.json')) {
      missing.push(name);
      continue;
    }
    const index = JSON.parse(run('unzip', ['-p', file, 'third_party_licenses.json']));
    const all = execFileSync('unzip', ['-p', file, 'third_party_licenses.txt'], { maxBuffer: 64 * 1024 * 1024 });
    for (const [component, { start, length }] of Object.entries(index)) {
      // Offsets count bytes.
      const text = all
        .subarray(start, start + length)
        .toString('utf8')
        .trim();
      const key = text.replace(/\s+/g, ' ');
      if (!textIndex.has(key)) {
        textIndex.set(key, texts.length);
        texts.push(text);
      }
      const t = textIndex.get(key);
      // A component some SDKs ship in other versions can come with more than one text.
      if (!components.has(component)) components.set(component, new Set());
      components.get(component).add(t);
    }
  }
  // Libraries with no list of their own (the smallest ones) have nothing compiled in.
  if (missing.length) console.log(`No third-party list in: ${missing.join(', ')}`);
  return {
    components: [...components]
      .map(([name, t]) => ({ name, texts: [...t] }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    texts,
  };
}

// ---------------------------------------------------------------- output

/**
 * Last resort for a package with no license file and no sibling that has one: its GitHub
 * repository's license, from the default branch.
 */
async function fillFromGitHub(packages) {
  for (const p of packages.filter((p) => !p.text && p.repo?.startsWith('github.com/'))) {
    const [, owner, repo] = p.repo.split('/');
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/license`, {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
      },
    });
    if (res.ok) {
      p.text = (await res.text()).trim();
      p.licenseFrom = `${p.repo} on GitHub`;
    }
  }
}

const js = packagesFromFiles(bundledFiles(), {
  exclude: ['mobile'],
  searchIn: [path.join(mobileDir, 'node_modules')],
});
await fillFromGitHub(js);
const stillMissing = js.filter((p) => !p.text).map((p) => `${p.name}@${p.version}`);
if (stillMissing.length) console.warn(`No license text for: ${stillMissing.join(', ')}`);
const android = await androidLibraries();
const ios = embeddedFor('ios');
const androidEmbedded = embeddedFor('android');
const native = [
  ...ios.map((lib) => ({
    ...lib,
    platforms: androidEmbedded.some((a) => a.name === lib.name) ? ['ios', 'android'] : ['ios'],
  })),
  ...androidEmbedded
    .filter((a) => !ios.some((lib) => lib.name === a.name))
    .map((lib) => ({ ...lib, platforms: ['android'] })),
];

const google = googleNotices();
fs.writeFileSync(
  googleFile,
  `${JSON.stringify({ $comment: 'Generated by scripts/licenses.mjs (npm run licenses). Do not edit.', ...google })}\n`
);

const result = {
  $comment: 'Generated by scripts/licenses.mjs (npm run licenses). Do not edit.',
  lockHash: lockHash(),
  // One copy of each license text the Android libraries share (by textKey).
  texts,
  javascript: js,
  native,
  android,
  // The components inside Google's SDKs: how many, for the row that opens google-notices.txt.
  googleComponents: google.components.length,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(result, null, 1)}\n`);
fs.rmSync(work, { recursive: true, force: true });
console.log(
  `Wrote ${path.relative(mobileDir, outFile)}: ${js.length} JavaScript packages, ${native.length} native libraries, ${android.length} Android libraries; ${path.relative(mobileDir, googleFile)}: ${google.components.length} components in Google's SDKs.`
);
