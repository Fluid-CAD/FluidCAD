// Loads the viewer's unmodified engine worker with `Worker` observed: how many
// pthread workers it creates and how many were given a thread to run. Static
// imports, because a message posted while a worker module awaits is dispatched
// before the engine has a handler, and lost.
import './shared-memory.js';
import './count-pthreads.js';
import '/engine/engine-worker.js';
