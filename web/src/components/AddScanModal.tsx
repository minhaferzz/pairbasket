import type { Category, Device, ParseResponse, Room } from '@mattervault/shared';
import { AlertTriangle, ArrowLeft, CheckCircle2, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiClientError } from '../lib/api.js';
import { resizeImageForUpload } from '../lib/qrScanner.js';
import { httpsScanUrl, navigateTo } from '../lib/secureScan.js';
import { CodeCapture, NEXT_PROMPT, duplicateNote, type TabMode } from './CodeCapture.js';
import { CodeTile } from './CodeTile.js';
import { TaxonomySelect } from './TaxonomySelect.js';

interface AddScanModalProps {
  rooms?: Room[];
  categories?: Category[];
  httpsPort?: number | null;
  onClose: () => void;
  onSaved?: () => void;
  onTaxonomyChanged?: () => void;
  /**
   * Add a code to this existing device instead of creating a device: the same scanner as
   * step 1, then a review, then `onAddCode`. Re-pair saves the code there; Edit holds it
   * until its Save. An error thrown by `onAddCode` is shown here and the dialog stays open.
   */
  targetDevice?: Device;
  onAddCode?: (res: ParseResponse) => Promise<void> | void;
  /** A line under the title when adding to a device, such as when the code is saved. */
  targetNote?: string;
  /** Which dialog opened this for a device, so the HTTPS switch can reopen it there. */
  targetFrom?: 'edit' | 'repair';
  /** Shown with the HTTPS switch when adding to a device. */
  switchNote?: string;
  /**
   * Show the code for a second look before `onAddCode`. Re-pair wants it, because the code is
   * saved at once; Edit doesn't, since nothing is saved until its own Save.
   */
  reviewBeforeAdding?: boolean;
  /** Close the scanner and show the Incomplete filter, to finish devices saved while scanning several. */
  onReviewIncomplete?: () => void;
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

export function AddScanModal({
  rooms = [],
  categories = [],
  httpsPort,
  onClose,
  onSaved = () => {},
  onTaxonomyChanged = () => {},
  onReviewIncomplete,
  targetDevice,
  onAddCode,
  targetNote,
  targetFrom = 'repair',
  switchNote,
  reviewBeforeAdding = true,
}: AddScanModalProps) {
  const [step, setStep] = useState<Step>('code');
  const [tab, setTab] = useState<TabMode>('camera');
  // "Scan several devices": each code is saved as soon as it is read (into the chosen room,
  // if any) and scanning carries on; names and categories are added later under Incomplete.
  const [batchMode, setBatchMode] = useState(false);
  const [batchRoomId, setBatchRoomId] = useState('');
  const [batchCount, setBatchCount] = useState(0);

  // The device's codes, primary first. A device with stickers for two ecosystems (say
  // Matter and HomeKit) gets both here, via "Add another code".
  const [codes, setCodes] = useState<ParseResponse[]>([]);
  // With a targetDevice: the code read, shown for review before onAddCode.
  const [reviewing, setReviewing] = useState<ParseResponse | null>(null);
  // Each step starts at the top, so the camera is always where the eye expects it.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.scrollTo?.({ top: 0 });
  }, [step]);

  // Device metadata fields
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [locationDetail, setLocationDetail] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [model, setModel] = useState('');
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [attachImage, setAttachImage] = useState(true);
  const [uploadedBlob, setUploadedBlob] = useState<Blob | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const rememberPhoto = (blob?: Blob) => {
    if (!blob) return;
    setUploadedBlob(blob);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(blob);
    });
  };

  const fillFromDcl = (res: ParseResponse) => {
    if (res.dcl?.vendorName) setManufacturer((prev) => prev || res.dcl!.vendorName!);
    if (res.dcl?.productName) setModel((prev) => prev || res.dcl!.productName!);
  };

  // A code from step 1: saved straight away when scanning several, otherwise on to details.
  const handlePrimaryCode = async (res: ParseResponse, { blob }: { blob?: Blob }) => {
    if (batchMode) {
      if (res.duplicateDeviceId && res.duplicateBlocking) {
        setStatusMessage('Already in vault (skipped duplicate)');
        return;
      }
      const created = await api.createDevice({
        codes: [toInput(res)],
        manufacturer: res.dcl?.vendorName ?? null,
        model: res.dcl?.productName ?? null,
        serialNumber: serialFrom([res]),
        roomId: batchRoomId || null,
      });
      if (blob && attachImage) {
        const resized = await resizeImageForUpload(blob);
        await api.uploadDeviceImage(created.id, 'sticker', resized, 'sticker.jpg');
      }
      setBatchCount((c) => c + 1);
      const roomName = rooms.find((r) => r.id === batchRoomId)?.name;
      setStatusMessage(`Saved ${res.code.manualCode}${roomName ? ` to ${roomName}` : ''}. Ready for the next one.`);
      onSaved();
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
      setError('That code is already in your vault, so it can\'t be added again.');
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
  const createFromForm = async (): Promise<Device> => {
    const tagNames = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const created = await api.createDevice({
      name: name.trim() || null,
      codes: codes.map(toInput),
      roomId: roomId || null,
      categoryId: categoryId || null,
      locationDetail: locationDetail.trim() || null,
      manufacturer: manufacturer.trim() || null,
      model: model.trim() || null,
      serialNumber: serialFrom(codes),
      notes: notes || null,
      tagNames,
    });
    if (uploadedBlob && attachImage) {
      const resized = await resizeImageForUpload(uploadedBlob);
      await api.uploadDeviceImage(created.id, 'sticker', resized, 'sticker.jpg');
    }
    return created;
  };

  const saveErrorMessage = (err: unknown) =>
    err instanceof ApiClientError && err.status === 409
      ? 'One of these codes already exists in your vault.'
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
      onSaved();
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
    setSaving(true);
    setError(null);
    try {
      await createFromForm();

      onSaved();
      if (!addAnother) {
        onClose();
        return;
      }
      // Ready for the next device. Room and category are kept: the next one is often in the
      // same place.
      const savedLabel = name.trim() || model.trim() || manufacturer.trim() || codes[0]!.code.manualCode;
      const roomName = rooms.find((r) => r.id === roomId)?.name;
      setName('');
      setLocationDetail('');
      setManufacturer('');
      setModel('');
      setNotes('');
      setTagsText('');
      setUploadedBlob(null);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setCodes([]);
      setStep('code');
      setStatusMessage(`Saved ${savedLabel}${roomName ? ` to ${roomName}` : ''}. ${NEXT_PROMPT[tab]}`);
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const field =
    'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] hover:border-slate-300 dark:hover:border-[#33405c] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500';
  const isDuplicate = codes.some((c) => c.duplicateDeviceId && c.duplicateBlocking);

  if (targetDevice) {
    const deviceName = targetDevice.name || targetDevice.model || targetDevice.manufacturer || 'this device';
    const blocked = Boolean(
      reviewing?.duplicateDeviceId &&
        (reviewing.duplicateBlocking || reviewing.duplicateDeviceId === targetDevice.id)
    );
    const confirm = async (res: ParseResponse | null = reviewing) => {
      if (!res || !onAddCode) return;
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
      <div
        // Above the Re-pair or Edit dialog it was opened from.
        className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-code-title"
          className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id="add-code-title" className="text-base font-semibold">
                Add another code
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                For {deviceName}
                {targetNote ? ` · ${targetNote}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] text-slate-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {statusMessage && (
            <div role="status" className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400">
              {statusMessage}
            </div>
          )}
          {error && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {reviewing ? (
            <div className="space-y-3 text-xs">
              <CodeTile code={reviewing.code} isNew warning={duplicateNote(reviewing, targetDevice.id)} />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setReviewing(null);
                  }}
                  className="h-11 rounded-lg border border-slate-300 dark:border-[#334155] bg-slate-50 dark:bg-[#1a2234] font-semibold cursor-pointer"
                >
                  Scan again
                </button>
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={saving || blocked}
                  className="h-11 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                >
                  {saving ? 'Adding…' : 'Add to this device'}
                </button>
              </div>
            </div>
          ) : (
            <CodeCapture
              active={!reviewing}
              httpsPort={httpsPort}
              switchTarget={{ deviceId: targetDevice.id, from: targetFrom }}
              switchNote={switchNote}
              initialTab={tab}
              onTabChange={setTab}
              ownDeviceId={targetDevice.id}
              onCode={(res) => {
                setError(null);
                if (reviewBeforeAdding) setReviewing(res);
                else void confirm(res);
              }}
              onStatus={setStatusMessage}
              onError={setError}
              continueLabel="Continue"
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      // On phones the scanner is pinned to the top rather than centred, so the camera sits high
      // and stays still when the room picker below it opens.
      className="fixed inset-0 z-40 flex items-start sm:items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-device-title"
        ref={dialogRef}
        className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="add-device-title" className="text-base font-semibold">
              {step === 'extra' ? 'Add another code' : 'Add a device'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {step === 'code'
                ? 'Step 1 of 2 · Get the code'
                : step === 'details'
                  ? 'Step 2 of 2 · Details'
                  : `For ${name.trim() || "the device you're adding"}`}
            </p>
            {batchCount > 0 && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <span>{batchCount} saved</span>
                {onReviewIncomplete && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={onReviewIncomplete}
                      className="font-semibold underline underline-offset-2 hover:no-underline cursor-pointer"
                    >
                      Review
                    </button>
                  </>
                )}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-[#1a2234] text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {statusMessage && (
          <div
            role="status"
            className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400 flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400"
          >
            {error}
          </div>
        )}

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
              // when the room picker opens. Typing a code always goes to the details step.
              codes.length > 0 ? null : (
                <div className="rounded-xl border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] p-3 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div id="scan-several-label" className="font-semibold text-sm">
                        Scan several devices
                      </div>
                      <p id="scan-several-hint" className="text-slate-500 dark:text-slate-400">
                        Each code is saved as soon as it's read. Add names later under Incomplete.
                        Device with two stickers? Scan one, then add the other from the device.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={batchMode}
                      aria-labelledby="scan-several-label"
                      aria-describedby="scan-several-hint"
                      onClick={() => setBatchMode((on) => !on)}
                      className={`relative shrink-0 mt-0.5 w-11 h-6 rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                        batchMode ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                          batchMode ? 'translate-x-5' : ''
                        }`}
                      />
                    </button>
                  </div>
                  {batchMode && (
                    <TaxonomySelect
                      label="Put them in"
                      emptyOptionLabel="No room yet (sort later)"
                      options={rooms}
                      value={batchRoomId}
                      onChange={setBatchRoomId}
                      onCreate={async (roomName) => {
                        const created = await api.createRoom({ name: roomName });
                        onTaxonomyChanged();
                        return created;
                      }}
                    />
                  )}
                </div>
              )
            }
          />
        )}

        {step === 'extra' && (
          <>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep('details');
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to details
            </button>
            <CodeCapture
              active={step === 'extra'}
              httpsPort={httpsPort}
              onSwitch={saveAndSwitchToHttps}
              switchLabel="Save and use live camera"
              switchNote="Saves this device with what you've entered so far, then opens it over HTTPS with the camera ready for its next code."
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
            className="space-y-3 text-xs"
          >
            {/* Step 2: the device's codes, pinned, with a way back and a way to add more. */}
            <div className="space-y-2">
              {codes.length > 1 && (
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Pairing codes</span>
                  <span className="text-slate-500 dark:text-slate-400">{codes.length} codes</span>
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
                      <button
                        type="button"
                        onClick={changeCode}
                        className="px-2 py-2 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Change
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCodes((prev) => prev.filter((_, j) => j !== i))}
                        className="px-2 py-2 font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )
                  }
                />
              ))}

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStatusMessage(null);
                  setStep('extra');
                }}
                className="h-11 w-full rounded-xl border border-dashed border-slate-300 dark:border-[#334155] text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:border-blue-500"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Add another code
              </button>
              {codes.length === 1 && (
                <p className="text-slate-500 dark:text-slate-400">
                  For devices with more than one sticker, like Matter and HomeKit.
                </p>
              )}
            </div>

            {isDuplicate && (
              <div
                role="alert"
                className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>This code is already in your vault, so it can't be added again. Change it, or close.</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="device-name" className="block font-semibold">
                  Name
                </label>
                <input
                  id="device-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optional, defaults to the model"
                  className={field}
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
                emptyOptionLabel="None"
                options={categories}
                value={categoryId}
                onChange={setCategoryId}
                onCreate={async (catName) => {
                  const created = await api.createCategory({ name: catName });
                  onTaxonomyChanged();
                  return created;
                }}
              />

              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="device-location" className="block font-semibold">
                  Location detail
                </label>
                <input
                  id="device-location"
                  type="text"
                  value={locationDetail}
                  onChange={(e) => setLocationDetail(e.target.value)}
                  placeholder="e.g. Under desk power strip"
                  className={field}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="device-manufacturer" className="block font-semibold">
                  Manufacturer
                </label>
                <input
                  id="device-manufacturer"
                  type="text"
                  value={manufacturer}
                  onChange={(e) => setManufacturer(e.target.value)}
                  placeholder="Filled from the DCL if known"
                  className={field}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="device-model" className="block font-semibold">
                  Model
                </label>
                <input
                  id="device-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Filled from the DCL if known"
                  className={field}
                />
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="device-tags" className="block font-semibold">
                  Tags
                </label>
                <input
                  id="device-tags"
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="Thread, Home Assistant, Apple Home"
                  className={field}
                />
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="device-notes" className="block font-semibold">
                  Notes
                </label>
                <textarea
                  id="device-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Factory reset: hold the button 5 s until the light flashes"
                  className={field}
                />
              </div>
            </div>

            {previewUrl && (
              <label className="flex items-center gap-3 p-2 rounded-xl border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] cursor-pointer">
                <img
                  src={previewUrl}
                  alt="Sticker photo"
                  className="w-12 h-12 object-cover rounded-lg border border-slate-200 dark:border-[#263148]"
                />
                <input
                  type="checkbox"
                  checked={attachImage}
                  onChange={(e) => setAttachImage(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>Save the sticker photo with the device</span>
              </label>
            )}

            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-200 dark:border-[#263148]">
              <button
                type="button"
                onClick={() => void handleSave(true)}
                disabled={saving || isDuplicate}
                className="h-11 rounded-lg border border-slate-300 dark:border-[#334155] bg-slate-50 dark:bg-[#1a2234] font-semibold disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                Save &amp; add another
              </button>
              <button
                type="submit"
                disabled={saving || isDuplicate}
                className="h-11 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                {saving ? 'Saving…' : 'Save to Vault'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
