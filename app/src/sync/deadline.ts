const RPC_TIMEOUT_MS = 15_000

export async function withSyncDeadline<T>(parent: AbortSignal | undefined, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const timeout = AbortSignal.timeout(RPC_TIMEOUT_MS)
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout
  signal.throwIfAborted()
  let onAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, {once: true})
  })
  try {
    const request = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return call(signal)
    })
    const result = await Promise.race([aborted, request])
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
