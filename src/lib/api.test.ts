import { notFound } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  allowedHostnames,
  enumParam,
  idParam,
  intParam,
  jsonError,
  jsonOk,
  parseId,
  readJsonBody,
  requireSameOrigin,
  withErrorHandling,
} from "./api";

async function bodyOf(res: Response) {
  return res.json();
}

describe("parseId", () => {
  it("accepts positive decimal integers", () => {
    expect(parseId("1")).toBe(1);
    expect(parseId("42")).toBe(42);
    expect(parseId(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each([
    "", "0", "-1", "+1", "01", "1.0", "1.5", "1e3", "0x10", " 1", "1 ", "abc", "1abc", "NaN", "Infinity",
    "9007199254740993",
  ])("rejects %j", (raw) => {
    expect(parseId(raw)).toBeNull();
  });

  it("rejects null and undefined", () => {
    expect(parseId(null)).toBeNull();
    expect(parseId(undefined)).toBeNull();
  });
});

describe("idParam", () => {
  it("returns the id", () => {
    expect(idParam("7")).toEqual({ ok: true, value: 7 });
  });

  it("returns a 400 naming the parameter", async () => {
    const r = idParam("x", "event id");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(400);
    expect(await bodyOf(r.response)).toEqual({ error: "Invalid event id" });
  });
});

describe("jsonOk / jsonError", () => {
  it("jsonOk returns JSON with no-store", async () => {
    const res = jsonOk({ a: 1 });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    expect(await bodyOf(res)).toEqual({ a: 1 });
  });

  it("jsonOk keeps a custom status and headers", () => {
    const res = jsonOk([], { status: 201, headers: { "X-Test": "1" } });
    expect(res.status).toBe(201);
    expect(res.headers.get("x-test")).toBe("1");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("jsonError returns { error } with the status and no-store", async () => {
    const res = jsonError(404, "Event not found");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await bodyOf(res)).toEqual({ error: "Event not found" });
  });
});

describe("intParam", () => {
  const sp = (q: string) => new URLSearchParams(q);

  it("uses the default when missing or empty", () => {
    expect(intParam(sp(""), "limit", { defaultValue: 20 })).toEqual({ ok: true, value: 20 });
    expect(intParam(sp("limit="), "limit", { defaultValue: 20 })).toEqual({ ok: true, value: 20 });
    expect(intParam(sp(""), "limit")).toEqual({ ok: true, value: undefined });
  });

  it("parses integers, including negatives", () => {
    expect(intParam(sp("limit=5"), "limit")).toEqual({ ok: true, value: 5 });
    expect(intParam(sp("offset=-3"), "offset")).toEqual({ ok: true, value: -3 });
  });

  it("reads from a Request or URL too", () => {
    expect(intParam(new Request("http://x/api?limit=9"), "limit")).toEqual({ ok: true, value: 9 });
    expect(intParam(new URL("http://x/api?limit=8"), "limit")).toEqual({ ok: true, value: 8 });
  });

  it.each(["abc", "1.5", "1e2", "99999999999999999999"])("rejects %j with 400", async (v) => {
    const r = intParam(sp(`limit=${v}`), "limit", { defaultValue: 1 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.response.status).toBe(400);
    expect((await bodyOf(r.response)).error).toMatch(/^Invalid limit/);
  });

  it("enforces min and max", async () => {
    expect(intParam(sp("limit=0"), "limit", { min: 1, max: 100 }).ok).toBe(false);
    expect(intParam(sp("limit=101"), "limit", { min: 1, max: 100 }).ok).toBe(false);
    expect(intParam(sp("limit=100"), "limit", { min: 1, max: 100 })).toEqual({ ok: true, value: 100 });
    const r = intParam(sp("limit=0"), "limit", { min: 1, max: 100 });
    if (r.ok) throw new Error("expected failure");
    expect((await bodyOf(r.response)).error).toBe("Invalid limit (integer 1 to 100)");
  });
});

describe("enumParam", () => {
  const allowed = ["asc", "desc"] as const;

  it("accepts allowed values and defaults", () => {
    expect(enumParam(new URLSearchParams("order=desc"), "order", allowed)).toEqual({ ok: true, value: "desc" });
    expect(enumParam(new URLSearchParams(""), "order", allowed, { defaultValue: "asc" })).toEqual({
      ok: true,
      value: "asc",
    });
    expect(enumParam(new URLSearchParams(""), "order", allowed)).toEqual({ ok: true, value: undefined });
  });

  it("rejects other values with 400 listing the options", async () => {
    const r = enumParam(new URLSearchParams("order=DESC"), "order", allowed);
    if (r.ok) throw new Error("expected failure");
    expect(r.response.status).toBe(400);
    expect((await bodyOf(r.response)).error).toBe("Invalid order (expected one of: asc, desc)");
  });
});

describe("readJsonBody", () => {
  const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api", { method: "POST", body, headers });

  it("parses JSON", async () => {
    expect(await readJsonBody(post('{"a":[1,2]}'))).toEqual({ ok: true, value: { a: [1, 2] } });
  });

  it("rejects malformed and empty bodies with 400", async () => {
    for (const body of ["{nope", "", null]) {
      const r = await readJsonBody(post(body));
      if (r.ok) throw new Error("expected failure");
      expect(r.response.status).toBe(400);
    }
  });

  it("rejects bodies over maxBytes with 413", async () => {
    const r = await readJsonBody(post(JSON.stringify({ s: "x".repeat(200) })), { maxBytes: 100 });
    if (r.ok) throw new Error("expected failure");
    expect(r.response.status).toBe(413);
  });

  it("enforces the limit while streaming, ignoring a small Content-Length", async () => {
    const big = new TextEncoder().encode(JSON.stringify({ s: "y".repeat(500) }));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < big.length; i += 64) controller.enqueue(big.slice(i, i + 64));
        controller.close();
      },
    });
    const req = new Request("http://localhost/api", {
      method: "POST",
      body: stream,
      headers: { "content-length": "10" },
      // Node's fetch requires duplex for streaming bodies.
      ...({ duplex: "half" } as object),
    });
    const r = await readJsonBody(req, { maxBytes: 128 });
    if (r.ok) throw new Error("expected failure");
    expect(r.response.status).toBe(413);
  });

  it("accepts a body exactly at the limit", async () => {
    const body = JSON.stringify({ s: "z".repeat(10) });
    const r = await readJsonBody(post(body), { maxBytes: new TextEncoder().encode(body).length });
    expect(r.ok).toBe(true);
  });
});

describe("requireSameOrigin", () => {
  const ORIGINAL_ALLOWED = process.env.UFC_ALLOWED_HOSTS;
  afterEach(() => {
    if (ORIGINAL_ALLOWED === undefined) delete process.env.UFC_ALLOWED_HOSTS;
    else process.env.UFC_ALLOWED_HOSTS = ORIGINAL_ALLOWED;
  });

  const req = (headers: Record<string, string>) =>
    new Request("http://localhost:3000/api/refresh", { method: "POST", headers });

  it("allows same-origin requests", () => {
    expect(requireSameOrigin(req({ origin: "http://localhost:3000" }))).toBeNull();
    expect(requireSameOrigin(req({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" }))).toBeNull();
  });

  it("allows requests without Origin (curl, scripts)", () => {
    expect(requireSameOrigin(req({}))).toBeNull();
    expect(requireSameOrigin(req({ "sec-fetch-site": "same-origin" }))).toBeNull();
  });

  it("allows the default local host names, with or without a port", () => {
    for (const host of ["localhost", "localhost:3000", "127.0.0.1:3000", "[::1]:3000", "[::1]", "LOCALHOST:3000"]) {
      expect(requireSameOrigin(req({ host }))).toBeNull();
    }
    expect(requireSameOrigin(req({ host: "[::1]:3000", origin: "http://[::1]:3000" }))).toBeNull();
  });

  it("refuses other Host names (DNS rebinding) even when Origin matches", async () => {
    const cases: Record<string, string>[] = [
      { host: "evil.example:3000", origin: "http://evil.example:3000" },
      { host: "evil.example:3000" },
      { host: "evil.example", "sec-fetch-site": "same-origin" },
      { host: "localhost.evil.example:3000" },
      { host: "192.168.1.20:3000", origin: "http://192.168.1.20:3000" },
      { host: "" },
    ];
    for (const headers of cases) {
      const res = requireSameOrigin(req(headers));
      expect(res?.status, JSON.stringify(headers)).toBe(403);
      expect(await res!.json()).toEqual({ error: "Cross-origin request refused" });
    }
  });

  it("allows extra host names from UFC_ALLOWED_HOSTS", () => {
    process.env.UFC_ALLOWED_HOSTS = " ufc.lan , 192.168.1.20:3000,,[fe80::1]";
    expect(allowedHostnames()).toEqual(
      new Set(["localhost", "127.0.0.1", "::1", "ufc.lan", "192.168.1.20", "fe80::1"])
    );
    expect(requireSameOrigin(req({ host: "ufc.lan:3000", origin: "http://ufc.lan:3000" }))).toBeNull();
    expect(requireSameOrigin(req({ host: "192.168.1.20:3000" }))).toBeNull();
    expect(requireSameOrigin(req({ host: "[fe80::1]:3000" }))).toBeNull();
    expect(requireSameOrigin(req({ host: "evil.example" }))?.status).toBe(403);
    // Allowed Host, but the Origin is another site.
    expect(requireSameOrigin(req({ host: "ufc.lan:3000", origin: "http://evil.example" }))?.status).toBe(403);
  });

  it("refuses cross-origin requests with 403", async () => {
    const cases: Record<string, string>[] = [
      { origin: "http://evil.example" },
      { origin: "http://localhost:3001" },
      { origin: "null" },
      { "sec-fetch-site": "cross-site" },
    ];
    for (const headers of cases) {
      const res = requireSameOrigin(req(headers));
      expect(res?.status).toBe(403);
      expect(await res!.json()).toEqual({ error: "Cross-origin request refused" });
    }
  });
});

describe("withErrorHandling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes the handler's arguments and response through", async () => {
    const handler = withErrorHandling("GET /test", async (request: Request, ctx: { params: Promise<{ id: string }> }) =>
      jsonOk({ url: request.url, id: (await ctx.params).id })
    );
    const res = await handler(new Request("http://localhost:3000/x"), { params: Promise.resolve({ id: "7" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "http://localhost:3000/x", id: "7" });
  });

  it("keeps a handler's own error responses", async () => {
    const res = await withErrorHandling("GET /test", () => jsonError(404, "Event not found"))();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Event not found" });
  });

  it.each([
    ["an async throw", async () => {
      throw new Error("SQLITE_ERROR: no such table: secret_table");
    }],
    ["a sync throw", () => {
      throw new TypeError("Cannot read properties of undefined");
    }],
    ["a thrown non-Error", () => {
      throw "boom";
    }],
  ])("turns %s into a 500 { error } without details", async (_name, fn) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await withErrorHandling("GET /api/test", fn)();
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "Internal error" });
    expect(text).not.toMatch(/SQLITE|secret_table|TypeError|boom|at /);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("GET /api/test");
  });

  it("rethrows Next.js control-flow errors such as notFound()", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = withErrorHandling("GET /test", () => {
      notFound();
    });
    await expect(handler()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_/) });
    expect(log).not.toHaveBeenCalled();
  });
});
