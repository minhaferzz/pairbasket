import {
  PROTOCOL_LABELS,
  type Device,
  type PairingCode,
  type PairingCodeDraft,
  type Protocol,
} from '@pairbasket/shared';

export { PROTOCOL_LABELS };

/** What each protocol calls its typed code. */
const MANUAL_NAMES: Record<Protocol, string> = {
  matter: 'manual code',
  homekit: 'setup code',
  zwave: 'DSK',
};

/** "Matter · QR code", "HomeKit · setup code", "Z-Wave · DSK". */
export function describeCode(code: Pick<PairingCodeDraft, 'protocol' | 'qrPayload'>): string {
  const kind = code.qrPayload ? 'QR code' : MANUAL_NAMES[code.protocol];
  return `${PROTOCOL_LABELS[code.protocol]} · ${kind}`;
}

/** The name of the typed code alone, for headings: "Matter manual code". */
export function manualCodeName(protocol: Protocol): string {
  return `${PROTOCOL_LABELS[protocol]} ${MANUAL_NAMES[protocol]}`;
}

/** The device's first code. Every device has at least one. */
export function primaryCode(d: Pick<Device, 'codes'>): PairingCode | undefined {
  return d.codes[0];
}

/** The code people type: the PIN for Z-Wave, otherwise the manual code. */
export function typedCode(code: PairingCodeDraft | PairingCode): string {
  if (code.protocol === 'zwave' && code.decoded) return code.decoded.pin;
  return code.manualCode;
}

/** The protocols on a device, in code order, without repeats. */
export function deviceProtocols(d: Pick<Device, 'codes'>): Protocol[] {
  return [...new Set(d.codes.map((c) => c.protocol))];
}

/** Badge colours per protocol, light and dark. Lightness differs as well as hue. */
export const PROTOCOL_BADGE: Record<Protocol, string> = {
  matter: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  homekit: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  zwave: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-300',
};

/** The same colours in light mode only, for a mark on white paper (the card's QR tile). */
export const PROTOCOL_BADGE_ON_PAPER: Record<Protocol, string> = {
  matter: 'bg-emerald-100 text-emerald-800',
  homekit: 'bg-orange-100 text-orange-800',
  zwave: 'bg-purple-100 text-purple-800',
};

/** Short monogram used in code tiles. */
export const PROTOCOL_MONOGRAM: Record<Protocol, string> = {
  matter: 'MT',
  homekit: 'HK',
  zwave: 'ZW',
};
