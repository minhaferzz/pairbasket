import { plural, type Tag } from '@pairbasket/shared';
import { Check, Pencil, X } from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '../Button.js';
import { EmptyState } from '../Card.js';
import { useConfirm } from '../Confirm.js';
import type { Banner } from './useBanner.js';
import { useDeleteTag, useRenameTag } from '../../lib/mutations.js';
import { NONE, useDeviceList, useTags } from '../../lib/queries.js';

/**
 * Settings › Tags: each tag with how many devices carry it. Renaming one onto another tag's
 * name merges the two, which asks first.
 */
export function TagsSection({ banner }: { banner: Banner }) {
  const tagsQuery = useTags();
  const tags = tagsQuery.data ?? NONE;
  const devices = useDeviceList();
  const confirm = useConfirm();
  const renameTag = useRenameTag();
  const deleteTag = useDeleteTag();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const countOf = (tag: Tag) => devices.filter((d) => d.tags.some((t) => t.id === tag.id)).length;

  const rename = async (tag: Tag, raw: string) => {
    const name = raw.trim();
    if (renameTag.isPending) return;
    if (!name || name === tag.name) {
      setEditing(null);
      return;
    }
    const target = tags.find((t) => t.id !== tag.id && t.name.toLowerCase() === name.toLowerCase());
    if (
      target &&
      !(await confirm({
        title: `Merge “${tag.name}” into “${target.name}”?`,
        message: `${plural(countOf(tag), 'device')} tagged “${tag.name}” will be tagged “${target.name}” instead, and “${tag.name}” goes away.`,
        confirmLabel: 'Merge',
      }))
    ) {
      return;
    }
    void banner.runAction('Failed to rename tag', async () => {
      const res = await renameTag.mutateAsync({ id: tag.id, name });
      setEditing(null);
      banner.setMessage(
        res.merged ? `Merged “${tag.name}” into “${res.name}”.` : `Renamed “${tag.name}” to “${res.name}”.`
      );
    });
  };

  const del = async (tag: Tag) => {
    const affected = countOf(tag);
    const confirmed = await confirm({
      title: `Delete the tag “${tag.name}”?`,
      message: affected > 0 ? `It will be removed from ${plural(affected, 'device')}.` : undefined,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction('Failed to delete tag', async () => {
      await deleteTag.mutateAsync(tag.id);
    });
  };

  if (tagsQuery.isPending) return <div className="py-6 text-center text-muted">Loading…</div>;
  if (tags.length === 0) return <EmptyState>No tags yet. Add them while adding or editing a device.</EmptyState>;

  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {tags.map((t) => {
        const count = countOf(t);
        const isEditing = editing?.id === t.id;
        return (
          <li
            key={t.id}
            className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-subtle border ${
              isEditing ? 'border-brand-500' : 'border-line'
            }`}>
            {isEditing ? (
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ id: t.id, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditing(null);
                  if (e.key === 'Enter') {
                    // Ends the key press here: renaming onto another tag opens a
                    // confirmation, whose Cancel takes focus and would get the Enter.
                    e.preventDefault();
                    void rename(t, editing.name);
                  }
                }}
                aria-label={`New name for ${t.name}`}
                autoFocus
                className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
              />
            ) : (
              <span className="min-w-0 flex items-baseline gap-2">
                <span className="truncate font-medium">{t.name}</span>
                <span className={`shrink-0 ${count ? 'text-muted' : 'text-amber-600 dark:text-amber-400'}`}>
                  {count ? plural(count, 'device') : 'Unused'}
                </span>
              </span>
            )}
            <div className="flex items-center gap-1 shrink-0">
              {isEditing ? (
                <>
                  <IconButton
                    onClick={() => void rename(t, editing.name)}
                    disabled={renameTag.isPending}
                    tone="success"
                    label="Save">
                    <Check className="w-4 h-4" />
                  </IconButton>
                  <IconButton onClick={() => setEditing(null)} label="Cancel">
                    <X className="w-4 h-4" />
                  </IconButton>
                </>
              ) : (
                <>
                  <IconButton
                    onClick={() => setEditing({ id: t.id, name: t.name })}
                    title="Rename tag"
                    tone="brand"
                    label={`Rename tag ${t.name}`}>
                    <Pencil className="w-4 h-4" />
                  </IconButton>
                  <IconButton
                    onClick={() => void del(t)}
                    disabled={deleteTag.isPending && deleteTag.variables === t.id}
                    title="Delete tag"
                    tone="danger"
                    label={`Delete tag ${t.name}`}>
                    <X className="w-4 h-4" />
                  </IconButton>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
