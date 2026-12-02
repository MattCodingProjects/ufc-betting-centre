import { NextResponse } from "next/server";

/**
 * Shared helpers for route handlers: id and query validation, JSON
 * responses with `Cache-Control: no-store`, bounded JSON body reading and
 * a same-origin guard for mutating endpoints.
 *
 * Helpers that can fail return a `Checked<T>`: on failure it carries a ready
 * error response so a handler can do
 *
 *   const limit = intParam(request, "limit", { defaultValue: 20, min: 1 });
 *   if (!limit.ok) return limit.response;
 */

export type Checked<T> =
  | { ok: true; value: T }
  | { ok: false; response: NextResponse };

const NO_STORE = "no-store";

function withNoStore(init?: ResponseInit): ResponseInit {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", NO_STORE);
  return { ...init, headers };
}

/** 200 (or `init.status`) JSON response that is never cached. */
export function jsonOk<T>(data: T, init?: ResponseInit): NextResponse<T> {
  return NextResponse.json(data, withNoStore(init));
}

/** Error JSON response of the shape `{ error: message }`, never cached. */
export function jsonError(
  status: number,
  message: string,
  init?: ResponseInit
): NextResponse<{ error: string }> {
  return NextResponse.json({ error: message }, withNoStore({ ...init, status }));
}

const ID_RE = /^[1-9]\d*$/;

/**
 * Parses a database id from a route segment or query value. Accepts only
 * positive decimal integers without sign, leading zeros, whitespace or
 * fraction, within the safe integer range. Returns null otherwise.
 */
export function parseId(raw: string | null | undefined): number | null {
  if (typeof raw !== "string" || !ID_RE.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** Like parseId, but yields a 400 response naming the parameter on failure. */
export function idParam(raw: string | null | undefined, name = "id"): Checked<number> {
  const id = parseId(raw);
  if (id === null) return { ok: false, response: jsonError(400, `Invalid ${name}`) };
  return { ok: true, value: id };
}

type ParamSource = URLSearchParams | Request | URL;

function searchParamsOf(source: ParamSource): URLSearchParams {
  if (source instanceof URLSearchParams) return source;
  if (source instanceof URL) return source.searchParams;
  return new URL(source.url).searchParams;
}

const INT_RE = /^-?\d+$/;

export interface IntParamOptions {
  min?: number;
  max?: number;
}

/**
 * Reads an integer query parameter. A missing or empty parameter yields
 * `defaultValue` (or undefined when none is given). A present value that is
 * not an integer or is outside [min, max] yields a 400 response.
 */
export function intParam(
  source: ParamSource,
  name: string,
  options: IntParamOptions & { defaultValue: number }
): Checked<number>;
export function intParam(
  source: ParamSource,
  name: string,
  options?: IntParamOptions & { defaultValue?: undefined }
): Checked<number | undefined>;
export function intParam(
  source: ParamSource,
  name: string,
  options: IntParamOptions & { defaultValue?: number } = {}
): Checked<number | undefined> {
  const raw = searchParamsOf(source).get(name);
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: options.defaultValue };
  }
  const trimmed = raw.trim();
  const n = Number(trimmed);
  const bad =
    !INT_RE.test(trimmed) ||
    !Number.isSafeInteger(n) ||
    (options.min !== undefined && n < options.min) ||
    (options.max !== undefined && n > options.max);
  if (bad) {
    let range = "";
    if (options.min !== undefined && options.max !== undefined) {
      range = ` (integer ${options.min} to ${options.max})`;
    } else if (options.min !== undefined) {
      range = ` (integer >= ${options.min})`;
    } else if (options.max !== undefined) {
      range = ` (integer <= ${options.max})`;
    }
    return { ok: false, response: jsonError(400, `Invalid ${name}${range}`) };
  }
  return { ok: true, value: n };
}

/**
 * Reads a query parameter restricted to a fixed set of values. Missing or
 * empty yields `defaultValue` (or undefined); anything else outside
 * `allowed` yields a 400 response listing the allowed values.
 */
export function enumParam<T extends string>(
  source: ParamSource,
  name: string,
  allowed: readonly T[],
  options: { defaultValue: T }
): Checked<T>;
export function enumParam<T extends string>(
  source: ParamSource,
  name: string,
  allowed: readonly T[],
  options?: { defaultValue?: undefined }
): Checked<T | undefined>;
export function enumParam<T extends string>(
  source: ParamSource,
  name: string,
  allowed: readonly T[],
  options: { defaultValue?: T } = {}
): Checked<T | undefined> {
  const raw = searchParamsOf(source).get(name);
  if (raw === null || raw === "") return { ok: true, value: options.defaultValue };
  if ((allowed as readonly string[]).includes(raw)) return { ok: true, value: raw as T };
  return {
    ok: false,
    response: jsonError(400, `Invalid ${name} (expected one of: ${allowed.join(", ")})`),
  };
}

export const DEFAULT_MAX_BODY_BYTES = 64 * 1024;

/**
 * Reads and parses a JSON request body, refusing bodies larger than
 * `maxBytes` (413) and malformed JSON (400). The size is enforced while
 * streaming, so a lying or missing Content-Length cannot bypass it.
 * The parsed value is `unknown`; validate its shape in the handler.
 */
export async function readJsonBody(
  request: Request,
  { maxBytes = DEFAULT_MAX_BODY_BYTES }: { maxBytes?: number } = {}
): Promise<Checked<unknown>> {
  const tooLarge = (): Checked<unknown> => ({
    ok: false,
    response: jsonError(413, `Request body too large (max ${maxBytes} bytes)`),
  });

  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) return tooLarge();

  const chunks: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return tooLarge();
      }
      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (text.trim() === "") {
    return { ok: false, response: jsonError(400, "Request body must be JSON") };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: jsonError(400, "Malformed JSON body") };
  }
}

/**
 * Guards mutating endpoints against cross-site requests. Returns a 403
 * response when the request comes from another origin, or null when it may
 * proceed. Requests without an Origin header and without
 * `Sec-Fetch-Site: cross-site` (curl, scripts) are allowed.
 */
export function requireSameOrigin(request: Request): NextResponse | null {
  const forbidden = () => jsonError(403, "Cross-origin request refused");

  const origin = request.headers.get("origin");
  if (origin !== null) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return forbidden();
    }
    const allowedHosts = new Set<string>();
    allowedHosts.add(new URL(request.url).host);
    const host = request.headers.get("host");
    if (host) allowedHosts.add(host);
    const forwarded = request.headers.get("x-forwarded-host");
    if (forwarded) allowedHosts.add(forwarded.split(",")[0].trim());
    return allowedHosts.has(originHost) ? null : forbidden();
  }

  if (request.headers.get("sec-fetch-site") === "cross-site") return forbidden();
  return null;
}
