import { defineApp } from "convex/server";
import { v } from "convex/values";

/**
 * Environment variables of the Convex deployment, set with
 *   npx convex env set NAME value
 * Declaring them here gives a typed `env` object and makes a deploy fail
 * early when a required one is missing. Secrets never live in the code.
 */
const app = defineApp({
  env: {
    // Clerk "Frontend API URL", e.g. https://verb-noun-00.clerk.accounts.dev
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // n8n Webhook node URL for the "request notification" workflow.
    N8N_REQUEST_WEBHOOK_URL: v.optional(v.string()),
    // Shared secret used to sign Convex -> n8n webhooks.
    CONVEX_TO_N8N_SECRET: v.optional(v.string()),
    // Shared secret n8n uses to sign its calls to Convex HTTP endpoints.
    N8N_TO_CONVEX_SECRET: v.optional(v.string()),
  },
});

export default app;
