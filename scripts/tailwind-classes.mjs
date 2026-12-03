// Finds Tailwind classes in the web app that have a canonical form (`aspect-[4/3]` → `aspect-4/3`,
// `min-w-[160px]` → `min-w-40`, `break-words` → `wrap-break-word`): what VS Code's Tailwind
// extension suggests, but only for the files open in the editor. This checks every file, with
// Tailwind's own scanner and rules and the app's own stylesheet (its theme and tokens).
//
//   node scripts/tailwind-classes.mjs         report, and fail if any are found (npm run lint)
//   node scripts/tailwind-classes.mjs --fix   rewrite them in place
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { __unstable__loadDesignSystem } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webSrc = path.join(root, 'web/src');
const fix = process.argv.includes('--fix');

const css = fs.readFileSync(path.join(webSrc, 'index.css'), 'utf8');
const design = await __unstable__loadDesignSystem(css, { base: webSrc });
// The VS Code extension's default root font size, so px values are suggested the same way.
const options = { rem: 16 };

/** The canonical form of a class, or null when it's already canonical or isn't a Tailwind class. */
const cache = new Map();
function canonical(candidate) {
  if (!cache.has(candidate)) {
    let result = null;
    if (design.candidatesToCss([candidate])[0] !== null) {
      const [better] = design.canonicalizeCandidates([candidate], options);
      if (better && better !== candidate && design.candidatesToCss([better])[0] !== null) result = better;
    }
    cache.set(candidate, result);
  }
  return cache.get(candidate);
}

const files = fs
  .readdirSync(webSrc, { recursive: true })
  .filter((f) => /\.(tsx|ts)$/.test(f))
  .map((f) => path.join(webSrc, f));

const scanner = new Scanner({});
let found = 0;
for (const file of files) {
  const content = fs.readFileSync(file, 'utf8');
  const hits = scanner
    .getCandidatesWithPositions({ content, extension: path.extname(file).slice(1) })
    .map(({ candidate, position }) => ({ candidate, position, better: canonical(candidate) }))
    .filter((h) => h.better);
  if (!hits.length) continue;
  found += hits.length;
  const rel = path.relative(root, file);
  for (const h of hits) {
    const line = content.slice(0, h.position).split('\n').length;
    console.log(`${rel}:${line}  ${h.candidate} → ${h.better}`);
  }
  if (fix) {
    // Last first, so earlier positions stay right.
    let out = content;
    for (const h of [...hits].sort((a, b) => b.position - a.position)) {
      out = out.slice(0, h.position) + h.better + out.slice(h.position + h.candidate.length);
    }
    fs.writeFileSync(file, out);
  }
}

if (found === 0) console.log('Tailwind classes: all canonical.');
else if (fix) console.log(`Rewrote ${found} Tailwind class${found === 1 ? '' : 'es'}.`);
else {
  console.log(
    `\n${found} Tailwind class${found === 1 ? '' : 'es'} could be written more simply. Run npm run lint:fix.`
  );
  process.exitCode = 1;
}
