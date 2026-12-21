import { parentPort, workerData } from 'node:worker_threads';
import { prepareOpening } from './prepare.ts';

const bytes = prepareOpening(workerData);
parentPort!.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
