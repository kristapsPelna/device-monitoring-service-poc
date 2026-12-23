import { serveStatic } from '@hono/node-server/serve-static';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { prettyJSON } from 'hono/pretty-json';
import {
  badRequest,
  conflict,
  deviceSchema,
  deviceUpdateSchema,
  deviceWithStatusSchema,
  jsonResponse,
  newDeviceSchema,
  notFound,
} from './api-schemas.ts';
import type { DeviceRepository } from './db/devices.ts';
import { log } from './logger.ts';

export function createApi(devices: DeviceRepository) {
  const app = new OpenAPIHono({
    defaultHook: (result, context) =>
      result.success ? undefined : context.json({ error: z.prettifyError(result.error) }, 400),
  });

  app.use(prettyJSON({ force: true }));

  app.openapi(
    createRoute({
      method: 'get',
      path: '/health',
      summary: 'Check service health',
      description: 'Checks that the service can reach its database.',
      responses: {
        200: jsonResponse('Healthy', z.object({ status: z.literal('ok') })),
      },
    }),
    async (context) => {
      await devices.ping();
      return context.json({ status: 'ok' as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/devices/status',
      summary: 'Get the latest status of all devices',
      responses: {
        200: jsonResponse('Devices with their latest status', z.array(deviceWithStatusSchema)),
      },
    }),
    async (context) => context.json(await devices.list(), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/devices',
      summary: 'Add a device to monitor',
      request: {
        body: { required: true, content: { 'application/json': { schema: newDeviceSchema } } },
      },
      responses: {
        201: jsonResponse('Device added', deviceSchema),
        400: badRequest,
        409: conflict,
      },
    }),
    async (context) => context.json(await devices.create(context.req.valid('json')), 201),
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/devices/{id}',
      summary: 'Update a monitored device',
      description: 'Changing the device address resets its status.',
      request: {
        params: z.object({ id: z.uuid() }),
        body: { required: true, content: { 'application/json': { schema: deviceUpdateSchema } } },
      },
      responses: {
        200: jsonResponse('Device updated', deviceSchema),
        400: badRequest,
        404: notFound,
        409: conflict,
      },
    }),
    async (context) => {
      const device = await devices.update(context.req.valid('param').id, context.req.valid('json'));
      return device ? context.json(device, 200) : context.json({ error: 'Device not found' }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/devices/{id}',
      summary: 'Remove a monitored device',
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 204: { description: 'Device removed' }, 400: badRequest, 404: notFound },
    }),
    async (context) => {
      const deleted = await devices.delete(context.req.valid('param').id);
      return deleted ? context.body(null, 204) : context.json({ error: 'Device not found' }, 404);
    },
  );

  app.doc31('/openapi.json', {
    openapi: '3.1.2',
    info: { title: 'Device Monitoring Service', version: '0.1.0' },
  });

  app.get(
    '/docs/swagger-ui.css',
    serveStatic({ path: 'node_modules/swagger-ui-dist/swagger-ui.css' }),
  );
  app.get(
    '/docs/swagger-ui-bundle.js',
    serveStatic({ path: 'node_modules/swagger-ui-dist/swagger-ui-bundle.js' }),
  );
  app.get('/docs', serveStatic({ path: 'src/docs.html' }));

  app.get('/', (context) => context.redirect('/docs'));

  app.notFound((context) => context.json({ error: 'Not found' }, 404));

  app.onError((error, context) => {
    if (error instanceof HTTPException) {
      return context.json({ error: error.message }, error.status);
    }
    if ('code' in error && error.code === '23505') {
      return context.json({ error: 'Address already monitored' }, 409);
    }
    const { method, path } = context.req;
    log.error({ err: error, method, path }, 'Request failed');
    return context.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
