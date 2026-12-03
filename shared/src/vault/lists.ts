import {
  CreateAreaSchema,
  CreateCategorySchema,
  CreateTagSchema,
  UpdateAreaSchema,
  UpdateCategorySchema,
  type Area,
  type Category,
  type Tag,
} from '../schemas.js';
import { VaultError, invalidReferenceError } from './errors.js';
import { VaultStoreBase } from './storeBase.js';
import type { CreateAreaInput, UpdateAreaInput, CreateCategoryInput, UpdateCategoryInput } from './storeTypes.js';

/** Areas, categories and tags, and setting a device's tags and checking its area and category. */
export abstract class ListStore extends VaultStoreBase {
  // ---------------------------------------------------------------- areas, categories, tags

  listAreas(): Area[] {
    return this.db.all<Area>(
      'SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas ORDER BY sort_order ASC, name ASC'
    );
  }

  createArea(input: CreateAreaInput, opts: { id?: string } = {}): Area {
    const body = CreateAreaSchema.parse(input);
    if (this.db.get('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1', body.name)) {
      throw new VaultError('DUPLICATE_AREA', 'An area with this name already exists.');
    }
    const area: Area = {
      id: opts.id ?? this.newId(),
      name: body.name,
      floor: body.floor ?? null,
      icon: body.icon ?? null,
      sortOrder: body.sortOrder ?? 0,
    };
    this.db.transaction(() => {
      this.db.run(
        'INSERT INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)',
        area.id,
        area.name,
        area.floor ?? null,
        area.icon ?? null,
        area.sortOrder
      );
      this.touchLists();
    });
    return area;
  }

  updateArea(id: string, input: UpdateAreaInput): Area {
    const existing = this.db.get<Area>(
      'SELECT id, name, floor, icon, sort_order AS sortOrder FROM areas WHERE id = ?',
      id
    );
    if (!existing) throw new VaultError('NOT_FOUND', 'Area not found');
    const body = UpdateAreaSchema.parse(input);
    const name = body.name ?? existing.name;
    if (this.db.get('SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1', name, id)) {
      throw new VaultError('DUPLICATE_AREA', 'An area with this name already exists.');
    }
    const updated: Area = {
      id,
      name,
      floor: body.floor !== undefined ? body.floor : existing.floor,
      icon: body.icon !== undefined ? body.icon : existing.icon,
      sortOrder: body.sortOrder ?? existing.sortOrder,
    };
    this.db.transaction(() => {
      this.db.run(
        'UPDATE areas SET name = ?, floor = ?, icon = ?, sort_order = ? WHERE id = ?',
        updated.name,
        updated.floor ?? null,
        updated.icon ?? null,
        updated.sortOrder,
        id
      );
      this.touchLists();
    });
    return updated;
  }

  /** Deletes an area. Its devices keep everything else and show no area. */
  deleteArea(id: string): void {
    this.db.transaction(() => {
      // ON DELETE SET NULL changes these devices without touching updated_at, which would
      // hide the change from delta sync. Bump them in the same transaction.
      this.db.run('UPDATE devices SET updated_at = ? WHERE area_id = ?', this.now(), id);
      this.db.run('DELETE FROM areas WHERE id = ?', id);
      this.touchLists();
    });
  }

  listCategories(): Category[] {
    return this.db.all<Category>('SELECT id, name, icon, color FROM categories ORDER BY name ASC');
  }

  createCategory(input: CreateCategoryInput, opts: { id?: string } = {}): Category {
    const body = CreateCategorySchema.parse(input);
    if (this.db.get('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1', body.name)) {
      throw new VaultError('DUPLICATE_CATEGORY', 'A category with this name already exists.');
    }
    const category: Category = {
      id: opts.id ?? this.newId(),
      name: body.name,
      icon: body.icon ?? null,
      color: body.color ?? null,
    };
    this.db.transaction(() => {
      this.db.run(
        'INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)',
        category.id,
        category.name,
        category.icon ?? null,
        category.color ?? null
      );
      this.touchLists();
    });
    return category;
  }

  updateCategory(id: string, input: UpdateCategoryInput): Category {
    const existing = this.db.get<Category>('SELECT id, name, icon, color FROM categories WHERE id = ?', id);
    if (!existing) throw new VaultError('NOT_FOUND', 'Category not found');
    const body = UpdateCategorySchema.parse(input);
    const name = body.name ?? existing.name;
    if (this.db.get('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1', name, id)) {
      throw new VaultError('DUPLICATE_CATEGORY', 'A category with this name already exists.');
    }
    const updated: Category = {
      id,
      name,
      icon: body.icon !== undefined ? body.icon : existing.icon,
      color: body.color !== undefined ? body.color : existing.color,
    };
    this.db.transaction(() => {
      this.db.run(
        'UPDATE categories SET name = ?, icon = ?, color = ? WHERE id = ?',
        updated.name,
        updated.icon ?? null,
        updated.color ?? null,
        id
      );
      this.touchLists();
    });
    return updated;
  }

  deleteCategory(id: string): void {
    this.db.transaction(() => {
      this.db.run('UPDATE devices SET updated_at = ? WHERE category_id = ?', this.now(), id);
      this.db.run('DELETE FROM categories WHERE id = ?', id);
      this.touchLists();
    });
  }

  listTags(): Tag[] {
    return this.db.all<Tag>('SELECT id, name FROM tags ORDER BY name ASC');
  }

  /** The tag with this name (ignoring case), created if there is none. */
  createTag(input: { name: string }, opts: { id?: string } = {}): Tag {
    const { name } = CreateTagSchema.parse(input);
    const existing = this.db.get<Tag>('SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?)', name);
    if (existing) return existing;
    const tag = { id: opts.id ?? this.newId(), name };
    this.db.transaction(() => {
      this.db.run('INSERT INTO tags (id, name) VALUES (?, ?)', tag.id, tag.name);
      this.touchLists();
    });
    return tag;
  }

  /**
   * Renames a tag. When another tag already has the new name (ignoring case), the two are
   * merged: devices with this tag get that one instead, and this tag is removed.
   */
  renameTag(id: string, input: { name: string }): Tag & { merged: boolean } {
    const { name } = CreateTagSchema.parse(input);
    if (!this.db.get('SELECT id FROM tags WHERE id = ?', id)) throw new VaultError('NOT_FOUND', 'Tag not found');
    const target = this.db.get<Tag>(
      'SELECT id, name FROM tags WHERE LOWER(name) = LOWER(?) AND id != ? LIMIT 1',
      name,
      id
    );
    this.db.transaction(() => {
      // The devices' tag list changes either way, so delta sync must hand them out again.
      this.db.run(
        'UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)',
        this.now(),
        id
      );
      if (target) {
        this.db.run(
          'INSERT OR IGNORE INTO device_tags (device_id, tag_id) SELECT device_id, ? FROM device_tags WHERE tag_id = ?',
          target.id,
          id
        );
        this.db.run('DELETE FROM device_tags WHERE tag_id = ?', id);
        this.db.run('DELETE FROM tags WHERE id = ?', id);
      } else {
        this.db.run('UPDATE tags SET name = ? WHERE id = ?', name, id);
      }
      this.touchLists();
    });
    return target ? { ...target, merged: true } : { id, name, merged: false };
  }

  deleteTag(id: string): void {
    this.db.transaction(() => {
      this.db.run(
        'UPDATE devices SET updated_at = ? WHERE id IN (SELECT device_id FROM device_tags WHERE tag_id = ?)',
        this.now(),
        id
      );
      this.db.run('DELETE FROM tags WHERE id = ?', id);
      this.touchLists();
    });
  }

  /**
   * Areas, categories and tags have no updated_at of their own, so their edits are recorded
   * here and folded into stats().lastModified, which sync clients poll.
   */
  protected touchLists(): void {
    this.db.run(
      `INSERT INTO settings (key, value) VALUES ('vault_modified_at', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      this.now()
    );
  }

  protected tagIdFor(name: string): string {
    const row = this.db.get<{ id: string }>('SELECT id FROM tags WHERE LOWER(name) = LOWER(?)', name);
    if (row) return row.id;
    const id = this.newId();
    this.db.run('INSERT INTO tags (id, name) VALUES (?, ?)', id, name);
    return id;
  }

  /** Replaces a device's tags with these names, creating tags that don't exist yet. */
  protected setDeviceTags(deviceId: string, tagNames: string[]): void {
    const clean = [...new Set(tagNames.map((t) => t.trim()).filter(Boolean))];
    this.db.run('DELETE FROM device_tags WHERE device_id = ?', deviceId);
    for (const name of clean) {
      this.db.run('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)', deviceId, this.tagIdFor(name));
    }
  }

  /**
   * Resolves area and category references before a write. Without this a stale id (an area
   * deleted elsewhere, or a client working from an old list) would trip the foreign key.
   */
  protected assertReferences(areaId: string | null | undefined, categoryId: string | null | undefined): void {
    if (areaId && !this.db.get('SELECT 1 FROM areas WHERE id = ?', areaId)) {
      throw invalidReferenceError('areaId', areaId);
    }
    if (categoryId && !this.db.get('SELECT 1 FROM categories WHERE id = ?', categoryId)) {
      throw invalidReferenceError('categoryId', categoryId);
    }
  }
}
