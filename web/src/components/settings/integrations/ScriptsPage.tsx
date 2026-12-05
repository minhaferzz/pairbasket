import { linkClass } from '../../Button.js';
import { Code, CodeBlock } from '../../CodeBlock.js';
import { useServerSettings } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';

/*
 * Settings › Integrations › Your own scripts: how to send codes to PairBasket from a script.
 * The same guide as IMPORT_FORMAT.md in the repository; change them together.
 */

/** One device in the import file, every field present, as a backup has it. */
const BUNDLE_EXAMPLE = {
  schemaVersion: 2,
  exportedAt: '2026-12-05T12:00:00.000Z',
  appVersion: 'my-script',
  areas: [{ id: 'kitchen', name: 'Kitchen', floor: null, icon: null, sortOrder: 0 }],
  categories: [{ id: 'lighting', name: 'Lighting', icon: null, color: null }],
  tags: [],
  devices: [
    {
      id: 'pantry-light',
      name: 'Pantry light',
      codes: [
        { protocol: 'matter', qrPayload: null, manualCode: '1003-040-6858' },
        { protocol: 'homekit', qrPayload: null, manualCode: '482-91-357' },
      ],
      vendorId: null,
      productId: null,
      categoryId: 'lighting',
      areaId: 'kitchen',
      locationDetail: 'Above the shelf',
      manufacturer: 'Leviton',
      model: 'D26HD',
      serialNumber: null,
      status: 'active',
      isFavorite: false,
      notes: null,
      purchaseDate: null,
      tags: ['Thread'],
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    },
  ],
};

const CODE_FORMATS: { protocol: string; qr: string; typed: string; example?: string }[] = [
  { protocol: 'matter', qr: 'MT:Y.K9042C00KA0648G00', typed: '11 or 21 digits', example: '3497-011-2332' },
  { protocol: 'homekit', qr: 'X-HM://…', typed: '8 digits', example: '482-91-357' },
  { protocol: 'zwave', qr: '90…', typed: 'the 40-digit DSK, in groups of 5' },
];

/** JSON indented by 2, with each object or list that holds nothing nested kept on one line. */
function compactJson(value: unknown) {
  const oneLine = (open: string, close: string) => (_: string, inner: string) =>
    `${open}${inner
      .split(/,\n\s*/)
      .map((part) => part.trim())
      .join(', ')}${close}`;
  return JSON.stringify(value, null, 2)
    .replace(/\{\n([^{}[\]]*?)\n\s*\}/g, oneLine('{ ', ' }'))
    .replace(/\[\n([^{}[\]]*?)\n\s*\]/g, oneLine('[', ']'));
}

/** A curl command for this server, with the key header when the server asks for one. */
function curl(origin: string, path: string, data: string, withKey: boolean) {
  const headers = ['-H "Content-Type: application/json"', withKey ? '-H "Authorization: Bearer <key>"' : null];
  return [`curl -X POST "${origin}${path}"`, headers.filter(Boolean).join(' '), data].join(' \\\n  ');
}

export function ScriptsPage() {
  const { data: settings } = useServerSettings();
  const origin = window.location.origin;
  // A proxy in front asks for its own sign-in; the example can't know what, so it shows the key.
  const withKey = settings?.authMode !== 'none';

  return (
    <div className="space-y-4">
      <SettingsGroup title="Three ways in">
        <ul className="space-y-2">
          <li>
            <strong>One device at a time:</strong> <Code>POST /api/v1/devices</Code>. The shortest request. A code
            that’s already saved is refused.
          </li>
          <li>
            <strong>A list of Z-Wave DSKs:</strong> <Code>POST /api/v1/import/zwave-js-ui</Code>. Only <Code>dsk</Code>{' '}
            is required. Matches what’s already saved.
          </li>
          <li>
            <strong>Many devices, any protocol:</strong> <Code>POST /api/v1/import</Code>. The backup file format, with
            a preview.
          </li>
        </ul>
        <p className="text-muted leading-relaxed">
          {settings?.authMode === 'none' ? (
            <>
              This server doesn’t ask scripts for a key (<Code>AUTH_MODE=none</Code>).{' '}
            </>
          ) : (
            <>
              Every request needs <Code>Authorization: Bearer &lt;key&gt;</Code>, with the key from{' '}
              <strong>Settings › API key</strong>.{' '}
            </>
          )}
          The full API, with every field, is at{' '}
          <a className={linkClass} href="/api/docs" target="_blank" rel="noreferrer">
            /api/docs
          </a>
          .
        </p>
      </SettingsGroup>

      <SettingsGroup title="Pairing codes">
        <p className="text-soft leading-relaxed">
          Anywhere a code goes in, PairBasket reads and checks it, the same as when you type or scan one. Dashes are
          optional. A sticker scanned once and typed once is the same code.
        </p>
        <dl className="space-y-2">
          {CODE_FORMATS.map((f) => (
            <div key={f.protocol}>
              <dt>
                <Code>{f.protocol}</Code>
              </dt>
              <dd className="text-muted">
                QR text <Code>{f.qr}</Code>, or {f.typed}
                {f.example && (
                  <>
                    : <Code>{f.example}</Code>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </SettingsGroup>

      <SettingsGroup title="One device at a time">
        <CodeBlock
          label="Command to add one device"
          code={curl(
            origin,
            '/api/v1/devices',
            `-d '{ "name": "Desk lamp", "codes": [{ "payload": "MT:Y.K9042C00KA0648G00" }] }'`,
            withKey
          )}
        />
        <p className="text-soft leading-relaxed">
          <Code>codes</Code> holds one or more codes for the same device, such as its Matter and HomeKit codes.{' '}
          <Code>protocol</Code> is optional: PairBasket tells it from the code. Other optional fields:{' '}
          <Code>areaId</Code>, <Code>categoryId</Code>, <Code>locationDetail</Code>, <Code>manufacturer</Code>,{' '}
          <Code>model</Code>, <Code>serialNumber</Code>, <Code>notes</Code>, <Code>purchaseDate</Code>,{' '}
          <Code>isFavorite</Code>, <Code>status</Code> (<Code>active</Code>, <Code>storage</Code> or{' '}
          <Code>retired</Code>) and <Code>tagNames</Code>. A code that’s already saved fails with{' '}
          <Code>409 DUPLICATE_PAYLOAD</Code>.
        </p>
      </SettingsGroup>

      <SettingsGroup title="A list of Z-Wave DSKs">
        <CodeBlock
          label="Command to preview a list of DSKs"
          code={curl(
            origin,
            '/api/v1/import/zwave-js-ui?dryRun=true',
            `-d '[
        { "dsk": "18234-50219-33781-04456-29903-61127-08845-52390", "name": "Front door lock", "location": "Entry" },
        { "dsk": "00042-65535-00000-12345-54321-09876-11223-34455", "manufacturer": "Aeotec", "label": "ZWA011" }
      ]'`,
            withKey
          )}
        />
        <p className="text-soft leading-relaxed">
          The format of Z-Wave JS UI’s SmartStart export; any other source can use it. Each entry needs a{' '}
          <Code>dsk</Code>. Optional: <Code>name</Code> (without one, <Code>label</Code> is used), <Code>location</Code>{' '}
          (an area, matched by name or created), and <Code>manufacturer</Code> and <Code>label</Code> for the maker and
          model.
        </p>
        <p className="text-soft leading-relaxed">
          With <Code>dryRun=true</Code> nothing is saved, and the answer says what would happen to each entry:{' '}
          <Code>new</Code>, <Code>saved</Code>, <Code>inTrash</Code>, <Code>invalid</Code> or <Code>repeat</Code>. Leave
          it out to import. Devices already saved are never changed.
        </p>
      </SettingsGroup>

      <SettingsGroup title="Many devices: the import file">
        <p className="text-soft leading-relaxed">
          <Code>POST /api/v1/import</Code> takes the same file as <strong>Settings › Backups</strong>, so the easiest
          start is to download a backup and look at it. A file with one device:
        </p>
        <CodeBlock label="Example import file" code={compactJson(BUNDLE_EXAMPLE)} />
        <p className="text-soft leading-relaxed">
          <strong>Every field shown must be there.</strong> Use <Code>null</Code> for anything you don’t have,{' '}
          <Code>[]</Code> for no tags, and <Code>"active"</Code> and <Code>false</Code> for <Code>status</Code> and{' '}
          <Code>isFavorite</Code>.
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-soft leading-relaxed">
          <li>
            <Code>schemaVersion</Code> is <Code>2</Code>. <Code>exportedAt</Code> and <Code>appVersion</Code> can be
            anything.
          </li>
          <li>
            <Code>areas</Code> and <Code>categories</Code> list the ones your devices refer to. An <Code>id</Code> is up
            to 100 letters, digits, <Code>-</Code> or <Code>_</Code>, unique within the file. Each matches one you have
            by id, then by name (any case), and is created only if neither matches.
          </li>
          <li>
            <Code>tags</Code> can stay <Code>[]</Code>. A device’s <Code>tags</Code> are names; new ones are created.
          </li>
          <li>
            A device’s <Code>id</Code>: keep the same one on every run, and a second import finds it.
          </li>
          <li>
            <Code>codes</Code>: at least one. Put QR text in <Code>qrPayload</Code>, or set it to <Code>null</Code> and
            put the typed code in <Code>manualCode</Code>.
          </li>
          <li>
            <Code>vendorId</Code> and <Code>productId</Code>: leave them <Code>null</Code>; they’re read from the code.
          </li>
        </ul>
        <CodeBlock
          label="Command to preview an import file"
          code={curl(origin, '/api/v1/import?dryRun=true&strategy=skip', '--data-binary @my-devices.json', withKey)}
        />
        <p className="text-soft leading-relaxed">
          The preview counts what would happen: <Code>added</Code>, <Code>updated</Code>, <Code>skipped</Code>,{' '}
          <Code>restored</Code> and <Code>invalid</Code>, plus <Code>areasCreated</Code> and{' '}
          <Code>categoriesCreated</Code>. Run it again without <Code>dryRun=true</Code> to import.
        </p>
        <p className="text-soft leading-relaxed">
          A device matches a saved one by <Code>id</Code>, then by any of its codes. <Code>strategy=skip</Code> (the
          default) leaves the saved device as it is; <Code>strategy=overwrite</Code> replaces it with the file’s
          version. A match in Trash comes back either way, and a code is never taken from one device and given to
          another.
        </p>
      </SettingsGroup>
    </div>
  );
}
