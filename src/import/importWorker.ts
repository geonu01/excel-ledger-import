import { parseImportFile } from './fileParser.ts'
import type { ImportWorkerRequest, ImportWorkerResponse } from './types.ts'

export function handleImportWorkerRequest(request: ImportWorkerRequest): ImportWorkerResponse {
  const result = parseImportFile(request.bytes, request.options)
  return {
    requestId: request.requestId,
    result,
  }
}

interface DedicatedWorkerScope {
  onmessage: ((event: MessageEvent<ImportWorkerRequest>) => void) | null
  postMessage: (message: ImportWorkerResponse) => void
}

const workerScope = globalThis as unknown as Partial<DedicatedWorkerScope>

if (
  typeof workerScope.postMessage === 'function' &&
  typeof (globalThis as { window?: unknown }).window === 'undefined'
) {
  workerScope.onmessage = (event: MessageEvent<ImportWorkerRequest>) => {
    const response = handleImportWorkerRequest(event.data)
    workerScope.postMessage?.(response)
  }
}
