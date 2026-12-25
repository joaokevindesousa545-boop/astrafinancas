// The application's largest legitimate server-function argument is a list of
// 500 UUIDs (well under this limit). Check before the framework deserializes
// and sends user-controlled arrays/objects into the validators.
export const SERVER_FUNCTION_INPUT_MAX_BYTES = 256 * 1024;
export const FINANCE_USERS_LIMIT = 500;

export function assertFinanceUserIdsBound(input: unknown): void {
  const value = input && typeof input === 'object'
    ? Object.getOwnPropertyDescriptor(input, 'userIds')?.value
    : undefined;
  if (!Array.isArray(value) || value.length > FINANCE_USERS_LIMIT) {
    throw new Error('Informe uma lista de até 500 contas.');
  }
}

function tooLarge() {
  return new Response('Solicitação muito grande.', {
    status: 413,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** Return a rejection before parsing; leave accepted requests' original
 * bodies untouched. Router endpoints, including Stripe's signed raw webhook,
 * are intentionally excluded.
 */
export async function rejectOversizeServerFunctionInput(
  request: Request,
  handlerType: 'serverFn' | 'router',
  maxBytes = SERVER_FUNCTION_INPUT_MAX_BYTES,
): Promise<Response | undefined> {
  if (handlerType !== 'serverFn') return;
  const length = request.headers.get('content-length');
  if (length !== null && /^\d+$/.test(length) && Number(length) > maxBytes) return tooLarge();
  // The framework can also serialize server-function arguments into a GET URL.
  if (request.method === 'GET' && new URL(request.url).search.length > maxBytes) return tooLarge();
  if (!request.body) return;
  // Counting a cloned body does not consume the handler's original stream,
  // which is only parsed after the size check succeeds. Do not rely solely
  // on a Content-Length supplied by a caller.
  const reader = request.clone().body?.getReader();
  if (!reader) return;
  let finished = false;
  try {
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { finished = true; return; }
      bytes += value.byteLength;
      if (bytes > maxBytes) return tooLarge();
    }
  } catch {
    return new Response('Solicitação inválida.', { status: 400 });
  } finally {
    // The original tee branch is not consumed on rejected input. Do not wait
    // for both branches to close (ReadableStream.cancel can wait for its peer).
    if (!finished) {
      void reader.cancel().catch(() => {});
      void request.body?.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}
