import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// Convex trusts JWTs issued by this Clerk instance for the "convex" audience.
// CLERK_JWT_ISSUER_DOMAIN is set in the Convex dashboard (never in code).
export default {
  providers: [
    {
      domain: env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
