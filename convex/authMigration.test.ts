/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import authTest from "@convex-dev/auth/test";
import githubTest from "@convex-dev/auth/components/github/test";
import schema from "./schema";
import { components, internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  authTest.registerCore(t);
  githubTest.registerGithubOauth(t);
  const linkedTo = (providerAccountId: string) =>
    t.run((ctx) => ctx.runQuery(components.authGithub.provider.getUserIdByAccount, { providerAccountId }));
  return { t, linkedTo };
}

test("links legacy GitHub accounts to their existing users, idempotently", async () => {
  const { t, linkedTo } = setup();
  const alice = await t.run((ctx) => ctx.db.insert("users", { name: "alice" }));
  const bob = await t.run((ctx) => ctx.db.insert("users", { name: "bob" }));
  const gone = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {});
    await ctx.db.delete("users", id);
    return id;
  });
  const accounts = [
    { providerAccountId: "1", userId: alice },
    { providerAccountId: "2", userId: bob },
    { providerAccountId: "3", userId: gone },
  ];

  const dry = await t.mutation(internal.authMigration.importGithubAccounts, { accounts, dryRun: true });
  expect(dry).toEqual({ migrated: 2, alreadyMigrated: 0, missingUser: ["3"], conflict: [] });
  expect(await linkedTo("1")).toBeNull();

  const first = await t.mutation(internal.authMigration.importGithubAccounts, { accounts, dryRun: false });
  expect(first.migrated).toBe(2);
  expect(await linkedTo("1")).toBe(alice);
  expect(await linkedTo("2")).toBe(bob);
  expect(await linkedTo("3")).toBeNull();

  const again = await t.mutation(internal.authMigration.importGithubAccounts, { accounts, dryRun: false });
  expect(again).toEqual({ migrated: 0, alreadyMigrated: 2, missingUser: ["3"], conflict: [] });
});

test("leaves an account that already points elsewhere alone, and reverts cleanly", async () => {
  const { t, linkedTo } = setup();
  const alice = await t.run((ctx) => ctx.db.insert("users", { name: "alice" }));
  const fresh = await t.run((ctx) => ctx.db.insert("users", { name: "alice (new)" }));
  // Alice signed in after the upgrade but before the migration ran.
  await t.run((ctx) =>
    ctx.runMutation(components.authGithub.provider._internal_dangerous_createAccount, {
      providerAccountId: "1",
      userId: fresh,
    }),
  );
  const bob = await t.run((ctx) => ctx.db.insert("users", { name: "bob" }));
  const accounts = [
    { providerAccountId: "1", userId: alice },
    { providerAccountId: "2", userId: bob },
  ];

  const report = await t.mutation(internal.authMigration.importGithubAccounts, { accounts, dryRun: false });
  expect(report.conflict).toEqual([{ providerAccountId: "1", userId: alice, currentUserId: fresh }]);
  expect(await linkedTo("1")).toBe(fresh);

  const dry = await t.mutation(internal.authMigration.revertGithubAccounts, { accounts, dryRun: true });
  expect(dry).toEqual({ unlinked: 1, skipped: 1, otherLinks: [] });
  expect(await linkedTo("2")).toBe(bob);

  const undo = await t.mutation(internal.authMigration.revertGithubAccounts, { accounts, dryRun: false });
  expect(undo).toEqual({ unlinked: 1, skipped: 1, otherLinks: [] });
  expect(await linkedTo("2")).toBeNull();
  expect(await linkedTo("1")).toBe(fresh);
  // The app's own rows are never touched.
  expect(await t.run((ctx) => ctx.db.get("users", bob))).not.toBeNull();
});

test("revert keeps a user who linked another GitHub account since the upgrade", async () => {
  const { t, linkedTo } = setup();
  const alice = await t.run((ctx) => ctx.db.insert("users", { name: "alice" }));
  const accounts = [{ providerAccountId: "1", userId: alice }];
  await t.mutation(internal.authMigration.importGithubAccounts, { accounts, dryRun: false });
  // Same verified email on a second GitHub account lands on the same user.
  await t.run((ctx) =>
    ctx.runMutation(components.authGithub.provider._internal_dangerous_createAccount, {
      providerAccountId: "9",
      userId: alice,
    }),
  );

  const undo = await t.mutation(internal.authMigration.revertGithubAccounts, { accounts, dryRun: false });
  expect(undo).toEqual({ unlinked: 0, skipped: 0, otherLinks: ["1"] });
  expect(await linkedTo("1")).toBe(alice);
  expect(await linkedTo("9")).toBe(alice);
});
