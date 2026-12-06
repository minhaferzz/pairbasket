/**
 * Why the vault refused a change. The codes are the server API's error codes, so the
 * server turns one straight into its JSON error and the phone shows it the same way.
 */
export type VaultErrorCode =
  | 'NOT_FOUND'
  | 'DUPLICATE_PAYLOAD'
  | 'INVALID_PAIRING_CODE'
  | 'INVALID_REFERENCE'
  | 'TOO_MANY_CODES'
  | 'LAST_CODE'
  | 'NOTHING_TO_MERGE'
  | 'DUPLICATE_AREA'
  | 'DUPLICATE_CATEGORY'
  | 'EXTERNAL_ID_TAKEN'
  | 'TOO_MANY_EXTERNAL_IDS';

/** The HTTP status the server answers each code with. */
export const VAULT_ERROR_STATUS: Readonly<Record<VaultErrorCode, 404 | 409 | 422>> = {
  NOT_FOUND: 404,
  DUPLICATE_PAYLOAD: 409,
  INVALID_PAIRING_CODE: 422,
  INVALID_REFERENCE: 422,
  TOO_MANY_CODES: 422,
  LAST_CODE: 422,
  NOTHING_TO_MERGE: 422,
  DUPLICATE_AREA: 409,
  DUPLICATE_CATEGORY: 409,
  EXTERNAL_ID_TAKEN: 409,
  TOO_MANY_EXTERNAL_IDS: 422,
};

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'VaultError';
  }

  get status(): 404 | 409 | 422 {
    return VAULT_ERROR_STATUS[this.code];
  }
}

export const duplicateError = (existingDeviceId: string | null) =>
  new VaultError(
    'DUPLICATE_PAYLOAD',
    'A device with this pairing code is already saved.',
    existingDeviceId ? { existingDeviceId } : {}
  );

export const invalidReferenceError = (field: 'areaId' | 'categoryId', id: string) =>
  new VaultError(
    'INVALID_REFERENCE',
    field === 'areaId'
      ? 'That area no longer exists. It may have been deleted in another session — reload and choose another area.'
      : 'That category no longer exists. It may have been deleted in another session — reload and choose another category.',
    { field, id }
  );
