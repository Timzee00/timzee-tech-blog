const test = require("node:test");
const assert = require("node:assert/strict");

const runtimeConfigModule = import("../scripts/runtime-config.mjs");

test("deploy previews refuse to build without a dedicated staging backend", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  assert.throws(
    () => resolveRuntimeConfig({ CONTEXT: "deploy-preview" }),
    /require BLIPMOOD_SUPABASE_URL and BLIPMOOD_SUPABASE_PUBLISHABLE_KEY/
  );
});

test("deploy previews reject the production Supabase project", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  assert.throws(
    () => resolveRuntimeConfig({
      CONTEXT: "deploy-preview",
      BLIPMOOD_SUPABASE_URL: "https://duvbcwwprkzzyzikmcol.supabase.co",
      BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "staging-test-key",
      DEPLOY_PRIME_URL: "https://deploy-preview-12--blipmood.netlify.app"
    }),
    /must use a staging Supabase project/
  );
});

test("deploy previews use the isolated staging backend and preview origin", async () => {
  const { resolveRuntimeConfig, renderRuntimeConfig } = await runtimeConfigModule;
  const config = resolveRuntimeConfig({
    CONTEXT: "deploy-preview",
    BLIPMOOD_SUPABASE_URL: "https://staging-project.supabase.co",
    BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "staging-publishable-key",
    SUPABASE_URL: "https://staging-project.supabase.co",
    DEPLOY_PRIME_URL: "https://deploy-preview-12--blipmood.netlify.app"
  });
  assert.deepEqual(config, {
    environment: "staging",
    supabaseUrl: "https://staging-project.supabase.co",
    supabasePublishableKey: "staging-publishable-key",
    siteUrl: "https://deploy-preview-12--blipmood.netlify.app",
    backendConfigured: true
  });
  assert.match(renderRuntimeConfig(config), /export const RUNTIME_ENVIRONMENT = "staging";/);
  assert.match(renderRuntimeConfig(config), /export const BACKEND_CONFIGURED = true;/);
});

test("deploy previews require their own redirect origin", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  assert.throws(
    () => resolveRuntimeConfig({
      CONTEXT: "deploy-preview",
      BLIPMOOD_SUPABASE_URL: "https://staging-project.supabase.co",
      BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "staging-key",
      SUPABASE_URL: "https://staging-project.supabase.co"
    }),
    /must expose DEPLOY_PRIME_URL or define BLIPMOOD_SITE_URL/
  );
});

test("deploy previews require matching server-side Function project configuration", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  const client = {
    CONTEXT: "deploy-preview",
    BLIPMOOD_SUPABASE_URL: "https://staging-project.supabase.co",
    BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "staging-key",
    DEPLOY_PRIME_URL: "https://deploy-preview-12--blipmood.netlify.app"
  };
  assert.throws(
    () => resolveRuntimeConfig(client),
    /must define SUPABASE_URL for the Functions environment/
  );
  assert.throws(
    () => resolveRuntimeConfig({ ...client, SUPABASE_URL: "https://production-project.supabase.co" }),
    /must use the same staging Supabase project/
  );
});

test("production keeps the existing configuration when environment values are not yet set", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  const config = resolveRuntimeConfig({ CONTEXT: "production" });
  assert.equal(config.environment, "production");
  assert.equal(config.supabaseUrl, "https://duvbcwwprkzzyzikmcol.supabase.co");
  assert.equal(config.siteUrl, "https://blipmood.netlify.app");
  assert.equal(config.backendConfigured, true);
});

test("production environment variables can override the compatibility defaults", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  const config = resolveRuntimeConfig({
    CONTEXT: "production",
    BLIPMOOD_SUPABASE_URL: "https://production-project.supabase.co",
    BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "production-publishable-key",
    SUPABASE_URL: "https://production-project.supabase.co",
    BLIPMOOD_SITE_URL: "https://blipmood.example"
  });
  assert.equal(config.supabaseUrl, "https://production-project.supabase.co");
  assert.equal(config.supabasePublishableKey, "production-publishable-key");
  assert.equal(config.siteUrl, "https://blipmood.example");
});

test("local builds without credentials fail closed instead of using production", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  const config = resolveRuntimeConfig({});
  assert.equal(config.environment, "development");
  assert.equal(config.backendConfigured, false);
  assert.equal(config.supabaseUrl, "https://not-configured.invalid");
});

test("local configuration requires a complete non-production backend pair", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  assert.throws(
    () => resolveRuntimeConfig({
      BLIPMOOD_SUPABASE_URL: "https://staging-project.supabase.co"
    }),
    /requires both BLIPMOOD_SUPABASE_URL and BLIPMOOD_SUPABASE_PUBLISHABLE_KEY/
  );
  assert.throws(
    () => resolveRuntimeConfig({
      BLIPMOOD_SUPABASE_URL: "https://duvbcwwprkzzyzikmcol.supabase.co",
      BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "production-key"
    }),
    /must use a disposable or staging Supabase project/
  );
});

test("runtime URLs must be valid service origins", async () => {
  const { resolveRuntimeConfig } = await runtimeConfigModule;
  assert.throws(
    () => resolveRuntimeConfig({
      CONTEXT: "deploy-preview",
      BLIPMOOD_SUPABASE_URL: "https://staging-project.supabase.co/rest/v1",
      BLIPMOOD_SUPABASE_PUBLISHABLE_KEY: "staging-key",
      DEPLOY_PRIME_URL: "https://deploy-preview-12--blipmood.netlify.app"
    }),
    /provide only the service origin/
  );
});
