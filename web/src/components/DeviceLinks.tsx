import { HOME_ASSISTANT_SOURCE, externalSourceLabel, type ExternalRef } from '@pairbasket/shared';
import { ArrowUpRight } from 'lucide-react';
import { useId } from 'react';
import { haPage } from '../lib/homeAssistantItems.js';
import { useCachedHomeAssistantDevices, useServerSettings } from '../lib/queries.js';
import { cx } from '../lib/cx.js';
import { buttonClass } from './Button.js';
import { eyebrowClass, panelClass } from './Card.js';
import { Code } from './CodeBlock.js';
import { CopyButton } from './CopyButton.js';

/**
 * In a device's details, its ids in other systems, a card for each: the system's name, the
 * device's whole id there with a copy button, and for Home Assistant, **Open** to go to its page
 * there once Home Assistant's address is saved. Home Assistant first, then the others by name.
 * Changed in the Edit dialog, under Linked to.
 */
export function DeviceLinks({ links }: { links: readonly ExternalRef[] }) {
  const headingId = useId();
  const { data: settings } = useServerSettings();
  const cachedHa = useCachedHomeAssistantDevices();
  const haUrl = settings?.homeAssistant?.url ?? null;
  const sorted = [...links].sort(
    (a, b) =>
      Number(b.source === HOME_ASSISTANT_SOURCE) - Number(a.source === HOME_ASSISTANT_SOURCE) ||
      a.source.localeCompare(b.source)
  );
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h4 id={headingId} className={cx(eyebrowClass, 'px-1 text-muted')}>
        Linked to
      </h4>
      <ul className="space-y-2">
        {sorted.map(({ source, id }) => {
          const name = source ? externalSourceLabel(source) : 'An import';
          const haName =
            source === HOME_ASSISTANT_SOURCE ? (cachedHa?.devices.find((d) => d.id === id)?.name ?? null) : null;
          return (
            <li key={source} className={cx(panelClass, 'flex items-center gap-3 px-4 py-3')}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {haName ? (
                    <>
                      {haName} <span className="text-xs font-normal text-muted">· {name}</span>
                    </>
                  ) : (
                    name
                  )}
                </p>
                <p className="flex items-center gap-1 text-xs text-muted">
                  {/* On one line: an id too long for the card ends in "…", whole on hover and when copied. */}
                  <span className="min-w-0 truncate" title={id}>
                    <Code>{id}</Code>
                  </span>
                  <CopyButton iconOnly label={`${name} id`} value={id} />
                </p>
              </div>
              {source === HOME_ASSISTANT_SOURCE && haUrl && (
                <a
                  className={buttonClass({ variant: 'brand-soft', size: 'sm' })}
                  href={haPage(haUrl, id)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open in Home Assistant">
                  Open
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
