// Downloads the license text of each library in embedded-libraries.json into
// embedded-licenses/<name>.txt, so builds read them from the repo and never need the network.
// Run it after adding a library to the list: node scripts/fetch-embedded-licenses.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { libraries } = JSON.parse(fs.readFileSync(path.join(here, 'embedded-libraries.json'), 'utf8'));
const outDir = path.join(here, 'embedded-licenses');
fs.mkdirSync(outDir, { recursive: true });

let failed = 0;
for (const lib of libraries) {
  const res = await fetch(lib.licenseUrl);
  if (!res.ok) {
    console.error(`${lib.name}: ${res.status} from ${lib.licenseUrl}`);
    failed++;
    continue;
  }
  fs.writeFileSync(path.join(outDir, `${fileNameOf(lib.name)}.txt`), `${(await res.text()).trim()}\n`);
  console.log(`${lib.name}: saved`);
}
process.exit(failed ? 1 : 0);

function fileNameOf(name) {
  return name.replace(/[^A-Za-z0-9._-]/g, '');
}
