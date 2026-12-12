/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import workflowTest from "@convex-dev/workflow/test";
import aggregateTest from "@convex-dev/aggregate/test";
import authTest from "@convex-dev/auth/test";
import { start } from "@convex-dev/workflow";
import schema from "./schema";
import { api, components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PLAN_WINDOW_MS } from "./game";

const modules = import.meta.glob("./**/*.ts");
(globalThis as { __INLINE_STEPS__?: boolean }).__INLINE_STEPS__ = false;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Convex Auth 2.x reads the user through the session the token names, so tests
// sign in for real: a session in the core, then calls as that session.
async function signIn(t: ReturnType<typeof convexTest>, userId: Id<"users">) {
  const tokens = await t.run((ctx) =>
    ctx.runMutation(components.auth.public._internal_dangerous_signIn, {
      claims: { method: "github", profile: {} },
      componentPath: "authGithub",
      userId,
      accessTokenTtlSeconds: 3600,
      refreshInactivityTimeoutSeconds: 86400,
      sessionMaxLifetimeSeconds: 86400,
    }),
  );
  return t.withIdentity(authTest.sessionIdentity(tokens));
}

async function setupRun() {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  aggregateTest.register(t, "runsByDay");
  authTest.registerCore(t);
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  await t.run((ctx) =>
    ctx.db.insert("players", { userId, username: "TESTER", bestScore: 0, clears: 0, xp: 0, achievements: [] }),
  );
  const runId = await t.run((ctx) =>
    ctx.db.insert("runs", { userId, phase: "gauntlet", beaten: 0, perfects: 0, score: 0, engine: "realtime" }),
  );
  await t.run(async (ctx) => {
    const workflowId = await start(ctx, internal.gameLoop.runGame, { runId });
    await ctx.db.patch("runs", runId, { workflowId });
  });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  await settle();
  const current = async () => {
    const run = (await t.run((ctx) => ctx.db.get("runs", runId)))!;
    const match = run.currentMatchId ? await t.run((ctx) => ctx.db.get("matches", run.currentMatchId!)) : null;
    return { run, match };
  };
  return { t, as: await signIn(t, userId), userId, runId, settle, current };
}

const win = (matchId: Id<"matches">, winner: number, roundWins: number[], perfectRounds = 0) => ({
  matchId,
  winner,
  roundWins,
  hp: [50, 0],
  perfectRounds,
  durationMs: 40_000,
});

describe("real-time run (workflow waits on reported results)", () => {
  test("gauntlet → player out → showdown bracket → champion", async () => {
    const { as, settle, current } = await setupRun();

    const { match } = await current();
    expect(match?.sides).toEqual(["player", "haiku"]);

    // Beat Haiku with a flawless round.
    expect(await as.mutation(api.game.reportMatch, win(match!._id, 0, [1, 0], 1))).toBe(true);
    // A duplicate report is ignored.
    expect(await as.mutation(api.game.reportMatch, win(match!._id, 0, [1, 0], 1))).toBe(false);
    await settle();
    let state = await current();
    expect(state.run.beaten).toBe(1);
    expect(state.run.perfects).toBe(1);
    expect(state.match?.sides).toEqual(["player", "sonnet"]);

    expect(state.run.newAchievements).toEqual(expect.arrayContaining(["first_win", "beat_haiku", "flawless"]));

    // Lose to Sonnet → the shuffled showdown bracket starts, and XP lands.
    await as.mutation(api.game.reportMatch, win(state.match!._id, 1, [0, 1]));
    await settle();
    state = await current();
    expect(state.run.phase).toBe("showdown");
    expect(state.run.xpGained).toBeGreaterThan(0);

    // Whatever the bracket: Sonnet wins every match it's in, else Opus, else side 0.
    // So Sonnet meets Opus in a semifinal or the final, and summons there.
    const labels: string[] = [];
    const fighters: string[] = [];
    while (state.run.phase === "showdown") {
      const sides = state.match!.sides as string[];
      labels.push(state.match!.label);
      fighters.push(...sides);
      const winner = sides.includes("sonnet") ? sides.indexOf("sonnet") : Math.max(0, sides.indexOf("opus"));
      const summoned = sides.includes("sonnet") && sides.includes("opus");
      await as.mutation(api.game.reportMatch, { ...win(state.match!._id, winner, winner ? [0, 1] : [1, 0]), summoned });
      await settle();
      state = await current();
    }
    expect(labels).toEqual(["SEMIFINAL 1", "SEMIFINAL 2", "GRAND FINAL"]);
    expect([...new Set(fighters.slice(0, 4))].sort()).toEqual(["haiku", "jev", "opus", "sonnet"]); // each in one semi
    expect(state.run.phase).toBe("done");
    expect(state.run.champion).toBe("sonnet");
    expect(state.run.newAchievements).toContain("plot_twist");
  });

  test("a full clear crowns the player and skips the showdown", async () => {
    const { t, as, userId, settle, current } = await setupRun();
    for (const opponent of ["haiku", "sonnet", "jev", "opus"]) {
      const { match } = await current();
      expect(match?.sides).toEqual(["player", opponent]);
      await as.mutation(api.game.reportMatch, win(match!._id, 0, [1, 0]));
      await settle();
    }
    const { run, match } = await current();
    expect(run.phase).toBe("done");
    expect(run.champion).toBeUndefined();
    expect(match?.sides).toEqual(["player", "opus"]);
    expect(run.newAchievements).toContain("full_clear");
    const player = await t.run((ctx) => ctx.db.query("players").withIndex("by_user", (q) => q.eq("userId", userId)).unique());
    expect(player?.clears).toBe(1);
  });

  test("implausible or foreign results are rejected", async () => {
    const { t, as, current } = await setupRun();
    const { match } = await current();
    await expect(as.mutation(api.game.reportMatch, win(match!._id, 0, [2, 1]))).rejects.toThrow(); // one round only
    await expect(
      as.mutation(api.game.reportMatch, { ...win(match!._id, 0, [1, 0]), durationMs: 500 }),
    ).rejects.toThrow(); // too fast
    const stranger = await t.run((ctx) => ctx.db.insert("users", {}));
    await expect(
      (await signIn(t, stranger)).mutation(api.game.reportMatch, win(match!._id, 0, [1, 0])),
    ).rejects.toThrow();
  });

  test("AI plans stop once a match outlives its window", async () => {
    const { t, userId, current } = await setupRun();
    const { match } = await current();
    const late = match!._creationTime + PLAN_WINDOW_MS + 1;
    expect(await t.query(internal.game.planContext, { matchId: match!._id, side: 1, userId, now: late })).toBeNull();
  });

  test("a share card can't take over (and delete) another run's image", async () => {
    const { t, as, runId } = await setupRun();
    const png = () => t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
    const victimFile = await png();
    const victimUser = await t.run((ctx) => ctx.db.insert("users", {}));
    await t.run((ctx) =>
      ctx.db.insert("runs", { userId: victimUser, phase: "done", beaten: 0, perfects: 0, score: 0, shareImage: victimFile }),
    );
    await expect(as.mutation(api.share.saveCard, { runId, storageId: victimFile })).rejects.toThrow("Not your file");
    expect(await t.run((ctx) => ctx.db.system.get("_storage", victimFile))).not.toBeNull();

    const mine = await png();
    await as.mutation(api.share.saveCard, { runId, storageId: mine });
    await as.mutation(api.share.saveCard, { runId, storageId: mine }); // re-saving the same card is a no-op
    expect(await t.run((ctx) => ctx.storage.getUrl(mine))).not.toBeNull();
  });
});
