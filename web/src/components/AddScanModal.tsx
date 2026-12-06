import { ApiClientError, type Device, type ParseResponse } from '@pairbasket/shared';
import { AlertTriangle, ArrowLeft, CheckCircle2, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { httpsScanUrl, navigateTo } from '../lib/secureScan.js';
import { CodeCapture, NEXT_PROMPT, duplicateNote, type TabMode } from './CodeCapture.js';
import { CodeTile } from './CodeTile.js';
import { TagInput } from './TagInput.js';
import { TaxonomySelect } from './TaxonomySelect.js';
import { Modal, ModalHeader } from './Modal.js';
import { cx } from '../lib/cx.js';
import { Button, TextButton } from './Button.js';
import { Notice } from './Notice.js';
import { Field, TextArea, TextInput } from './Field.js';
import { Switch } from './Switch.js';
import { Panel } from './Card.js';
import { type SavedDevice, useCreateArea, useCreateCategory, useCreateDevice } from '../lib/mutations.js';
import { useAreaList, useCategoryList, useTagSuggestions } from '../lib/queries.js';

interface AddScanModalProps {
  httpsPort?: number | null;
  onClose: () => void;
  /**
   * Add a code to this existing device instead of creating a device (Edit's "Add another
   * code"): the same scanner as step 1, handing each code to `onAddCode`, which holds it until
   * Edit's Save. An error thrown by `onAddCode` is shown here and the dialog stays open.
   */
  targetDevice?: Device;
  onAddCode?: (res: ParseResponse) => Promise<void> | void;
  /** A line under the title when adding to a device, such as when the code is saved. */
  targetNote?: string;
  /** Shown with the HTTPS switch when adding to a device. */
  switchNote?: string;

  /** Close the scanner and show the Incomplete filter, to finish devices saved while scanning several. */
  onReviewIncomplete?: () => void;

  /**
   * Details to start the form with, such as a Home Assistant device's name, maker and model. With
   * a code, such as the Z-Wave code Home Assistant has for it, the dialog opens on the details.
   */
  prefill?: {
    code?: ParseResponse | null;
    name?: string | null;
    manufacturer?: string | null;
    model?: string | null;
    areaId?: string | null;
  };
  /** A line under the title saying what else happens on Save: "Linked to Home Assistant's Garage sensor". */
  note?: string;
  /**
   * Called with the device once it's saved, before the dialog closes, such as to link it. Adding
   * one device at a time only: Scan several isn't offered. It reports its own trouble: the device
   * is saved either way, so the dialog closes even if it throws.
   */
  onCreated?: (device: Device) => Promise<void>;
}

/**
 * Step 1 is getting the code (three ways in); step 2 is one details form for all of them.
 * "extra" is step 1 again for a device's second code: the same full-size scanner, then back
 * to the details.
 */
type Step = 'code' | 'details' | 'extra';

/** A parsed code as the API takes it back. */
const toInput = (res: ParseResponse) => ({
  payload: res.code.qrPayload ?? res.code.manualCode,
  protocol: res.code.protocol,
});

const sameCode = (a: ParseResponse, b: ParseResponse) =>
  a.code.protocol === b.code.protocol &&
  (a.code.qrPayload ?? a.code.manualCode) === (b.code.qrPayload ?? b.code.manualCode);

/** The Matter serial number, if a Matter QR code carries one. */
const serialFrom = (codes: ParseResponse[]) => {
  for (const c of codes) {
    if (c.code.protocol === 'matter' && c.code.decoded?.serialNumber) return c.code.decoded.serialNumber;
  }
  return null;
};

/** For a device saved without its sticker photo, which failed to upload. */
const photoNote = (saved: SavedDevice) =>
  saved.stickerFailed ? ' Its sticker photo couldn’t be uploaded: add it from the device.' : '';

export function AddScanModal({
  httpsPort,
  onClose,
  onReviewIncomplete,
  targetDevice,
  onAddCode,
  targetNote,
  switchNote,
  prefill,
  note,
  onCreated,
}: AddScanModalProps) {
  const create = useCreateDevice();
  const createArea = useCreateArea();
  const createCategory = useCreateCategory();
  const areas = useAreaList();
  const categories = useCategoryList();
  const tagSuggestions = useTagSuggestions();
  const [step, setStep] = useState<Step>(prefill?.code ? 'details' : 'code');
  const [tab, setTab] = useState<TabMode>('camera');
  // "Scan several devices": each code is saved as soon as it is read (into the chosen area,
  // if any) and scanning carries on; names and categories are added later under Incomplete.
  const [batchMode, setBatchMode] = useState(false);
  const [batchAreaId, setBatchAreaId] = useState('');
  const [batchCount, setBatchCount] = useState(0);

  // The device's codes, primary first. A device with stickers for two ecosystems (say
  // Matter and HomeKit) gets both here, via "Add another code".
  const [codes, setCodes] = useState<ParseResponse[]>(prefill?.code ? [prefill.code] : []);
  // Each step starts at the top, so the camera is always where the eye expects it.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.scrollTo?.({ top: 0 });
  }, [step]);

  // Device metadata fields
  const [name, setName] = useState(prefill?.name ?? '');
  const [areaId, setAreaId] = useState(prefill?.areaId ?? '');
  const [categoryId, setCategoryId] = useState('');
  const [locationDetail, setLocationDetail] = useState('');
  const [manufacturer, setManufacturer] = useState(prefill?.manufacturer ?? '');
  const [model, setModel] = useState(prefill?.model ?? '');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [attachImage, setAttachImage] = useState(true);
  const [uploadedBlob, setUploadedBlob] = useState<Blob | null>(null);

  const [saving, setSaving] = useState(false);
  // From Save until the dialog is done with it, onCreated included.
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const rememberPhoto = (blob?: Blob) => {
    if (!blob) return;
    setUploadedBlob(blob);
    setPreviewUrl(URL.createObjectURL(blob));
  };

  const fillFromDcl = (res: ParseResponse) => {
    if (res.dcl?.vendorName) setManufacturer((prev) => prev || res.dcl!.vendorName!);
    if (res.dcl?.productName) setModel((prev) => prev || res.dcl!.productName!);
  };

  // A code from step 1: saved straight away when scanning several, otherwise on to details.
  const handlePrimaryCode = async (res: ParseResponse, { blob }: { blob?: Blob }) => {
    if (batchMode && tab !== 'type') {
      if (res.duplicateDeviceId && res.duplicateBlocking) {
        setStatusMessage('Already saved (skipped)');
        return;
      }
      const saved = await create.mutateAsync({
        codes: [toInput(res)],
        manufacturer: res.dcl?.vendorName ?? null,
        model: res.dcl?.productName ?? null,
        serialNumber: serialFrom([res]),
        areaId: batchAreaId || null,
        sticker: attachImage ? blob : null,
      });
      setBatchCount((c) => c + 1);
      const areaName = areas.find((r) => r.id === batchAreaId)?.name;
      setStatusMessage(
        `Saved ${res.code.manualCode}${areaName ? ` to ${areaName}` : ''}.${photoNote(saved)} Ready for the next one.`
      );
      return;
    }
    fillFromDcl(res);
    rememberPhoto(blob);
    // "Change" replaces the primary code and keeps any others already added.
    setCodes((prev) => [res, ...prev.slice(1)]);
    setStep('details');
  };

  // "Add another code" on the details step.
  const handleExtraCode = async (res: ParseResponse) => {
    if (codes.some((c) => sameCode(c, res))) {
      setError('That code is already on this device.');
      return;
    }
    if (res.duplicateDeviceId && res.duplicateBlocking) {
      setError("That code is already saved, so it can't be added again.");
      return;
    }
    setError(null);
    fillFromDcl(res);
    setCodes((prev) => [...prev, res]);
    setStep('details');
  };

  // Back to step 1 for a different primary code. Everything typed so far is kept.
  const changeCode = () => {
    setError(null);
    setStatusMessage(null);
    setStep('code');
  };

  /** Creates the device from the form (and attaches the sticker photo). */
  const createFromForm = (): Promise<SavedDevice> =>
    create.mutateAsync({
      name: name.trim() || null,
      codes: codes.map(toInput),
      areaId: areaId || null,
      categoryId: categoryId || null,
      locationDetail: locationDetail.trim() || null,
      manufacturer: manufacturer.trim() || null,
      model: model.trim() || null,
      serialNumber: serialFrom(codes),
      notes: notes || null,
      tagNames: tags,
      sticker: attachImage ? uploadedBlob : null,
    });

  const saveErrorMessage = (err: unknown) =>
    err instanceof ApiClientError && err.status === 409
      ? 'One of these codes is already saved.'
      : err instanceof Error
        ? err.message
        : 'Failed to save device';

  /**
   * The second code of a device that isn't saved yet, over plain HTTP: the live camera needs
   * HTTPS, and the switch reloads the page (a different address keeps nothing). So the device
   * is saved first, and the HTTPS page reopens it in Edit with "Add a code" on the camera.
   */
  const saveAndSwitchToHttps = async () => {
    if (!httpsPort) return;
    setError(null);
    try {
      const created = await createFromForm();
      await onCreated?.(created).catch(() => undefined);
      navigateTo(httpsScanUrl(httpsPort, undefined, undefined, { deviceId: created.id, from: 'edit' }));
    } catch (err) {
      setError(saveErrorMessage(err));
      throw err;
    }
  };

  const handleSave = async (addAnother: boolean) => {
    if (codes.length === 0) {
      setError('Scan or type a code first.');
      setStep('code');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const saved = await createFromForm();
      // Saved now: what onCreated does after (a link) can't make it a failed save, which would
      // leave the form ready to save the same codes again.
      await onCreated?.(saved).catch(() => undefined);
      // Without its photo the device is still saved: say so here rather than close, and clear
      // the form, which would otherwise only save the same codes again.
      if (!addAnother && !saved.stickerFailed) {
        onClose();
        return;
      }
      // Ready for the next device. Area and category are kept: the next one is often in the
      // same place.
      const savedLabel = name.trim() || model.trim() || manufacturer.trim() || codes[0]!.code.manualCode;
      const areaName = areas.find((r) => r.id === areaId)?.name;
      setName('');
      setLocationDetail('');
      setManufacturer('');
      setModel('');
      setNotes('');
      setTags([]);
      setUploadedBlob(null);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setCodes([]);
      setStep('code');
      setStatusMessage(
        `Saved ${savedLabel}${areaName ? ` to ${areaName}` : ''}.${photoNote(saved)} ${NEXT_PROMPT[tab]}`
      );
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const isDuplicate = codes.some((c) => c.duplicateDeviceId && c.duplicateBlocking);

  if (targetDevice) {
    const deviceName = targetDevice.name || targetDevice.model || targetDevice.manufacturer || 'this device';
    const add = async (res: ParseResponse) => {
      if (!onAddCode) return;
      setSaving(true);
      setError(null);
      try {
        await onAddCode(res);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not add the code');
      } finally {
        setSaving(false);
      }
    };
    return (
      <Modal onClose={onClose} labelledBy="add-code-title" align="top" className="max-w-lg p-5 space-y-4">
        <ModalHeader
          id="add-code-title"
          title="Add another code"
          subtitle={`For ${deviceName}${targetNote ? ` · ${targetNote}` : ''}`}
          onClose={onClose}
        />

        {statusMessage && <Notice tone="success">{statusMessage}</Notice>}
        {error && <Notice>{error}</Notice>}

        <CodeCapture
          active={!saving}
          httpsPort={httpsPort}
          switchTarget={{ deviceId: targetDevice.id, from: 'edit' }}
          switchNote={switchNote}
          initialTab={tab}
          onTabChange={setTab}
          ownDeviceId={targetDevice.id}
          onCode={(res) => {
            setError(null);
            void add(res);
          }}
          onStatus={setStatusMessage}
          onError={setError}
          continueLabel="Continue"
        />
      </Modal>
    );
  }

  return (
    <Modal
      onClose={onClose}
      labelledBy="add-device-title"
      align="top"
      className="max-w-lg p-5 space-y-4"
      panelRef={dialogRef}>
      <ModalHeader
        id="add-device-title"
        title={step === 'extra' ? 'Add another code' : 'Add a device'}
        subtitle={
          step === 'code'
            ? 'Step 1 of 2 · Get the code'
            : step === 'details'
              ? 'Step 2 of 2 · Details'
              : `For ${name.trim() || "the device you're adding"}`
        }
        onClose={onClose}>
        {note && <p className="text-xs text-muted">{note}</p>}
        {batchCount > 0 && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            <span>{batchCount} saved</span>
            {onReviewIncomplete && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onReviewIncomplete}
                  className="font-semibold underline underline-offset-2 hover:no-underline cursor-pointer">
                  Review
                </button>
              </>
            )}
          </p>
        )}
      </ModalHeader>

      {statusMessage && (
        <Notice tone="success" className="flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMessage}</span>
        </Notice>
      )}

      {error && <Notice>{error}</Notice>}

      {step === 'code' && (
        <CodeCapture
          active={step === 'code'}
          httpsPort={httpsPort}
          initialTab={tab}
          onTabChange={setTab}
          onCode={handlePrimaryCode}
          onStatus={setStatusMessage}
          onError={setError}
          attachImage={attachImage}
          onAttachImageChange={setAttachImage}
          belowScanner={
            // Scan several devices: applies to the live camera, Take photo, and photos alike.
            // It sits below the scanner so the camera stays high on a phone and doesn't move
            // when the area picker opens. Typing a code always goes to the details step.
            codes.length > 0 || onCreated ? null : (
              <Panel className="p-3 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div id="scan-several-label" className="font-semibold text-sm">
                      Scan several devices
                    </div>
                    <p id="scan-several-hint" className="text-muted">
                      Each code is saved as soon as it's read. Add names later under Incomplete. Device with two
                      stickers? Scan one, then add the other from the device.
                    </p>
                  </div>
                  <Switch
                    checked={batchMode}
                    onChange={setBatchMode}
                    labelledBy="scan-several-label"
                    describedBy="scan-several-hint"
                    className="mt-0.5"
                  />
                </div>
                {batchMode && (
                  <TaxonomySelect
                    label="Put them in"
                    emptyOptionLabel="No area yet (sort later)"
                    options={areas}
                    value={batchAreaId}
                    onChange={setBatchAreaId}
                    onCreate={createArea.mutateAsync}
                  />
                )}
              </Panel>
            )
          }
        />
      )}

      {step === 'extra' && (
        <>
          <TextButton
            onClick={() => {
              setError(null);
              setStep('details');
            }}
            className="text-xs">
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to details
          </TextButton>
          <CodeCapture
            active={step === 'extra'}
            httpsPort={httpsPort}
            onSwitch={saveAndSwitchToHttps}
            switchLabel="Save and use live camera"
            switchNote="Saves the device first, then opens it with the camera ready."
            onCode={(res) => handleExtraCode(res)}
            onStatus={setStatusMessage}
            onError={setError}
            continueLabel="Add to this device"
          />
        </>
      )}

      {step === 'details' && codes.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave(false);
          }}
          className="space-y-3 text-xs">
          {/* Step 2: the device's codes, pinned, with a way back and a way to add more. */}
          <div className="space-y-2">
            {codes.length > 1 && (
              <div className="flex items-center justify-between">
                <span className="font-semibold">Pairing codes</span>
                <span className="text-muted">{codes.length} codes</span>
              </div>
            )}
            {codes.map((c, i) => (
              <CodeTile
                key={`${c.code.protocol}:${c.code.qrPayload ?? c.code.manualCode}`}
                code={c.code}
                testId={i === 0 ? 'confirmed-code' : undefined}
                warning={c.duplicateBlocking ? null : duplicateNote(c)}
                action={
                  i === 0 ? (
                    <TextButton onClick={changeCode} className="px-2 py-2">
                      Change
                    </TextButton>
                  ) : (
                    <TextButton
                      onClick={() => setCodes((prev) => prev.filter((_, j) => j !== i))}
                      tone="muted"
                      className="px-2 py-2">
                      Remove
                    </TextButton>
                  )
                }
              />
            ))}

            <Button
              onClick={() => {
                setError(null);
                setStatusMessage(null);
                setStep('extra');
              }}
              variant="dashed"
              size="lg"
              block>
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add another code
            </Button>
            {codes.length === 1 && (
              <p className="text-muted">For devices with more than one sticker, like Matter and HomeKit.</p>
            )}
          </div>

          {isDuplicate && (
            <Notice tone="warning" className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>This code is already saved, so it can't be added again. Change it, or close.</span>
            </Notice>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field htmlFor="device-name" label="Name" className="sm:col-span-2">
              <TextInput
                id="device-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional, defaults to the model"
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
              emptyOptionLabel="None"
              options={categories}
              value={categoryId}
              onChange={setCategoryId}
              onCreate={createCategory.mutateAsync}
            />

            <Field htmlFor="device-location" label="Location detail" className="sm:col-span-2">
              <TextInput
                id="device-location"
                value={locationDetail}
                onChange={(e) => setLocationDetail(e.target.value)}
                placeholder="e.g. Under desk power strip"
              />
            </Field>

            <Field htmlFor="device-manufacturer" label="Manufacturer">
              <TextInput
                id="device-manufacturer"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="Filled from the DCL if known"
              />
            </Field>

            <Field htmlFor="device-model" label="Model">
              <TextInput
                id="device-model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Filled from the DCL if known"
              />
            </Field>

            <Field htmlFor="device-tags" label="Tags" className="sm:col-span-2">
              <TagInput
                id="device-tags"
                value={tags}
                onChange={setTags}
                suggestions={tagSuggestions}
                placeholder="Thread, Home Assistant, Apple Home"
              />
            </Field>

            <Field htmlFor="device-notes" label="Notes" className="sm:col-span-2">
              <TextArea
                id="device-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Factory reset: hold the button 5 s until the light flashes"
              />
            </Field>
          </div>

          {previewUrl && (
            <label className="flex items-center gap-3 p-2 rounded-xl border border-line bg-field cursor-pointer">
              <img
                src={previewUrl}
                alt="Your sticker"
                className="w-12 h-12 object-cover rounded-lg border border-line"
              />
              <input
                type="checkbox"
                checked={attachImage}
                onChange={(e) => setAttachImage(e.target.checked)}
                className="accent-brand-600"
              />
              <span>Save the sticker photo with the device</span>
            </label>
          )}

          <div className={cx('grid gap-2 pt-3 border-t border-line', onCreated ? 'grid-cols-1' : 'grid-cols-2')}>
            {/* Saving one for a Home Assistant device links it: one device, so no "add another". */}
            {!onCreated && (
              <Button
                onClick={() => void handleSave(true)}
                disabled={create.isPending || submitting || isDuplicate}
                variant="secondary"
                size="lg">
                Save &amp; add another
              </Button>
            )}
            <Button type="submit" disabled={create.isPending || submitting || isDuplicate} variant="primary" size="lg">
              {create.isPending || submitting ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
