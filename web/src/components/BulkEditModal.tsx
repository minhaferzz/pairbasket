import { plural } from '@pairbasket/shared';
import { useId, useState } from 'react';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { TagInput } from './TagInput.js';
import { Modal, ModalHeader } from './Modal.js';
import { Button } from './Button.js';
import { Notice } from './Notice.js';
import { Field } from './Field.js';
import { useBulkUpdateDevices, useCreateArea, useCreateCategory } from '../lib/mutations.js';
import { useAreaList, useCategoryList, useTagSuggestions } from '../lib/queries.js';

interface BulkEditModalProps {
  selectedIds: string[];
  onClose: () => void;
  onSaved: () => void;
}

const UNCHANGED = '__unchanged__';
const KEEP_UNCHANGED = [{ id: UNCHANGED, name: 'Keep unchanged' }];

export function BulkEditModal({
  selectedIds,
  onClose,
  onSaved,
}: BulkEditModalProps) {
  const areas = useAreaList();
  const categories = useCategoryList();
  const tagSuggestions = useTagSuggestions();
  const fieldId = useId();
  const [areaValue, setAreaValue] = useState<string>(UNCHANGED);
  const [categoryValue, setCategoryValue] = useState<string>(UNCHANGED);
  const [statusValue, setStatusValue] = useState<string>(UNCHANGED);
  const [addTags, setAddTags] = useState<string[]>([]);

  const update = useBulkUpdateDevices();
  const createArea = useCreateArea();
  const createCategory = useCreateCategory();
  // "Choose at least one field" is checked here; a failed update is the save's own error.
  const [error, setError] = useState<string | null>(null);
  const shownError = error ?? (update.error ? update.error.message || 'Bulk update failed' : null);

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    if (areaValue === UNCHANGED && categoryValue === UNCHANGED && statusValue === UNCHANGED && addTags.length === 0) {
      setError('Choose at least one field to update.');
      return;
    }
    setError(null);
    update.mutate(
      {
        ids: selectedIds,
        ...(areaValue !== UNCHANGED ? { areaId: areaValue || null } : {}),
        ...(categoryValue !== UNCHANGED ? { categoryId: categoryValue || null } : {}),
        ...(statusValue !== UNCHANGED ? { status: statusValue as 'active' | 'storage' | 'retired' } : {}),
        ...(addTags.length > 0 ? { addTags } : {}),
      },
      { onSuccess: onSaved }
    );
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

        {shownError && <Notice>{shownError}</Notice>}

        <div className="space-y-3 text-xs">
          <TaxonomySelect
            label="Area"
            emptyOptionLabel="Clear area (Unassigned)"
            leadingOptions={KEEP_UNCHANGED}
            options={areas}
            value={areaValue}
            onChange={setAreaValue}
            onCreate={createArea.mutateAsync}
          />

          <TaxonomySelect
            label="Category"
            emptyOptionLabel="Clear category"
            leadingOptions={KEEP_UNCHANGED}
            options={categories}
            value={categoryValue}
            onChange={setCategoryValue}
            onCreate={createCategory.mutateAsync}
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
          <Button type="submit" disabled={update.isPending} variant="primary">
            {update.isPending ? 'Applying...' : 'Apply changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
