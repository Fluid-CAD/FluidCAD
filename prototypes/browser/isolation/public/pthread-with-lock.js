// A pthread worker that holds a Web Lock for as long as it lives. The browser
// releases the lock when the worker ends, so a page can count live pthreads
// even though a waiting pthread cannot answer a message.
navigator.locks.request(`pthread-${Math.random()}`, () => new Promise(() => {}));
// Only a worker that is back in its event loop answers this.
new BroadcastChannel('pthread-ping').onmessage = ({ data }) => data === 'ping' && new BroadcastChannel('pthread-ping').postMessage('idle');
import '/engine/ocjs/opencascade.fluidcad.multi-threaded.js';
