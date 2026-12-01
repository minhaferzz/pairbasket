import type { Category, Device, Room } from '@mattervault/shared';
import { ArrowLeft, Printer } from 'lucide-react';
import { PROTOCOL_LABELS } from '../lib/codes.js';
import { QrDisplay } from './QrDisplay.js';

interface PrintSheetProps {
  devices: Device[];
  rooms: Room[];
  categories: Category[];
  onBack: () => void;
}

export function PrintSheet({ devices, rooms, categories, onBack }: PrintSheetProps) {
  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  return (
    <section className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Printable Reference Sheet</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Designed for your electrical panel or home binder — always readable even if your server
            or Wi-Fi is down.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#263148] bg-white dark:bg-[#121826] flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Vault</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>

      <div className="bg-white text-slate-900 rounded-xl shadow-lg p-6 sm:p-8 border border-slate-200 print:shadow-none print:border-none print:p-0">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-5">
          <div>
            <div className="text-lg font-bold tracking-tight text-slate-900">
              MatterVault — Pairing Code Reference Sheet
            </div>
            <div className="text-xs text-slate-500">
              Generated {new Date().toLocaleDateString()} · {devices.length} devices · Store in a
              safe location
            </div>
          </div>
        </div>

        {devices.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No devices match the current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 print:grid-cols-2">
            {devices.map((d) => {
              const room = d.roomId ? roomMap.get(d.roomId) : undefined;
              const cat = d.categoryId ? catMap.get(d.categoryId) : undefined;
              const title = d.name || d.model || d.manufacturer || 'Unnamed Device';
              // The QR shown is the first code that has one; every code is listed as text.
              const qrCode = d.codes.find((c) => c.qrPayload);
              return (
                <div
                  key={d.id}
                  className="border border-slate-300 rounded-lg p-3 flex items-center gap-3 break-inside-avoid"
                >
                  <div className="shrink-0 border border-slate-200 rounded p-1 bg-white">
                    {qrCode?.qrPayload ? (
                      <QrDisplay value={qrCode.qrPayload} size={68} />
                    ) : (
                      <div className="w-[68px] h-[68px] flex flex-col items-center justify-center bg-slate-100 text-slate-600 rounded text-[11px] font-mono font-bold">
                        <span>{PROTOCOL_LABELS[d.codes[0]?.protocol ?? 'matter'].toUpperCase()}</span>
                        <span>CODE ONLY</span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-xs text-slate-900 truncate">{title}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {room?.name ?? 'Unassigned'}
                      {cat ? ` · ${cat.name}` : ''}
                    </div>
                    <div className="pt-1 space-y-0.5">
                      {d.codes.map((c) => (
                        <div key={c.id} className="text-xs text-slate-900">
                          {d.codes.length > 1 || c.protocol !== 'matter' ? (
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
                              {PROTOCOL_LABELS[c.protocol]}
                              {qrCode && c.id === qrCode.id && d.codes.length > 1 ? ' (QR)' : ''}
                            </span>
                          ) : null}
                          <span className="font-mono font-bold">
                            {c.protocol === 'zwave' && c.decoded ? `PIN ${c.decoded.pin}` : c.manualCode}
                          </span>
                        </div>
                      ))}
                    </div>
                    {d.locationDetail && (
                      <div className="text-[11px] text-slate-500 truncate">{d.locationDetail}</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
