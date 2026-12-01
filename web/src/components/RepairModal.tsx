import type { Category, Device, ParseResponse, Room } from '@mattervault/shared';
import { ArrowLeft, Check, ChevronDown, Copy, Download, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiClientError, api } from '../lib/api.js';
import { PROTOCOL_LABELS, manualCodeName } from '../lib/codes.js';
import { downloadLabelPng, downloadLabelSvg, downloadQrPng } from '../lib/labelCard.js';
import { CodeCapture, duplicateNote } from './CodeCapture.js';
import { CodeTile } from './CodeTile.js';
import { QrDisplay } from './QrDisplay.js';

const hex4 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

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
}: RepairModalProps) {
  // Which of the device's codes is shown. Only offered as a switch when there are several.
  const [codeIndex, setCodeIndex] = useState(0);
  const code = device.codes[Math.min(codeIndex, device.codes.length - 1)];
  const qrPayload = code?.qrPayload ?? null;
  // "Add a code": the scanner inline, then a confirmation before saving.
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<ParseResponse | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [addSaving, setAddSaving] = useState(false);
  // Switching to and from the scanner starts at the top of the dialog.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.scrollTo?.({ top: 0 });
  }, [adding]);
  const [copied, setCopied] = useState(false);
  const [copiedQr, setCopiedQr] = useState(false);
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
    qrPayload,
    manualCode: code?.protocol === 'zwave' && code.decoded ? `PIN ${code.decoded.pin}` : code?.manualCode,
  };

  // The code people type: Z-Wave's PIN, otherwise the manual or setup code.
  const typed = code?.protocol === 'zwave' && code.decoded ? code.decoded.pin : (code?.manualCode ?? '');

  const handleCopy = async () => {
    const text = typed || qrPayload || '';
    if (!text) return;
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleCopyQr = async () => {
    if (!qrPayload) return;
    await navigator.clipboard?.writeText(qrPayload).catch(() => {});
    setCopiedQr(true);
    setTimeout(() => setCopiedQr(false), 1500);
  };

  const startAdding = () => {
    setAddError(null);
    setPending(null);
    setAdding(true);
  };

  const confirmAdd = async () => {
    if (!pending) return;
    setAddSaving(true);
    setAddError(null);
    try {
      const updated = await api.addCode(device.id, {
        payload: pending.code.qrPayload ?? pending.code.manualCode,
        protocol: pending.code.protocol,
      });
      setAdding(false);
      setPending(null);
      setCodeIndex(updated.codes.length - 1);
      onDeviceUpdated?.(updated);
    } catch (err) {
      setAddError(
        err instanceof ApiClientError && err.status === 409
          ? 'That code is already in your vault.'
          : err instanceof Error
            ? err.message
            : 'Could not add the code'
      );
    } finally {
      setAddSaving(false);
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
      className="fixed inset-0 z-40 flex items-start sm:items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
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

        {adding ? (
          /* Add a code: the same full-size scanner as adding a device, then a review. */
          <div className="space-y-3 text-xs">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to the codes
            </button>
            <div>
              <h4 className="text-sm font-semibold">Add a code</h4>
              <p className="text-slate-500 dark:text-slate-400">
                A second sticker for this device, like HomeKit. It's saved once you confirm.
              </p>
            </div>
            {addError && (
              <div role="alert" className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400">
                {addError}
              </div>
            )}
            {pending ? (
              <div className="space-y-2">
                <CodeTile code={pending.code} isNew warning={duplicateNote(pending, device.id)} />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPending(null)}
                    className="h-11 rounded-lg border border-slate-300 dark:border-[#334155] bg-slate-50 dark:bg-[#1a2234] font-semibold cursor-pointer"
                  >
                    Scan again
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmAdd()}
                    disabled={
                      addSaving ||
                      Boolean(
                        pending.duplicateDeviceId &&
                          (pending.duplicateBlocking || pending.duplicateDeviceId === device.id)
                      )
                    }
                    className="h-11 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {addSaving ? 'Adding…' : 'Add to this device'}
                  </button>
                </div>
              </div>
            ) : (
              <CodeCapture
                active={adding && !pending}
                ownDeviceId={device.id}
                onCode={(res) => setPending(res)}
                onStatus={() => {}}
                onError={setAddError}
                continueLabel="Review code"
              />
            )}
          </div>
        ) : (
          <>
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

            {code?.protocol === 'zwave' && code.decoded ? (
              /* Z-Wave: the PIN is what a controller asks for, so it gets the big type. */
              <div className="space-y-3">
                <div className="bg-white rounded-2xl p-5 flex flex-col items-center border border-slate-200 shadow-inner text-slate-900">
                  <span className="text-[11px] font-bold uppercase tracking-widest text-slate-500">S2 PIN</span>
                  <span data-testid="zwave-pin" className="font-mono text-4xl font-bold tracking-widest">
                    {code.decoded.pin}
                  </span>
                  <span className="text-xs text-slate-500 text-center mt-1">
                    Type this when your controller asks for the device's PIN while adding it securely.
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-semibold">Full DSK</div>
                  <div className="font-mono text-xs leading-relaxed p-3 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] break-words">
                    <span className="font-bold underline underline-offset-2">{code.decoded.pin}</span>
                    {code.decoded.dsk.slice(5)}
                  </div>
                </div>
                {qrPayload && (
                  <div className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-[#263148]">
                    <div className="bg-white p-1 rounded-lg shrink-0">
                      <QrDisplay value={qrPayload} size={88} />
                    </div>
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold">
                        {code.decoded.version === 'smartstart' ? 'SmartStart QR code' : 'S2 QR code'}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {code.decoded.version === 'smartstart'
                          ? 'Scan it into Z-Wave JS UI or Home Assistant, and the device joins by itself when powered on.'
                          : 'Scan it with your controller while adding the device.'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : qrPayload ? (
              <div className="bg-white rounded-2xl p-5 flex flex-col items-center justify-center border border-slate-200 shadow-inner">
                <QrDisplay value={qrPayload} size={196} />
                <div className="mt-3 w-full flex items-center justify-center gap-2">
                  <span className="text-xs font-mono text-slate-600 break-all text-center">{qrPayload}</span>
                  <button
                    type="button"
                    onClick={handleCopyQr}
                    className="shrink-0 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedQr ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedQr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            ) : code ? (
              <div className="bg-slate-100 dark:bg-[#1a2234] rounded-2xl p-5 text-center border border-slate-200 dark:border-[#263148] space-y-2">
                <div className="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-600 dark:text-blue-400">
                  {code.protocol === 'homekit' ? 'Setup code only' : 'Manual code only'}
                </div>
                <div className="font-mono text-2xl font-bold tracking-widest py-1">{code.manualCode}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {code.protocol === 'homekit' ? (
                    <>
                      Saved without its QR code. A HomeKit QR code also needs the accessory's setup ID, so
                      none is generated. In the Home app, choose Add Accessory, then More options, and type
                      the code.
                    </>
                  ) : (
                    <>
                      Stored without an <code className="font-mono">MT:</code> QR payload. Manual codes carry
                      only a 4-bit short discriminator, so no synthetic QR is generated.
                    </>
                  )}
                </div>
              </div>
            ) : null}

            {/* Copyable typed code (Z-Wave shows its PIN above instead). */}
            {code && code.protocol !== 'zwave' && (
              <div className="bg-slate-100 dark:bg-[#1a2234] rounded-xl p-3 flex items-center justify-between gap-2 border border-slate-200 dark:border-[#263148]">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {code.protocol === 'matter' ? 'Manual pairing code' : manualCodeName(code.protocol)}
                  </div>
                  <div className="font-mono text-base font-bold tracking-wider">{code.manualCode}</div>
                </div>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            )}

            {/* Add a code: for the second sticker you find while holding the device. */}
            <button
              type="button"
              onClick={startAdding}
              className="w-full h-10 rounded-xl border border-dashed border-slate-300 dark:border-[#334155] text-xs font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-blue-500"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add a code
            </button>

            {/* What re-pairing means for this kind of code. */}
            <div className="rounded-xl p-3 text-xs border border-amber-500/30 bg-amber-500/10">
              <div className="font-semibold text-amber-600 dark:text-amber-400 mb-0.5">
                {code?.protocol === 'zwave' ? 'Adding the device again' : 'Initial Setup / Post-Factory-Reset Only'}
              </div>
              <div className="text-slate-600 dark:text-slate-300">
                {code?.protocol === 'homekit'
                  ? 'A HomeKit setup code works when the accessory is new or factory reset. To share an accessory that is already in Apple Home, invite people to your home instead.'
                  : code?.protocol === 'zwave'
                    ? 'After excluding or resetting the device, include it again from your controller. It asks for the PIN when adding it with S2 security.'
                    : 'To add an already-paired device to another ecosystem (Matter Multi-Admin), generate a temporary pairing code inside your active smart-home controller.'}
              </div>
            </div>

            {/* Decoded details for the code shown */}
            {code?.decoded && (
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                {(() => {
                  const pill = 'px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]';
                  const pills: string[] = [];
                  if (code.protocol === 'matter') {
                    const d = code.decoded;
                    if (d.vendorId !== undefined) pills.push(`VID: ${d.vendorId} (${hex4(d.vendorId)})`);
                    if (d.productId !== undefined) pills.push(`PID: ${d.productId}`);
                    if (d.discriminator !== undefined) pills.push(`Disc: ${d.discriminator}`);
                  } else if (code.protocol === 'homekit') {
                    const d = code.decoded;
                    if (d.categoryName) pills.push(`Category: ${d.categoryName}`);
                    if (d.setupId) pills.push(`Setup ID: ${d.setupId}`);
                  } else {
                    const d = code.decoded;
                    const top = d.securityClasses?.find((c) => c !== 's0Legacy') ?? d.securityClasses?.[0];
                    if (top) pills.push(`Security: ${SECURITY_NAMES[top] ?? top}`);
                    if (d.manufacturerId !== undefined) pills.push(`Manufacturer: ${hex4(d.manufacturerId)}`);
                    if (d.productType !== undefined && d.productId !== undefined) {
                      pills.push(`Product: ${hex4(d.productType)} / ${hex4(d.productId)}`);
                    }
                  }
                  if (device.serialNumber && code.protocol === 'matter') pills.push(`SN: ${device.serialNumber}`);
                  return pills.map((text) => (
                    <span key={text} className={pill}>
                      {text}
                    </span>
                  ));
                })()}
              </div>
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
          </>
        )}
      </div>
    </div>
  );
}
