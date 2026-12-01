import type { Category, Device, Room } from '@mattervault/shared';
import { Check, ChevronDown, Copy, Download, Pencil, Star, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { downloadLabelPng, downloadLabelSvg, downloadQrPng } from '../lib/labelCard.js';
import { QrDisplay } from './QrDisplay.js';

interface RepairModalProps {
  device: Device;
  room?: Room;
  category?: Category;
  onClose: () => void;
  onEdit: (device: Device) => void;
  onDelete: (device: Device) => void;
  onToggleFavorite: (device: Device) => void;
}

export function RepairModal({
  device,
  room,
  category,
  onClose,
  onEdit,
  onDelete,
  onToggleFavorite,
}: RepairModalProps) {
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

  const displayTitle = device.name || device.model || device.manufacturer || 'Unnamed Matter Device';
  const subtitle = [device.manufacturer, device.model, room?.name, category?.name]
    .filter(Boolean)
    .join(' · ');

  const labelOpts = {
    title: displayTitle,
    subtitle:
      room?.name || [device.manufacturer, device.model].filter(Boolean).join(' · ') || undefined,
    qrPayload: device.qrPayload,
    manualCode: device.manualCode,
  };

  const handleCopy = async () => {
    const text = device.manualCode || device.qrPayload || '';
    if (!text) return;
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleCopyQr = async () => {
    if (!device.qrPayload) return;
    await navigator.clipboard?.writeText(device.qrPayload).catch(() => {});
    setCopiedQr(true);
    setTimeout(() => setCopiedQr(false), 1500);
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
      <div className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto">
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

        {/* High-Contrast QR OR Manual-Only State */}
        {device.qrPayload ? (
          <div className="bg-white rounded-2xl p-5 flex flex-col items-center justify-center border border-slate-200 shadow-inner">
            <QrDisplay value={device.qrPayload} size={196} />
            <div className="mt-3 w-full flex items-center justify-center gap-2">
              <span className="text-xs font-mono text-slate-600 break-all text-center">
                {device.qrPayload}
              </span>
              <button
                type="button"
                onClick={handleCopyQr}
                className="shrink-0 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedQr ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedQr ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-100 dark:bg-[#1a2234] rounded-2xl p-5 text-center border border-slate-200 dark:border-[#263148] space-y-2">
            <div className="inline-flex px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-600 dark:text-blue-400">
              Manual Code Only
            </div>
            <div className="font-mono text-2xl font-bold tracking-widest py-1">
              {device.manualCode}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Stored without an <code className="font-mono">MT:</code> QR payload. Manual codes
              carry only a 4-bit short discriminator, so no synthetic QR is generated.
            </div>
          </div>
        )}

        {/* Copyable Manual Code */}
        {device.manualCode && (
          <div className="bg-slate-100 dark:bg-[#1a2234] rounded-xl p-3 flex items-center justify-between gap-2 border border-slate-200 dark:border-[#263148]">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Manual Pairing Code</div>
              <div className="font-mono text-base font-bold tracking-wider">
                {device.manualCode}
              </div>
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

        {/* Multi-Admin vs Factory Reset Helper */}
        <div className="rounded-xl p-3 text-xs border border-amber-500/30 bg-amber-500/10">
          <div className="font-semibold text-amber-600 dark:text-amber-400 mb-0.5">
            Initial Setup / Post-Factory-Reset Only
          </div>
          <div className="text-slate-600 dark:text-slate-300">
            To add an already-paired device to another ecosystem (Matter Multi-Admin), generate a
            temporary pairing code inside your active smart-home controller.
          </div>
        </div>

        {/* Decoded Metadata Pills */}
        {device.decoded && (
          <div className="flex flex-wrap gap-2 text-xs font-mono">
            {device.decoded.vendorId !== undefined && (
              <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]">
                VID: {device.decoded.vendorId} (0x
                {device.decoded.vendorId.toString(16).toUpperCase().padStart(4, '0')})
              </span>
            )}
            {device.decoded.productId !== undefined && (
              <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]">
                PID: {device.decoded.productId}
              </span>
            )}
            {device.decoded.discriminator !== undefined && (
              <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]">
                Disc: {device.decoded.discriminator}
              </span>
            )}
            {device.serialNumber && (
              <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148]">
                SN: {device.serialNumber}
              </span>
            )}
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
            {(device.qrPayload || device.manualCode) && (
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
                    {device.qrPayload && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          void runDownload('QR PNG', () =>
                            downloadQrPng(device.qrPayload!, displayTitle)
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
    </div>
  );
}
