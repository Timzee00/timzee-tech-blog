# Environment setup

Blipmood has three runtime environments. Keep their databases, credentials, media and external-provider settings separate.

## Environments

| Environment | Purpose | Backend |
| --- | --- | --- |
| Local development | Coding, unit tests and disposable experiments | No backend by default; use a disposable Supabase project when integration testing |
| Deploy preview / branch deploy | Review a change before release | Dedicated staging Supabase project only |
| Production | Real Blipmood users | Existing production Supabase project |

A Netlify preview is not a staging environment merely because it has a preview URL. Both the browser configuration and the server-side Function environment must point to staging.

## Browser configuration

`scripts/build-site.mjs` generates `dist/assets/js/runtime-config.js` from build environment variables. Do not edit the generated file in `dist/`.

Variables:

- `BLIPMOOD_SUPABASE_URL`: Supabase project URL for this environment.
- `BLIPMOOD_SUPABASE_PUBLISHABLE_KEY`: publishable (or legacy anon) key for this same project. This key is public by design; never use a service-role key here.
- `BLIPMOOD_SITE_URL`: optional canonical origin for this environment. Netlify deploy previews use `DEPLOY_PRIME_URL` automatically.

### Netlify production context

Set the two `BLIPMOOD_SUPABASE_*` variables to the existing production project's URL and publishable key. Set `BLIPMOOD_SITE_URL` to the canonical production origin if it differs from Netlify's `URL`.

For a compatibility period, production builds retain the existing public project URL/key as a fallback. Configure the variables above so the fallback can be removed in a later hardening change.

### Netlify deploy-preview and branch-deploy contexts

Set both `BLIPMOOD_SUPABASE_URL` and `BLIPMOOD_SUPABASE_PUBLISHABLE_KEY` in the preview/branch-deploy context to a separate staging Supabase project. Do not reuse the production project.

Also set `SUPABASE_URL` to that same staging URL and make it available to the Netlify build and Functions scopes. The build checks that the browser and Function URL match. Set `SUPABASE_SERVICE_ROLE_KEY` to the staging project's service-role key in the Functions scope only.

The build deliberately fails when required variables are missing, malformed, mismatched, or point to the production project. This is intentional: it is safer to have a preview that does not deploy than a preview that can mutate real users' data.

### Staging parity is not yet certified

The repository's migration history is incremental, not a complete fresh-project bootstrap. The new chat peer lookup migration (`20261206092600_direct_message_partner_lookup.sql`) must be applied to the matching staging database and tested before deploying the browser code that calls it; migrations are not applied by the static-site build. In addition, some existing media URL validation triggers and the separately deployed Cloudflare Worker contain production-project assumptions. The browser cache canary is therefore disabled outside production, but that alone does not make staging media writes safe. Before testing uploads or private-media workflows in staging, create the staging schema from a verified baseline, review and adapt project-origin-dependent database triggers in a staging-only migration, and create the required buckets and policies. Do not point a preview at production to work around these gaps.

Scope all other server-side Function variables to the matching environment as well. Use staging-specific provider credentials where needed, or disable those integrations in staging. Never let a preview Function use the production service-role key. Service-role and provider credentials must remain server-side secrets.

### Local development

A local build without backend variables succeeds with the backend marked unconfigured. Supabase requests use a deliberately invalid placeholder origin, not production. This keeps static build and code checks available without an account, API key or paid service.

To enable local integration work, export a disposable/staging project pair before building:

```sh
export BLIPMOOD_SUPABASE_URL="https://your-staging-project.supabase.co"
export BLIPMOOD_SUPABASE_PUBLISHABLE_KEY="your-staging-publishable-key"
export BLIPMOOD_SITE_URL="http://localhost:8888"
npm run build
```

On PowerShell:

```powershell
$env:BLIPMOOD_SUPABASE_URL = "https://your-staging-project.supabase.co"
$env:BLIPMOOD_SUPABASE_PUBLISHABLE_KEY = "your-staging-publishable-key"
$env:BLIPMOOD_SITE_URL = "http://localhost:8888"
npm run build
```

Use your own disposable project values. Do not paste credentials into source files or commit local environment files. The repository's `.gitignore` excludes `.env` and local environment files.

## Server-side configuration

Netlify Functions use server-side environment variables, including `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Scope these by deploy context so each environment talks only to its own database. Keep service-role keys and AI, email and LiveKit secrets out of browser configuration.

### Member greeting automation (kept OFF by default)

The member greeting feature uses the existing private email outbox and needs all of the following server-side values in the matching staging context before it can be tested:

- `EMAIL_DELIVERY_ENABLED=true` — global email kill switch.
- `EMAIL_UNSUBSCRIBE_SECRET` — a high-entropy signing secret of at least 32 characters, used to protect unsubscribe links.
- `EMAIL_BIRTHDAY_ENABLED=true` — birthday scheduler gate.
- `EMAIL_BIRTHDAY_AI_ENABLED=true` — separate permission to call Blip's AI provider for birthday copy.
- `GROQ_API_KEY` — server-side provider key only; never expose it to the browser.

The separate database switches for seasonal and birthday greetings are initially false. Member choices `seasonal_greetings` and `birthday_greetings` also default false; no existing accounts are enrolled by migration. The birthday preparer runs at 08:15 UTC and uses month/day only. Blip's draft is cached before sending so delivery retries do not generate duplicate copy.

Do not turn these variables on in production as part of development. Apply the migration to staging, create synthetic test members, test opt-in and unsubscribe behavior, verify the actual provider classification/quota, and send controlled test messages before any rollout. The current email worker still has its existing rolling daily cap and pacing; the greeting workspace shows the eligible audience but is not a high-volume bulk-mail service.


A preview must have a matching set of staging values for the entire path:

1. Browser Supabase URL and publishable key.
2. Netlify Function Supabase URL and service-role key.
3. Auth redirect allow-list and email templates appropriate for staging.
4. Storage buckets and policies created in the staging project.
5. Provider credentials either staging-safe or disabled.

If any part is still configured for production, do not use that preview for mutating tests.

## Free validation workflow

No paid GitHub Actions runner is required for the baseline checks. With Node 22 and dependencies installed, run locally:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run build
```

The local build intentionally has no working backend unless local staging variables are supplied. Mocked tests and a successful build do not prove live RLS, email delivery, OAuth, media permissions or throughput. Use a separately configured staging environment for those checks.

## Safety rules

- Never run load, destructive or migration tests against production.
- Do not use the production service-role key in any preview.
- Do not expose service-role or provider secrets in generated browser files.
- Do not apply migrations merely to make a preview pass.
- Take and verify a backup before any production schema or data migration.
- Keep production deploys locked until a specific commit has passed the release checklist.
