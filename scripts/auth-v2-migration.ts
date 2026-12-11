// Moves existing GitHub players from Convex Auth 2.0 alpha to 2.x stable.
// See convex/authMigration.ts for what the data change is.
//
//   pnpm tsx scripts/auth-v2-migration.ts <step> [--dry-run] [--prod]
//
// Steps, in order. The first two run while the alpha is still deployed:
//   backup   full snapshot export (app and component tables) into backups/
//   dump     the alpha's GitHub accounts, read from the newest snapshot, into
//            backups/github-accounts.json (needs `unzip`)
//   clear-sessions
//            empty the core's sessions table, whose rows the other version's
//            schema rejects. Signs everyone out. Run it right before deploying.
//   (deploy the 2.x code)
//   apply    link those accounts to their users in the 2.x GitHub component
//
// To roll back: revert, clear-sessions, then deploy the alpha code again. The
// alpha's accounts table stays in the core untouched, so its players sign
// straight back in. The snapshot from `backup` restores anything else.
//   revert   undo `apply`
//
// It targets whatever `npx convex` targets: CONVEX_DEPLOY_KEY, or the dev
// deployment in .env.local. Pass --prod to target production explicitly.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const [step, ...flags] = process.argv.slice(2);
const dryRun = flags.includes("--dry-run");
const target = flags.includes("--prod") ? ["--prod"] : [];
const ACCOUNTS_FILE = "backups/github-accounts.json";
const BATCH = 200;

type LegacyAccount = { providerAccountId: string; userId: string };

function convex(args: string[]): string {
  return execFileSync("npx", ["convex", ...args, ...target], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function batches<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(items.slice(i, i + BATCH));
  return out;
}

function readAccounts(): LegacyAccount[] {
  return JSON.parse(readFileSync(ACCOUNTS_FILE, "utf8")) as LegacyAccount[];
}

mkdirSync("backups", { recursive: true });

switch (step) {
  case "backup": {
    const path = `backups/pre-auth-v2-${Date.now()}.zip`;
    convex(["export", "--path", path]);
    console.log(`Snapshot written to ${path}`);
    break;
  }
  case "dump": {
    const snapshot = readdirSync("backups")
      .filter((name) => name.startsWith("pre-auth-v2-") && name.endsWith(".zip"))
      .sort()
      .at(-1);
    if (snapshot === undefined) throw new Error("No snapshot in backups/: run the backup step first.");
    const lines = execFileSync("unzip", ["-p", `backups/${snapshot}`, "_components/auth/accounts/documents.jsonl"], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    const rows = lines
      .split("\n")
      .filter((line) => line.trim().startsWith("{"))
      .map((line) => JSON.parse(line) as { provider: string; providerAccountId: string; userId: string });
    const github = rows
      .filter((row) => row.provider === "github")
      .map(({ providerAccountId, userId }) => ({ providerAccountId, userId }));
    writeFileSync(ACCOUNTS_FILE, JSON.stringify(github, null, 2));
    console.log(`${github.length} GitHub accounts (of ${rows.length} in total) from ${snapshot} written to ${ACCOUNTS_FILE}`);
    break;
  }
  case "clear-sessions": {
    writeFileSync("backups/empty.jsonl", "");
    const args = ["import", "--component", "auth", "--table", "sessions", "--replace", "--format", "jsonLines", "-y"];
    if (dryRun) console.log(`Would run: npx convex ${args.join(" ")} backups/empty.jsonl`);
    else console.log(convex([...args, "backups/empty.jsonl"]).trim());
    break;
  }
  case "apply":
  case "revert": {
    const fn = step === "apply" ? "authMigration:importGithubAccounts" : "authMigration:revertGithubAccounts";
    for (const accounts of batches(readAccounts())) {
      console.log(convex(["run", fn, JSON.stringify({ accounts, dryRun })]).trim());
    }
    break;
  }
  default:
    console.error("Usage: tsx scripts/auth-v2-migration.ts <backup|dump|clear-sessions|apply|revert> [--dry-run] [--prod]");
    process.exit(1);
}
