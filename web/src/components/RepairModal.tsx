import type { Category, Device, ParseResponse, Room } from '@mattervault/shared';
import { Check, ChevronDown, Copy, Download, Pencil, Plus, QrCode, Star, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiClientError, api } from '../lib/api.js';
import { PROTOCOL_LABELS, manualCodeName } from '../lib/codes.js';
import { downloadLabelPng, downloadLabelSvg, downloadQrPng } from '../lib/labelCard.js';
import { AddScanModal } from './AddScanModal.js';
import { copyText } from '../lib/clipboard.js';
import { CodeLabel } from './CodeLabel.js';

const hex4 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

interface DetailRow {
  label: string;
  value: string;
  help: string;
}

/** The decoded fields of one code, spelled out, each with a line on what it's for. */
function technicalDetails(code: Device['codes'][number], device: Device): DetailRow[] {
  const rows: DetailRow[] = [];
  if (code.protocol === 'matter') {
    const d = code.decoded;
    if (d?.vendorId !== undefined) {
      rows.push({
        label: 'Vendor ID',
        value: `${d.vendorId} (${hex4(d.vendorId)})`,
        help: "The manufacturer's number, assigned by the CSA. Used to look up names in the DCL.",
      });
    }
    if (d?.productId !== undefined) {
      rows.push({
        label: 'Product ID',
        value: `${d.productId} (${hex4(d.productId)})`,
        help: "The manufacturer's number for this model.",
      });
    }
    if (d?.discriminator !== undefined) {
      rows.push({
        label: 'Discriminator',
        value: String(d.discriminator),
        help: 'Lets a controller find this device among others waiting to pair.',
      });
    }
    if (device.serialNumber) {
      rows.push({ label: 'Serial number', value: device.serialNumber, help: 'As printed in the QR code.' });
    }
  } else if (code.protocol === 'homekit') {
    const d = code.decoded;
    if (d?.categoryName) {
      rows.push({ label: 'Category', value: d.categoryName, help: 'The kind of accessory, as the Home app shows it.' });
    }
    if (d?.setupId) {
      rows.push({
        label: 'Setup ID',
        value: d.setupId,
        help: 'Helps the Home app find this accessory on your network during setup.',
      });
    }
  } else {
    const d = code.decoded;
    const top = d?.securityClasses?.find((c) => c !== 's0Legacy') ?? d?.securityClasses?.[0];
    if (top) {
      rows.push({
        label: 'Security',
        value: SECURITY_NAMES[top] ?? top,
        help: 'The highest security level the device asks for when it is added.',
      });
    }
    if (d?.manufacturerId !== undefined) {
      rows.push({
        label: 'Manufacturer ID',
        value: hex4(d.manufacturerId),
        help: "The manufacturer's number, assigned by the Z-Wave Alliance.",
      });
    }
    if (d?.productType !== undefined && d.productId !== undefined) {
      rows.push({
        label: 'Product type / ID',
        value: `${hex4(d.productType)} / ${hex4(d.productId)}`,
        help: "The manufacturer's numbers for this model.",
      });
    }
    if (d?.applicationVersion) {
      rows.push({ label: 'Firmware', value: d.applicationVersion, help: 'The firmware version in the QR code.' });
    }
  }
  return rows;
}

const SECURITY_NAMES: Record<string, string> = {
  s2AccessControl: 'S2 Access Control',
  s2Authenticated: 'S2 Authenticated',
  s2Unauthenticated: 'S2 Unauthenticated',
  s0Legacy: 'S0',
};

interface RepairModalProps {
  device: Device;
  room?: Room;
  category?: Category;
  onClose: () => void;
  onEdit: (device: Device) => void;
  onDelete: (device: Device) => void;
  onToggleFavorite: (device: Device) => void;
  /** A code was added here; the parent swaps in the updated device and refreshes. */
  onDeviceUpdated?: (device: Device) => void;
  /** The built-in HTTPS port, for the live camera when adding a code over plain HTTP. */
  httpsPort?: number | null;
  /** Open with "Add a code" showing (after switching to HTTPS from here). */
  startAddingCode?: boolean;
}

export function RepairModal({
  device,
  room,
  category,
  onClose,
  onEdit,
  onDelete,
  onToggleFavorite,
  onDeviceUpdated,
  httpsPort,
  startAddingCode = false,
}: RepairModalProps) {
  // Which of the device's codes is shown. Only offered as a switch when there are several.
  const [codeIndex, setCodeIndex] = useState(0);
  const code = device.codes[Math.min(codeIndex, device.codes.length - 1)];
  const qrPayload = code?.qrPayload ?? null;
  // "Add a code" opens the Add dialog for this device (targetDevice), which saves through addCode.
  const [adding, setAdding] = useState(startAddingCode);
  // Copy feedback: 'code' or 'qr' while "Copied" shows, or 'failed' if the browser refused.
  const [copyState, setCopyState] = useState<{ what: 'code' | 'qr'; ok: boolean } | null>(null);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const downloadMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    // Escape closes the menu (and only the menu) and hands focus back to its button.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setDownloadMenuOpen(false);
      downloadMenuRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [downloadMenuOpen]);

  const displayTitle = device.name || device.model || device.manufacturer || 'Unnamed device';
  const subtitle = [device.manufacturer, device.model, room?.name, category?.name]
    .filter(Boolean)
    .join(' · ');

  const labelOpts = {
    title: displayTitle,
    subtitle:
      room?.name || [device.manufacturer, device.model].filter(Boolean).join(' · ') || undefined,
    protocol: code?.protocol,
    qrPayload,
    manualCode: code?.manualCode,
    pin: code?.protocol === 'zwave' ? (code.decoded?.pin ?? null) : null,
  };

  // The code people type: Z-Wave's PIN, otherwise the manual or setup code.
  const typed = code?.protocol === 'zwave' && code.decoded ? code.decoded.pin : (code?.manualCode ?? '');

  const copy = async (what: 'code' | 'qr') => {
    const text = what === 'qr' ? qrPayload : typed;
    if (!text) return;
    const ok = await copyText(text);
    setCopyState({ what, ok });
    setTimeout(() => setCopyState(null), ok ? 1500 : 4000);
  };
  const copyLabel = (what: 'code' | 'qr', idle: string) =>
    copyState?.what === what ? (copyState.ok ? 'Copied' : "Couldn't copy") : idle;

  const addCode = async (res: ParseResponse) => {
    try {
      const updated = await api.addCode(device.id, {
        payload: res.code.qrPayload ?? res.code.manualCode,
        protocol: res.code.protocol,
      });
      setCodeIndex(updated.codes.length - 1);
      onDeviceUpdated?.(updated);
    } catch (err) {
      throw new Error(
        err instanceof ApiClientError && err.status === 409
          ? 'That code is already in your vault.'
          : err instanceof Error
            ? err.message
            : 'Could not add the code'
      );
    }
  };

  /**
   * Every download path can fail (QR encoding, SVG rasterizing, canvas availability).
   * Without this the menu just closes and the user is left guessing.
   */
  const runDownload = async (what: string, run: () => Promise<void>) => {
    setDownloadMenuOpen(false);
    setDownloadError(null);
    try {
      await run();
    } catch (err) {
      setDownloadError(
        `Could not generate the ${what}: ${err instanceof Error ? err.message : 'unknown error'}`
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-1.5 mb-1">
              {room && (
                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-blue-500/15 text-blue-600 dark:text-blue-400">
                  {room.name}
                </span>
              )}
              {(() => {
                const missing: string[] = [];
                if (!device.name?.trim()) missing.push('name');
                if (!device.roomId) missing.push('room');
                if (!device.categoryId) missing.push('category');
                return missing.length > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    Missing {missing.join(' · ')}
                  </span>
                ) : null;
              })()}
              {device.tags.map((t) => (
                <span
                  key={t.id}
                  className="px-2 py-0.5 rounded-full text-xs bg-slate-100 dark:bg-[#1a2234] text-slate-600 dark:text-slate-300"
                >
                  {t.name}
                </span>
              ))}
            </div>
            <h3 className="text-base font-semibold leading-snug">{displayTitle}</h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleFavorite(device)}
              title={device.isFavorite ? 'Remove from favorites' : 'Pin as favorite'}
              className={`p-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] cursor-pointer ${
                device.isFavorite ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'
              }`}
            >
              <Star className={`w-4 h-4 ${device.isFavorite ? 'fill-amber-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] text-slate-500 hover:opacity-80 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Several codes: pick the one your controller wants. */}
        {device.codes.length > 1 && (
          <div
            role="tablist"
            aria-label="Which code"
            className="grid gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] text-xs font-medium"
            style={{ gridTemplateColumns: `repeat(${device.codes.length}, minmax(0, 1fr))` }}
          >
            {device.codes.map((c, i) => {
              const sameBefore = device.codes.slice(0, i).filter((o) => o.protocol === c.protocol).length;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={c.id === code?.id}
                  onClick={() => setCodeIndex(i)}
                  className={`h-9 rounded-lg cursor-pointer transition-colors ${
                    c.id === code?.id
                      ? 'bg-white dark:bg-[#121826] text-slate-900 dark:text-white font-semibold shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {PROTOCOL_LABELS[c.protocol]}
                  {sameBefore > 0 ? ` ${sameBefore + 1}` : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* The code as its sticker shows it, in a tray with its copy buttons. Copy QR text is
            for tools that take the QR's text instead of a scan (matter.js, chip-tool, Z-Wave JS). */}
        {code && (
          <div className="rounded-2xl border border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#0b0f18] p-4 flex flex-col gap-3.5">
            <CodeLabel code={code} />
            <div className={`grid gap-2 text-xs ${qrPayload ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={() => void copy('code')}
                className="h-9 rounded-lg font-semibold text-white bg-blue-600 hover:bg-blue-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copyState?.what === 'code' && copyState.ok ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copyLabel('code', code.protocol === 'zwave' ? 'Copy PIN' : 'Copy code')}</span>
              </button>
              {qrPayload && (
                <button
                  type="button"
                  onClick={() => void copy('qr')}
                  title={qrPayload}
                  className="h-9 rounded-lg font-semibold border border-slate-300 dark:border-[#334155] bg-white dark:bg-[#1a2234] hover:opacity-90 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copyState?.what === 'qr' && copyState.ok ? <Check className="w-3.5 h-3.5" /> : <QrCode className="w-3.5 h-3.5" />}
                  <span>{copyLabel('qr', 'Copy QR text')}</span>
                </button>
              )}
            </div>
            {copyState && !copyState.ok && (
              <p role="alert" className="text-[11px] text-amber-700 dark:text-amber-400">
                This browser blocked copying. Select it here instead:{' '}
                <span className="font-mono select-all break-all">{copyState.what === 'qr' ? qrPayload : typed}</span>
              </p>
            )}
          </div>
        )}

        {/* One quiet line on when the code works. The common surprise is using it to add an
            already-paired device to a second app. */}
        {code && (
          <p data-testid="code-usage-note" className="-mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {code.protocol === 'homekit'
              ? 'For a new or reset accessory. Already in Apple Home? Invite people to your home instead.'
              : code.protocol === 'zwave'
                ? 'Type the PIN when your controller asks for it while adding the device securely.'
                : 'For a new or reset device. Already set up? Share it from your current app instead.'}
          </p>
        )}

        {/* Technical details for the code shown: collapsed, since pairing never needs them. */}
        {code && technicalDetails(code, device).length > 0 && (
          <details className="group rounded-xl border border-slate-200 dark:border-[#263148] text-xs">
            <summary className="px-3 py-2.5 font-semibold cursor-pointer select-none list-none flex items-center justify-between [&::-webkit-details-marker]:hidden">
              <span>Technical details</span>
              <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <dl className="px-3 pb-3 space-y-2.5">
              {technicalDetails(code, device).map((row) => (
                <div key={row.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="font-medium">{row.label}</dt>
                    <dd className="font-mono text-right break-all">{row.value}</dd>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.help}</p>
                </div>
              ))}
            </dl>
          </details>
        )}

        {/* Location & Notes */}
        {(device.locationDetail || device.notes) && (
          <div className="bg-slate-100 dark:bg-[#1a2234] rounded-xl p-3 border border-slate-200 dark:border-[#263148] text-xs space-y-1">
            <div className="font-semibold">Location & Reset Notes</div>
            {device.locationDetail && (
              <div className="text-slate-700 dark:text-slate-200">{device.locationDetail}</div>
            )}
            {device.notes && (
              <div className="text-slate-500 dark:text-slate-400 whitespace-pre-wrap">
                {device.notes}
              </div>
            )}
          </div>
        )}

        {/* Attached Sticker Photo */}
        {device.stickerImagePath && (
          <div className="space-y-1.5">
            <div className="text-xs font-semibold">Saved Sticker Photo</div>
            <img
              src={`/api/v1/devices/${device.id}/images/sticker`}
              alt="Device sticker"
              className="w-full max-h-48 object-contain rounded-xl border border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#1a2234]"
            />
          </div>
        )}

        {downloadError && (
          <div
            role="alert"
            className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400"
          >
            {downloadError}
          </div>
        )}

        {/* Occasional: the second sticker you find while holding the device. Kept with the device
            actions, below the code and how to use it. */}
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full h-10 rounded-xl border border-dashed border-slate-300 dark:border-[#334155] text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-blue-500"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add another code
        </button>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#263148]">
          <button
            type="button"
            onClick={() => onDelete(device)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>

          <div className="flex items-center gap-2">
            {code && (
              <div ref={downloadMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setDownloadMenuOpen((prev) => !prev)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#1a2234] hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
                  aria-expanded={downloadMenuOpen}
                  aria-haspopup="menu"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {downloadMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 bottom-full mb-1.5 w-48 rounded-xl border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] shadow-xl py-1 z-20"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void runDownload('label PNG', () =>
                          downloadLabelPng(labelOpts, displayTitle)
                        );
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-[#1a2234] cursor-pointer"
                    >
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        Label Card (PNG)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Printable sticker image
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void runDownload('label SVG', () =>
                          downloadLabelSvg(labelOpts, displayTitle)
                        );
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-[#1a2234] cursor-pointer"
                    >
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        Label Card (SVG)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Vector sticker
                      </div>
                    </button>
                    {qrPayload && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          void runDownload('QR PNG', () =>
                            downloadQrPng(qrPayload, displayTitle)
                          );
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-[#1a2234] cursor-pointer border-t border-slate-100 dark:border-[#263148]"
                      >
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          QR Code Only (PNG)
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Bare QR square
                        </div>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => onEdit(device)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Details</span>
            </button>
          </div>
        </div>
      </div>
      {adding && (
        <AddScanModal
          targetDevice={device}
          targetFrom="repair"
          httpsPort={httpsPort}
          onAddCode={addCode}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}
