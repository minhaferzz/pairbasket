import { plural, type Category, type Area } from '@pairbasket/shared';
import { useId, useState } from 'react';
import { api } from '../lib/api.js';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { TagInput, type TagSuggestion } from './TagInput.js';
import { Modal, ModalHeader } from './Modal.js';
import { Button } from './Button.js';
import { Notice } from './Notice.js';
import { Field } from './Field.js';
import { useRefresh } from '../lib/queries.js';

interface BulkEditModalProps {
  /** The vault's tags with how many devices have each, suggested while typing tags. */
  tagSuggestions?: TagSuggestion[];
  selectedIds: string[];
  areas: Area[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}

const UNCHANGED = '__unchanged__';
const KEEP_UNCHANGED = [{ id: UNCHANGED, name: 'Keep unchanged' }];

export function BulkEditModal({
  selectedIds,
  areas,
  categories,
  onClose,
  onSaved,
  tagSuggestions = [],
}: BulkEditModalProps) {
  const refresh = useRefresh();
  const fieldId = useId();
  const [areaValue, setAreaValue] = useState<string>(UNCHANGED);
  const [categoryValue, setCategoryValue] = useState<string>(UNCHANGED);
  const [statusValue, setStatusValue] = useState<string>(UNCHANGED);
  const [addTags, setAddTags] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // TaxonomySelect selects the new entry and shows any error inline.
  const handleCreateArea = async (name: string) => {
    const created = await api.createArea({ name });
    void refresh('areas');
    return created;
  };

  const handleCreateCategory = async (name: string) => {
    const created = await api.createCategory({ name });
    void refresh('categories');
    return created;
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (areaValue === UNCHANGED && categoryValue === UNCHANGED && statusValue === UNCHANGED && addTags.length === 0) {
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
        ...(statusValue !== UNCHANGED ? { status: statusValue as 'active' | 'storage' | 'retired' } : {}),
        ...(addTags.length > 0 ? { addTags } : {}),
      });
      void refresh('devices');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="bulk-edit-title" className="max-w-md">
      <form onSubmit={handleApply} className="p-5 space-y-4">
        <ModalHeader
          id="bulk-edit-title"
          title={`Bulk edit (${plural(selectedIds.length, 'device')})`}
          subtitle="Only fields you change will be updated."
          onClose={onClose}
        />

        {error && <Notice>{error}</Notice>}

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
          <Field htmlFor={`${fieldId}-status`} label="Status">
            <Select id={`${fieldId}-status`} value={statusValue} onChange={(e) => setStatusValue(e.target.value)}>
              <option value={UNCHANGED}>Keep unchanged</option>
              <option value="active">Active</option>
              <option value="storage">In storage</option>
              <option value="retired">Retired</option>
            </Select>
          </Field>

          {/* Append Tags */}
          <Field htmlFor="bulk-add-tags" label="Add tags" hint="(kept alongside existing ones)">
            <TagInput
              id="bulk-add-tags"
              value={addTags}
              onChange={setAddTags}
              suggestions={tagSuggestions}
              placeholder="Thread, Home Assistant"
            />
          </Field>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-line">
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button type="submit" disabled={saving} variant="primary">
            {saving ? 'Applying...' : 'Apply changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
