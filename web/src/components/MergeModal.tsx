import { MAX_CODES_PER_DEVICE, type Device, type Area } from '@pairbasket/shared';
import { Merge, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { PROTOCOL_LABELS } from '../lib/codes.js';
import { ProtocolBadges } from './DeviceCard.js';

interface MergeModalProps {
  devices: Device[];
  areas: Area[];
  onClose: () => void;
  /** The merged device, and how many others went to Trash. */
  onMerged: (device: Device, removed: number) => void;
}

const titleOf = (d: Device) => d.name?.trim() || d.model || d.manufacturer || d.codes[0]?.manualCode || 'Unnamed device';

/** How much a device already has filled in: the best one to keep by default. */
const completeness = (d: Device) =>
  [d.name?.trim(), d.areaId, d.categoryId, d.manufacturer, d.model, d.notes, d.stickerImagePath].filter(Boolean)
    .length +
  d.tags.length;

/**
 * Merge several devices into one: for a device scanned once per sticker (Matter and HomeKit,
 * say) while scanning several at once. The kept device gains the others' codes and anything
 * it's missing; the others go to Trash as a backup.
 */
export function MergeModal({ devices, areas, onClose, onMerged }: MergeModalProps) {
  const [keepId, setKeepId] = useState(
    () => [...devices].sort((a, b) => completeness(b) - completeness(a))[0]!.id
  );
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const keep = devices.find((d) => d.id === keepId)!;
  const others = devices.filter((d) => d.id !== keepId);
  const codeKeys = new Set(devices.flatMap((d) => d.codes.map((c) => `${c.protocol}:${c.qrPayload ?? c.manualCode}`)));
  const protocols = [...new Set(devices.flatMap((d) => d.codes.map((c) => c.protocol)))];
  const tooMany = codeKeys.size > MAX_CODES_PER_DEVICE;
  const areaName = (id: string | null) => (id ? areas.find((r) => r.id === id)?.name : null);

  const merge = async () => {
    setMerging(true);
    setError(null);
    try {
      const merged = await api.mergeDevices(
        keepId,
        others.map((d) => d.id)
      );
      onMerged(merged, others.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge these devices');
      setMerging(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-title"
        className="bg-white dark:bg-night-850 border border-slate-200 dark:border-night-700 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="merge-title" className="text-base font-semibold">
              Merge {devices.length} devices
            </h3>
            <p className="text-slate-500 dark:text-slate-400">
              For one device saved twice, like its Matter and HomeKit stickers scanned separately.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-night-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div role="alert" className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        <fieldset className="space-y-2">
          <legend className="font-semibold mb-1.5">Keep</legend>
          {devices.map((d) => (
            <label
              key={d.id}
              className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer ${
                d.id === keepId
                  ? 'border-brand-500 bg-brand-500/10'
                  : 'border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800'
              }`}
            >
              <input
                type="radio"
                name="merge-keep"
                checked={d.id === keepId}
                onChange={() => setKeepId(d.id)}
                className="accent-brand-600"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-sm truncate">{titleOf(d)}</span>
                <span className="block text-slate-500 dark:text-slate-400 truncate">
                  {[areaName(d.areaId), d.manufacturer, d.model].filter(Boolean).join(' · ') || 'No details yet'}
                </span>
              </span>
              <ProtocolBadges device={d} />
            </label>
          ))}
        </fieldset>

        <div className="rounded-xl p-3 bg-slate-50 dark:bg-night-800 border border-slate-200 dark:border-night-700 space-y-1">
          <div className="font-semibold">
            {titleOf(keep)} will have {codeKeys.size} {codeKeys.size === 1 ? 'code' : 'codes'} (
            {protocols.map((p) => PROTOCOL_LABELS[p]).join(', ')})
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            Details it's missing come from the {others.length === 1 ? 'other device' : 'others'}, and notes and tags
            are combined. The {others.length === 1 ? 'other device goes' : `other ${others.length} go`} to Trash as a
            backup.
          </p>
          {tooMany && (
            <p className="text-red-600 dark:text-red-400">
              That's more than {MAX_CODES_PER_DEVICE} codes, the most one device can hold.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-lg border border-slate-300 dark:border-night-600 bg-slate-50 dark:bg-night-800 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void merge()}
            disabled={merging || tooMany}
            className="h-11 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <Merge className="w-4 h-4" aria-hidden="true" />
            {merging ? 'Merging…' : 'Merge'}
          </button>
        </div>
      </div>
    </div>
  );
}
