import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button, IconButton } from '../Button.js';
import { useConfirm } from '../Confirm.js';
import { TextInput } from '../Field.js';
import type { Banner } from './useBanner.js';
import { useNamedListSaves } from '../../lib/mutations.js';

interface Named {
  id: string;
  name: string;
}

interface NamedListSectionProps<T extends Named> {
  items: T[];
  /** One of them, in words: "area". */
  one: string;
  placeholder: string;
  /** What deleting one does to its devices, for the confirmation: "2 devices in it will become unassigned…". */
  describeDelete: (item: T) => string;
  /** Which list this is, for its saves. */
  kind: 'areas' | 'categories';
  banner: Banner;
}

/**
 * Settings › Areas and Settings › Categories: add one, rename one in place (Enter saves,
 * Escape cancels), or delete one after saying what happens to its devices.
 */
export function NamedListSection<T extends Named>({
  items,
  one,
  placeholder,
  describeDelete,
  kind,
  banner,
}: NamedListSectionProps<T>) {
  const confirm = useConfirm();
  const { create, rename, remove } = useNamedListSaves(kind);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    // Enter pressed twice adds it once.
    if (!name || create.isPending) return;
    void banner.runAction(`Failed to create ${one}`, async () => {
      await create.mutateAsync(name);
      setDraft('');
    });
  };

  const save = () => {
    const name = editing?.name.trim();
    if (!editing || !name || rename.isPending) return;
    void banner.runAction(`Failed to rename ${one}`, async () => {
      await rename.mutateAsync({ id: editing.id, name });
      setEditing(null);
    });
  };

  const del = async (item: T) => {
    const confirmed = await confirm({
      title: `Delete the ${one} “${item.name}”?`,
      message: describeDelete(item),
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    void banner.runAction(`Failed to delete ${one}`, async () => {
      await remove.mutateAsync(item.id);
    });
  };

  return (
    <div className="space-y-2.5">
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <TextInput
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={placeholder}
          aria-label={`New ${one} name`}
          size="sm"
          className="flex-1 min-w-40"
        />
        <Button type="submit" disabled={create.isPending} variant="primary" size="sm">
          <Plus className="w-3.5 h-3.5" /> Add
        </Button>
      </form>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
        {items.map((item) =>
          editing?.id === item.id ? (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-subtle border border-brand-500">
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ id: item.id, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditing(null);
                  if (e.key === 'Enter') save();
                }}
                aria-label={`New name for ${item.name}`}
                autoFocus
                className="flex-1 min-w-0 bg-transparent text-xs focus:outline-none"
              />
              <div className="flex items-center gap-1 shrink-0">
                <IconButton onClick={save} disabled={rename.isPending} tone="success" label="Save">
                  <Check className="w-4 h-4" />
                </IconButton>
                <IconButton onClick={() => setEditing(null)} label="Cancel">
                  <X className="w-4 h-4" />
                </IconButton>
              </div>
            </div>
          ) : (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-subtle border border-line">
              <span className="truncate font-medium">{item.name}</span>
              <div className="flex items-center gap-1 shrink-0">
                <IconButton
                  onClick={() => setEditing({ id: item.id, name: item.name })}
                  tone="brand"
                  label={`Rename ${one}`}>
                  <Pencil className="w-4 h-4" />
                </IconButton>
                <IconButton
                  onClick={() => void del(item)}
                  disabled={remove.isPending && remove.variables === item.id}
                  tone="danger"
                  label={`Delete ${one}`}>
                  <Trash2 className="w-4 h-4" />
                </IconButton>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
