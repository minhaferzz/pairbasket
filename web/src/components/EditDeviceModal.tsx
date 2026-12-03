import {
  ApiClientError,
  type Category,
  type Device,
  type PairingCode,
  type ParseResponse,
  type Area,
} from '@pairbasket/shared';
import { Plus, Upload, X } from 'lucide-react';
import { useId, useState } from 'react';
import { api } from '../lib/api.js';
import { resizeImageForUpload } from '../lib/qrScanner.js';
import { AddScanModal } from './AddScanModal.js';
import { duplicateNote } from './CodeCapture.js';
import { CodeTile } from './CodeTile.js';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { TagInput, type TagSuggestion } from './TagInput.js';
import { Modal } from './Modal.js';

interface EditDeviceModalProps {
  /** The vault's tags with how many devices have each, suggested while typing tags. */
  tagSuggestions?: TagSuggestion[];
  device: Device;
  areas: Area[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  onTaxonomyChanged: () => void;
  /** The built-in HTTPS port, for the live camera when adding a code over plain HTTP. */
  httpsPort?: number | null;
  /** Open with "Add a code" showing (after switching to HTTPS from here). */
  startAddingCode?: boolean;
}

export function EditDeviceModal({
  device,
  areas,
  categories,
  onClose,
  onSaved,
  onTaxonomyChanged,
  httpsPort,
  startAddingCode = false,
  tagSuggestions = [],
}: EditDeviceModalProps) {
  // Ties each label to its field, so a screen reader reads the label and a click focuses the field.
  const fieldId = useId();
  const [name, setName] = useState(device.name ?? '');
  const [areaId, setAreaId] = useState(device.areaId ?? '');
  const [categoryId, setCategoryId] = useState(device.categoryId ?? '');
  const [locationDetail, setLocationDetail] = useState(device.locationDetail ?? '');
  const [manufacturer, setManufacturer] = useState(device.manufacturer ?? '');
  const [model, setModel] = useState(device.model ?? '');
  const [serialNumber, setSerialNumber] = useState(device.serialNumber ?? '');
  const [status, setStatus] = useState<'active' | 'storage' | 'retired'>(device.status);
  const [tags, setTags] = useState<string[]>(device.tags.map((t) => t.name));
  const [notes, setNotes] = useState(device.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stickerFile, setStickerFile] = useState<Blob | null>(null);
  // Codes: the saved ones still kept, plus new ones. Both apply only when Save is pressed.
  const [keptCodes, setKeptCodes] = useState<PairingCode[]>(device.codes);
  const [newCodes, setNewCodes] = useState<ParseResponse[]>([]);
  // "Add another code" opens the Add dialog for this device; the code waits here for Save.
  const [addingCode, setAddingCode] = useState(startAddingCode);
  const codeCount = keptCodes.length + newCodes.length;
  const codesChanged = newCodes.length > 0 || keptCodes.length !== device.codes.length;

  // Called by the Add dialog; a thrown error is shown there and the dialog stays open.
  const handleNewCode = (res: ParseResponse) => {
    const key = (protocol: string, payload: string) => `${protocol}:${payload}`;
    const incoming = key(res.code.protocol, res.code.qrPayload ?? res.code.manualCode);
    const listed = [
      ...keptCodes.map((c) => key(c.protocol, c.qrPayload ?? c.manualCode)),
      ...newCodes.map((c) => key(c.code.protocol, c.code.qrPayload ?? c.code.manualCode)),
    ];
    if (listed.includes(incoming)) throw new Error('That code is already on this device.');
    if (res.duplicateDeviceId && res.duplicateBlocking && res.duplicateDeviceId !== device.id) {
      throw new Error("That code is already saved, so it can't be added again.");
    }
    setError(null);
    setNewCodes((prev) => [...prev, res]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const tagNames = tags;

      await api.updateDevice(device.id, {
        name: name.trim() || null,
        areaId: areaId || null,
        categoryId: categoryId || null,
        locationDetail: locationDetail.trim() || null,
        manufacturer: manufacturer.trim() || null,
        model: model.trim() || null,
        serialNumber: serialNumber.trim() || null,
        status,
        tagNames,
        notes: notes || null,
        ...(codesChanged
          ? {
              codes: [
                ...keptCodes.map((c) => ({ id: c.id })),
                ...newCodes.map((c) => ({
                  payload: c.code.qrPayload ?? c.code.manualCode,
                  protocol: c.code.protocol,
                })),
              ],
            }
          : {}),
      });

      if (stickerFile) {
        const resized = await resizeImageForUpload(stickerFile);
        await api.uploadDeviceImage(device.id, 'sticker', resized, 'sticker.jpg');
      }

      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.status === 409
          ? 'One of the new codes is already saved.'
          : err instanceof Error
            ? err.message
            : 'Failed to save changes'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal onClose={onClose} labelledBy="edit-device-title" className="max-w-lg">
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 id="edit-device-title" className="text-base font-semibold">
              Edit device
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-night-800 text-slate-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pairing codes</span>
              <span className="text-slate-500 dark:text-slate-400">
                {codeCount} {codeCount === 1 ? 'code' : 'codes'}
                {newCodes.length > 0 ? ` · ${newCodes.length} unsaved` : ''}
              </span>
            </div>
            {keptCodes.map((c) => (
              <CodeTile
                key={c.id}
                code={c}
                action={
                  codeCount > 1 ? (
                    <button
                      type="button"
                      onClick={() => setKeptCodes((prev) => prev.filter((k) => k.id !== c.id))}
                      className="px-2 py-2 font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer">
                      Remove
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[5.5rem] text-right">
                      Only code: can't be removed
                    </span>
                  )
                }
              />
            ))}
            {newCodes.map((c, i) => (
              <CodeTile
                key={`new-${c.code.protocol}-${c.code.qrPayload ?? c.code.manualCode}`}
                code={c.code}
                isNew
                warning={duplicateNote(c, device.id)}
                action={
                  <button
                    type="button"
                    onClick={() => setNewCodes((prev) => prev.filter((_, j) => j !== i))}
                    className="px-2 py-2 font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer">
                    Remove
                  </button>
                }
              />
            ))}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAddingCode(true);
              }}
              className="h-11 w-full rounded-xl border border-dashed border-slate-300 dark:border-night-600 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:border-brand-500">
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add another code
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label htmlFor={`${fieldId}-name`} className="block font-medium mb-1">
                Device name
              </label>
              <input
                id={`${fieldId}-name`}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional — defaults to device model"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
              />
            </div>

            <TaxonomySelect
              label="Area"
              options={areas}
              value={areaId}
              onChange={setAreaId}
              onCreate={async (areaName) => {
                const created = await api.createArea({ name: areaName });
                onTaxonomyChanged();
                return created;
              }}
            />

            <TaxonomySelect
              label="Category"
              options={categories}
              value={categoryId}
              onChange={setCategoryId}
              onCreate={async (catName) => {
                const created = await api.createCategory({ name: catName });
                onTaxonomyChanged();
                return created;
              }}
            />

            <div className="sm:col-span-2">
              <label htmlFor={`${fieldId}-location`} className="block font-medium mb-1">
                Location detail
              </label>
              <input
                id={`${fieldId}-location`}
                type="text"
                value={locationDetail}
                onChange={(e) => setLocationDetail(e.target.value)}
                placeholder="e.g., Behind TV console, top outlet"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-manufacturer`} className="block font-medium mb-1">
                Manufacturer
              </label>
              <input
                id={`${fieldId}-manufacturer`}
                type="text"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-model`} className="block font-medium mb-1">
                Model
              </label>
              <input
                id={`${fieldId}-model`}
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-serial`} className="block font-medium mb-1">
                Serial number
              </label>
              <input
                id={`${fieldId}-serial`}
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 font-mono field-focus"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-status`} className="block font-medium mb-1">
                Status
              </label>
              <Select
                id={`${fieldId}-status`}
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'storage' | 'retired')}
                aria-label="Status">
                <option value="active">Active</option>
                <option value="storage">In storage</option>
                <option value="retired">Retired</option>
              </Select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="edit-device-tags" className="block font-medium mb-1">
                Tags
              </label>
              <TagInput
                id="edit-device-tags"
                value={tags}
                onChange={setTags}
                suggestions={tagSuggestions}
                placeholder="Thread, Home Assistant, Apple Home"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor={`${fieldId}-notes`} className="block font-medium mb-1">
                Notes / factory reset instructions
              </label>
              <textarea
                id={`${fieldId}-notes`}
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Hold button 5s until LED flashes..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 field-focus"
              />
            </div>

            <div className="sm:col-span-2">
              <p className="block font-medium mb-1">Attach / replace sticker photo</p>
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-night-700 bg-slate-50 dark:bg-night-800 cursor-pointer">
                <Upload className="w-4 h-4 text-slate-500" />
                <span className="text-slate-600 dark:text-slate-300">
                  {stickerFile ? 'New sticker photo selected (resized on save)' : 'Choose photo...'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setStickerFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-night-700">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-night-700 cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 cursor-pointer">
              {saving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </form>
      </Modal>
      {/* Opens above the edit dialog: the browser's top layer stacks them, and Escape closes
          only this one. */}
      {addingCode && (
        <AddScanModal
          targetDevice={device}
          targetNote="saved when you press Save"
          httpsPort={httpsPort}
          switchNote="The page reloads: save other changes first, or they're lost."
          onAddCode={handleNewCode}
          onClose={() => setAddingCode(false)}
        />
      )}
    </>
  );
}
