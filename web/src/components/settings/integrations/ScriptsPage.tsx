import { linkClass, TextButton } from '../../Button.js';
import { Code, CodeBlock } from '../../CodeBlock.js';
import { CopyField } from '../../CopyField.js';
import { ParamTable, type Param } from '../../ParamTable.js';
import { useServerSettings } from '../../../lib/queries.js';
import { SettingsGroup } from '../SettingsGroup.js';
import type { Banner } from '../useBanner.js';
import { DeviceListImport } from './DeviceListImport.js';
import { EndpointGroup } from './EndpointGroup.js';

/*
 * Settings › Integrations › Your own scripts: a reference for sending codes to PairBasket from a
 * script, with a file import on top. The same reference as IMPORT_FORMAT.md in the repository;
 * change them together.
 */

/** Two devices for POST /api/v1/import/devices: one with most kinds of field, one with the least. */
const LIST_EXAMPLE = [
  {
    id: 'pantry-light',
    codes: [{ payload: '1003-040-6858' }, { payload: '482-91-357' }],
    name: 'Pantry light',
    area: 'Kitchen',
    category: 'Lighting',
    tags: ['Thread'],
  },
  { codes: [{ payload: 'MT:Y.K9042C00KA0648G00' }], name: 'Desk lamp' },
];

/** What POST /api/v1/import/devices answers to LIST_EXAMPLE, sent as a dry run: one new device, one already saved. */
const LIST_EXAMPLE_ANSWER = {
  dryRun: true,
  strategy: 'skip',
  source: 'my-sheet',
  totalInFile: 2,
  counts: { new: 1, saved: 1, updated: 0, inTrash: 0, restored: 0, invalid: 0, repeat: 0, check: 0 },
  areasCreated: 0,
  categoriesCreated: 0,
  entries: [
    {
      index: 0,
      id: 'pantry-light',
      source: 'my-sheet',
      name: 'Pantry light',
      outcome: 'new',
      reason: null,
      deviceId: null,
    },
    {
      index: 1,
      id: null,
      source: 'my-sheet',
      name: 'Desk lamp',
      outcome: 'saved',
      reason: null,
      deviceId: '0193c2a4-5f1e-7b3a-9c2d-4e8f6a1b2c3d',
    },
  ],
};

/** The endpoints, as the page's jump links list them. */
const ENDPOINTS = [
  {
    id: 'endpoint-import-devices',
    path: '/api/v1/import/devices',
    use: 'A list of devices, any protocol. Send the whole list every time: only what’s new goes in.',
  },
  { id: 'endpoint-devices', path: '/api/v1/devices', use: 'One device. Refused if one of its codes is already saved.' },
  { id: 'endpoint-zwave-js-ui', path: '/api/v1/import/zwave-js-ui', use: 'Z-Wave JS UI’s SmartStart export.' },
];

const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

const CODE_FORMATS: Param[] = [
  {
    name: 'matter',
    type: 'MT:… or 11 / 21 digits',
    description: (
      <>
        QR text <Code>MT:Y.K9042C00KA0648G00</Code>, or the typed code <Code>3497-011-2332</Code>.
      </>
    ),
  },
  {
    name: 'homekit',
    type: 'X-HM://… or 8 digits',
    description: (
      <>
        QR text <Code>X-HM://…</Code>, or the setup code <Code>482-91-357</Code>. Several devices can share a typed
        setup code (a default one).
      </>
    ),
  },
  {
    name: 'zwave',
    type: '90… or 40 digits',
    description: <>QR text (all digits, starting 90), or the DSK in 8 groups of 5.</>,
  },
];

/** A code, wherever a device takes `codes`. */
const CODE_PARAMS: Param[] = [
  {
    name: 'codes[].payload',
    type: 'string',
    required: true,
    description: 'QR text or a typed code. Dashes and spaces are ignored.',
  },
  {
    name: 'codes[].protocol',
    type: '"matter" | "homekit" | "zwave"',
    description: 'Optional: told from the code itself (a typed code by its number of digits).',
  },
];

/** Fields both POST /devices and POST /import/devices take. */
const COMMON_FIELDS: Param[] = [
  { name: 'name', type: 'string, up to 150', description: 'The device’s name.' },
  { name: 'locationDetail', type: 'string, up to 250', description: 'Where it is within its area.' },
  { name: 'manufacturer', type: 'string, up to 120', description: 'Its maker.' },
  { name: 'model', type: 'string, up to 120', description: 'Its model.' },
  { name: 'serialNumber', type: 'string, up to 120', description: 'Its serial number.' },
  { name: 'notes', type: 'string, up to 4000', description: 'Anything else.' },
  { name: 'purchaseDate', type: 'string, up to 32', description: 'Any date format.' },
  { name: 'status', type: '"active" | "storage" | "retired"', description: 'Defaults to "active".' },
  { name: 'isFavorite', type: 'boolean', description: 'Defaults to false.' },
];

const OUTCOMES: Param[] = [
  { name: 'new', type: 'outcome', description: 'Added.' },
  { name: 'saved', type: 'outcome', description: 'Already saved, and left as it is.' },
  { name: 'updated', type: 'outcome', description: 'Already saved, and given the fields sent (strategy=overwrite).' },
  {
    name: 'inTrash',
    type: 'outcome',
    description: 'Deleted in PairBasket, so left in Trash. With strategy=overwrite, it comes back instead.',
  },
  {
    name: 'restored',
    type: 'outcome',
    description: 'Was in Trash, and comes back with the fields sent (strategy=overwrite).',
  },
  { name: 'invalid', type: 'outcome', description: 'A code can’t be read, or the device can’t be saved.' },
  { name: 'repeat', type: 'outcome', description: 'The same id or code as an earlier device in the list.' },
  {
    name: 'check',
    type: 'outcome',
    description:
      'PairBasket can’t tell which saved device this is, so nothing changed. See “When it asks you to check”.',
  },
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

const dryRunParam = (what: string): Param => ({
  name: 'dryRun',
  type: '"true" | "false"',
  description: `With true, nothing is saved, and the answer says what would happen to each ${what}. Defaults to false.`,
});

export function ScriptsPage({ banner }: { banner: Banner }) {
  const { data: settings } = useServerSettings();
  const origin = window.location.origin;
  const keyless = settings?.authMode === 'none';
  // A proxy in front asks for its own sign-in; the examples can't know what, so they show the key.
  const withKey = !keyless;

  return (
    <div className="space-y-4">
      <DeviceListImport banner={banner} />

      <SettingsGroup title="Basics">
        <CopyField label="Base URL" value={origin} />
        <nav aria-label="Endpoints" className="space-y-1.5">
          <h5 className="font-semibold text-soft">Endpoints</h5>
          <ul className="space-y-1.5 leading-relaxed">
            {ENDPOINTS.map((e) => (
              <li key={e.id}>
                <TextButton className="font-mono" onClick={() => jumpTo(e.id)}>
                  POST {e.path}
                </TextButton>
                <span className="block text-muted">{e.use}</span>
              </li>
            ))}
          </ul>
        </nav>
        <ul className="space-y-2 text-soft leading-relaxed">
          <li>
            <strong>Authentication.</strong>{' '}
            {keyless ? (
              <>
                This server doesn’t ask scripts for a key (<Code>AUTH_MODE=none</Code>).
              </>
            ) : (
              <>
                Send <Code>Authorization: Bearer &lt;key&gt;</Code>, with the key from{' '}
                <strong>Settings › API key</strong>.
              </>
            )}
          </li>
          <li>
            <strong>Requests.</strong> JSON bodies, with <Code>Content-Type: application/json</Code>. Query parameters
            are strings.
          </li>
          <li>
            <strong>Errors.</strong> A 4xx answer is <Code>{'{ "error": { "code": "…", "message": "…" } }'}</Code>. A
            body that doesn’t fit is a 400. A list import can be up to 32 MB; anything else, 1 MB.
          </li>
          <li>
            <strong>Full reference.</strong> Every endpoint and field is at{' '}
            <a className={linkClass} href="/api/docs" target="_blank" rel="noreferrer">
              /api/docs
            </a>
            , with the OpenAPI spec at{' '}
            <a className={linkClass} href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
              /api/v1/openapi.json
            </a>
            .
          </li>
        </ul>
      </SettingsGroup>

      <SettingsGroup title="A script that keeps PairBasket up to date">
        <ol className="list-decimal pl-5 space-y-1.5 text-soft leading-relaxed">
          <li>
            Give each device an <Code>id</Code> from your own system, and pick a <Code>source</Code> name for it, such
            as <Code>homeassistant</Code>: once in the query, or on each device for a list that combines systems.
          </li>
          <li>
            Send the whole list to <Code>/api/v1/import/devices</Code> with <Code>dryRun=true</Code>. Nothing is saved.
          </li>
          <li>
            Read the answer. Entries marked <Code>check</Code> or <Code>invalid</Code> say why in <Code>reason</Code>:
            fix those in your list.
          </li>
          <li>Send the list again without dryRun to import it.</li>
          <li>
            Run it whenever your list changes, or on a schedule, with the same <Code>source</Code>. Devices already
            saved are left as they are, or updated with <Code>strategy=overwrite</Code>.
          </li>
        </ol>
      </SettingsGroup>

      <SettingsGroup title="Pairing codes">
        <p className="text-soft leading-relaxed">
          Wherever a code goes in, PairBasket reads and checks it, the same as when you type or scan one. A sticker
          scanned once and typed once is the same code.
        </p>
        <ParamTable title="Protocols" params={CODE_FORMATS} />
      </SettingsGroup>

      <EndpointGroup
        id="endpoint-import-devices"
        method="POST"
        path="/api/v1/import/devices"
        summary="Imports a list of devices. Each is matched to a saved one by its id, then by its codes, so sending the same list again adds nothing.">
        <ParamTable
          title="Query parameters"
          params={[
            dryRunParam('device'),
            {
              name: 'strategy',
              type: '"skip" | "overwrite"',
              description: (
                <>
                  For devices already saved. <Code>skip</Code> (the default) leaves them as they are, and one deleted in
                  PairBasket stays in Trash. <Code>overwrite</Code> writes the fields sent: one left out keeps its
                  value, <Code>null</Code> clears it, codes are only added, and a device in Trash comes back. Every run,
                  so it also undoes edits made in the app to the fields the list sends.
                </>
              ),
            },
            {
              name: 'source',
              type: 'string, up to 100: letters, digits, . - _',
              description: (
                <>
                  The system your ids come from, such as <Code>homeassistant</Code>, for devices that don’t give their
                  own. Each source’s ids are kept apart, so two scripts can both use <Code>kitchen-1</Code>. Any case:
                  HomeAssistant is homeassistant. Defaults to one shared space.
                </>
              ),
            },
          ]}
        />
        <ParamTable
          title="Body: an array of devices, up to 5000"
          params={[
            {
              name: 'id',
              type: 'string, up to 200',
              description: (
                <>
                  Your id for the device, such as <Code>light.pantry</Code>. Kept apart from PairBasket’s own ids, so it
                  never matches a device added in the app. Optional; it finds the device again if its code changes.
                </>
              ),
            },
            {
              name: 'source',
              type: 'string, up to 100',
              description: (
                <>
                  The system this device’s id comes from. Overrides the <Code>source</Code> query parameter, so one list
                  can combine systems.
                </>
              ),
            },
            {
              name: 'codes',
              type: 'array, 1 to 10',
              required: true,
              description: 'The device’s codes, such as its Matter and HomeKit codes.',
            },
            ...CODE_PARAMS,
            { name: 'area', type: 'string, up to 100', description: 'An area name, matched (any case) or created.' },
            {
              name: 'category',
              type: 'string, up to 100',
              description: 'A category name, matched (any case) or created.',
            },
            {
              name: 'tags',
              type: 'array of strings, up to 50',
              description: 'Tag names, created if new. On overwrite, they replace the device’s tags.',
            },
            ...COMMON_FIELDS,
          ]}
        />
        <p className="text-muted">Any other field is refused, so a misspelled one isn’t quietly dropped.</p>
        <ParamTable
          title="Response: 200"
          params={[
            { name: 'entries', type: 'array', description: 'One per device sent, in order.' },
            { name: 'entries[].index', type: 'number', description: 'Its place in the list.' },
            { name: 'entries[].id', type: 'string | null', description: 'The id sent.' },
            { name: 'entries[].source', type: 'string', description: 'The source the id is from.' },
            { name: 'entries[].name', type: 'string | null', description: 'The name sent.' },
            { name: 'entries[].outcome', type: 'string', description: 'What happened: see Outcomes.' },
            { name: 'entries[].reason', type: 'string | null', description: 'Why, for invalid and check.' },
            {
              name: 'entries[].deviceId',
              type: 'string | null',
              description: 'PairBasket’s id for the device matched or added. Null for a new device in a dry run.',
            },
            { name: 'counts', type: 'object', description: 'How many of each outcome.' },
            {
              name: 'areasCreated, categoriesCreated',
              type: 'number',
              description: 'Areas and categories made for the list.',
            },
            {
              name: 'dryRun, strategy, source, totalInFile',
              type: '',
              description: 'As sent. source is the query parameter.',
            },
          ]}
        />
        <div className="space-y-1.5">
          <h5 className="font-semibold text-soft">Example</h5>
          <p className="text-muted">A dry run of two devices, sent under the source my-sheet:</p>
          <CodeBlock
            label="Command to preview a list of devices"
            code={curl(
              origin,
              '/api/v1/import/devices?source=my-sheet&dryRun=true',
              `-d '${compactJson(LIST_EXAMPLE)}'`,
              withKey
            )}
          />
          <p className="text-muted">
            The answer, when the desk lamp is already saved. The pantry light would be new, so it has no deviceId yet.
          </p>
          <CodeBlock label="Example response" code={compactJson(LIST_EXAMPLE_ANSWER)} />
        </div>
        <ParamTable title="Outcomes" params={OUTCOMES} />
        <div className="space-y-1.5">
          <h5 className="font-semibold text-soft">Good to know</h5>
          <ul className="list-disc pl-5 space-y-1 text-muted leading-relaxed">
            <li>Leaving a device out of the list doesn’t remove it. An import only adds and updates.</li>
            <li>
              A device deleted in PairBasket stays deleted, unless you send <Code>strategy=overwrite</Code>. One deleted
              for good (Trash emptied) is added again if it’s still in the list.
            </li>
            <li>
              A device holds one id. If two systems send the same device, the first id stays; the second finds it by its
              codes. To forget an id, such as when a device is replaced but keeps its id, edit the device and choose{' '}
              <strong>Forget</strong>.
            </li>
          </ul>
        </div>
        <div className="space-y-1.5">
          <h5 className="font-semibold text-soft">When it asks you to check</h5>
          <ul className="list-disc pl-5 space-y-1 text-muted leading-relaxed">
            <li>An id belongs to a saved device with none of the same codes: most likely the wrong id.</li>
            <li>
              Several saved devices have the same typed HomeKit code. Give each device an <Code>id</Code> to add it.
            </li>
            <li>A code is saved under another id from the same source, or the codes are on different devices.</li>
          </ul>
        </div>
      </EndpointGroup>

      <EndpointGroup
        id="endpoint-devices"
        method="POST"
        path="/api/v1/devices"
        summary="Adds one device. Refused if one of its codes is already saved.">
        <ParamTable
          title="Body"
          params={[
            {
              name: 'codes',
              type: 'array, 1 to 10',
              required: true,
              description: 'The device’s codes.',
            },
            ...CODE_PARAMS,
            { name: 'areaId', type: 'string', description: 'An area’s id (GET /api/v1/areas).' },
            { name: 'categoryId', type: 'string', description: 'A category’s id (GET /api/v1/categories).' },
            { name: 'tagNames', type: 'array of strings', description: 'Tag names, created if new.' },
            ...COMMON_FIELDS,
          ]}
        />
        <ParamTable
          title="Responses"
          params={[
            { name: '201', type: 'device', description: 'The device, with its id.' },
            { name: '409', type: 'DUPLICATE_PAYLOAD', description: 'One of its codes is already saved.' },
            { name: '422', type: 'INVALID_PAIRING_CODE', description: 'A code can’t be read.' },
            { name: '422', type: 'INVALID_REFERENCE', description: 'The area or category doesn’t exist.' },
          ]}
        />
        <CodeBlock
          label="Command to add one device"
          code={curl(
            origin,
            '/api/v1/devices',
            `-d '{ "name": "Desk lamp", "codes": [{ "payload": "MT:Y.K9042C00KA0648G00" }] }'`,
            withKey
          )}
        />
      </EndpointGroup>

      <EndpointGroup
        id="endpoint-zwave-js-ui"
        method="POST"
        path="/api/v1/import/zwave-js-ui"
        summary="Imports Z-Wave JS UI’s SmartStart export (provisioningEntries.json). Devices already saved are never changed.">
        <ParamTable title="Query parameters" params={[dryRunParam('entry')]} />
        <ParamTable
          title="Body: an array of entries, up to 5000"
          params={[
            { name: 'dsk', type: 'string', required: true, description: 'The 40-digit DSK.' },
            { name: 'name', type: 'string', description: 'The device’s name. Without one, label is used.' },
            { name: 'location', type: 'string', description: 'An area name, matched (any case) or created.' },
            { name: 'manufacturer', type: 'string', description: 'Its maker.' },
            { name: 'label', type: 'string', description: 'Its model.' },
          ]}
        />
        <p className="text-muted">
          Other fields in the export are ignored. Each entry’s <Code>outcome</Code> is <Code>new</Code>,{' '}
          <Code>saved</Code>, <Code>inTrash</Code>, <Code>invalid</Code> or <Code>repeat</Code>.
        </p>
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
      </EndpointGroup>

      <SettingsGroup title="Restoring a backup">
        <p className="text-soft leading-relaxed">
          <Code>POST /api/v1/import</Code> takes a backup from <strong>Settings › Backups</strong>, in its full format.
          It’s how the apps restore one. To bring in devices from a script, use <Code>/api/v1/import/devices</Code>.
        </p>
      </SettingsGroup>
    </div>
  );
}
