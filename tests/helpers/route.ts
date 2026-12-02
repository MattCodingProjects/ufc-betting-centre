import { NextRequest } from "next/server";

type RequestInit = ConstructorParameters<typeof NextRequest>[1];

/**
 * Any App Router handler: (request, { params }) with params a Promise.
 * `Promise<never>` lets handlers with any concrete params type be passed.
 */
export type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<never> }
) => Response | Promise<Response>;

export type RouteParams = Record<string, string | string[]>;

export interface RouteResult<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
  response: Response;
}

/**
 * Calls a route handler directly, the way Next does: a NextRequest for the
 * given path (resolved against http://localhost:3000) and a context whose
 * params is a resolved Promise. The body is parsed as JSON when possible.
 */
export async function callRoute<T = unknown>(
  handler: RouteHandler,
  urlPath: string,
  params: RouteParams = {},
  init?: RequestInit
): Promise<RouteResult<T>> {
  const request = new NextRequest(new URL(urlPath, "http://localhost:3000"), init);
  const response = await handler(request, { params: Promise.resolve(params) as Promise<never> });
  const text = await response.clone().text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON; keep the raw text
  }
  return { status: response.status, headers: response.headers, body: body as T, response };
}
