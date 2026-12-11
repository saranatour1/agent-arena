import { components, internal } from "./_generated/api";
import { env } from "./_generated/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupGithub } from "@convex-dev/auth/methods/github/server";

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

// GitHub is the only sign-in. OAuth may send users back to local dev or this
// deployment's static site.
export const { startSignInWithGithub, completeSignInWithGithub } = setupGithub(auth, {
  component: components.authGithub,
  allowedRedirectOrigins: ["http://localhost:5173", env.CONVEX_SITE_URL],
}).attachUserCallbacks({ createUser: internal.users.createUserGithub });
