import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Select } from './Select.js';
import { Button, TextButton } from './Button.js';
import { TextInput } from './Field.js';

interface TaxonomyOption {
  id: string;
  name: string;
}

interface TaxonomySelectProps {
  label: string;
  emptyOptionLabel?: string;
  /** Extra choices listed above the empty option, e.g. Bulk Edit's "Keep unchanged". */
  leadingOptions?: TaxonomyOption[];
  options: TaxonomyOption[];
  value: string;
  onChange: (nextId: string) => void;
  onCreate: (name: string) => Promise<TaxonomyOption>;
}

export function TaxonomySelect({
  label,
  emptyOptionLabel = 'Unassigned',
  leadingOptions = [],
  options,
  value,
  onChange,
  onCreate,
}: TaxonomySelectProps) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    const trimmed = draftName.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const created = await onCreate(trimmed);
      onChange(created.id);
      setDraftName('');
      setCreating(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to create ${label.toLowerCase()}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="font-medium">{label}</label>
        <TextButton
          onClick={() => {
            setCreating((c) => !c);
            setError(null);
          }}
          className="text-[11px]">
          {creating ? (
            <>
              <X className="w-3 h-3" />
              <span>Cancel</span>
            </>
          ) : (
            <>
              <Plus className="w-3 h-3" />
              <span>New</span>
            </>
          )}
        </TextButton>
      </div>

      {creating ? (
        <div className="space-y-1">
          <div className="flex gap-1.5">
            <TextInput
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreate();
                } else if (e.key === 'Escape') {
                  // Backs out of the new name only, not the dialog the picker is in.
                  e.preventDefault();
                  setCreating(false);
                }
              }}
              placeholder={`New ${label.toLowerCase()}...`}
              autoFocus
              className="flex-1 min-w-0"
            />
            <Button
              disabled={busy || !draftName.trim()}
              onClick={() => void handleCreate()}
              variant="primary"
              className="shrink-0">
              Add
            </Button>
          </div>
          {error && <div className="text-[11px] text-red-600 dark:text-red-400">{error}</div>}
        </div>
      ) : (
        <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
          {leadingOptions.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.name}
            </option>
          ))}
          <option value="">{emptyOptionLabel}</option>
          {options.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.name}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
