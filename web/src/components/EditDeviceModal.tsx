import type { Category, Device, PairingCode, ParseResponse, Room } from '@mattervault/shared';
import { ArrowLeft, Plus, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiClientError, api } from '../lib/api.js';
import { resizeImageForUpload } from '../lib/qrScanner.js';
import { CodeCapture, duplicateNote } from './CodeCapture.js';
import { CodeTile } from './CodeTile.js';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';

interface EditDeviceModalProps {
  device: Device;
  rooms: Room[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  onTaxonomyChanged: () => void;
}

export function EditDeviceModal({
  device,
  rooms,
  categories,
  onClose,
  onSaved,
  onTaxonomyChanged,
}: EditDeviceModalProps) {
  const [name, setName] = useState(device.name ?? '');
  const [roomId, setRoomId] = useState(device.roomId ?? '');
  const [categoryId, setCategoryId] = useState(device.categoryId ?? '');
  const [locationDetail, setLocationDetail] = useState(device.locationDetail ?? '');
  const [manufacturer, setManufacturer] = useState(device.manufacturer ?? '');
  const [model, setModel] = useState(device.model ?? '');
  const [serialNumber, setSerialNumber] = useState(device.serialNumber ?? '');
  const [status, setStatus] = useState<'active' | 'storage' | 'retired'>(device.status);
  const [tagsText, setTagsText] = useState(device.tags.map((t) => t.name).join(', '));
  const [notes, setNotes] = useState(device.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stickerFile, setStickerFile] = useState<Blob | null>(null);
  // Codes: the saved ones still kept, plus new ones. Both apply only when Save is pressed.
  const [keptCodes, setKeptCodes] = useState<PairingCode[]>(device.codes);
  const [newCodes, setNewCodes] = useState<ParseResponse[]>([]);
  // "Add another code" swaps the dialog to the full-size scanner; the form keeps its state.
  const [addingCode, setAddingCode] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.scrollTo?.({ top: 0 });
  }, [addingCode]);
  const codeCount = keptCodes.length + newCodes.length;
  const codesChanged = newCodes.length > 0 || keptCodes.length !== device.codes.length;

  const handleNewCode = (res: ParseResponse) => {
    const key = (protocol: string, payload: string) => `${protocol}:${payload}`;
    const incoming = key(res.code.protocol, res.code.qrPayload ?? res.code.manualCode);
    const listed = [
      ...keptCodes.map((c) => key(c.protocol, c.qrPayload ?? c.manualCode)),
      ...newCodes.map((c) => key(c.code.protocol, c.code.qrPayload ?? c.code.manualCode)),
    ];
    if (listed.includes(incoming) || (res.duplicateDeviceId === device.id && res.duplicateBlocking)) {
      setError('That code is already on this device.');
      return;
    }
    if (res.duplicateDeviceId && res.duplicateBlocking) {
      setError("That code is already in your vault, so it can't be added again.");
      return;
    }
    setError(null);
    setNewCodes((prev) => [...prev, res]);
    setAddingCode(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const tagNames = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await api.updateDevice(device.id, {
        name: name.trim() || null,
        roomId: roomId || null,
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
          ? 'One of the new codes is already in your vault.'
          : err instanceof Error
            ? err.message
            : 'Failed to save changes'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      // Pinned to the top on phones, like Add, so the scanner sits high and doesn't jump.
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        ref={formRef}
        onSubmit={handleSave}
        className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">{addingCode ? 'Add another code' : 'Edit Device'}</h3>
            {addingCode && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                For {device.name || device.model || device.manufacturer || 'this device'} · saved when you press Save
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        {addingCode ? (
          <>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAddingCode(false);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to the device
            </button>
            <CodeCapture
              active={addingCode}
              ownDeviceId={device.id}
              onCode={handleNewCode}
              onStatus={() => {}}
              onError={setError}
              continueLabel="Add to this device"
            />
          </>
        ) : (
          <>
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
                        className="px-2 py-2 font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                      >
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
                      className="px-2 py-2 font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                    >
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
                className="h-11 w-full rounded-xl border border-dashed border-slate-300 dark:border-[#334155] text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:border-blue-500"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add another code
              </button>
              {newCodes.length > 0 && (
                <p className="text-orange-700 dark:text-orange-300">New codes are saved when you press Save.</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Device Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optional — defaults to device model"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <TaxonomySelect
                label="Room"
                options={rooms}
                value={roomId}
                onChange={setRoomId}
                onCreate={async (roomName) => {
                  const created = await api.createRoom({ name: roomName });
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
                <label className="block font-medium mb-1">Location Detail</label>
                <input
                  type="text"
                  value={locationDetail}
                  onChange={(e) => setLocationDetail(e.target.value)}
                  placeholder="e.g., Behind TV console, top outlet"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Manufacturer</label>
                <input
                  type="text"
                  value={manufacturer}
                  onChange={(e) => setManufacturer(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Model</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Serial Number</label>
                <input
                  type="text"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] font-mono"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Status</label>
                <Select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'active' | 'storage' | 'retired')}
                  aria-label="Status"
                >
                  <option value="active">Active</option>
                  <option value="storage">In Storage</option>
                  <option value="retired">Retired</option>
                </Select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="Thread, Home Assistant, Apple Home"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Notes / Factory Reset Instructions</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Hold button 5s until LED flashes..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium mb-1">Attach / Replace Sticker Photo</label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] cursor-pointer">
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

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#263148]">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#263148] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
