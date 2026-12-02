import {
  PairingCodeError,
  detectProtocol,
  isSelfDescribingCode,
  parsePairingInput,
  type ParseResponse,
  type Protocol,
} from '@pairbasket/shared';
import { Camera, Check, Flashlight, Keyboard, Lock, RefreshCw, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api.js';
import { PROTOCOL_LABELS, manualCodeName } from '../lib/codes.js';
import { cameraErrorMessage, createFrameReader, stopStream } from '../lib/cameraScan.js';
import { decodeQrFromFile, warmUpDecoder } from '../lib/qrScanner.js';
import { canSwitchToHttps, httpsScanUrl, type ScanTarget } from '../lib/secureScan.js';

export type TabMode = 'camera' | 'photo' | 'type';

const TABS = [
  { key: 'camera', label: 'Camera', Icon: Camera },
  { key: 'photo', label: 'Photo', Icon: Upload },
  { key: 'type', label: 'Type code', Icon: Keyboard },
] as const;

const PROTOCOLS: Protocol[] = ['matter', 'homekit', 'zwave'];

/** What to type for each protocol, shown under the protocol choice. */
const TYPE_HINTS: Record<Protocol, string> = {
  matter: '11 or 21 digits, like 3497-011-2332.',
  homekit: '8 digits, like 482-91-357.',
  zwave: 'The full 40-digit DSK. The PIN is its first 5 digits.',
};

/** The vault's HTTPS address on this host, for the bookmark tip. */
function httpsHome(port: number): string {
  const host = window.location.hostname.includes(':') ? `[${window.location.hostname}]` : window.location.hostname;
  return `https://${host}:${port}${window.location.pathname}`;
}

/** A typed code is checked once typing pauses this long… */
const CHECK_PAUSE_MS = 300;
/** …but a mistake is only pointed out after a longer pause. */
const ERROR_PAUSE_MS = 900;

export const NEXT_PROMPT: Record<TabMode, string> = {
  camera: 'Point the camera at the next sticker.',
  photo: 'Choose the next photo.',
  type: 'Type the next code.',
};

interface CodeCaptureProps {
  /** The camera runs only while this is true and the Camera tab is open. */
  active: boolean;
  /** The built-in HTTPS port, to offer the live camera from plain HTTP. */
  httpsPort?: number | null;
  /** Adding to a saved device: the switch reopens this device's dialog on the camera. */
  switchTarget?: ScanTarget | null;
  /** Shown with the switch, e.g. that unsaved changes are lost when the page reloads. */
  switchNote?: string;
  /**
   * Replaces the switch link with a button that runs this instead (Add uses it to save the
   * new device first, then switch). It navigates itself; a thrown error is the caller's to show.
   */
  onSwitch?: () => Promise<void>;
  switchLabel?: string;
  initialTab?: TabMode;
  onTabChange?: (tab: TabMode) => void;
  /** Each code read and checked by the server. `blob` is the photo it came from, if any. */
  onCode: (res: ParseResponse, source: { blob?: Blob }) => void | Promise<void>;
  onStatus: (message: string | null) => void;
  onError: (message: string | null) => void;
  /** The device the code is being added to, so its own codes read "already on this device". */
  ownDeviceId?: string;
  /** The Type code tab's submit button. */
  continueLabel?: string;
  /** Under the Camera and Photo tabs (the Add flow's "Scan several devices"). */
  belowScanner?: ReactNode;
  /** Shows the "Save the sticker photo" checkbox on the Photo tab when set. */
  attachImage?: boolean;
  onAttachImageChange?: (attach: boolean) => void;
  /** Focus the code field when the Type code tab opens. */
  autoFocus?: boolean;
}

/** How a duplicate reads under the typed code. */
export function duplicateNote(res: ParseResponse, ownDeviceId?: string): string | null {
  if (!res.duplicateDeviceId) return null;
  if (ownDeviceId && res.duplicateDeviceId === ownDeviceId) return 'Already on this device';
  if (res.duplicateBlocking) return 'Already saved';
  return 'Another device has the same setup code';
}

/**
 * Step 1 of adding a code, shared by Add, Edit and Re-pair: three ways to get a code
 * (live camera, a photo, or typing it), each checked by the server before `onCode`.
 */
export function CodeCapture({
  active,
  httpsPort,
  switchTarget = null,
  switchNote,
  onSwitch,
  switchLabel = 'Use live camera (HTTPS)',
  initialTab = 'camera',
  onTabChange,
  onCode,
  onStatus,
  onError,
  ownDeviceId,
  continueLabel = 'Continue',
  belowScanner,
  attachImage,
  onAttachImageChange,
  autoFocus = true,
}: CodeCaptureProps) {
  const [tab, setTabState] = useState<TabMode>(initialTab);
  const setTab = (next: TabMode) => {
    setTabState(next);
    onTabChange?.(next);
  };

  const [rawInput, setRawInput] = useState('');
  const [parsed, setParsed] = useState<ParseResponse | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  // Typed digits only: the protocol the user picked. Null means "guess from the length".
  const [protocolChoice, setProtocolChoice] = useState<Protocol | null>(null);
  // The protocol picker stays hidden behind "Not Matter?" until it's wanted.
  const [chooserOpen, setChooserOpen] = useState(false);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  const [switching, setSwitching] = useState(false);
  const isSecure = typeof window !== 'undefined' && window.isSecureContext;
  const switchPort = canSwitchToHttps(httpsPort) ? httpsPort : null;
  const hasGetUserMedia = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  // Read when the camera stops, so the torch can be turned off first (see stopStream).
  const torchOnRef = useRef(false);
  torchOnRef.current = torchOn;

  const stopCamera = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) void stopStream(stream, torchOnRef.current);
    setTorchOn(false);
    setHasTorch(false);
  }, []);

  // The camera is released while the page is hidden (another tab, the phone locked) and
  // started again when it's back, so it isn't left running, or held from other apps.
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  useEffect(() => {
    if (!active) return;
    const update = () => setPageVisible(document.visibilityState !== 'hidden');
    const hide = () => setPageVisible(false);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', update);
    };
  }, [active]);

  // A scanned or photographed code: check it locally, then with the server.
  const handleDetected = useCallback(
    async (text: string, blob?: Blob) => {
      onError(null);
      onStatus(null);
      setRawInput(text);
      try {
        parsePairingInput(text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Not a pairing code';
        setParsed(null);
        onError(`Scanned "${text.slice(0, 80)}", which isn't a pairing code PairBasket knows: ${msg}`);
        return;
      }
      try {
        const res = await api.parsePayload(text);
        await onCode(res, { blob });
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Could not check this code with the server');
      }
    },
    [onCode, onError, onStatus]
  );

  // The scan loop reads these through refs, so it always sees the latest handler and input
  // without restarting the camera (MV-04).
  const handleDetectedRef = useRef(handleDetected);
  handleDetectedRef.current = handleDetected;
  const rawInputRef = useRef(rawInput);
  rawInputRef.current = rawInput;

  useEffect(() => {
    if (!active || tab !== 'camera' || !isSecure || !hasGetUserMedia || !pageVisible) {
      stopCamera();
      return;
    }
    let cancelled = false;
    let scanTimer: number | null = null;
    let busy = false;

    const start = async () => {
      setCameraError(null);
      warmUpDecoder();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          void stopStream(stream, false);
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

        const reader = await createFrameReader();
        if (cancelled) return;
        // About 7 frames a second, timed rather than on every animation frame: decoding each
        // displayed frame (60-120 a second) adds nothing and can crash a phone's browser tab.
        // A frame is skipped while the one before it is still being read.
        scanTimer = window.setInterval(async () => {
          const video = videoRef.current;
          if (busy || !video || video.readyState < 2) return;
          busy = true;
          try {
            const hit = await reader.read(video);
            if (hit && hit !== rawInputRef.current) await handleDetectedRef.current(hit);
          } catch {
            // ignore transient frame errors
          } finally {
            busy = false;
          }
        }, 150);
      } catch (err) {
        setCameraError(cameraErrorMessage(err));
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (scanTimer !== null) window.clearInterval(scanTimer);
      stopCamera();
    };
  }, [active, tab, facingMode, isSecure, hasGetUserMedia, pageVisible, stopCamera]);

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

  const processFile = async (file: Blob) => {
    onError(null);
    onStatus('Reading the sticker…');
    try {
      const result = await decodeQrFromFile(file);
      if (!result) {
        onStatus(null);
        onError(
          'No QR code found in this photo. Hold the phone closer to the sticker (fill about a third of the frame) with even lighting, or type the code.'
        );
        return;
      }
      if (!result.isPairingCode) {
        onStatus(null);
        onError(
          `Found a QR code that isn't a pairing code ("${result.text.slice(0, 80)}"). Make sure the Matter, HomeKit or Z-Wave sticker is clearly in the frame.`
        );
        return;
      }
      onStatus(null);
      await handleDetected(result.text, file);
    } catch (err) {
      onStatus(null);
      onError(err instanceof Error ? err.message : 'Failed to decode image');
    }
  };

  // Clipboard paste of an image, subscribed once and reading the latest processFile.
  const processFileRef = useRef(processFile);
  processFileRef.current = processFile;
  useEffect(() => {
    if (!active) return;
    const onPaste = (e: ClipboardEvent) => {
      for (const item of e.clipboardData?.items ?? []) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) void processFileRef.current(blob);
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active]);

  // Typed codes stay quiet while you type. When typing pauses, the code is checked: locally
  // first, then with the server (duplicates, DCL), and a stale answer is dropped (MV-10). A
  // mistake is only pointed out after a longer pause, or straight away on Continue, so a
  // half-typed code is never called wrong.
  const isDigits = (val: string) => /^[\d\s-]+$/.test(val.trim()) && /\d/.test(val);
  const effectiveProtocol = (val: string, choice: Protocol | null): Protocol | undefined =>
    isDigits(val) && !isSelfDescribingCode(val) ? (choice ?? detectProtocol(val) ?? undefined) : undefined;

  const manualTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (manualTimer.current !== null) window.clearTimeout(manualTimer.current);
    },
    []
  );

  /** The local check: an error message, or null when the code reads correctly. */
  const localError = (val: string, choice: Protocol | null): string | null => {
    try {
      parsePairingInput(val, effectiveProtocol(val, choice));
      return null;
    } catch (err) {
      return err instanceof PairingCodeError ? err.message : 'Not a valid code';
    }
  };

  const validate = (val: string, choice: Protocol | null, opts: { errorNow?: boolean } = {}) => {
    onError(null);
    if (manualTimer.current !== null) {
      window.clearTimeout(manualTimer.current);
      manualTimer.current = null;
    }
    setParsed(null);
    setParseError(null);
    if (!val.trim()) return;
    const protocol = effectiveProtocol(val, choice);
    const problem = localError(val, choice);
    if (problem && opts.errorNow) {
      setParseError(problem);
      return;
    }
    manualTimer.current = window.setTimeout(
      () => {
        manualTimer.current = null;
        if (problem) {
          setParseError(problem);
          return;
        }
        void (async () => {
          try {
            const res = await api.parsePayload(val, protocol);
            if (rawInputRef.current !== val) return;
            setParsed(res);
          } catch (err) {
            if (rawInputRef.current !== val) return;
            setParseError(err instanceof Error ? err.message : 'Could not check this code with the server');
          }
        })();
      },
      problem ? ERROR_PAUSE_MS : CHECK_PAUSE_MS
    );
  };

  const handleInput = (val: string) => {
    setRawInput(val);
    rawInputRef.current = val;
    validate(val, protocolChoice);
  };

  // An explicit choice is an action, not typing: its result shows straight away.
  const pickProtocol = (p: Protocol) => {
    setProtocolChoice(p);
    validate(rawInput, p, { errorNow: true });
  };

  const [checking, setChecking] = useState(false);
  const handleContinue = async () => {
    if (parsed) {
      await onCode(parsed, {});
      return;
    }
    if (!rawInput.trim() || parseError) return;
    if (manualTimer.current !== null) {
      window.clearTimeout(manualTimer.current);
      manualTimer.current = null;
    }
    const val = rawInput;
    const problem = localError(val, protocolChoice);
    if (problem) {
      setParseError(problem);
      return;
    }
    setChecking(true);
    try {
      const res = await api.parsePayload(val, effectiveProtocol(val, protocolChoice));
      if (rawInputRef.current !== val) return;
      setParsed(res);
      await onCode(res, {});
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Could not check this code with the server');
    } finally {
      setChecking(false);
    }
  };

  const field =
    'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 hover:border-slate-300 dark:hover:border-night-600 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500';
  // Typed digits can be read as another protocol; QR text names its own.
  const canChooseProtocol = isDigits(rawInput) && !isSelfDescribingCode(rawInput);
  const shownProtocol = canChooseProtocol ? effectiveProtocol(rawInput, protocolChoice) : undefined;
  const chooserLink =
    canChooseProtocol && !chooserOpen && (parsed || parseError) ? (
      <button
        type="button"
        onClick={() => setChooserOpen(true)}
        className="font-semibold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
      >
        {shownProtocol ? `Not ${PROTOCOL_LABELS[shownProtocol]}?` : 'Which kind of code is this?'}
      </button>
    ) : null;
  const dupNote = parsed ? duplicateNote(parsed, ownDeviceId) : null;

  return (
    <div className="space-y-3">
      <div
        role="tablist"
        aria-label="How to get the code"
        className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-night-800 border border-slate-200 dark:border-night-700 text-xs font-medium"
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
                ? 'bg-white dark:bg-night-850 text-slate-900 dark:text-white font-semibold shadow-xs'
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
              <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] border border-slate-200 dark:border-night-700">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                {/* Sized from the video's height, so it keeps clear margins at any width. */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div
                    data-testid="scan-reticle"
                    className="h-[68%] aspect-square rounded-2xl border-2 border-brand-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.32)]"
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
                          : 'border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800'
                      }`}
                    >
                      <Flashlight className="w-3.5 h-3.5" />
                      <span>{torchOn ? 'Light on' : 'Torch'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-night-700 bg-slate-100 dark:bg-night-800 font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
                    ? "Take a photo here, or switch to the live camera. The first time, accept PairBasket's own certificate when your browser warns about it."
                    : 'Take a photo of the sticker, which works right here. For live scanning, open PairBasket over HTTPS (for example through Tailscale Serve or your reverse proxy).'}
              </p>
              <div className={`grid gap-2 ${switchPort ? 'sm:grid-cols-2' : ''}`}>
                <label className="h-11 w-full px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer focus-within:ring-2 focus-within:ring-brand-400">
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
                {switchPort &&
                  (onSwitch ? (
                    <button
                      type="button"
                      disabled={switching}
                      onClick={() => {
                        setSwitching(true);
                        void onSwitch().catch(() => setSwitching(false));
                      }}
                      className="h-11 w-full px-4 rounded-lg border border-emerald-600/60 bg-white/70 dark:bg-night-850/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>{switching ? 'Saving…' : switchLabel}</span>
                    </button>
                  ) : (
                    <a
                      href={httpsScanUrl(switchPort, undefined, undefined, switchTarget)}
                      className="h-11 w-full px-4 rounded-lg border border-emerald-600/60 bg-white/70 dark:bg-night-850/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>{switchLabel}</span>
                    </a>
                  ))}
              </div>
              {switchPort && switchNote && (
                // What the switch does here (saves first, or loses unsaved edits), next to its button.
                <p className="-mt-1 text-[11px] text-amber-700 dark:text-amber-400">{switchNote}</p>
              )}
              {switchPort && (
                // Opening the vault over HTTPS from the start makes every switch unnecessary.
                <p data-testid="https-bookmark-tip" className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tip: bookmark <span className="font-mono break-all">{httpsHome(switchPort)}</span> once this
                  phone trusts it, and you won't see this step again.
                </p>
              )}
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
            className="block rounded-xl border-2 border-dashed border-slate-300 dark:border-night-600 bg-slate-50 dark:bg-night-800 p-8 text-center space-y-2 cursor-pointer hover:border-brand-500 focus-within:ring-2 focus-within:ring-brand-400"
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
          {onAttachImageChange && (
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={attachImage ?? false}
                onChange={(e) => onAttachImageChange(e.target.checked)}
                className="accent-brand-600"
              />
              <span>Save the sticker photo with the device</span>
            </label>
          )}
        </div>
      )}

      {tab === 'type' && (
        // Not a <form>: Add and Edit render this inside their own forms, and forms can't nest.
        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="pairing-code" className="block font-semibold">
              Pairing code
            </label>
            <input
              id="pairing-code"
              type="text"
              value={rawInput}
              onChange={(e) => handleInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleContinue();
                }
              }}
              placeholder="e.g. 3497-011-2332"
              autoComplete="off"
              autoFocus={autoFocus}
              aria-describedby="pairing-code-hint"
              className={`${field} h-11 font-mono text-sm tracking-wide ${
                parsed ? 'border-emerald-500 dark:border-emerald-500' : ''
              }`}
            />
          </div>

          {parseError && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-red-600 dark:text-red-400">{parseError}</span>
              {chooserLink}
            </div>
          )}
          {parsed && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span className="text-emerald-600 dark:text-emerald-400">
                Valid{' '}
                {parsed.code.qrPayload
                  ? `${PROTOCOL_LABELS[parsed.code.protocol]} QR code`
                  : manualCodeName(parsed.code.protocol)}
              </span>
              {dupNote && <span className="text-amber-600 dark:text-amber-400 font-semibold">· {dupNote}</span>}
              {chooserLink && <span aria-hidden="true" className="text-slate-400">·</span>}
              {chooserLink}
            </div>
          )}

          {canChooseProtocol && chooserOpen && (
            <div className="space-y-1.5">
              <span id="code-protocol-label" className="block font-semibold">
                This code is for
              </span>
              <div role="radiogroup" aria-labelledby="code-protocol-label" className="grid grid-cols-3 gap-1.5">
                {PROTOCOLS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={shownProtocol === p}
                    onClick={() => pickProtocol(p)}
                    className={`h-9 rounded-lg border font-semibold cursor-pointer ${
                      shownProtocol === p
                        ? 'border-brand-500 bg-brand-500/10 text-brand-700 dark:text-brand-300'
                        : 'border-slate-200 dark:border-night-700 bg-slate-50 dark:bg-night-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {PROTOCOL_LABELS[p]}
                  </button>
                ))}
              </div>
              {shownProtocol && <p className="text-slate-500 dark:text-slate-400">{TYPE_HINTS[shownProtocol]}</p>}
            </div>
          )}

          <p id="pairing-code-hint" className="text-slate-500 dark:text-slate-400">
            The number on the sticker or box, or the text printed under its QR code.
          </p>
          <button
            type="button"
            onClick={() => void handleContinue()}
            disabled={!rawInput.trim() || Boolean(parseError) || checking}
            className="h-11 w-full rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer disabled:cursor-not-allowed"
          >
            {checking ? 'Checking…' : continueLabel}
          </button>
        </div>
      )}

      {tab !== 'type' && belowScanner}
    </div>
  );
}
