import { describe, it, expect, afterEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import net from 'net';
import { createHealthRouter, type HealthInfo } from '../../src/routes/health.ts';

/**
 * `GET /api/health` names the project `projectPath`, and `workspacePath` too,
 * the name it had through 0.1.0. A host that mounts the router
 * (`fluidcad/server/api`) and still passes `workspacePath` keeps working.
 */

let servers: http.Server[] = [];

async function health(info: HealthInfo): Promise<Record<string, unknown>> {
  const app = express();
  app.use('/api', createHealthRouter(info));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/api/health`);
  return res.json();
}

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  servers = [];
});

describe('GET /api/health', () => {
  it('names the project under projectPath, and under workspacePath for a client of 0.1.0', async () => {
    const body = await health({ version: '0.2.0', projectPath: '/cad/bracket', startedAt: '2026-12-01T00:00:00.000Z', unit: 'in', pid: 4321 });
    expect(body).toEqual({
      ok: true,
      version: '0.2.0',
      projectPath: '/cad/bracket',
      workspacePath: '/cad/bracket',
      startedAt: '2026-12-01T00:00:00.000Z',
      enginePin: null,
      unit: 'in',
      pid: 4321,
    });
  });

  it('has no pid where the engine is no process', async () => {
    const body = await health({ version: '0.2.0', projectPath: '/cad/bracket', startedAt: '2026-12-01T00:00:00.000Z' });
    expect(body.pid).toBeNull();
  });

  it('takes the project from workspacePath, from a host written against 0.1.0', async () => {
    const body = await health({ version: '0.2.0', workspacePath: '/cad/lantern', startedAt: '2026-12-01T00:00:00.000Z' });
    expect(body.projectPath).toBe('/cad/lantern');
    expect(body.workspacePath).toBe('/cad/lantern');
  });
});
