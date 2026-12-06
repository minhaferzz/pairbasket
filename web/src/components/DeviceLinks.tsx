import { HOME_ASSISTANT_SOURCE, externalSourceLabel, type ExternalRef } from '@pairbasket/shared';
import { ExternalLink } from 'lucide-react';
import { haPage } from '../lib/homeAssistantItems.js';
import { useServerSettings } from '../lib/queries.js';
import { textButtonClass } from './Button.js';
import { Code } from './CodeBlock.js';

/**
 * In a device's details, its ids in other systems, one per system: its Home Assistant device,
 * with a link to its page there when Home Assistant's address is saved, and the ids scripts'
 * imports gave it. Changed in the Edit dialog, under Linked to.
 */
export function DeviceLinks({ links }: { links: readonly ExternalRef[] }) {
  const { data: settings } = useServerSettings();
  const haUrl = settings?.homeAssistant?.url ?? null;
  // Home Assistant first, then the others by name.
  const sorted = [...links].sort(
    (a, b) =>
      Number(b.source === HOME_ASSISTANT_SOURCE) - Number(a.source === HOME_ASSISTANT_SOURCE) ||
      a.source.localeCompare(b.source)
  );
  return (
    <dl className="space-y-1.5">
      {sorted.map(({ source, id }) => (
        <div key={source}>
          {/* Its name, with its page there on the same line; the id under it, which is long. */}
          <dt className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium">
            <span>{source ? externalSourceLabel(source) : 'An import'}</span>
            {source === HOME_ASSISTANT_SOURCE && haUrl && (
              <a className={textButtonClass()} href={haPage(haUrl, id)} target="_blank" rel="noreferrer">
                Open in Home Assistant
                <ExternalLink aria-hidden="true" className="size-3" />
              </a>
            )}
          </dt>
          <dd className="break-all">
            <Code>{id}</Code>
          </dd>
        </div>
      ))}
    </dl>
  );
}
