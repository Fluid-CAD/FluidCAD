import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineTurns } from '../src/fluidcad-server/engine-turns.ts';

describe('EngineTurns.settle', () => {
  let server: net.Server;
  let client: net.Socket;
  let read = 0;

  beforeEach(async () => {
    read = 0;
    server = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        read += chunk.length;
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    client = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
    await new Promise<void>((resolve) => client.once('connect', resolve));
    client.setNoDelay(true);
    // The server has the connection once it has read from it.
    client.write('.');
    while (read === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  });

  afterEach(async () => {
    client.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  it('comes after what reached the process while it was busy has been read', async () => {
    for (let i = 0; i < 200; i++) {
      const before = read;
      client.write('.');
      const until = performance.now() + 1;
      while (performance.now() < until) {
        // Busy, as a build is: what was sent waits in its socket.
      }
      await EngineTurns.settle();
      expect(read).toBe(before + 1);
    }
  });

  it('hands nothing over while a render is asked for in the meantime', async () => {
    const turns = new EngineTurns();
    const order: string[] = [];
    const over = turns.renderAsked();
    const turn = turns.takeTurn(async () => {
      order.push('build');
    });
    await EngineTurns.settle();
    order.push('render');
    over();
    await turn;
    expect(order).toEqual(['render', 'build']);
  });
});
