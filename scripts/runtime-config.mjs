const PRODUCTION_SUPABASE_URL = "https://duvbcwwprkzzyzikmcol.supabase.co";
const PRODUCTION_PUBLISHABLE_KEY = "sb_publishable_otXKj1pYtPToX6Dp4oq19g_Aid-WkkC";
const PRODUCTION_SITE_URL = "https://blipmood.netlify.app";
const PREVIEW_CONTEXTS = new Set(["deploy-preview", "branch-deploy"]);

function value(env, name) {
  return typeof env[name] === "string" ? env[name].trim() : "";
}

function normalizeUrl(raw, name, { allowLocalHttp = false } = {}) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}: expected an absolute HTTPS URL.`);
  }

  const localHost = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
  const secure = parsed.protocol === "https:";
  if (!secure && !(allowLocalHttp && localHost && parsed.protocol === "http:")) {
    throw new Error(`Invalid ${name}: HTTPS is required.`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "")) {
    throw new Error(`Invalid ${name}: provide only the service origin, without credentials, path, query or fragment.`);
  }
  return parsed.origin;
}

function requirePreviewPair(env) {
  const url = value(env, "BLIPMOOD_SUPABASE_URL");
  const key = value(env, "BLIPMOOD_SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key) {
    throw new Error(
      "Deploy previews require BLIPMOOD_SUPABASE_URL and BLIPMOOD_SUPABASE_PUBLISHABLE_KEY for a separate staging Supabase project. Refusing to build against production."
    );
  }
  const normalizedUrl = normalizeUrl(url, "BLIPMOOD_SUPABASE_URL");
  if (normalizedUrl === PRODUCTION_SUPABASE_URL) {
    throw new Error("Deploy previews must use a staging Supabase project, never the production project.");
  }

  // Netlify Functions use SUPABASE_URL too. Require it in the build context
  // and ensure the frontend and server are configured for the same project.
  const functionUrl = value(env, "SUPABASE_URL");
  if (!functionUrl) {
    throw new Error("Deploy previews must define SUPABASE_URL for the Functions environment and make it available to the build.");
  }
  if (normalizeUrl(functionUrl, "SUPABASE_URL") !== normalizedUrl) {
    throw new Error("Preview browser and Netlify Functions must use the same staging Supabase project.");
  }
  return { url: normalizedUrl, key };
}

export function resolveRuntimeConfig(env = process.env) {
  const context = (value(env, "CONTEXT") || "local").toLowerCase();

  if (PREVIEW_CONTEXTS.has(context)) {
    const backend = requirePreviewPair(env);
    const deployUrl = value(env, "DEPLOY_PRIME_URL") || value(env, "BLIPMOOD_SITE_URL");
    if (!deployUrl) {
      throw new Error("Deploy previews must expose DEPLOY_PRIME_URL or define BLIPMOOD_SITE_URL.");
    }
    const siteUrl = normalizeUrl(deployUrl, "preview site URL");
    if (siteUrl === PRODUCTION_SITE_URL) {
      throw new Error("Deploy previews must use their own preview URL.");
    }
    return {
      environment: "staging",
      supabaseUrl: backend.url,
      supabasePublishableKey: backend.key,
      siteUrl,
      backendConfigured: true
    };
  }

  if (context === "production") {
    // Keep the existing public production configuration as a compatibility
    // fallback while the owner adds the equivalent Netlify environment vars.
    const supabaseUrl = normalizeUrl(
      value(env, "BLIPMOOD_SUPABASE_URL") || value(env, "SUPABASE_URL") || PRODUCTION_SUPABASE_URL,
      "production Supabase URL"
    );
    const supabasePublishableKey =
      value(env, "BLIPMOOD_SUPABASE_PUBLISHABLE_KEY") ||
      value(env, "SUPABASE_PUBLISHABLE_KEY") ||
      value(env, "SUPABASE_ANON_KEY") ||
      PRODUCTION_PUBLISHABLE_KEY;
    const functionUrl = value(env, "SUPABASE_URL");
    if (functionUrl && normalizeUrl(functionUrl, "SUPABASE_URL") !== supabaseUrl) {
      throw new Error("Production browser and Netlify Functions must use the same Supabase project.");
    }
    const siteUrl = normalizeUrl(
      value(env, "BLIPMOOD_SITE_URL") || value(env, "URL") || PRODUCTION_SITE_URL,
      "production site URL"
    );
    return {
      environment: "production",
      supabaseUrl,
      supabasePublishableKey,
      siteUrl,
      backendConfigured: true
    };
  }

  const suppliedUrl = value(env, "BLIPMOOD_SUPABASE_URL");
  const suppliedKey = value(env, "BLIPMOOD_SUPABASE_PUBLISHABLE_KEY");
  if (Boolean(suppliedUrl) !== Boolean(suppliedKey)) {
    throw new Error("Local development requires both BLIPMOOD_SUPABASE_URL and BLIPMOOD_SUPABASE_PUBLISHABLE_KEY.");
  }
  if (suppliedUrl && suppliedKey) {
    const supabaseUrl = normalizeUrl(suppliedUrl, "BLIPMOOD_SUPABASE_URL", { allowLocalHttp: true });
    if (supabaseUrl === PRODUCTION_SUPABASE_URL) {
      throw new Error("Local development must use a disposable or staging Supabase project, not production.");
    }
    const siteUrl = normalizeUrl(
      value(env, "BLIPMOOD_SITE_URL") || "http://localhost:8888",
      "BLIPMOOD_SITE_URL",
      { allowLocalHttp: true }
    );
    return {
      environment: "development",
      supabaseUrl,
      supabasePublishableKey: suppliedKey,
      siteUrl,
      backendConfigured: true
    };
  }

  // A plain local build remains possible without credentials, but backend
  // requests fail closed instead of silently reaching the production database.
  return {
    environment: "development",
    supabaseUrl: "https://not-configured.invalid",
    supabasePublishableKey: "not-configured",
    siteUrl: "http://localhost:8888",
    backendConfigured: false
  };
}

export function renderRuntimeConfig(config) {
  const entries = [
    ["SUPABASE_URL", config.supabaseUrl],
    ["SUPABASE_PUBLISHABLE_KEY", config.supabasePublishableKey],
    ["SITE_URL", config.siteUrl],
    ["BACKEND_CONFIGURED", config.backendConfigured],
    ["RUNTIME_ENVIRONMENT", config.environment]
  ];
  return [
    "// Generated by scripts/build-site.mjs. Do not edit dist output.",
    ...entries.map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`),
    ""
  ].join("\n");
}
