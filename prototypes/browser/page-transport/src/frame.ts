// A second page of the engine, in a frame the check takes off the page
// without a word: what a closed tab leaves behind.
import { PortEngineTransport } from '../../../../ui/src/engine-transport/port-engine-transport.ts';

window.addEventListener('message', ({ data, ports }) => {
  if (data === 'port') {
    new PortEngineTransport(ports[0]).openStream().addEventListener('open', () => parent.postMessage('open', '*'));
  }
});
parent.postMessage('ready', '*');
