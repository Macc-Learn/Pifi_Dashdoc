// Quick Invoice for PiFi: the process PiFi starts on the Pi.
import path from 'node:path';
import { createApp } from '@pifi/sdk';

const app = createApp();
process.env.DATA_DIR = path.resolve(app.dataDir); // read by storage.js when it loads

const { default: storage } = await import('./storage.js');
const { default: api } = await import('./api.js');
const { default: transport } = await import('./transport.js');

storage.init();

const request = transport.createTransport(async (method, url, body) => {
    const answer = await api.handle(method, url, body);
    if (method !== 'GET' && answer.status === 200) app.emit('changed'); // other phones refresh their lists
    return answer;
});

app.onRequest(req => request(req?.op, req?.payload));
app.onShutdown(() => storage.locked(() => undefined)); // let a save in progress finish

await app.start();
console.log(`invoices: ready, saving to ${storage.ROOT}`);
