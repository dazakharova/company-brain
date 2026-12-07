let nextRequestId = 0;

export async function callBridge(bridge, operation, value, signal) {
  signal?.throwIfAborted();
  const requestId = ++nextRequestId;
  const cancel = () => bridge.cancel(requestId);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await bridge[operation](value, requestId);
    signal?.throwIfAborted();
    return result;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
