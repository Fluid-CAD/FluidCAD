import { through } from './probe.js';

// The call sits below 40 frames of a helper module: past the 10 V8 keeps by
// default, within the 50 the engine asks for.
through(40, '40 frames up');
