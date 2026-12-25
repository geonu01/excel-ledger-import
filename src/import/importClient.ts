import ImportWorker from './importWorker.ts?worker&inline'
import {
  IMPORT_LIMITS,
  makeImportError,
  type ImportParseResult,
  type ImportWorkerRequest,
  type ImportWorkerResponse,
  type ParseImportOptions,
} from './types.ts'

export interface WorkerLike {
  onmessage: ((event: MessageEvent<ImportWorkerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage: (message: ImportWorkerRequest, transfer: Transferable[]) => void
  terminate: () => void
}

export interface RunImportWorkerOptions extends ParseImportOptions {
  /** 테스트 주입 또는 커스텀 Worker 생성기 */
  createWorker?: (() => WorkerLike) | undefined
  /** 취소 신호 (취소 시 즉시 Worker.terminate() 호출) */
  signal?: AbortSignal | undefined
}

/**
 * 워커 코드를 화면 코드 안에 넣어 blob 주소로 띄운다. 따로 내려받은 워커 파일에는 화면의
 * 보안 정책(CSP)이 적용되지 않지만, blob 워커는 그 정책을 물려받아 외부 연결이 같이 막힌다.
 */
export function createBrowserImportWorker(): WorkerLike {
  return new ImportWorker()
}

let nextRequestSeq = 1

/**
 * Web Worker에서 파일 파싱을 실행하고 10초 제한 시간 초과 시 Worker.terminate()로 즉시 강제 종료한다.
 * 완료·오류·타임아웃·취소 시 항상 Worker를 정리해 원본 바이트가 메모리에 남지 않게 한다.
 */
export async function runImportWorkerJob(
  input: Uint8Array | ArrayBuffer,
  options?: RunImportWorkerOptions,
): Promise<ImportParseResult> {
  const sourceBytes = input instanceof Uint8Array ? input : new Uint8Array(input)

  if (sourceBytes.byteLength === 0) {
    return {
      ok: false,
      error: makeImportError('file_empty', '빈 파일은 가져올 수 없어요.'),
    }
  }

  if (sourceBytes.byteLength > IMPORT_LIMITS.MAX_FILE_BYTES) {
    return {
      ok: false,
      error: makeImportError('file_too_large', '파일이 5MB보다 커서 읽을 수 없어요.'),
    }
  }

  const timeoutMs = Math.min(
    Math.max(1, options?.timeoutMs ?? IMPORT_LIMITS.PARSE_TIMEOUT_MS),
    IMPORT_LIMITS.PARSE_TIMEOUT_MS,
  )

  const workerFactory = options?.createWorker ?? createBrowserImportWorker
  let worker: WorkerLike
  try {
    worker = workerFactory()
  } catch {
    return {
      ok: false,
      error: makeImportError('worker_error', '파일 분석 워커를 시작할 수 없어요.'),
    }
  }

  const requestId = `imp-req-${nextRequestSeq++}`
  const signal = options?.signal
  const workerOptions: ParseImportOptions = {
    ...(options?.fileName !== undefined ? { fileName: options.fileName } : {}),
    ...(options?.fileKind !== undefined ? { fileKind: options.fileKind } : {}),
    ...(options?.sheetName !== undefined ? { sheetName: options.sheetName } : {}),
    ...(options?.encoding !== undefined ? { encoding: options.encoding } : {}),
    ...(options?.fallbackToEucKr !== undefined
      ? { fallbackToEucKr: options.fallbackToEucKr }
      : {}),
    ...(options?.delimiter !== undefined ? { delimiter: options.delimiter } : {}),
    timeoutMs,
  }

  // 원본 버퍼 분리 복사본을 전달해 Worker 종료 후 참조가 남지 않게 함
  const workerBytes = new Uint8Array(sourceBytes.byteLength)
  workerBytes.set(sourceBytes)

  return new Promise<ImportParseResult>((resolve) => {
    let settled = false

    const cleanup = (terminateWorker: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      worker.onmessage = null
      worker.onerror = null
      if (terminateWorker) {
        worker.terminate()
      }
    }

    const onAbort = (): void => {
      cleanup(true)
      resolve({
        ok: false,
        error: makeImportError('parse_timeout', '파일 분석이 취소되었어요.'),
        terminated: true,
      })
    }

    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      cleanup(true)
      resolve({
        ok: false,
        error: makeImportError(
          'parse_timeout',
          '파일 분석 시간이 10초 제한을 초과해 중단되었어요.',
        ),
        terminated: true,
      })
    }, timeoutMs)

    worker.onmessage = (event: MessageEvent<ImportWorkerResponse>) => {
      const payload = event.data
      if (!payload || payload.requestId !== requestId) return
      cleanup(true)
      resolve(payload.result)
    }

    worker.onerror = () => {
      cleanup(true)
      resolve({
        ok: false,
        error: makeImportError('worker_error', '파일 분석 워커에서 오류가 발생했어요.'),
        terminated: true,
      })
    }

    try {
      worker.postMessage({ requestId, bytes: workerBytes, options: workerOptions }, [
        workerBytes.buffer,
      ])
    } catch {
      cleanup(true)
      resolve({
        ok: false,
        error: makeImportError('worker_error', '파일 데이터를 워커로 전달할 수 없어요.'),
        terminated: true,
      })
    }
  })
}
