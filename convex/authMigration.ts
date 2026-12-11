import { internalMutation, type MutationCtx } from "./_generated/server";
import { components, internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";

// One-off migration from Convex Auth 2.0 alpha to 2.x stable.
//
// In the alpha, the core component (`auth`) kept every GitHub account as
// `{ provider: "github", providerAccountId, userId }`. In 2.x the core keeps no
// accounts: the `authGithub` component does, as `{ providerAccountId, userId }`.
// Component tables can't be read across versions, so
// `scripts/auth-v2-migration.ts` dumps the old rows with the CLI before the
// upgrade and passes them here in batches.
//
// Both functions are idempotent and leave the app's own tables untouched. The
// alpha's sessions can't carry over (2.x signs tokens differently), so every
// player signs in with GitHub once more and lands on their old user row.

const vLegacyAccount = v.object({
  providerAccountId: v.string(),
  userId: v.string(),
});

const vReport = v.object({
  migrated: v.number(),
  alreadyMigrated: v.number(),
  // The user row the account pointed at no longer exists: nothing to keep.
  missingUser: v.array(v.string()),
  // The GitHub account already maps to another user (someone signed in after
  // the upgrade and before the migration ran). Left alone for a human to look at.
  conflict: v.array(
    v.object({ providerAccountId: v.string(), userId: v.string(), currentUserId: v.string() }),
  ),
});

async function userExists(ctx: MutationCtx, userId: string) {
  const id = ctx.db.normalizeId("users", userId);
  return id !== null && (await ctx.db.get("users", id)) !== null;
}

/**
 * Link each legacy GitHub account to its existing user in the 2.x `authGithub`
 * component. `dryRun: true` reports what would happen and writes nothing.
 */
export const importGithubAccounts = internalMutation({
  args: { accounts: v.array(vLegacyAccount), dryRun: v.boolean() },
  returns: vReport,
  handler: async (ctx, { accounts, dryRun }) => {
    const report = { migrated: 0, alreadyMigrated: 0, missingUser: [] as string[], conflict: [] as { providerAccountId: string; userId: string; currentUserId: string }[] };
    for (const { providerAccountId, userId } of accounts) {
      const currentUserId = await ctx.runQuery(components.authGithub.provider.getUserIdByAccount, {
        providerAccountId,
      });
      if (currentUserId === userId) {
        report.alreadyMigrated++;
        continue;
      }
      if (currentUserId !== null) {
        report.conflict.push({ providerAccountId, userId, currentUserId });
        continue;
      }
      if (!(await userExists(ctx, userId))) {
        report.missingUser.push(providerAccountId);
        continue;
      }
      if (!dryRun) {
        await ctx.runMutation(components.authGithub.provider._internal_dangerous_createAccount, {
          providerAccountId,
          userId,
        });
        await ctx.runMutation(components.auth.public.markUserIdCreated, { userId });
      }
      report.migrated++;
    }
    return report;
  },
});

// Unlinks every GitHub account of `userId`, but only if that is exactly one
// account. The component can only delete a user's links all at once, so a user
// who also linked another GitHub account since the upgrade makes this throw,
// which rolls the delete back. A dry run always throws after counting.
export const unlinkOnlyAccount = internalMutation({
  args: { userId: v.string(), dryRun: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, dryRun }) => {
    const { deleted } = await ctx.runMutation(components.authGithub.provider.deleteUser, { userId });
    if (deleted !== 1) throw new ConvexError({ kind: "otherLinks", deleted });
    if (dryRun) throw new ConvexError({ kind: "dryRun", deleted });
    return null;
  },
});

/**
 * Undo `importGithubAccounts` for the same input: unlink each account that
 * still points at the user the legacy row named. Use it before rolling the code
 * back to the alpha. It never touches the app's users or players, and it keeps
 * (and reports) a user who has linked another GitHub account since.
 */
export const revertGithubAccounts = internalMutation({
  args: { accounts: v.array(vLegacyAccount), dryRun: v.boolean() },
  returns: v.object({ unlinked: v.number(), skipped: v.number(), otherLinks: v.array(v.string()) }),
  handler: async (ctx, { accounts, dryRun }) => {
    let unlinked = 0;
    let skipped = 0;
    const otherLinks: string[] = [];
    for (const { providerAccountId, userId } of accounts) {
      const currentUserId = await ctx.runQuery(components.authGithub.provider.getUserIdByAccount, {
        providerAccountId,
      });
      if (currentUserId !== userId) {
        skipped++;
        continue;
      }
      try {
        await ctx.runMutation(internal.authMigration.unlinkOnlyAccount, { userId, dryRun });
        unlinked++;
      } catch (error) {
        const data = error instanceof ConvexError ? (error.data as { kind: string }) : null;
        if (data?.kind === "dryRun") unlinked++;
        else if (data?.kind === "otherLinks") otherLinks.push(providerAccountId);
        else throw error;
      }
    }
    return { unlinked, skipped, otherLinks };
  },
});
