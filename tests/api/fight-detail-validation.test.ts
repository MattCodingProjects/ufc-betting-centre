import { afterEach, describe, expect, it, vi } from "vitest";
import { setupSeededDb } from "../helpers/db";
import { callRoute, type RouteHandler } from "../helpers/route";

/**
 * GET /api/events/[eventId]/fights/[fightId] follows the API conventions of
 * the hardened routes: no-store on every JSON answer, `{ error }` for 400 and
 * 404, and a bare 500 `{ error: "Internal error" }` for unexpected failures.
 */

setupSeededDb();

async function loadGet(): Promise<RouteHandler> {
  return (await import("@/app/api/events/[eventId]/fights/[fightId]/route")).GET;
}

async function expectError(url: string, params: { eventId: string; fightId: string }, status: number) {
  const res = await callRoute<{ error: string }>(await loadGet(), url, params);
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-type")).toMatch(/application\/json/);
  expect(Object.keys(res.body)).toEqual(["error"]);
  return res.body.error;
}

describe("GET /api/events/[eventId]/fights/[fightId]", () => {
  it("answers 200 no-store JSON with the fight detail shape", async () => {
    const res = await callRoute<Record<string, unknown>>(await loadGet(), "/api/events/1/fights/1", {
      eventId: "1",
      fightId: "1",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(Object.keys(res.body).sort()).toEqual(
      ["boutLabel", "event", "fight", "fighterA", "fighterB", "predictions", "recommendedBets", "socialPosts"].sort()
    );
    expect((res.body.fight as { id: number }).id).toBe(1);
    expect((res.body.event as { id: number }).id).toBe(1);
  });

  it.each(["abc", "0", "-1", "1.5", "01", "1e2", "", "9007199254740993"])(
    "rejects event id %j with 400",
    async (eventId) => {
      const error = await expectError(`/api/events/${encodeURIComponent(eventId)}/fights/1`, { eventId, fightId: "1" }, 400);
      expect(error).toBe("Invalid eventId");
    }
  );

  it.each(["abc", "0", "-1", "1.5", "01", "1e2", "", "9007199254740993"])(
    "rejects fight id %j with 400",
    async (fightId) => {
      const error = await expectError(`/api/events/1/fights/${encodeURIComponent(fightId)}`, { eventId: "1", fightId }, 400);
      expect(error).toBe("Invalid fightId");
    }
  );

  it("answers 404 for an unknown fight", async () => {
    const error = await expectError("/api/events/1/fights/999999", { eventId: "1", fightId: "999999" }, 404);
    expect(error).toBe("Fight not found");
  });

  it("answers 404 for a fight requested under another event", async () => {
    const error = await expectError("/api/events/999999/fights/1", { eventId: "999999", fightId: "1" }, 404);
    expect(error).toBe("Fight not found");
  });

  describe("unexpected errors", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('answers 500 { error: "Internal error" } and logs the cause', async () => {
      // Point the app at a path that cannot be opened as a database.
      const { closeDb } = await import("@/lib/db");
      closeDb();
      process.env.UFC_DB_PATH = process.env.UFC_TEST_TMPDIR!; // a directory
      const log = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await callRoute<{ error: string }>(await loadGet(), "/api/events/1/fights/1", {
        eventId: "1",
        fightId: "1",
      });
      expect(res.status).toBe(500);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.body).toEqual({ error: "Internal error" });
      expect(log).toHaveBeenCalled();
      expect(String(log.mock.calls[0][0])).toContain("GET /api/events/[eventId]/fights/[fightId]");
      expect(log.mock.calls[0][1]).toBeInstanceOf(Error);
    });
  });
});
