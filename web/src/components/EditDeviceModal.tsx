import type { Category, Device, Room } from '@mattervault/shared';
import { Upload, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { resizeImageForUpload } from '../lib/qrScanner.js';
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
      });

      if (stickerFile) {
        const resized = await resizeImageForUpload(stickerFile);
        await api.uploadDeviceImage(device.id, 'sticker', resized, 'sticker.jpg');
      }

      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes');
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
        onSubmit={handleSave}
        className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Edit Device</h3>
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
      </form>
    </div>
  );
}
