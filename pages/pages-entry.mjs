import {roomFetch} from './transport.mjs';
globalThis.questFetch=roomFetch;
await import('./app.js');
