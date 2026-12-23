// Routers import only `Router`; server/src/index.ts also builds an app.
import { Router } from '../transport/router.ts';
export { Router };
const through = () => (_req: any, _res: any, next: () => void) => next();
export default Object.assign(() => Router(), { json: through, static: through, Router });
