import { defineApp } from "convex/server";
import { v } from "convex/values";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import authUsername from "@convex-dev/auth/components/username/convex.config.js";
import authGithub from "@convex-dev/auth/components/github/convex.config.js";
import agent from "@convex-dev/agent/convex.config";
import workflow from "@convex-dev/workflow/convex.config";
import aiBudget from "@convex-dev/ai-budget/convex.config";
import rateLimiter from "@convex-dev/rate-limiter/convex.config";
import staticHosting from "@convex-dev/static-hosting/convex.config";
import aggregate from "@convex-dev/aggregate/convex.config.js";

const app = defineApp({
  httpPrefix: "/api",
  env: {
    AUTH_GITHUB_CLIENT_ID: v.string(),
    AUTH_GITHUB_CLIENT_SECRET: v.string(),
  },
});

// Convex Auth 2.x: the deployment signs the tokens itself, so there are no
// signing keys to pass. The core must be mounted at "auth".
app.use(auth);
// Password sign-in is off (GitHub only). The component stays mounted, under the
// name it had in 2.0 alpha, so existing password accounts' data isn't deleted;
// remove it once that no longer matters.
app.use(authPassword, { name: "authPasswordProvider" });
app.use(authUsername);
app.use(authGithub, {
  httpPrefix: "/oauth/github",
  env: {
    CLIENT_ID: app.env.AUTH_GITHUB_CLIENT_ID,
    CLIENT_SECRET: app.env.AUTH_GITHUB_CLIENT_SECRET,
  },
});
app.use(agent);
app.use(workflow);
app.use(aiBudget);
app.use(rateLimiter);
app.use(aggregate, { name: "runsByDay" });
app.use(staticHosting, { httpPrefix: "/" });

export default app;
