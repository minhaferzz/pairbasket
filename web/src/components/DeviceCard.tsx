import type { Category, Device, Room } from '@mattervault/shared';
import { Check, Star } from 'lucide-react';
import { PROTOCOL_BADGE, PROTOCOL_LABELS, PROTOCOL_MONOGRAM, deviceProtocols, typedCode } from '../lib/codes.js';
import { QrDisplay } from './QrDisplay.js';

/**
 * Stands in for the QR thumbnail when no code has a QR: the primary code's protocol mark
 * (MT, HK, ZW), since the code itself is a typed one.
 */
function CodeOnlyMark({ device, className }: { device: Pick<Device, 'codes'>; className: string }) {
  const protocol = device.codes[0]?.protocol ?? 'matter';
  return (
    <div
      role="img"
      aria-label={`${PROTOCOL_LABELS[protocol]} code, no QR`}
      className={`${className} flex items-center justify-center font-bold rounded ${PROTOCOL_BADGE[protocol]}`}
    >
      {PROTOCOL_MONOGRAM[protocol]}
    </div>
  );
}

/** One badge per protocol the device has a code for. */
export function ProtocolBadges({ device }: { device: Pick<Device, 'codes'> }) {
  return (
    <span className="inline-flex items-center gap-1">
      {deviceProtocols(device).map((p) => (
        <span
          key={p}
          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${PROTOCOL_BADGE[p]}`}
        >
          {PROTOCOL_LABELS[p]}
        </span>
      ))}
    </span>
  );
}

interface DeviceCardProps {
  device: Device;
  room?: Room;
  category?: Category;
  viewMode: 'grid' | 'list';
  selectMode?: boolean;
  selected?: boolean;
  onSelect: (device: Device) => void;
  onToggleFavorite: (device: Device) => void;
}

export function DeviceCard({
  device,
  room,
  category,
  viewMode,
  selectMode = false,
  selected = false,
  onSelect,
  onToggleFavorite,
}: DeviceCardProps) {
  const missing: string[] = [];
  if (!device.name?.trim()) missing.push('name');
  if (!device.roomId) missing.push('room');
  if (!device.categoryId) missing.push('category');
  const missingLabel = missing.length > 0 ? `Missing ${missing.join(' · ')}` : null;

  const statusLabel =
    device.status === 'storage' ? 'In Storage' : device.status === 'retired' ? 'Retired' : null;

  const displayTitle = device.name || device.model || device.manufacturer || 'Unnamed device';
  const primary = device.codes[0];
  // The thumbnail is the first code with a QR; the text is the primary code as typed.
  const qrPayload = device.codes.find((c) => c.qrPayload)?.qrPayload ?? null;
  const codeText = primary
    ? primary.protocol === 'zwave'
      ? `PIN ${typedCode(primary)}`
      : primary.manualCode
    : null;
  const subtitle = [device.manufacturer, device.name ? device.model : null]
    .filter(Boolean)
    .join(' · ');

  const selectionBox = selectMode ? (
    <span
      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
        selected
          ? 'bg-blue-600 border-blue-600 text-white'
          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1a2234]'
      }`}
    >
      {selected && <Check className="w-3.5 h-3.5" />}
    </span>
  ) : null;

  const starButton = !selectMode ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleFavorite(device);
      }}
      title={device.isFavorite ? 'Remove from favorites' : 'Pin as favorite'}
      aria-label={device.isFavorite ? 'Remove from favorites' : 'Pin as favorite'}
      className={`p-1 rounded-md transition-colors cursor-pointer ${
        device.isFavorite
          ? 'text-amber-500'
          : 'text-slate-400 hover:text-amber-500 opacity-70 hover:opacity-100'
      }`}
    >
      <Star className={`w-3.5 h-3.5 ${device.isFavorite ? 'fill-amber-500' : ''}`} />
    </button>
  ) : null;

  const cardBorderClass = selected
    ? 'border-blue-500 ring-1 ring-blue-500/40'
    : 'border-slate-200 dark:border-[#263148] hover:border-blue-500';

  if (viewMode === 'list') {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(device)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(device);
          }
        }}
        className={`w-full text-left bg-white dark:bg-[#121826] border ${cardBorderClass} rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors cursor-pointer ${
          device.status === 'retired' ? 'opacity-70' : ''
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {selectionBox}
          <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-0.5">
            {qrPayload ? (
              <QrDisplay value={qrPayload} size={36} />
            ) : (
              <CodeOnlyMark device={device} className="w-9 h-9 text-[11px]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sm truncate">{displayTitle}</span>
              {missingLabel && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  {missingLabel}
                </span>
              )}
              {statusLabel && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-200 dark:bg-[#1a2234] text-slate-600 dark:text-slate-300">
                  {statusLabel}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {room ? room.name : 'No Room'} {category ? `· ${category.name}` : ''}{' '}
              {subtitle ? `· ${subtitle}` : ''}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {codeText && (
            <span className="font-mono text-xs px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]">
              {codeText}
            </span>
          )}
          <ProtocolBadges device={device} />
          {starButton}
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(device)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(device);
        }
      }}
      className={`w-full text-left bg-white dark:bg-[#121826] border ${cardBorderClass} rounded-2xl p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer ${
        device.status === 'retired' ? 'opacity-70' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-1">
            {selectionBox}
            {room && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-[#1a2234] text-slate-600 dark:text-slate-300">
                {room.name}
              </span>
            )}
            {category && (
              <span className="text-xs text-slate-500 dark:text-slate-400">· {category.name}</span>
            )}
            {missingLabel && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                {missingLabel}
              </span>
            )}
            {statusLabel && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-200 dark:bg-[#1a2234] text-slate-600 dark:text-slate-300">
                {statusLabel}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <div className="font-semibold text-sm truncate">{displayTitle}</div>
            {starButton}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {subtitle || (primary ? `${PROTOCOL_LABELS[primary.protocol]} device` : 'Device')}
          </div>
        </div>
        <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-1">
          {qrPayload ? (
            <QrDisplay value={qrPayload} size={46} />
          ) : (
            <CodeOnlyMark device={device} className="w-11 h-11 text-xs" />
          )}
        </div>
      </div>

      <div className="space-y-2">
        <div className="font-mono text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] flex items-center justify-between">
          <span>{codeText}</span>
          <ProtocolBadges device={device} />
        </div>
        {device.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {device.tags.map((t) => (
              <span
                key={t.id}
                className="px-2 py-0.5 rounded-md text-xs bg-slate-100 dark:bg-[#1a2234] text-slate-600 dark:text-slate-300"
              >
                {t.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
