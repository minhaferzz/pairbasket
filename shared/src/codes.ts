import { HOMEKIT_QR_PREFIX, HomeKitParseError, parseHomeKitQr, parseHomeKitSetupCode } from './homekit/setupPayload.js';
import { MATTER_QR_PREFIX, MatterParseError, parseMatterInput, type DecodedMatterPayload } from './matter/payload.js';
import type { DecodedHomeKitFields, DecodedMatterFields, DecodedZWaveFields, Protocol } from './schemas.js';
import { ZWaveParseError, looksLikeZWaveQr, parseZWaveDsk, parseZWaveQr } from './zwave/smartStart.js';

/**
 * One entry point for every pairing code PairBasket stores: Matter, HomeKit and Z-Wave.
 *
 * Scanned codes identify themselves by prefix (`MT:`, `X-HM://`, `90…`). Typed codes
 * are plain digits, so the length decides unless the caller passes the protocol:
 * 8 digits is HomeKit, 11 or 21 is Matter, 40 is a Z-Wave DSK.
 */

/** The message for input that's none of the code types, so a screen can show a shorter form of it. */
export const NOT_A_PAIRING_CODE =
  'Not a pairing code PairBasket knows. Matter codes are 11 or 21 digits, HomeKit codes 8, and a Z-Wave DSK 40.';

export class PairingCodeError extends Error {
  constructor(
    message: string,
    readonly protocol: Protocol | null = null
  ) {
    super(message);
    this.name = 'PairingCodeError';
  }
}

export const PROTOCOL_LABELS: Readonly<Record<Protocol, string>> = {
  matter: 'Matter',
  homekit: 'HomeKit',
  zwave: 'Z-Wave',
};

interface ParsedBase {
  inputType: 'qr' | 'manual';
  /** The QR payload as stored, or null for a typed code. */
  qrPayload: string | null;
  /** The code as typed on a controller, formatted the way the ecosystem prints it. */
  manualCode: string;
}

export type ParsedPairingCode =
  | (ParsedBase & {
      protocol: 'matter';
      decoded: DecodedMatterFields;
      /** Every payload in a concatenated Matter QR code (`*`-separated). */
      matterPayloads: DecodedMatterPayload[];
    })
  | (ParsedBase & { protocol: 'homekit'; decoded: DecodedHomeKitFields })
  | (ParsedBase & { protocol: 'zwave'; decoded: DecodedZWaveFields });

/**
 * Which protocol a code belongs to, or null when it can't be told from the code alone.
 * A typed code with an unusual digit count also returns null.
 */
export function detectProtocol(raw: string): Protocol | null {
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (upper.startsWith(MATTER_QR_PREFIX)) return 'matter';
  if (upper.startsWith(HOMEKIT_QR_PREFIX)) return 'homekit';
  if (looksLikeZWaveQr(trimmed)) return 'zwave';
  const digits = trimmed.replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 8) return 'homekit';
  if (digits.length === 11 || digits.length === 21) return 'matter';
  if (digits.length === 40) return 'zwave';
  return null;
}

/** True for codes that identify their protocol themselves (QR payloads). */
export function isSelfDescribingCode(raw: string): boolean {
  const upper = raw.trim().toUpperCase();
  return upper.startsWith(MATTER_QR_PREFIX) || upper.startsWith(HOMEKIT_QR_PREFIX) || looksLikeZWaveQr(raw);
}

function matterDecoded(primary: DecodedMatterPayload, count: number): DecodedMatterFields {
  if (primary.kind === 'qr') {
    return {
      kind: 'qr',
      version: primary.version,
      vendorId: primary.vendorId,
      productId: primary.productId,
      commissioningFlow: primary.commissioningFlow,
      discoveryCapabilities: primary.discoveryCapabilities,
      discriminator: primary.discriminator,
      shortDiscriminator: primary.shortDiscriminator,
      passcode: primary.passcode,
      serialNumber: primary.serialNumber,
      payloadCount: count,
    };
  }
  return {
    kind: 'manual',
    shortDiscriminator: primary.shortDiscriminator,
    passcode: primary.passcode,
    ...(primary.vendorId !== undefined ? { vendorId: primary.vendorId } : {}),
    ...(primary.productId !== undefined ? { productId: primary.productId } : {}),
    payloadCount: 1,
  };
}

function parseAs(protocol: Protocol, raw: string): ParsedPairingCode {
  const trimmed = raw.trim();
  if (protocol === 'matter') {
    const parsed = parseMatterInput(trimmed);
    const primary = parsed.primary;
    return {
      protocol,
      inputType: parsed.inputType,
      qrPayload: primary.kind === 'qr' ? MATTER_QR_PREFIX + trimmed.slice(MATTER_QR_PREFIX.length) : null,
      manualCode: primary.manualCode,
      decoded: matterDecoded(primary, parsed.all.length),
      matterPayloads: parsed.all,
    };
  }
  if (protocol === 'homekit') {
    if (trimmed.toUpperCase().startsWith(HOMEKIT_QR_PREFIX)) {
      const qr = parseHomeKitQr(trimmed);
      return {
        protocol,
        inputType: 'qr',
        qrPayload: qr.qrPayload,
        manualCode: qr.setupCode,
        decoded: {
          kind: 'qr',
          setupCode: qr.setupCode,
          setupId: qr.setupId,
          category: qr.category,
          categoryName: qr.categoryName,
          flags: qr.flags,
          transports: qr.transports,
        },
      };
    }
    const manual = parseHomeKitSetupCode(trimmed);
    return {
      protocol,
      inputType: 'manual',
      qrPayload: null,
      manualCode: manual.setupCode,
      decoded: { kind: 'manual', setupCode: manual.setupCode },
    };
  }
  if (looksLikeZWaveQr(trimmed)) {
    const qr = parseZWaveQr(trimmed);
    const { kind, dsk, pin, version, securityClasses } = qr;
    return {
      protocol,
      inputType: 'qr',
      qrPayload: qr.qrPayload,
      manualCode: dsk,
      decoded: {
        kind,
        dsk,
        pin,
        version,
        securityClasses,
        genericDeviceClass: qr.genericDeviceClass,
        specificDeviceClass: qr.specificDeviceClass,
        installerIconType: qr.installerIconType,
        manufacturerId: qr.manufacturerId,
        productType: qr.productType,
        productId: qr.productId,
        applicationVersion: qr.applicationVersion,
      },
    };
  }
  const manual = parseZWaveDsk(trimmed);
  return {
    protocol,
    inputType: 'manual',
    qrPayload: null,
    manualCode: manual.dsk,
    decoded: { kind: 'manual', dsk: manual.dsk, pin: manual.pin },
  };
}

/**
 * Parses any pairing code. `protocol` is a hint for typed digits; a QR payload always
 * wins over the hint, since it names its own protocol.
 *
 * Throws PairingCodeError with a message fit to show the user.
 */
export function parsePairingInput(raw: string, protocol?: Protocol | null): ParsedPairingCode {
  const trimmed = raw.trim();
  if (!trimmed) throw new PairingCodeError('Enter a pairing code');
  const detected = detectProtocol(trimmed);
  const chosen = isSelfDescribingCode(trimmed) ? detected : (protocol ?? detected);
  if (!chosen) {
    // Five digits on their own is almost always a Z-Wave PIN: explain what to type instead.
    if (/^\d{5}$/.test(trimmed.replace(/[\s-]+/g, ''))) {
      try {
        parseZWaveDsk(trimmed);
      } catch (err) {
        throw new PairingCodeError((err as Error).message, 'zwave');
      }
    }
    throw new PairingCodeError(NOT_A_PAIRING_CODE);
  }
  try {
    return parseAs(chosen, trimmed);
  } catch (err) {
    if (err instanceof MatterParseError || err instanceof HomeKitParseError || err instanceof ZWaveParseError) {
      throw new PairingCodeError(err.message, chosen);
    }
    throw err;
  }
}

/**
 * Re-derives the decoded fields of a stored code. Returns null for a stored code that no
 * longer parses (never expected, but a vault must still open if it happens).
 */
export function decodeStoredCode(
  protocol: Protocol,
  qrPayload: string | null,
  manualCode: string
): ParsedPairingCode | null {
  try {
    return parseAs(protocol, qrPayload ?? manualCode);
  } catch {
    return null;
  }
}
