import { deviceTitle, plural, type TrashedDevice } from '@pairbasket/shared';
import { RotateCcw, Trash2 } from 'lucide-react';
import { Button, IconButton } from '../Button.js';
import { EmptyState } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import type { Banner } from './useBanner.js';
import { useEmptyTrash, usePurgeTrashed, useRestoreDevices } from '../../lib/mutations.js';
import { useTrash } from '../../lib/queries.js';
import { Notice } from '../Notice.js';

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Settings › Trash: restore a device, delete one for good, or empty it. */
export function TrashSection({ retentionDays, banner }: { retentionDays: number; banner: Banner }) {
  const confirm = useConfirm();
  const trash = useTrash();
  const items = trash.data ?? null;
  const restoreDevices = useRestoreDevices();
  const purgeTrashed = usePurgeTrashed();
  const emptyTrash = useEmptyTrash();
  // A device being restored or deleted can't be acted on again until that's done; while
  // Trash is being emptied, none can.
  const busy = (id: string) =>
    emptyTrash.isPending ||
    (restoreDevices.isPending && restoreDevices.variables.includes(id)) ||
    (purgeTrashed.isPending && purgeTrashed.variables === id);

  const restore = (item: TrashedDevice) =>
    banner.runAction('Restore failed', async () => {
      const res = await restoreDevices.mutateAsync([item.id]);
      if (res.conflicts.length > 0) {
        throw new Error(`${deviceTitle(item)} can't be restored: another device already uses the same pairing code.`);
      }
      banner.setMessage(`Restored ${deviceTitle(item)}.`);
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
      await purgeTrashed.mutateAsync(item.id);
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
      const res = await emptyTrash.mutateAsync();
      banner.setMessage(`Permanently deleted ${plural(res.purged, 'device')}.`);
    });
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted max-w-md">
          Deleted devices stay here for {plural(retentionDays, 'day')}, with their photos, then are removed for good.
        </p>
        {items && items.length > 0 && (
          <Button
            onClick={() => void emptyAll()}
            disabled={emptyTrash.isPending || restoreDevices.isPending || purgeTrashed.isPending}
            variant="danger-soft"
            size="sm">
            <Trash2 className="w-3.5 h-3.5" /> Empty Trash
          </Button>
        )}
      </div>

      {trash.error ? (
        <Notice>{trash.error.message || 'Could not load Trash'}</Notice>
      ) : trash.isPending ? (
        <div className="py-6 text-center text-muted">Loading…</div>
      ) : !items || items.length === 0 ? (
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
                <Button onClick={() => void restore(item)} disabled={busy(item.id)} variant="primary" size="sm">
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </Button>
                <IconButton
                  onClick={() => void purge(item)}
                  disabled={busy(item.id)}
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
