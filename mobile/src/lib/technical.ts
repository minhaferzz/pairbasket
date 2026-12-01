import type { Device } from '@mattervault/shared';

const hex4 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

export interface DetailRow {
  label: string;
  value: string;
  help: string;
}

/**
 * The decoded fields of one code, spelled out, each with a line on what it's for. The same
 * rows as the web app's device screen (web/src/components/RepairModal.tsx).
 */
export function technicalDetails(code: Device['codes'][number], device: Device): DetailRow[] {
  const rows: DetailRow[] = [];
  if (code.protocol === 'matter') {
    const d = code.decoded;
    if (d?.vendorId !== undefined) {
      rows.push({
        label: 'Vendor ID',
        value: `${d.vendorId} (${hex4(d.vendorId)})`,
        help: "The manufacturer's number, assigned by the CSA. Used to look up names in the DCL.",
      });
    }
    if (d?.productId !== undefined) {
      rows.push({
        label: 'Product ID',
        value: `${d.productId} (${hex4(d.productId)})`,
        help: "The manufacturer's number for this model.",
      });
    }
    if (d?.discriminator !== undefined) {
      rows.push({
        label: 'Discriminator',
        value: String(d.discriminator),
        help: 'Lets a controller find this device among others waiting to pair.',
      });
    }
    if (device.serialNumber) {
      rows.push({
        label: 'Serial number',
        value: device.serialNumber,
        help: 'As printed in the QR code.',
      });
    }
  } else if (code.protocol === 'homekit') {
    const d = code.decoded;
    if (d?.categoryName) {
      rows.push({
        label: 'Category',
        value: d.categoryName,
        help: 'The kind of accessory, as the Home app shows it.',
      });
    }
    if (d?.setupId) {
      rows.push({
        label: 'Setup ID',
        value: d.setupId,
        help: 'Helps the Home app find this accessory on your network during setup.',
      });
    }
  } else {
    const d = code.decoded;
    const top = d?.securityClasses?.find((c) => c !== 's0Legacy') ?? d?.securityClasses?.[0];
    if (top) {
      rows.push({
        label: 'Security',
        value: SECURITY_NAMES[top] ?? top,
        help: 'The highest security level the device asks for when it is added.',
      });
    }
    if (d?.manufacturerId !== undefined) {
      rows.push({
        label: 'Manufacturer ID',
        value: hex4(d.manufacturerId),
        help: "The manufacturer's number, assigned by the Z-Wave Alliance.",
      });
    }
    if (d?.productType !== undefined && d.productId !== undefined) {
      rows.push({
        label: 'Product type / ID',
        value: `${hex4(d.productType)} / ${hex4(d.productId)}`,
        help: "The manufacturer's numbers for this model.",
      });
    }
    if (d?.applicationVersion) {
      rows.push({
        label: 'Firmware',
        value: d.applicationVersion,
        help: 'The firmware version in the QR code.',
      });
    }
  }
  return rows;
}

const SECURITY_NAMES: Record<string, string> = {
  s2AccessControl: 'S2 Access Control',
  s2Authenticated: 'S2 Authenticated',
  s2Unauthenticated: 'S2 Unauthenticated',
  s0Legacy: 'S0',
};
