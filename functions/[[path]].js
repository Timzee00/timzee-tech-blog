// Cloudflare Pages compatibility bridge. Canonical production remains
// https://blipmood.netlify.app (Netlify Functions + canonical/OG/sitemap).
// Pages previews call the same allowlisted functions instead of 404ing.
const ALLOWED = new Set([
  "admin-reply-email", "blip-earn", "chat-blip", "chat-media-sign",
  "create-admin", "curator-expand-article", "email-operations", "email-opt-out",
  "forum-media-sign", "health", "list-admins", "list-users", "llm-proxy",
  "manage-account-restrictions", "moderate-content", "moderation-cases",
  "operations-inbox", "operations-overview", "push-subscriptions",
  "region-check", "scout-news-manual", "scout-news-status", "search-staff-users",
  "share-preview", "site-aggregate-event", "site-content-report",
  "site-traffic-report", "site-visit", "sitemap", "spaces-capabilities",
  "spaces-control", "spaces-token", "story-private-media", "update-admin",
  "update-admin-role", "update-user", "verification-review",
  "verified-translate", "video-view"
]);
const UPSTREAM = "https://blipmood.netlify.app";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const match = /^\/\.netlify\/functions\/([a-z0-9-]+)$/.exec(url.pathname);
  if (!match) return context.next();
  if (!ALLOWED.has(match[1])) {
    return Response.json({ error: "Function not available on this host." }, { status: 404 });
  }
  const target = new URL(`/.netlify/functions/${match[1]}`, UPSTREAM);
  target.search = url.search;
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "accept"]) {
    const value = context.request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const upstream = await fetch(target, {
      method: context.request.method,
      headers,
      body: ["GET", "HEAD"].includes(context.request.method) ? undefined : context.request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(30000)
    });
    const responseHeaders = new Headers();
    for (const name of ["content-type", "cache-control", "retry-after", "x-content-type-options"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("cache-control", responseHeaders.get("cache-control") || "no-store");
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: "Service temporarily unavailable." }, { status: 502 });
  }
}
