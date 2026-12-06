import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const read = (file) => readFileSync(join(root, file), "utf8");
const fail = (message) => { console.error(`Production validation failed: ${message}`); process.exit(1); };

const netlify = read("netlify.toml");
if (!/publish\s*=\s*["']dist["']/.test(netlify)) fail("Netlify publish directory must be dist.");
if (!/functions\s*=\s*["']netlify\/functions["']/.test(netlify)) fail("Netlify functions directory is missing.");
if (!/from\s*=\s*["']\/sitemap\.xml["']/.test(netlify) || !/to\s*=\s*["']\/\.netlify\/functions\/sitemap["']/.test(netlify)) fail("Dynamic sitemap rewrite is missing.");
if (!/from\s*=\s*["']\/health["']/.test(netlify) || !/to\s*=\s*["']\/\.netlify\/functions\/health["']/.test(netlify)) fail("Production health rewrite is missing.");

for (const file of [
  "netlify/functions/sitemap.js","netlify/functions/health.js","netlify/functions/automation-maintenance.js","netlify/functions/chat-media-sign.js","netlify/functions/email-birthday-preparer.js","netlify/functions/email-opt-out.js","netlify/functions/email-worker.js","netlify/functions/_lib/email-opt-out-token.js",
  "action-result.html","offline.html","maintenance.html","privacy.html","terms.html","refund-policy.html","cookies.html","accessibility.html",
  "settings.html","super/member-greetings.html","unsubscribe.html","fyp.html","assets/js/action-result.js","assets/js/notification-popup.js","assets/js/site-shell.js","assets/js/ui-controls.js","assets/js/privacy-consent.js",
  "assets/js/form-consent.js","assets/js/user-preferences.js","assets/js/settings-page.js","assets/js/fyp.js","assets/js/runtime-config.js","scripts/runtime-config.mjs","assets/js/popularity-engine.js","assets/js/trending-engine.js",
  "assets/js/discussion-discovery.js","assets/js/chat-v2.js","assets/js/data/keyset-pages.mjs","supabase/migrations/20261206092600_direct_message_partner_lookup.sql","supabase/migrations/20261206100500_member_greetings_and_private_birthdays.sql","assets/js/chat-context-menu.js","assets/js/ai-context.js","assets/js/experience-preferences.js","assets/js/media.js",
  "assets/css/design-system.css","assets/css/chat-v2.css","assets/css/chat-context-menu.css","assets/css/fyp.css","assets/css/settings.css","assets/css/discussion-enhancements.css",
  "supabase/migrations/20260917112635_secure_private_chat_media.sql"
]) {
  if (!existsSync(join(root, file))) fail(`Required production surface is missing: ${file}`);
}

const media = read("assets/js/media.js");
if (!media.includes('const CHAT_BUCKET = "chat-media"')) fail("Chat media must use the private chat-media bucket.");
if (!media.includes("requestChatSignedUrl")) fail("Chat media signing helper is missing.");

const chat = read("assets/js/chat-v2.js");
if (!chat.includes('get_my_direct_message_partners') || !chat.includes("fetchAllKeysetRows")) fail("Chat inbox must use the bounded, RLS-safe direct-message peer lookup.");
const greetingMigration = read("supabase/migrations/20261206100500_member_greetings_and_private_birthdays.sql");
for (const required of ["seasonal_greetings boolean not null default false","birthday_greetings boolean not null default false","private.member_birthdays","security definer"]) {
  if (!greetingMigration.includes(required)) fail(`Member greeting safety foundation is missing: ${required}`);
}
const greetingPage = read("super/member-greetings.html");
if (!greetingPage.includes("Only members who explicitly enabled seasonal greetings")) fail("Seasonal campaign must explain its opt-in audience.");
const greetingWorker = read("netlify/functions/email-worker.js");
if (!greetingWorker.includes("can_send_member_greeting") || !greetingWorker.includes("createGreetingOptOutToken")) fail("Greeting worker is missing send-time consent or unsubscribe protection.");
const directPartnerMigration = read("supabase/migrations/20261206092600_direct_message_partner_lookup.sql");
if (!/security invoker/i.test(directPartnerMigration)) fail("Direct-message peer lookup must preserve caller RLS.");
for (const required of ["createChatRealtime","MediaRecorder","group-avatars","data-edit-member-tags"]) {
  if (!chat.includes(required)) fail(`Upgraded chat surface is missing: ${required}`);
}

if (!read("assets/js/chat-realtime.mjs").includes("postgres_changes")) fail("Chat database subscription is missing.");

const fyp = read("assets/js/fyp.js");
for (const required of ["get_personalized_feed","user_content_feedback","not-interested"]) {
  if (!fyp.includes(required)) fail(`For You personalization is missing: ${required}`);
}

const trending = read("assets/js/trending-engine.js");
if (!trending.includes("get_trending_posts")) fail("Trending posts must use the dedicated recent-engagement ranking.");

const discussion = read("assets/js/discussion-discovery.js");
for (const required of ["get_trending_discussion_topics","get_popular_discussion_topics","Unanswered"]) {
  if (!discussion.includes(required)) fail(`Discussion discovery surface is missing: ${required}`);
}

const consent = read("assets/js/privacy-consent.js");
for (const required of ["timzee_cookie_consent","timzee_preferences_enabled","timzee_measurement_optin","Accept optional cookies","Reject optional"]) {
  if (!consent.includes(required)) fail(`Cookie consent surface is missing: ${required}`);
}

const headers = read("_headers");
for (const required of ["Strict-Transport-Security:","X-Content-Type-Options: nosniff","Referrer-Policy:","Permissions-Policy:","Content-Security-Policy:","X-Frame-Options: SAMEORIGIN"]) {
  if (!headers.includes(required)) fail(`Missing security header: ${required}`);
}

const robots = read("robots.txt");
const sitemap = read("sitemap.xml");
const sitemapMatch = robots.match(/^Sitemap:\s*(\S+)\s*$/m);
if (!sitemapMatch) fail("robots.txt must declare a sitemap.");
if (!sitemapMatch[1].endsWith("/sitemap.xml")) fail("robots.txt must point to /sitemap.xml.");
if (!sitemap.includes("<loc>https://blipmood.netlify.app/</loc>")) fail("Static sitemap fallback is missing the homepage.");

for (const formId of ["contactForm","supportForm","newsletterForm","adsForm"]) {
  const page = formId === "contactForm" ? "contact.html" : formId === "supportForm" ? "support.html" : formId === "newsletterForm" ? "newsletter.html" : "ads.html";
  if (!read(page).includes(`id="${formId}"`)) fail(`${page} is missing ${formId}.`);
}
const forms = read("assets/js/forms.js");
if (!forms.includes("mountFormConsent")) fail("Public forms are not wired to explicit consent controls.");
if (!forms.includes("consent_at")) fail("Public form consent is not persisted.");

for (const file of ["privacy.html","terms.html","refund-policy.html","cookies.html","accessibility.html"]) {
  if (!read(file).includes("Timzee Corp")) fail(`Business operator is missing from ${file}.`);
}

const popularity = read("assets/js/popularity-engine.js");
if (!popularity.includes("get_popular_posts")) fail("Homepage popular posts must use the automated database ranking.");
const shell = read("assets/js/site-shell.js");
for (const required of ["fyp.html","settings.html","discussion-discovery.js","chat-context-menu.js","ai-context.js","experience-preferences.js"]) {
  if (!shell.includes(required)) fail(`Shared site shell is not aware of ${required}.`);
}
const automation = read("netlify/functions/automation-maintenance.js");
if (!automation.includes('rpc("process_automation_tick")')) fail("Scheduled publishing automation is missing.");
if (automation.includes('.from("storage.objects")') || automation.includes('.remove(')) fail("Recurring maintenance must not infer orphaned media or delete storage objects.");
const health = read("netlify/functions/health.js");
for (const required of ["legacy_public_chat_media_count","legacy_public_objects_pending"]) {
  if (!health.includes(required)) fail(`Production health is not checking legacy chat media cleanup: ${required}`);
}

const runtimeBuilder = read("scripts/build-site.mjs");
if (!runtimeBuilder.includes("resolveRuntimeConfig(process.env)") ||
    !runtimeBuilder.includes("renderRuntimeConfig(runtimeConfig)")) fail("Build must generate environment-specific browser configuration.");
const runtimeClient = read("assets/js/supabase.js");
if (!runtimeClient.includes('from "./runtime-config.js"')) fail("Supabase client must use generated runtime configuration.");
const runtimeResolver = read("scripts/runtime-config.mjs");
for (const required of ["deploy-preview", "branch-deploy", "PREVIEW_CONTEXTS", "not-configured.invalid"]) {
  if (!runtimeResolver.includes(required)) fail(`Runtime environment isolation is missing: ${required}`);
}

const packageJson = JSON.parse(read("package.json"));
for (const [name, version] of Object.entries(packageJson.dependencies || {})) if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`Dependency ${name} must be pinned to an exact version.`);

const scanRoots = ["assets","netlify/functions"];
const suspicious = [/sk-[A-Za-z0-9_-]{20,}/,/gsk_[A-Za-z0-9_-]{20,}/,/sb_secret_[A-Za-z0-9_-]{20,}/,/service_role_[A-Za-z0-9_-]{20,}/,/localStorage\.(?:setItem|getItem)\((?:["'])groq_api_key/i,/llama-3\.3-70b-versatile/i];
const walk = async (dir) => {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  const files = [];
  for (const entry of entries) { const path = join(dir, entry.name); if (entry.isDirectory()) files.push(...(await walk(path))); else if (/\.(?:js|mjs|html)$/.test(entry.name)) files.push(path); }
  return files;
};
for (const base of scanRoots) for (const file of await walk(base)) {
  const text = read(file);
  for (const pattern of suspicious) if (pattern.test(text)) fail(`Potential client-side secret, obsolete API-key storage, or retired provider model found in ${relative(root, file)}.`);
}

if (!existsSync(join(root,"package-lock.json"))) fail("A committed dependency lockfile is required.");
if (headers.includes("immutable")) fail("Stable asset filenames must be revalidated, not cached as immutable.");
console.log("Production configuration validation passed.");
