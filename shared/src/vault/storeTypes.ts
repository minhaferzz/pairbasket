import type { z } from 'zod';
import {
  CreateAreaSchema,
  CreateCategorySchema,
  CreateDeviceSchema,
  UpdateAreaSchema,
  UpdateCategorySchema,
  UpdateDeviceSchema,
  type DeviceStatus,
  type Protocol,
} from '../schemas.js';

/** The types VaultStore's methods take and return. */

export type CreateDeviceInput = z.input<typeof CreateDeviceSchema>;
export type UpdateDeviceInput = z.input<typeof UpdateDeviceSchema>;
export type CreateAreaInput = z.input<typeof CreateAreaSchema>;
export type UpdateAreaInput = z.input<typeof UpdateAreaSchema>;
export type CreateCategoryInput = z.input<typeof CreateCategorySchema>;
export type UpdateCategoryInput = z.input<typeof UpdateCategorySchema>;

export interface BulkUpdateInput {
  areaId?: string | null;
  categoryId?: string | null;
  status?: DeviceStatus;
  addTags?: string[];
}

export interface DeviceQuery {
  /** Delta sync: devices changed after this time, including ones moved to Trash. */
  updatedSince?: string;
  unsorted?: boolean;
  areaId?: string;
  categoryId?: string;
  tag?: string;
  status?: DeviceStatus;
  protocol?: Protocol;
  q?: string;
}

export interface CodeOwner {
  deviceId: string;
  /** False only for a HomeKit setup code matched by digits, not QR (see ParseResponse). */
  blocking: boolean;
}

export type RestoreResult =
  { ok: true } | { ok: false; reason: 'not_found' } | { ok: false; reason: 'duplicate'; existingDeviceId: string };

/** A device removed for good, with the photo files the caller should now delete. */
export interface PurgedDevice {
  id: string;
  sticker: string | null;
  device: string | null;
}

/** What an import did, or would do, with one device in the file. */
export type ImportOutcome = 'added' | 'updated' | 'skipped' | 'restored' | 'invalid';

export interface ImportOptions {
  dryRun: boolean;
  strategy: 'skip' | 'overwrite';
  /** Told what happens to each device in the file, by its place in `devices`. */
  onDevice?: (index: number, outcome: ImportOutcome) => void;
}

export interface VaultStats {
  total: number;
  /** Live devices missing a name, area or category (the Incomplete filter), retired ones aside. */
  unsorted: number;
  trashed: number;
  /** The latest change to any device or list, or null for an empty vault. */
  lastModified: string | null;
}

/** Copies a photo onto the merged device and returns its new path, or null if it couldn't. */
export type CopyPhoto = (fromPath: string, targetId: string, kind: 'sticker' | 'device') => string | null;

export interface VaultStoreOptions {
  newId: () => string;
  /** The current time as ISO-8601 UTC. */
  now?: () => string;
}
