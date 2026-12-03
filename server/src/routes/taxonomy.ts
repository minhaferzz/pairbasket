import { createRoute, z } from '@hono/zod-openapi';
import {
  AreaSchema,
  CategorySchema,
  CreateAreaSchema,
  CreateCategorySchema,
  CreateTagSchema,
  TagSchema,
  UpdateAreaSchema,
  UpdateCategorySchema,
} from '@pairbasket/shared';
import { IdParams, OkSchema, errorResponse, jsonBody, jsonResponse } from '../http/openapi.js';
import type { App, RouteContext } from './context.js';

/** One kind of named list (areas, categories): its paths, schemas and the store calls behind them. */
interface NamedList<Item extends z.ZodType, Create extends z.ZodType, Update extends z.ZodType> {
  /** The path under /api/v1: `areas`. */
  path: string;
  /** The OpenAPI tag: `Areas`. */
  tag: string;
  /** One of them, in words: `area`. */
  one: string;
  schema: Item;
  createSchema: Create;
  updateSchema: Update;
  list: () => z.infer<Item>[];
  create: (input: z.infer<Create>) => z.infer<Item>;
  update: (id: string, input: z.infer<Update>) => z.infer<Item>;
  remove: (id: string) => void;
}

/**
 * List, create, update and delete for a named list. A duplicate name is a 409 from the store.
 * The paths are built from `list.path`, so Hono can't type the parameters and body from them:
 * the id is read as a string and the body parsed with the list's own schema (already
 * validated by the route, so this can't fail). For the same reason the answers are cast: the
 * store returns the list's own type, which the generic schema can't be matched against.
 */
function registerNamedList<Item extends z.ZodType, Create extends z.ZodType, Update extends z.ZodType>(
  app: App,
  list: NamedList<Item, Create, Update>
): void {
  const base = `/api/v1/${list.path}`;
  app.openapi(
    createRoute({
      method: 'get',
      path: base,
      tags: [list.tag],
      summary: `List all ${list.path}`,
      responses: { 200: jsonResponse(list.tag, z.array(list.schema)) },
    }),
    (c) => c.json(list.list() as never, 200)
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: base,
      tags: [list.tag],
      summary: `Create ${list.one === 'area' ? 'an' : 'a'} ${list.one}`,
      request: { body: jsonBody(list.createSchema) },
      responses: {
        201: jsonResponse(`Created ${list.one}`, list.schema),
        409: errorResponse(`Duplicate ${list.one}`),
      },
    }),
    async (c) => c.json(list.create(list.createSchema.parse(await c.req.json())) as never, 201)
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: `${base}/{id}`,
      tags: [list.tag],
      summary: `Update ${list.one === 'area' ? 'an' : 'a'} ${list.one}`,
      request: { params: IdParams, body: jsonBody(list.updateSchema) },
      responses: {
        200: jsonResponse(`Updated ${list.one}`, list.schema),
        404: errorResponse('Not found'),
        409: errorResponse(`Duplicate ${list.one}`),
      },
    }),
    async (c) => c.json(list.update(c.req.param('id'), list.updateSchema.parse(await c.req.json())) as never, 200)
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: `${base}/{id}`,
      tags: [list.tag],
      summary: `Delete ${list.one === 'area' ? 'an' : 'a'} ${list.one}`,
      request: { params: IdParams },
      responses: { 200: jsonResponse('Deleted', OkSchema) },
    }),
    (c) => {
      list.remove(c.req.param('id'));
      return c.json({ ok: true as const }, 200);
    }
  );
}

/**
 * Areas, categories and tags. Areas and categories are the same shape of list; tags are made
 * as they're typed on a device, and renaming one onto another's name merges the two.
 */
export function registerTaxonomyRoutes(app: App, ctx: RouteContext): void {
  const { store } = ctx;

  registerNamedList(app, {
    path: 'areas',
    tag: 'Areas',
    one: 'area',
    schema: AreaSchema,
    createSchema: CreateAreaSchema,
    updateSchema: UpdateAreaSchema,
    list: () => store.listAreas(),
    create: (input) => store.createArea(input),
    update: (id, input) => store.updateArea(id, input),
    remove: (id) => store.deleteArea(id),
  });

  registerNamedList(app, {
    path: 'categories',
    tag: 'Categories',
    one: 'category',
    schema: CategorySchema,
    createSchema: CreateCategorySchema,
    updateSchema: UpdateCategorySchema,
    list: () => store.listCategories(),
    create: (input) => store.createCategory(input),
    update: (id, input) => store.updateCategory(id, input),
    remove: (id) => store.deleteCategory(id),
  });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/tags',
      tags: ['Tags'],
      summary: 'List all tags',
      responses: { 200: jsonResponse('Tags', z.array(TagSchema)) },
    }),
    (c) => c.json(store.listTags(), 200)
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/tags',
      tags: ['Tags'],
      summary: 'Create or return an existing tag',
      request: { body: jsonBody(CreateTagSchema) },
      responses: { 201: jsonResponse('Tag', TagSchema) },
    }),
    (c) => c.json(store.createTag(c.req.valid('json')), 201)
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/tags/{id}',
      tags: ['Tags'],
      summary: 'Rename a tag, merging it into another tag of that name',
      description:
        'Renames the tag. When another tag already has the new name (ignoring case), the two are merged: ' +
        'devices with this tag get that one instead, and this tag is removed. The response is the tag the ' +
        'devices now carry, with `merged` saying which happened.',
      request: { params: IdParams, body: jsonBody(CreateTagSchema) },
      responses: {
        200: jsonResponse('The renamed tag, or the tag it was merged into', TagSchema.extend({ merged: z.boolean() })),
        404: errorResponse('Not found'),
      },
    }),
    (c) => c.json(store.renameTag(c.req.valid('param').id, c.req.valid('json')), 200)
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/tags/{id}',
      tags: ['Tags'],
      summary: 'Delete a tag',
      request: { params: IdParams },
      responses: { 200: jsonResponse('Deleted', OkSchema) },
    }),
    (c) => {
      store.deleteTag(c.req.valid('param').id);
      return c.json({ ok: true as const }, 200);
    }
  );
}
