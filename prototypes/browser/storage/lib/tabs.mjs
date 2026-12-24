// Question 6: one writer per project across tabs.
import { wait } from './folder.mjs';
import { processOf } from './page-process.mjs';
import { inEachEngine } from './profiles.mjs';
import { report } from './results.mjs';
import { serveSite } from './server.mjs';

async function openTab(context, origin) {
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(() => {
    window.log = [];
    window.writer = new P.ProjectWriter('project-1', {
      onState: (state) => window.log.push({ state, at: Date.now() }),
      onRemoteWrite: (paths) => window.log.push({ wrote: paths, at: Date.now() }),
    });
  });
  await wait(150);
  return page;
}

const stateOf = (page) => page.evaluate(() => window.writer.state);

/** How long after `act` the waiting tab became the writer. */
async function takeover(waiting, act) {
  const start = Date.now();
  await act();
  for (let i = 0; i < 80; i++) {
    const entry = await waiting.evaluate(() => window.log.find(({ state }) => state === 'writer'));
    if (entry) { return `${entry.at - start} ms`; }
    await wait(50);
  }
  return `not within ${Date.now() - start} ms`;
}

export async function tabs() {
  const server = await serveSite();
  const results = await inEachEngine(async ({ context, engine, profile }) => {
    const value = {};
    let holder = await openTab(context, server.origin);
    let next = await openTab(context, server.origin);
    value.start = [await stateOf(holder), await stateOf(next)];
    await holder.evaluate(() => window.writer.announceWrite(['parts/a.js']));
    await wait(100);
    value.announced = await next.evaluate(() => window.log.filter(({ wrote }) => wrote).map(({ wrote }) => wrote));
    value.released = await takeover(next, () => holder.evaluate(() => window.writer.close()));
    await holder.close();

    [holder, next] = [next, await openTab(context, server.origin)];
    value.tabClosed = await takeover(next, () => holder.close());

    [holder, next] = [next, await openTab(context, server.origin)];
    value.navigatedAway = await takeover(next, () => holder.goto(`${server.origin}/fixtures/small/manifest`));
    await holder.close();

    [holder, next] = [next, await openTab(context, server.origin)];
    value.reloaded = await takeover(next, () => holder.reload());
    await holder.close();

    if (engine === 'chromium') {
      [holder, next] = [next, await openTab(context, server.origin)];
      const cdp = await context.newCDPSession(holder);
      value.frozenHolder = await takeover(next, () => cdp.send('Page.setWebLifecycleState', { state: 'frozen' }));
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      await next.close();
      next = holder;
    }
    if (profile) { // A connected WebKit runs in the container, where its processes cannot be told apart from here.
      [holder, next] = [next, await openTab(context, server.origin)];
      const [holderProcess, nextProcess] = [await processOf(holder, profile), await processOf(next, profile)];
      value.processes = holderProcess === nextProcess ? 'both tabs share one' : 'one per tab';
      value.crashed = await takeover(next, () => process.kill(holderProcess, 'SIGKILL')).catch((error) => String(error.message).split('\n')[0]);
      const later = await openTab(context, server.origin);
      value.tabOpenedAfterCrash = await stateOf(later);
    }
    return value;
  });
  await server.close();
  report('tabs', results);
}
