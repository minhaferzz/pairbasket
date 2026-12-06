import {
  HOME_ASSISTANT_SOURCE,
  externalIdFor,
  ApiClientError,
  KEEP_LINK,
  deviceTitle,
  externalLinkChange,
  parseHomeAssistantDeviceId,
  type Device,
  type ExternalLinkDraft,
  type PairingCode,
  type ParseResponse,
} from '@pairbasket/shared';
import { Plus, Upload } from 'lucide-react';
import { useId, useState } from 'react';
import { AddScanModal } from './AddScanModal.js';
import { duplicateNote } from './CodeCapture.js';
import { ExternalLinkField } from './ExternalLinkField.js';
import { HomeAssistantFillAction } from './HomeAssistantFillAction.js';
import { CodeTile } from './CodeTile.js';
import { Select } from './Select.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { TagInput } from './TagInput.js';
import { Modal, ModalHeader } from './Modal.js';
import { Button, TextButton } from './Button.js';
import { Notice } from './Notice.js';
import { Field, TextArea, TextInput } from './Field.js';
import { useCreateArea, useCreateCategory, useUpdateDevice } from '../lib/mutations.js';
import { useAreaList, useCategoryList, useDeviceList, useServerSettings, useTagSuggestions } from '../lib/queries.js';

interface EditDeviceModalProps {
  device: Device;
  onClose: () => void;
  onSaved: () => void;
  /** The built-in HTTPS port, for the live camera when adding a code over plain HTTP. */
  httpsPort?: number | null;
  /** Open with "Add a code" showing (after switching to HTTPS from here). */
  startAddingCode?: boolean;
}

export function EditDeviceModal({
  device,
  onClose,
  onSaved,
  httpsPort,
  startAddingCode = false,
}: EditDeviceModalProps) {
  const update = useUpdateDevice();
  const createArea = useCreateArea();
  const createCategory = useCreateCategory();
  const areas = useAreaList();
  const categories = useCategoryList();
  const tagSuggestions = useTagSuggestions();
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
  const [error, setError] = useState<string | null>(null);
  // Its link to Home Assistant, and the ids from imports to forget: changed only when Save is pressed.
  const [link, setLink] = useState<ExternalLinkDraft>(KEEP_LINK);
  const [forgottenIds, setForgottenIds] = useState<string[]>([]);
  const devices = useDeviceList();
  const { data: settings } = useServerSettings();
  const haConnected = Boolean(settings?.homeAssistant?.url && settings.homeAssistant.hasToken);
  // The Home Assistant device it's linked to, or is being linked to: fills its blanks.
  const haDeviceId =
    link.kind === 'link'
      ? parseHomeAssistantDeviceId(link.text)
      : link.kind === 'keep'
        ? externalIdFor(device, HOME_ASSISTANT_SOURCE)
        : null;
  const linkedElsewhere = (deviceId: unknown) => {
    const other = devices.find((d) => d.id === deviceId);
    return other ? deviceTitle(other) : 'Another device';
  };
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
    setError(null);
    let linkChange: ReturnType<typeof externalLinkChange>;
    try {
      linkChange = externalLinkChange(link, forgottenIds);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    try {
      await update.mutateAsync({
        id: device.id,
        changes: {
          name: name.trim() || null,
          areaId: areaId || null,
          categoryId: categoryId || null,
          locationDetail: locationDetail.trim() || null,
          manufacturer: manufacturer.trim() || null,
          model: model.trim() || null,
          serialNumber: serialNumber.trim() || null,
          status,
          tagNames: tags,
          notes: notes || null,
          ...linkChange,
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
        },
        sticker: stickerFile,
      });
      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.code === 'EXTERNAL_ID_TAKEN'
          ? `${linkedElsewhere(err.details.existingDeviceId)} is already linked to that Home Assistant device.`
          : err instanceof ApiClientError && err.status === 409
            ? 'One of the new codes is already saved.'
            : err instanceof Error
              ? err.message
              : 'Failed to save changes'
      );
    }
  };

  return (
    <>
      <Modal onClose={onClose} labelledBy="edit-device-title" className="max-w-lg">
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <ModalHeader id="edit-device-title" title="Edit device" onClose={onClose} />

          {error && <Notice>{error}</Notice>}

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Pairing codes</span>
              <span className="text-muted">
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
                    <TextButton
                      onClick={() => setKeptCodes((prev) => prev.filter((k) => k.id !== c.id))}
                      tone="muted"
                      className="px-2 py-2">
                      Remove
                    </TextButton>
                  ) : (
                    <span className="text-[11px] text-muted max-w-22 text-right">Only code: can't be removed</span>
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
                  <TextButton
                    onClick={() => setNewCodes((prev) => prev.filter((_, j) => j !== i))}
                    tone="muted"
                    className="px-2 py-2">
                    Remove
                  </TextButton>
                }
              />
            ))}
            <Button
              onClick={() => {
                setError(null);
                setAddingCode(true);
              }}
              variant="dashed"
              size="lg"
              block>
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add another code
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <Field htmlFor={`${fieldId}-name`} label="Device name" className="sm:col-span-2">
              <TextInput
                id={`${fieldId}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional — defaults to device model"
              />
            </Field>

            <TaxonomySelect
              label="Area"
              options={areas}
              value={areaId}
              onChange={setAreaId}
              onCreate={createArea.mutateAsync}
            />

            <TaxonomySelect
              label="Category"
              options={categories}
              value={categoryId}
              onChange={setCategoryId}
              onCreate={createCategory.mutateAsync}
            />

            <Field htmlFor={`${fieldId}-location`} label="Location detail" className="sm:col-span-2">
              <TextInput
                id={`${fieldId}-location`}
                value={locationDetail}
                onChange={(e) => setLocationDetail(e.target.value)}
                placeholder="e.g., Behind TV console, top outlet"
              />
            </Field>

            <Field htmlFor={`${fieldId}-manufacturer`} label="Manufacturer">
              <TextInput
                id={`${fieldId}-manufacturer`}
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
              />
            </Field>

            <Field htmlFor={`${fieldId}-model`} label="Model">
              <TextInput id={`${fieldId}-model`} value={model} onChange={(e) => setModel(e.target.value)} />
            </Field>

            <Field htmlFor={`${fieldId}-serial`} label="Serial number">
              <TextInput
                id={`${fieldId}-serial`}
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                className="font-mono"
              />
            </Field>

            <Field htmlFor={`${fieldId}-status`} label="Status">
              <Select
                id={`${fieldId}-status`}
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'storage' | 'retired')}
                aria-label="Status">
                <option value="active">Active</option>
                <option value="storage">In storage</option>
                <option value="retired">Retired</option>
              </Select>
            </Field>

            <Field htmlFor="edit-device-tags" label="Tags" className="sm:col-span-2">
              <TagInput
                id="edit-device-tags"
                value={tags}
                onChange={setTags}
                suggestions={tagSuggestions}
                placeholder="Thread, Home Assistant, Apple Home"
              />
            </Field>

            <Field htmlFor={`${fieldId}-notes`} label="Notes / factory reset instructions" className="sm:col-span-2">
              <TextArea
                id={`${fieldId}-notes`}
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Hold button 5s until LED flashes..."
              />
            </Field>

            <div className="sm:col-span-2">
              <p className="block font-medium mb-1">Attach / replace sticker photo</p>
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-line-strong bg-field cursor-pointer focus-ring-within">
                <Upload className="w-4 h-4 text-slate-500" />
                <span className="text-soft">
                  {stickerFile ? 'New sticker photo selected (resized on save)' : 'Choose photo...'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => setStickerFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <Field htmlFor={`${fieldId}-link`} label="Linked to" className="sm:col-span-2">
              <ExternalLinkField
                id={`${fieldId}-link`}
                device={device}
                draft={link}
                onChange={setLink}
                forgotten={forgottenIds}
                onForgottenChange={setForgottenIds}
                fillAction={
                  haConnected && haDeviceId ? (
                    <HomeAssistantFillAction
                      key={haDeviceId}
                      haDeviceId={haDeviceId}
                      draft={{ manufacturer, model, serialNumber, areaId }}
                      onFill={(changes) => {
                        if (changes.manufacturer) setManufacturer(changes.manufacturer);
                        if (changes.model) setModel(changes.model);
                        if (changes.serialNumber) setSerialNumber(changes.serialNumber);
                        if (changes.areaId) setAreaId(changes.areaId);
                      }}
                      onCreateArea={async (name) => (await createArea.mutateAsync(name)).id}
                    />
                  ) : undefined
                }
              />
            </Field>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button onClick={onClose} variant="secondary">
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending} variant="primary">
              {update.isPending ? 'Saving...' : 'Save changes'}
            </Button>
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
