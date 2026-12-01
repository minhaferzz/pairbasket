import type { PairingCode } from '@mattervault/shared';
import { QrDisplay } from './QrDisplay.js';

/**
 * A code drawn the way its sticker prints it, so it's easy to match against the real label:
 * - Matter: the QR, with the manual code along the bottom.
 * - HomeKit: a house mark beside the 8 digits in two rows of four, with the QR below.
 * - Z-Wave: the QR, then the S2 PIN, with the full DSK under it (PIN underlined).
 * Plain marks only: the official Matter, Apple Home and Z-Wave logos have usage rules.
 */
interface CodeLabelProps {
  code: PairingCode;
  /** md: the device screen. sm: the Print Sheet. */
  size?: 'md' | 'sm';
}

const SIZES = {
  md: { width: 206, qr: 174, code: 'text-[19px]', digits: 'text-[23px]', house: 42, pin: 'text-[30px]', pad: 'p-4' },
  sm: { width: 150, qr: 120, code: 'text-[13px]', digits: 'text-base', house: 28, pin: 'text-xl', pad: 'p-2.5' },
} as const;

/** A generic house outline, standing in for the HomeKit mark. */
function HouseMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 11 12 3l9.5 8" />
      <path d="M4.5 9.5V21h15V9.5" />
      <path d="M8.5 21v-6.5L12 11.5l3.5 3V21" />
    </svg>
  );
}

export function CodeLabel({ code, size = 'md' }: CodeLabelProps) {
  const s = SIZES[size];
  const qr = code.qrPayload ? <QrDisplay value={code.qrPayload} size={s.qr} className="rounded-none" /> : null;
  const noQrHint =
    size === 'md' && !code.qrPayload ? (
      <p className="text-[10.5px] leading-snug text-slate-500 text-center">
        {code.protocol === 'homekit'
          ? 'No QR code saved. In the Home app: Add Accessory › More options, then type the code.'
          : 'No QR code saved. Type this code where your app asks for a setup code.'}
      </p>
    ) : null;

  let body;
  if (code.protocol === 'homekit') {
    const digits = code.manualCode.replace(/\D/g, '');
    body = (
      <>
        <div className="flex items-center gap-2.5" aria-label={`HomeKit setup code ${code.manualCode}`}>
          <HouseMark size={s.house} />
          <span className={`font-mono font-semibold leading-[0.95] tracking-wide flex flex-col ${s.digits}`}>
            <span>{digits.slice(0, 4)}</span>
            <span>{digits.slice(4, 8)}</span>
          </span>
        </div>
        {qr}
      </>
    );
  } else if (code.protocol === 'zwave') {
    const pin = code.decoded?.pin ?? code.manualCode.slice(0, 5);
    const groups = code.manualCode.split('-');
    body = (
      <>
        {qr}
        <div className="flex flex-col items-center gap-1">
          <span className="text-[10px] font-bold tracking-[0.14em] text-slate-600">S2 PIN</span>
          <span data-testid="zwave-pin" className={`font-mono font-bold tracking-widest leading-none ${s.pin}`}>
            {pin}
          </span>
          {size === 'md' && (
            <span className="font-mono text-[9.5px] leading-snug text-slate-700 text-center">
              <span className="font-bold underline">{groups[0]}</span>-{groups.slice(1, 4).join('-')}
              <br />
              {groups.slice(4).join('-')}
            </span>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <>
        {qr}
        <span className={`font-mono font-bold tracking-wide ${s.code}`}>{code.manualCode}</span>
      </>
    );
  }

  return (
    <div
      data-testid="code-label"
      className={`self-center bg-white text-slate-900 rounded-2xl flex flex-col items-center gap-3 ${s.pad}`}
      style={{ width: s.width }}
    >
      {body}
      {noQrHint}
    </div>
  );
}
