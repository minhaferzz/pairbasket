import { parseMatterInput, type Category, type ParseResponse, type Room } from '@mattervault/shared';
import { AlertTriangle, Camera, Check, CheckCircle2, Flashlight, Keyboard, Lock, RefreshCw, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiClientError } from '../lib/api.js';
import { decodeQrFromFile, decodeQrFromImageData, resizeImageForUpload } from '../lib/qrScanner.js';
import { canSwitchToHttps, httpsScanUrl } from '../lib/secureScan.js';
import { TaxonomySelect } from './TaxonomySelect.js';

interface AddScanModalProps {
  rooms: Room[];
  categories: Category[];
  httpsPort?: number | null;
  onClose: () => void;
  onSaved: () => void;
  onTaxonomyChanged: () => void;
  /** Close the scanner and show the Incomplete filter, to finish devices saved while scanning several. */
  onReviewIncomplete?: () => void;
}

/** Step 1 is getting the code (three ways in); step 2 is one details form for all of them. */
type Step = 'code' | 'details';
type TabMode = 'camera' | 'photo' | 'type';

const TABS = [
  { key: 'camera', label: 'Camera', Icon: Camera },
  { key: 'photo', label: 'Photo', Icon: Upload },
  { key: 'type', label: 'Type code', Icon: Keyboard },
] as const;

const NEXT_PROMPT: Record<TabMode, string> = {
  camera: 'Point the camera at the next sticker.',
  photo: 'Choose the next photo.',
  type: 'Type the next code.',
};

export function AddScanModal({
  rooms,
  categories,
  httpsPort,
  onClose,
  onSaved,
  onTaxonomyChanged,
  onReviewIncomplete,
}: AddScanModalProps) {
  const [step, setStep] = useState<Step>('code');
  const [tab, setTab] = useState<TabMode>('camera');
  // "Scan several devices": each code is saved as soon as it is read (into the chosen room,
  // if any) and scanning carries on; names and categories are added later under Incomplete.
  const [batchMode, setBatchMode] = useState(false);
  const [batchRoomId, setBatchRoomId] = useState('');
  const [batchCount, setBatchCount] = useState(0);

  // Parsed payload state
  const [rawInput, setRawInput] = useState('');
  const [parsed, setParsed] = useState<ParseResponse | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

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

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  const isSecure = typeof window !== 'undefined' && window.isSecureContext;
  // Plain HTTP with the built-in HTTPS port available: offer to switch for live scanning.
  const switchPort = canSwitchToHttps(httpsPort) ? httpsPort : null;
  const hasGetUserMedia =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setTorchOn(false);
    setHasTorch(false);
  }, []);

  const handleDetectedPayload = useCallback(
    async (text: string, sourceBlob?: Blob) => {
      setError(null);
      setStatusMessage(null);
      setRawInput(text);

      try {
        parseMatterInput(text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Not a valid Matter payload';
        setParseError(msg);
        setError(`Scanned "${text.slice(0, 80)}", which is not a valid Matter code: ${msg}`);
        setParsed(null);
        return;
      }

      try {
        const res = await api.parsePayload(text);
        setParsed(res);
        setParseError(null);
        if (res.dcl?.vendorName && !manufacturer) setManufacturer(res.dcl.vendorName);
        if (res.dcl?.productName && !model) setModel(res.dcl.productName);

        if (batchMode) {
          if (res.duplicateDeviceId) {
            setStatusMessage('Already in vault (skipped duplicate)');
            return;
          }
          const created = await api.createDevice({
            qrPayload: res.qrPayload,
            manualCode: res.manualCode,
            manufacturer: res.dcl?.vendorName ?? null,
            model: res.dcl?.productName ?? null,
            serialNumber: res.decoded.serialNumber ?? null,
            roomId: batchRoomId || null,
          });
          if (sourceBlob && attachImage) {
            const resized = await resizeImageForUpload(sourceBlob);
            await api.uploadDeviceImage(created.id, 'sticker', resized, 'sticker.jpg');
          }
          setBatchCount((c) => c + 1);
          const roomName = rooms.find((r) => r.id === batchRoomId)?.name;
          setStatusMessage(`Saved ${res.manualCode}${roomName ? ` to ${roomName}` : ''}. Ready for the next one.`);
          onSaved();
        } else {
          setStep('details');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to parse payload';
        setParseError(msg);
        setError(msg);
      }
    },
    [attachImage, batchMode, batchRoomId, rooms, manufacturer, model, onSaved]
  );

  // The scan loop reads these through refs so it always sees the latest handler and
  // input without listing them as effect dependencies. Listing them (MV-04) restarted
  // getUserMedia on every keystroke, every detection, and every inline room creation.
  const handleDetectedRef = useRef(handleDetectedPayload);
  handleDetectedRef.current = handleDetectedPayload;
  const rawInputRef = useRef(rawInput);
  rawInputRef.current = rawInput;

  // Start / stop live camera scanning when Camera tab is active
  useEffect(() => {
    if (step !== 'code' || tab !== 'camera' || !isSecure || !hasGetUserMedia) {
      stopCamera();
      return;
    }

    let cancelled = false;
    let scanTimer: number | null = null;
    let busy = false;
    const canvas = document.createElement('canvas');

    const start = async () => {
      setCameraError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setHasTorch(Boolean(caps?.torch));

        scanTimer = window.setInterval(async () => {
          if (busy || !videoRef.current || videoRef.current.readyState < 2) return;
          busy = true;
          try {
            const vw = videoRef.current.videoWidth;
            const vh = videoRef.current.videoHeight;
            if (!vw || !vh) return;
            canvas.width = vw;
            canvas.height = vh;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(videoRef.current, 0, 0, vw, vh);
            const imgData = ctx.getImageData(0, 0, vw, vh);
            const hit = await decodeQrFromImageData(imgData);
            if (hit && hit !== rawInputRef.current) {
              await handleDetectedRef.current(hit);
            }
          } catch {
            // ignore transient frame errors
          } finally {
            busy = false;
          }
        }, 280);
      } catch (err) {
        setCameraError(
          err instanceof Error
            ? err.message
            : 'Camera permission denied or unavailable on this device.'
        );
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (scanTimer !== null) window.clearInterval(scanTimer);
      stopCamera();
    };
    // Only what actually requires a new stream: changing step, tab or camera.
  }, [step, tab, facingMode, isSecure, hasGetUserMedia, stopCamera]);

  // Clipboard paste handler. Subscribed once; reads the latest processFile via a ref
  // (it previously had no dependency array and re-subscribed after every render).
  const processFileRef = useRef<(file: Blob) => Promise<void>>(async () => {});
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            void processFileRef.current(blob);
          }
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // ignore if unsupported
    }
  };

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const processFile = async (file: Blob) => {
    setError(null);
    setStatusMessage('Reading the sticker…');
    setUploadedBlob(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    try {
      const result = await decodeQrFromFile(file);
      if (!result) {
        setStatusMessage(null);
        setError(
          'No QR code found in this photo. Hold the phone closer to the Matter sticker (fill ~1/3 of the frame) with even lighting, or type the 11-digit manual code.'
        );
        return;
      }
      if (!result.isMatter) {
        setStatusMessage(null);
        setError(
          `Found a non-Matter QR code ("${result.text.slice(0, 80)}"), not a Matter (MT:) code. Make sure the Matter pairing sticker is clearly in the frame.`
        );
        return;
      }
      await handleDetectedPayload(result.text, file);
    } catch (err) {
      setStatusMessage(null);
      setError(err instanceof Error ? err.message : 'Failed to decode image');
    }
  };
  processFileRef.current = processFile;

  // Validate manual input live. The checksum is verified locally on every keystroke; the
  // server round trip (duplicate check + DCL lookup) waits until typing pauses, and a
  // response is dropped if the input changed while it was in flight (MV-10).
  const manualParseTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (manualParseTimer.current !== null) window.clearTimeout(manualParseTimer.current);
    },
    []
  );

  const handleManualInputChange = (val: string) => {
    setRawInput(val);
    setError(null);
    if (manualParseTimer.current !== null) {
      window.clearTimeout(manualParseTimer.current);
      manualParseTimer.current = null;
    }
    setParsed(null);
    if (!val.trim()) {
      setParseError(null);
      return;
    }
    try {
      parseMatterInput(val);
      setParseError(null);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid Matter code');
      return;
    }
    manualParseTimer.current = window.setTimeout(() => {
      manualParseTimer.current = null;
      void (async () => {
        try {
          const res = await api.parsePayload(val);
          if (rawInputRef.current !== val) return; // superseded by newer input
          setParsed(res);
          if (res.dcl?.vendorName) setManufacturer((prev) => prev || res.dcl!.vendorName!);
          if (res.dcl?.productName) setModel((prev) => prev || res.dcl!.productName!);
        } catch (err) {
          if (rawInputRef.current !== val) return;
          setParseError(err instanceof Error ? err.message : 'Could not check this code with the server');
        }
      })();
    }, 300);
  };

  // Continue (or Enter) on "Type code". If the pause-then-check hasn't run yet, check now
  // rather than making the user wait for it.
  const [checking, setChecking] = useState(false);
  const handleContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed) {
      setStep('details');
      return;
    }
    if (!rawInput.trim() || parseError) return;
    if (manualParseTimer.current !== null) {
      window.clearTimeout(manualParseTimer.current);
      manualParseTimer.current = null;
    }
    const val = rawInput;
    setChecking(true);
    try {
      const res = await api.parsePayload(val);
      if (rawInputRef.current !== val) return;
      setParsed(res);
      if (res.dcl?.vendorName) setManufacturer((prev) => prev || res.dcl!.vendorName!);
      if (res.dcl?.productName) setModel((prev) => prev || res.dcl!.productName!);
      setStep('details');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Could not check this code with the server');
    } finally {
      setChecking(false);
    }
  };

  // Back to step 1 for a different code. The details typed so far are kept; the scanned code
  // is forgotten so the same sticker can be scanned again.
  const changeCode = () => {
    setParsed(null);
    setRawInput('');
    setParseError(null);
    setError(null);
    setStatusMessage(null);
    setStep('code');
  };

  const handleSave = async (addAnother: boolean) => {
    if (!parsed) {
      setError('Scan or type a Matter code first.');
      setStep('code');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const tagNames = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const created = await api.createDevice({
        name: name.trim() || null,
        qrPayload: parsed.qrPayload,
        manualCode: parsed.manualCode,
        roomId: roomId || null,
        categoryId: categoryId || null,
        locationDetail: locationDetail.trim() || null,
        manufacturer: manufacturer.trim() || null,
        model: model.trim() || null,
        serialNumber: parsed.decoded.serialNumber ?? null,
        notes: notes || null,
        tagNames,
      });

      if (uploadedBlob && attachImage) {
        const resized = await resizeImageForUpload(uploadedBlob);
        await api.uploadDeviceImage(created.id, 'sticker', resized, 'sticker.jpg');
      }

      onSaved();
      if (!addAnother) {
        onClose();
        return;
      }
      // Ready for the next device. Room and category are kept: the next one is often in the
      // same place.
      const savedLabel = name.trim() || model.trim() || manufacturer.trim() || parsed.manualCode;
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
      setParsed(null);
      setRawInput('');
      setParseError(null);
      setStep('code');
      setStatusMessage(`Saved ${savedLabel}${roomName ? ` to ${roomName}` : ''}. ${NEXT_PROMPT[tab]}`);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        setError('This pairing code already exists in your vault.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save device');
      }
    } finally {
      setSaving(false);
    }
  };

  const field =
    'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] hover:border-slate-300 dark:hover:border-[#33405c] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500';
  const isDuplicate = Boolean(parsed?.duplicateDeviceId);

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
        className="bg-white dark:bg-[#121826] border border-slate-200 dark:border-[#263148] rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4 max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="add-device-title" className="text-base font-semibold">
              Add a device
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {step === 'code' ? 'Step 1 of 2 · Get the code' : 'Step 2 of 2 · Details'}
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
          <>
            {/* Step 1: three ways to get the code. */}
            <div
              role="tablist"
              aria-label="How to get the code"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1a2234] border border-slate-200 dark:border-[#263148] text-xs font-medium"
            >
              {TABS.map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={`h-8 rounded-lg cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 ${
                    tab === key
                      ? 'bg-white dark:bg-[#121826] text-slate-900 dark:text-white font-semibold shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {tab === 'camera' && (
              <div className="space-y-3">
                {isSecure && hasGetUserMedia && !cameraError ? (
                  <div className="space-y-2">
                    <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] border border-slate-200 dark:border-[#263148]">
                      <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                      {/* Sized from the video's height, so it keeps clear margins at any width. */}
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div
                          data-testid="scan-reticle"
                          className="h-[68%] aspect-square rounded-2xl border-2 border-blue-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.32)]"
                        />
                      </div>
                    </div>
                    {/* Controls sit under the picture, so they never cover the code being scanned. */}
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {hasTorch && (
                          <button
                            type="button"
                            onClick={toggleTorch}
                            aria-pressed={torchOn}
                            className={`h-9 px-3 rounded-lg border font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                              torchOn
                                ? 'bg-amber-500 border-amber-500 text-white'
                                : 'border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#1a2234]'
                            }`}
                          >
                            <Flashlight className="w-3.5 h-3.5" />
                            <span>{torchOn ? 'Light on' : 'Torch'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                          }
                          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#263148] bg-slate-100 dark:bg-[#1a2234] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Flip camera</span>
                        </button>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        Scanning
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-3 text-xs">
                    <div className="font-semibold text-amber-700 dark:text-amber-400">
                      {cameraError || 'Live scanning needs a secure (HTTPS) connection.'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {cameraError
                        ? 'Take a photo of the sticker instead. It is read on this device.'
                        : switchPort
                          ? 'Take a photo of the sticker, which works right here, or switch to live scanning. The first time, your browser will warn about the vault\'s own certificate. Accept it once and you will go straight to the scanner.'
                          : 'Take a photo of the sticker, which works right here. For live scanning, open MatterVault over HTTPS (for example through Tailscale Serve or your reverse proxy).'}
                    </p>
                    <div className={`grid gap-2 ${switchPort ? 'sm:grid-cols-2' : ''}`}>
                      <label className="h-11 w-full px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer focus-within:ring-2 focus-within:ring-blue-400">
                        <Camera className="w-4 h-4 shrink-0" />
                        <span>Take photo</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) void processFile(file);
                          }}
                        />
                      </label>
                      {switchPort && (
                        <a
                          href={httpsScanUrl(switchPort)}
                          className="h-11 w-full px-4 rounded-lg border border-emerald-600/60 bg-white/70 dark:bg-[#121826]/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold inline-flex items-center justify-center gap-2"
                        >
                          <Lock className="w-4 h-4 shrink-0" />
                          <span>Use live camera (HTTPS)</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'photo' && (
              <div className="space-y-3">
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) void processFile(file);
                  }}
                  className="block rounded-xl border-2 border-dashed border-slate-300 dark:border-[#334155] bg-slate-50 dark:bg-[#1a2234] p-8 text-center space-y-2 cursor-pointer hover:border-blue-500 focus-within:ring-2 focus-within:ring-blue-400"
                >
                  <Upload className="w-7 h-7 mx-auto text-slate-400" />
                  <div className="text-xs font-semibold">Take or choose a photo of the sticker</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    You can also drop or paste one. The photo is read on this device.
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void processFile(file);
                    }}
                  />
                </label>

                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attachImage}
                    onChange={(e) => setAttachImage(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Save the sticker photo with the device</span>
                </label>
              </div>
            )}

            {tab === 'type' && (
              <form onSubmit={(e) => void handleContinue(e)} className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="pairing-code" className="block font-semibold">
                    Pairing code
                  </label>
                  <input
                    id="pairing-code"
                    type="text"
                    value={rawInput}
                    onChange={(e) => handleManualInputChange(e.target.value)}
                    placeholder="e.g. 3497-011-2332"
                    autoComplete="off"
                    autoFocus
                    aria-describedby="pairing-code-hint"
                    className={`${field} h-11 font-mono text-sm tracking-wide ${
                      parsed ? 'border-emerald-500 dark:border-emerald-500' : ''
                    }`}
                  />
                  {parseError && (
                    <div className="text-red-600 dark:text-red-400">{parseError}</div>
                  )}
                  {parsed && (
                    <div className="flex flex-wrap items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Valid {parsed.inputType === 'qr' ? 'Matter QR code' : 'manual code'}</span>
                      {isDuplicate && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          · Already in your vault
                        </span>
                      )}
                    </div>
                  )}
                  <p id="pairing-code-hint" className="text-slate-500 dark:text-slate-400">
                    The 11- or 21-digit number on the sticker or box, or the MT: text printed under the QR
                    code.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={!rawInput.trim() || Boolean(parseError) || checking}
                  className="h-11 w-full rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
                >
                  {checking ? 'Checking…' : 'Continue'}
                </button>
              </form>
            )}

            {/* Scan several devices: applies to the live camera, Take photo, and photos alike. It
                sits below the scanner so the camera stays high on a phone and doesn't move when
                the room picker opens. Typing a code always goes to the details step. */}
            {tab !== 'type' && (
              <div className="rounded-xl border border-slate-200 dark:border-[#263148] bg-slate-50 dark:bg-[#1a2234] p-3 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div id="scan-several-label" className="font-semibold text-sm">
                      Scan several devices
                    </div>
                    <p id="scan-several-hint" className="text-slate-500 dark:text-slate-400">
                      Each code is saved as soon as it's read. Add names later under Incomplete.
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
            )}
          </>
        )}

        {step === 'details' && parsed && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSave(false);
            }}
            className="space-y-3 text-xs"
          >
            {/* Step 2: the confirmed code, pinned, with a way back. */}
            <div className="flex items-center gap-3 p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Check className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {parsed.qrPayload ? 'Matter QR code' : 'Manual code'}
                </div>
                <div data-testid="confirmed-code" className="font-mono text-sm text-slate-700 dark:text-slate-200">
                  {parsed.manualCode}
                </div>
              </div>
              <button
                type="button"
                onClick={changeCode}
                className="px-2 py-2 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Change
              </button>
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
