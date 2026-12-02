import type { Category, Device, Area } from '@pairbasket/shared';
import { ArrowLeft, Printer } from 'lucide-react';
import { CodeLabel } from './CodeLabel.js';

interface PrintSheetProps {
  devices: Device[];
  areas: Area[];
  categories: Category[];
  onBack: () => void;
}

export function PrintSheet({ devices, areas, categories, onBack }: PrintSheetProps) {
  const areaMap = new Map(areas.map((r) => [r.id, r]));
  const catMap = new Map(categories.map((c) => [c.id, c]));

  return (
    <section className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Printable reference sheet</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Designed for your electrical panel or home binder — always readable even if your server
            or Wi-Fi is down.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 bg-white dark:bg-night-850 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to devices</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / save PDF</span>
          </button>
        </div>
      </div>

      <div className="bg-white text-slate-900 rounded-xl shadow-lg p-6 sm:p-8 border border-slate-200 print:shadow-none print:border-none print:p-0">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-5">
          <div>
            <div className="text-lg font-bold tracking-tight text-slate-900">
              PairBasket — pairing code reference sheet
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 print:grid-cols-3 print:gap-3">
            {devices.map((d) => {
              const area = d.areaId ? areaMap.get(d.areaId) : undefined;
              const cat = d.categoryId ? catMap.get(d.categoryId) : undefined;
              const title = d.name || d.model || d.manufacturer || 'Unnamed device';
              return (
                <div
                  key={d.id}
                  className="border border-slate-300 rounded-lg p-3 space-y-2 break-inside-avoid"
                >
                  <div className="min-w-0 text-center">
                    <div className="font-semibold text-xs text-slate-900 truncate">{title}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {area?.name ?? 'Unassigned'}
                      {cat ? ` · ${cat.name}` : ''}
                      {d.locationDetail ? ` · ${d.locationDetail}` : ''}
                    </div>
                  </div>
                  {/* Every code, drawn the way its sticker prints it. */}
                  <div className="flex flex-wrap justify-center gap-2">
                    {d.codes.map((c) => (
                      <div key={c.id} className="border border-slate-300 rounded-2xl">
                        <CodeLabel code={c} size="sm" />
                      </div>
                    ))}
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
