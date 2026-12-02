import type { Category, Area } from '@pairbasket/shared';
import { X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { TagInput, type TagSuggestion } from './TagInput.js';

interface BulkEditModalProps {
  /** The vault's tags with how many devices have each, suggested while typing tags. */
  tagSuggestions?: TagSuggestion[];
  selectedIds: string[];
  areas: Area[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  onTaxonomyChanged: () => void;
}

const UNCHANGED = '__unchanged__';
const KEEP_UNCHANGED = [{ id: UNCHANGED, name: 'Keep unchanged' }];

export function BulkEditModal({
  selectedIds,
  areas,
  categories,
  onClose,
  onSaved,
  onTaxonomyChanged,
  tagSuggestions = [],
}: BulkEditModalProps) {
  const [areaValue, setAreaValue] = useState<string>(UNCHANGED);
  const [categoryValue, setCategoryValue] = useState<string>(UNCHANGED);
  const [statusValue, setStatusValue] = useState<string>(UNCHANGED);
  const [addTags, setAddTags] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // TaxonomySelect selects the new entry and shows any error inline.
  const handleCreateArea = async (name: string) => {
    const created = await api.createArea({ name });
    onTaxonomyChanged();
    return created;
  };

  const handleCreateCategory = async (name: string) => {
    const created = await api.createCategory({ name });
    onTaxonomyChanged();
    return created;
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      areaValue === UNCHANGED &&
      categoryValue === UNCHANGED &&
      statusValue === UNCHANGED &&
      addTags.length === 0
    ) {
      setError('Choose at least one field to update.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.bulkUpdateDevices({
        ids: selectedIds,
        ...(areaValue !== UNCHANGED ? { areaId: areaValue || null } : {}),
        ...(categoryValue !== UNCHANGED ? { categoryId: categoryValue || null } : {}),
        ...(statusValue !== UNCHANGED
          ? { status: statusValue as 'active' | 'storage' | 'retired' }
          : {}),
        ...(addTags.length > 0 ? { addTags } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleApply}
        className="bg-white dark:bg-night-850 border border-slate-200 dark:border-night-700 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">
              Bulk edit ({selectedIds.length} device{selectedIds.length === 1 ? '' : 's'})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Only fields you change will be updated.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-night-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <TaxonomySelect
            label="Area"
            emptyOptionLabel="Clear area (Unassigned)"
            leadingOptions={KEEP_UNCHANGED}
            options={areas}
            value={areaValue}
            onChange={setAreaValue}
            onCreate={handleCreateArea}
          />

          <TaxonomySelect
            label="Category"
            emptyOptionLabel="Clear category"
            leadingOptions={KEEP_UNCHANGED}
            options={categories}
            value={categoryValue}
            onChange={setCategoryValue}
            onCreate={handleCreateCategory}
          />

          {/* Status */}
          <div>
            <label className="block font-medium mb-1">Status</label>
            <Select value={statusValue} onChange={(e) => setStatusValue(e.target.value)} aria-label="Status">
              <option value={UNCHANGED}>Keep unchanged</option>
              <option value="active">Active</option>
              <option value="storage">In storage</option>
              <option value="retired">Retired</option>
            </Select>
          </div>

          {/* Append Tags */}
          <div>
            <label htmlFor="bulk-add-tags" className="block font-medium mb-1">
              Add tags <span className="font-normal text-slate-500 dark:text-slate-400">(kept alongside existing ones)</span>
            </label>
            <TagInput
              id="bulk-add-tags"
              value={addTags}
              onChange={setAddTags}
              suggestions={tagSuggestions}
              placeholder="Thread, Home Assistant"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-night-700">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Applying...' : 'Apply changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
