/// <reference lib="webworker" />
import { createEngineHost } from './host';
import type { Request } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const run = createEngineHost((reply, transfer) => scope.postMessage(reply, transfer));
scope.onmessage = (event: MessageEvent<Request>) => void run(event.data);
