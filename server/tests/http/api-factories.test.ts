import http from 'http';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { createHealthRouter } from '../../src/api.ts';

describe('the route factories of fluidcad/server/api', () => {
  it('make routers a host mounts on its own Express app', async () => {
    const app = express();
    app.use('/api', createHealthRouter({ version: '9.9.9', projectPath: '/ws', startedAt: '2026-01-01T00:00:00.000Z' }));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/health`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ version: '9.9.9', pid: process.pid });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
