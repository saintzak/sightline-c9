import { NextResponse } from "next/server";
import type { ZodType } from "zod";

/** Body limit for the analysis routes: far above a full filter plus the maximum number of pins. */
export const MAX_ANALYSIS_BODY_BYTES = 64_000;

export function jsonError(status: number, error: string, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ error, ...extra }, { status });
}

type BodyResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

/** How much of an oversized body is read and thrown away before giving up on the connection. */
const MAX_DISCARDED_BYTES = 10_000_000;

/**
 * Keeps at most `maxBytes`, counting what actually arrives: `Content-Length` can be absent or wrong.
 * The rest of an oversized body is discarded rather than cancelled, because cancelling resets the
 * connection and can lose both this answer and the client's next request.
 */
async function readTextWithin(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size <= maxBytes) {
      chunks.push(value);
      continue;
    }
    chunks.length = 0;
    if (size > maxBytes + MAX_DISCARDED_BYTES) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  if (size > maxBytes) return null;
  // TextDecoder drops a leading byte order mark, which some editors add and JSON.parse rejects.
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Size check, JSON parsing and schema validation for a POST body, with one error shape. */
export async function readJsonBody<T>(
  request: Request,
  schema: ZodType<T>,
  options: { maxBytes: number; invalidMessage: string }
): Promise<BodyResult<T>> {
  const text = await readTextWithin(request, options.maxBytes);
  if (text === null) {
    return { ok: false, response: jsonError(413, `Request body exceeds ${options.maxBytes} bytes.`) };
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, response: jsonError(400, "Invalid JSON request body.") };
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, response: jsonError(400, options.invalidMessage, { issues: parsed.error.issues.slice(0, 20) }) };
  }
  return { ok: true, data: parsed.data };
}

/** Unexpected failures answer with the documented `{ error }` body; the cause stays in the server log. */
export function withApiErrors<Args extends unknown[]>(
  route: string,
  handler: (...args: Args) => Promise<NextResponse>
): (...args: Args) => Promise<NextResponse> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (err) {
      console.error(`[sightline] ${route} failed`, err);
      return jsonError(500, "Internal error.");
    }
  };
}
