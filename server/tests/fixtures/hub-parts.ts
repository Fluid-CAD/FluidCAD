import { HubAppLogin } from '../../src/hub/hub-app-login.ts';
import type { HubPublisherFactory } from '../../src/hub/hub-app-publish.ts';
import { HubConfig } from '../../src/hub/hub-config.ts';
import { HubCredentials } from '../../src/hub/hub-credentials.ts';
import { HubFileCache } from '../../src/hub/hub-file-cache.ts';
import { HubPublisher } from '../../src/hub/hub-publisher.ts';
import { HubTransport } from '../../src/hub/hub-transport.ts';

/**
 * What the engine's entry gives the hub and publish routes, over the hub and
 * the token `env` names and a transport that doesn't wait between retries.
 * The credentials and the cache are under `FLUIDCAD_HOME`, which a test
 * points at a temp folder.
 */
export class HubParts {
  static transport(version: string): HubTransport {
    return new HubTransport({ version, client: 'app', retryDelayMs: 1 });
  }

  /** `loginTimeoutMs`: how long a sign-in waits for the browser. */
  static forRoutes(engineVersion: string, env: NodeJS.ProcessEnv, options: { loginTimeoutMs?: number } = {}) {
    const transport = HubParts.transport(engineVersion);
    return {
      engineVersion,
      env,
      transport,
      credentials: HubCredentials.store(env),
      cache: new HubFileCache(),
      login: new HubAppLogin({
        config: () => HubConfig.resolve({ env }),
        version: engineVersion,
        transport,
        timeoutMs: options.loginTimeoutMs,
      }),
    };
  }

  static publisher(version: string, env: NodeJS.ProcessEnv): HubPublisherFactory {
    return (config, pack) => new HubPublisher({
      config,
      credential: HubCredentials.read(config.origin, env),
      version,
      transport: HubParts.transport(version),
      pack,
    });
  }
}
