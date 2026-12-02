import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeRepos, activityCells } from "../app/lib/github";
import { createStatusHandler } from "../app/lib/status-handler";

test("Repository selection follows configured order, excluding forks and invalid entries", () => {
  const repos = normalizeRepos([
    null,
    { name: "api", fork: true },
    { name: "unlisted" },
    { name: "WEB", stargazers_count: 3 },
    { name: "rnnve", description: "Profile" },
  ]);
  assert.deepEqual(
    repos.map((repo) => repo.name),
    ["rnnve", "WEB"],
  );
  assert.equal(repos[1].stars, 3);
  assert.deepEqual(normalizeRepos(null), []);
});

test("Contribution calendar uses the current UTC year with aligned week columns", () => {
  const now = new Date("2026-11-19T00:00:00Z");
  const cells = activityCells(
    [
      { date: "2026-01-01", count: 5, level: 3 },
      { date: "2025-12-31", count: 100, level: 4 },
      { date: "2026-12-31", count: 100, level: 4 },
      { date: "2026-05-01", count: -2, level: 1 },
      null,
      {},
    ],
    now,
  );
  assert.equal(cells.length % 7, 0);
  assert.equal(new Date(cells[0].key).getUTCDay(), 0);
  assert.equal(cells.filter((cell) => cell.inYear).length, 365);
  assert.equal(cells.find((cell) => cell.key === "2026-01-01")?.count, 5);
  assert.equal(cells.find((cell) => cell.key === "2026-01-01")?.level, 4);
  assert.equal(cells.find((cell) => cell.key === "2026-12-31")?.future, true);
  assert.equal(
    cells.reduce((sum, cell) => sum + cell.count, 0),
    5,
  );
});

test("Contribution colors follow daily counts even when provider levels are identical", () => {
  const cells = activityCells(
    [1, 3, 5, 8].map((count, index) => ({
      date: `2026-01-0${index + 1}`,
      count,
      level: 0,
    })),
    new Date("2026-11-19T00:00:00Z"),
  );
  assert.deepEqual(
    cells.filter((cell) => cell.count > 0).map((cell) => cell.level),
    [1, 2, 3, 4],
  );
  assert.ok(
    cells.filter((cell) => cell.count === 0).every((cell) => cell.level === 0),
  );
});

test("Contribution calendar handles leap years and New Year without carrying old data", () => {
  const leap = activityCells(null, new Date("2024-12-31T23:59:59Z"));
  assert.equal(leap.filter((cell) => cell.inYear).length, 366);
  assert.ok(leap.some((cell) => cell.key === "2024-02-29"));
  const next = activityCells(
    [{ date: "2024-12-31", count: 10, level: 4 }],
    new Date("2025-01-01T00:00:00Z"),
  );
  assert.equal(next.filter((cell) => cell.inYear).length, 365);
  assert.equal(next.find((cell) => cell.inYear)?.key, "2025-01-01");
  assert.equal(
    next.reduce((sum, cell) => sum + cell.count, 0),
    0,
  );
});

test("Status handlers cache successes and keep service fallbacks separate", async (context) => {
  const fetchMock = context.mock.method(globalThis, "fetch", async () =>
    Response.json({ username: "example" }),
  );
  context.mock.method(console, "error", () => {});
  const discord = createStatusHandler({
    name: "Discord",
    key: "discord",
    url: "https://example.com/discord",
    freshSeconds: 15,
  });
  const secondary = createStatusHandler({
    name: "Secondary",
    key: "secondary",
    url: "https://example.com/secondary",
    freshSeconds: 5,
  });

  const success = await discord();
  assert.match(success.headers.get("Cache-Control") ?? "", /s-maxage=15/);
  assert.deepEqual((await success.json()).discord, { username: "example" });
  const options = fetchMock.mock.calls[0].arguments[1] as RequestInit & {
    next: { revalidate: number };
  };
  assert.equal(options.cache, "force-cache");
  assert.equal(options.next.revalidate, 15);

  fetchMock.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  const fallbackResponse = await discord();
  assert.equal(
    fallbackResponse.headers.get("Cache-Control"),
    "no-store, max-age=0",
  );
  const fallback = await fallbackResponse.json();
  assert.deepEqual(fallback.discord, { username: "example" });
  assert.equal(fallback.error, null);

  const unavailable = await (await secondary()).json();
  assert.equal(unavailable.secondary, null);
  assert.equal(
    unavailable.error,
    "Secondary status is temporarily unavailable",
  );
  // Failed upstream requests are no longer retried on the response path.
  assert.equal(fetchMock.mock.calls.length, 3);
});

test("Concurrent status requests share one upstream request", async (context) => {
  let finish!: (response: Response) => void;
  const upstream = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetchMock = context.mock.method(globalThis, "fetch", () => upstream);
  const handler = createStatusHandler({
    name: "Discord",
    key: "discord",
    url: "https://example.com/discord",
    freshSeconds: 5,
  });
  const first = handler();
  const second = handler();
  assert.equal(fetchMock.mock.calls.length, 1);
  finish(Response.json({ status: "online" }));
  const responses = await Promise.all([first, second]);
  assert.deepEqual(await responses[0].json(), await responses[1].json());
});

test("A null upstream value does not overwrite the previous fallback", async (context) => {
  const fetchMock = context.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "online" }),
  );
  context.mock.method(console, "error", () => {});
  const handler = createStatusHandler({
    name: "Discord",
    key: "discord",
    freshSeconds: 5,
    url: "https://example.com/discord",
  });
  await handler();
  fetchMock.mock.mockImplementation(async () => Response.json(null));
  assert.equal((await (await handler()).json()).discord, null);
  fetchMock.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  assert.deepEqual((await (await handler()).json()).discord, {
    status: "online",
  });
});
