import { MAX_CODES_PER_DEVICE, deviceTitle, type Device } from '@pairbasket/shared';
import { Merge } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { PROTOCOL_LABELS } from '../lib/codes.js';
import { ProtocolBadges } from './DeviceCard.js';
import { Modal, ModalHeader } from './Modal.js';
import { Button } from './Button.js';
import { Notice } from './Notice.js';
import { useAreaList, useRefresh } from '../lib/queries.js';

interface MergeModalProps {
  devices: Device[];
  onClose: () => void;
  /** The merged device, and how many others went to Trash. */
  onMerged: (device: Device, removed: number) => void;
}

/** How much a device already has filled in: the best one to keep by default. */
const completeness = (d: Device) =>
  [d.name?.trim(), d.areaId, d.categoryId, d.manufacturer, d.model, d.notes, d.stickerImagePath].filter(Boolean)
    .length + d.tags.length;

/**
 * Merge several devices into one: for a device scanned once per sticker (Matter and HomeKit,
 * say) while scanning several at once. The kept device gains the others' codes and anything
 * it's missing; the others go to Trash as a backup.
 */
export function MergeModal({ devices, onClose, onMerged }: MergeModalProps) {
  const areas = useAreaList();
  const refresh = useRefresh();
  const [keepId, setKeepId] = useState(() => [...devices].sort((a, b) => completeness(b) - completeness(a))[0]!.id);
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
      // The others go to Trash, as a backup.
      void refresh('trash');
      onMerged(merged, others.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge these devices');
      setMerging(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="merge-title" className="max-w-md p-5 space-y-4 text-xs">
      <ModalHeader
        id="merge-title"
        title={`Merge ${devices.length} devices`}
        subtitle="For one device saved twice, like its Matter and HomeKit stickers scanned separately."
        onClose={onClose}
      />

      {error && <Notice>{error}</Notice>}

      <fieldset className="space-y-2">
        <legend className="font-semibold mb-1.5">Keep</legend>
        {devices.map((d) => (
          <label
            key={d.id}
            className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer ${
              d.id === keepId ? 'border-brand-500 bg-brand-500/10' : 'border-line bg-field'
            }`}>
            <input
              type="radio"
              name="merge-keep"
              checked={d.id === keepId}
              onChange={() => setKeepId(d.id)}
              className="accent-brand-600"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-sm truncate">{deviceTitle(d)}</span>
              <span className="block text-muted truncate">
                {[areaName(d.areaId), d.manufacturer, d.model].filter(Boolean).join(' · ') || 'No details yet'}
              </span>
            </span>
            <ProtocolBadges device={d} />
          </label>
        ))}
      </fieldset>

      <div className="rounded-xl p-3 bg-field border border-line space-y-1">
        <div className="font-semibold">
          {deviceTitle(keep)} will have {codeKeys.size} {codeKeys.size === 1 ? 'code' : 'codes'} (
          {protocols.map((p) => PROTOCOL_LABELS[p]).join(', ')})
        </div>
        <p className="text-muted">
          Details it's missing come from the {others.length === 1 ? 'other device' : 'others'}, and notes and tags are
          combined. The {others.length === 1 ? 'other device goes' : `other ${others.length} go`} to Trash as a backup.
        </p>
        {tooMany && (
          <p className="text-red-600 dark:text-red-400">
            That's more than {MAX_CODES_PER_DEVICE} codes, the most one device can hold.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1">
        <Button onClick={onClose} variant="secondary" size="lg">
          Cancel
        </Button>
        <Button onClick={() => void merge()} disabled={merging || tooMany} variant="primary" size="lg">
          <Merge className="w-4 h-4" aria-hidden="true" />
          {merging ? 'Merging…' : 'Merge'}
        </Button>
      </div>
    </Modal>
  );
}
