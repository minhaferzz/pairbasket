import {
  HOME_ASSISTANT_SOURCE,
  externalSourceLabel,
  externalSourceShortLabel,
  homeAssistantDashboardCard,
  shortExternalId,
  type ExternalRef,
} from '@pairbasket/shared';
import { Check, Ellipsis } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { copyText } from '../lib/clipboard.js';
import { haPage } from '../lib/homeAssistantItems.js';
import { useCachedHomeAssistantDevices, useHomeAssistantDevices, useServerSettings } from '../lib/queries.js';
import { cx } from '../lib/cx.js';
import { ActionMenu } from './ActionMenu.js';
import { iconButtonClass } from './Button.js';
import { eyebrowClass, panelClass } from './Card.js';
import { Code } from './CodeBlock.js';
import { CopyButton } from './CopyButton.js';

/**
 * In a device's details, its ids in other systems, a slim card for each: the device's name there
 * (or the system's), its id with a copy button, the system by its short name (HA), and for Home Assistant
 * a ⋯ menu: **Open in Home Assistant** (once its address is saved) and **Copy dashboard card**.
 * Home Assistant first, then the others by name. Changed in the Edit dialog, under Linked to.
 */
export function DeviceLinks({ links, deviceName }: { links: readonly ExternalRef[]; deviceName?: string }) {
  const headingId = useId();
  const { data: settings } = useServerSettings();
  const haUrl = settings?.homeAssistant?.url ?? null;
  const haConnected = Boolean(haUrl && settings?.homeAssistant?.hasToken);
  const hasHaLink = links.some((l) => l.source === HOME_ASSISTANT_SOURCE);
  const cachedHa = useCachedHomeAssistantDevices();
  const haDevices = useHomeAssistantDevices({ enabled: haConnected && hasHaLink }).data ?? cachedHa;
  const [copiedCard, setCopiedCard] = useState(false);

  useEffect(() => {
    if (!copiedCard) return;
    const t = setTimeout(() => setCopiedCard(false), 1800);
    return () => clearTimeout(t);
  }, [copiedCard]);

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
          const isHa = source === HOME_ASSISTANT_SOURCE;
          const haName = isHa ? (haDevices?.devices.find((d) => d.id === id)?.name ?? null) : null;
          return (
            <li
              key={source}
              className={cx(panelClass, 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5')}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{haName ?? name}</p>
                <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                  {/* The system by its short name ("HA") when the line above is the device's name there. */}
                  {haName && (
                    <>
                      <span title={name} className="shrink-0 font-semibold text-soft">
                        <span aria-hidden="true">{externalSourceShortLabel(source)}</span>
                        <span className="sr-only">{name}</span>
                      </span>
                      <span aria-hidden="true" className="shrink-0">
                        ·
                      </span>
                    </>
                  )}
                  {/* Long ids keep their start and end ("f166e7dd…4992c80b"): whole on hover and when copied. */}
                  <span className="min-w-0 truncate" title={id}>
                    <Code>{shortExternalId(id)}</Code>
                  </span>
                  <CopyButton iconOnly label={`${name} id`} value={id} className="-my-1" />
                </p>
              </div>
              {isHa && (
                <ActionMenu
                  label={copiedCard ? 'Copied the dashboard card' : `More for ${haName ?? name}`}
                  icon={
                    copiedCard ? (
                      <Check aria-hidden="true" className="size-4 text-brand-600 dark:text-brand-400" />
                    ) : (
                      <Ellipsis aria-hidden="true" className="size-4" />
                    )
                  }
                  iconOnly
                  align="right"
                  buttonClassName={iconButtonClass({ size: 'sm' })}
                  items={[
                    ...(haUrl
                      ? [
                          {
                            key: 'open',
                            label: 'Open in Home Assistant',
                            description: 'This device’s page there, in a new tab',
                            href: haPage(haUrl, id),
                            external: true,
                          },
                        ]
                      : []),
                    {
                      key: 'card',
                      label: 'Copy dashboard card',
                      description: 'A Markdown card that opens this device’s codes',
                      onSelect: () =>
                        void copyText(homeAssistantDashboardCard(window.location.origin, id, deviceName)).then((ok) => {
                          if (ok) setCopiedCard(true);
                        }),
                    },
                  ]}
                />
              )}
              {/* Says the card was copied, as the menu closes: the ⋯ shows a tick for a moment. */}
              <span aria-live="polite" className="sr-only">
                {isHa && copiedCard ? 'Copied the dashboard card' : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
