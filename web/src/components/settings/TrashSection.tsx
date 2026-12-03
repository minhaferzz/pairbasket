import { deviceTitle, plural, type TrashedDevice } from '@pairbasket/shared';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../../lib/api.js';
import { Button, IconButton } from '../Button.js';
import { EmptyState } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import type { Banner } from './useBanner.js';
import { useQueryClient } from '@tanstack/react-query';
import { keys, useTrash } from '../../lib/queries.js';
import { Notice } from '../Notice.js';

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Settings › Trash: restore a device, delete one for good, or empty it. */
export function TrashSection({
  retentionDays,
  banner,
  onChanged,
}: {
  retentionDays: number;
  banner: Banner;
  onChanged: () => void;
}) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const trash = useTrash();
  const items = trash.data ?? null;
  const reload = () => queryClient.invalidateQueries({ queryKey: keys.trash });

  const restore = (item: TrashedDevice) =>
    banner.runAction('Restore failed', async () => {
      const res = await api.restoreDevices([item.id]);
      if (res.conflicts.length > 0) {
        throw new Error(`${deviceTitle(item)} can't be restored: another device already uses the same pairing code.`);
      }
      banner.setMessage(`Restored ${deviceTitle(item)}.`);
      await reload();
      onChanged();
    });

  const purge = async (item: TrashedDevice) => {
    const confirmed = await confirm({
      title: `Permanently delete ${deviceTitle(item)}?`,
      message: 'Its pairing code and photos will be gone for good. This cannot be undone.',
      confirmLabel: 'Delete for good',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction('Delete failed', async () => {
      await api.purgeTrashedDevice(item.id);
      await reload();
      onChanged();
    });
  };

  const emptyAll = async () => {
    const confirmed = await confirm({
      title: `Permanently delete all ${plural(items?.length ?? 0, 'device')} in Trash?`,
      message: 'Their pairing codes and photos will be gone for good. This cannot be undone.',
      confirmLabel: 'Empty Trash',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction('Could not empty Trash', async () => {
      const res = await api.emptyTrash();
      banner.setMessage(`Permanently deleted ${plural(res.purged, 'device')}.`);
      await reload();
      onChanged();
    });
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted max-w-md">
          Deleted devices stay here for {plural(retentionDays, 'day')}, with their photos, then are removed for good.
        </p>
        {items && items.length > 0 && (
          <Button onClick={() => void emptyAll()} variant="danger-soft" size="sm">
            <Trash2 className="w-3.5 h-3.5" /> Empty Trash
          </Button>
        )}
      </div>

      {trash.error ? (
        <Notice>{trash.error.message || 'Could not load Trash'}</Notice>
      ) : items === null ? (
        <div className="py-6 text-center text-muted">Loading…</div>
      ) : items.length === 0 ? (
        <EmptyState>Trash is empty.</EmptyState>
      ) : (
        <div className="divide-y divide-line border border-line rounded-xl">
          {items.map((item) => (
            <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium truncate">{deviceTitle(item)}</div>
                <div className="text-[11px] text-muted">
                  {item.codes[0] && <span className="font-mono">{item.codes[0].manualCode} · </span>}
                  Deleted {formatDate(item.deletedAt)} · removed for good {formatDate(item.purgeAt)}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button onClick={() => void restore(item)} variant="primary" size="sm">
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </Button>
                <IconButton
                  onClick={() => void purge(item)}
                  title="Delete permanently"
                  tone="danger"
                  label={`Delete ${deviceTitle(item)} permanently`}>
                  <Trash2 className="w-4 h-4" />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
