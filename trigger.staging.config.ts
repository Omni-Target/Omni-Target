import { syncEnvVars } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";
import base from "./trigger.config";

/**
 * The hosted worker for STAGING. Deploy it with `pnpm deploy:trigger:staging`.
 *
 * Owner decision 2026-12-30: the project has no Trigger.dev staging environment and the plan cannot add one, so until the release the staging
 * site uses Trigger.dev's `prod` environment, and this worker lives there. Everything in it is STAGING's: the database, the keys, the URLs.
 * At the release the environment is switched to production's own values (`release-checklist.md`).
 *
 * It is the same tasks as `trigger.config.ts`, plus the variables they need, taken from the env file named on the command line (the
 * staging `.env.local`). It refuses any Trigger.dev environment but `prod` and `staging`, and an env file whose database is not the staging
 * project, so that a production database value can never be synced by this config.
 *
 * Only what the tasks use is synced: no AI key, no email key, no Meta keys. A staging worker cannot make a paid model call or send an email.
 */
const STAGING_DATABASE = "eraycbxedmufsdvhtrvk";
const STAGING_APP = "https://staging.app.omnitarget.co";
const SECRETS = ["SUPABASE_SERVICE_ROLE_KEY", "APP_ENCRYPTION_KEY", "APP_ENCRYPTION_PREVIOUS_KEYS", "SHOPIFY_CLIENT_SECRET", "SHOPIFY_WEBHOOK_SECRET", "REDACTION_SUPPRESSION_KEY"];
const PLAIN = ["NEXT_PUBLIC_SUPABASE_URL", "APP_ENCRYPTION_KEY_VERSION", "SHOPIFY_CLIENT_ID"];

export default defineConfig({
  ...base,
  build: {
    ...base.build,
    extensions: [
      syncEnvVars(({ environment }) => {
        // The values come from the env file named on the command line, which the CLI loads into its own environment.
        const env = process.env;
        if (environment !== "prod" && environment !== "staging") throw new Error(`This config deploys to Trigger.dev's prod (until the release) or staging environment only, not "${environment}".`);
        if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes(STAGING_DATABASE)) throw new Error("The env file does not point at the staging database. Nothing was synced.");
        const pick = (names: string[], isSecret: boolean) => names.filter((name) => env[name]).map((name) => ({ name, value: env[name]!, isSecret }));
        return [
          ...pick(PLAIN, false), ...pick(SECRETS, true),
          { name: "NEXT_PUBLIC_APP_URL", value: STAGING_APP }, { name: "SHOPIFY_WEBHOOK_BASE_URL", value: STAGING_APP },
        ];
      }, { override: true }),
    ],
  },
});
