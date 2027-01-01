// Branded welcome + seasonal greeting emails.
// Blipmood brand (DESIGN.md / assets/css/variables.css): teal #076f64,
// mint #69d3c1, navy #101e24, ink #172b32, muted #536970, bg #f5f8f8,
// Inter/system sans. Timzee Corp orange is used only as a thin accent rule.
const PLATFORMS = Object.freeze({
  blipmood: {
    name: "Blipmood", url: "https://blipmood.netlify.app",
    tagline: "Real people. Real conversations.",
    steps: [
      ["Complete your profile", "https://blipmood.netlify.app/profile.html", "Add your photo and a short bio so people know who they are talking to."],
      ["Join a live Space", "https://blipmood.netlify.app/spaces.html", "Listen in, ask to speak, and meet the community live."],
      ["Invite your friends", "https://blipmood.netlify.app", "Use the Invite friends button and earn promoter rewards together."]
    ]
  },
  pdf_exam: {
    name: "PDF Exam Practice", url: "https://pdf-exam-practice.pages.dev",
    tagline: "Turn your PDFs into practice questions.",
    steps: [
      ["Upload a PDF", "https://pdf-exam-practice.pages.dev", "Get questions, CBT practice and revision notes from your material."],
      ["Check your weak topics", "https://pdf-exam-practice.pages.dev", "See what to revise next, based on your practice."],
      ["Invite a classmate", "https://pdf-exam-practice.pages.dev", "Study together and earn promoter rewards."]
    ]
  },
  jar: {
    name: "Timzee Jar", url: "https://jar.timzee.cc.cd",
    tagline: "Collect honest messages in your jar.",
    steps: [
      ["Create your jar", "https://jar.timzee.cc.cd", "Set a title and share your link."],
      ["Share it with friends", "https://jar.timzee.cc.cd", "WhatsApp share is built in."],
      ["Invite friends", "https://jar.timzee.cc.cd", "Earn promoter rewards as your jar grows."]
    ]
  }
});
const esc = s => String(s || "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function shell({platform, heading, intro, steps, ctaLabel, ctaUrl, unsubscribeUrl, settingsUrl, reason}) {
  const stepHtml = steps.map(([t,u,d],i) =>
    `<tr><td style="padding:10px 0;border-top:1px solid #eaf1f0"><a href="${u}" style="color:#076f64;font-weight:700;text-decoration:none">${i+1}. ${esc(t)}</a><div style="color:#536970;font-size:14px;line-height:1.5;margin-top:2px">${esc(d)}</div></td></tr>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#f5f8f8;font-family:Inter,-apple-system,'Segoe UI',Arial,sans-serif;color:#172b32">
<div style="max-width:560px;margin:0 auto;padding:20px 14px">
<div style="background:#101e24;border-radius:16px 16px 0 0;padding:22px 24px;text-align:center">
<img src="https://blipmood.netlify.app/assets/brand/blipmood-wordmark-dark.png" width="230" alt="Blipmood" style="width:230px;max-width:85%;height:auto">
<div style="color:#69d3c1;font-size:13px;margin-top:6px">${esc(platform.tagline)}</div></div>
<div style="height:4px;background:linear-gradient(90deg,#076f64,#69d3c1,#f97316)"></div>
<div style="background:#ffffff;border-radius:0 0 16px 16px;padding:26px 24px">
<h1 style="font-size:26px;line-height:1.25;margin:0 0 12px">${esc(heading)}</h1>
<p style="font-size:16px;line-height:1.65;margin:0 0 8px">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 18px">${stepHtml}</table>
<p style="text-align:center;margin:20px 0"><a href="${ctaUrl}" style="display:inline-block;background:#076f64;color:#ffffff;font-weight:700;text-decoration:none;padding:14px 30px;border-radius:999px;font-size:16px">${esc(ctaLabel)}</a></p>
<p style="font-size:14px;color:#536970;line-height:1.6">Need help? Reply to this email or contact support@timzee-corp.cc.cd. We will never ask for your password by email.</p>
<hr style="border:none;border-top:1px solid #eaf1f0;margin:20px 0">
<p style="font-size:12px;color:#536970;line-height:1.6">${esc(reason)}<br>
<a href="${settingsUrl}" style="color:#076f64">Manage email preferences</a>${unsubscribeUrl ? ` &middot; <a href="${unsubscribeUrl}" style="color:#076f64">Unsubscribe</a>` : ""}<br>
${esc(platform.name)} by Timzee Corp &middot; <a href="${platform.url}" style="color:#076f64">${platform.url.replace("https://","")}</a></p>
</div></div></body></html>`;
  const text = `${heading}\n\n${intro}\n\n` +
    steps.map(([t,u,d],i)=>`${i+1}. ${t} — ${d}\n   ${u}`).join("\n") +
    `\n\n${ctaLabel}: ${ctaUrl}\n\nNeed help? Reply to this email or contact support@timzee-corp.cc.cd. We will never ask for your password by email.\n\n${reason}\nManage email preferences: ${settingsUrl}` +
    (unsubscribeUrl ? `\nUnsubscribe: ${unsubscribeUrl}` : "") +
    `\n${platform.name} by Timzee Corp · ${platform.url}`;
  return {html, text};
}
function welcomeEmail({name, platformKey = "blipmood", unsubscribeUrl = null} = {}) {
  const platform = PLATFORMS[platformKey] || PLATFORMS.blipmood;
  const first = String(name || "").trim().split(/\s+/)[0].slice(0, 40);
  return { subject: `You're all set${first ? ", " + first : ""} — welcome to ${platform.name}`,
    ...shell({platform,
      heading: `You're all set${first ? ", " + first : ""}.`,
      intro: `Welcome to the ${platform.name} family — we're glad you're here. Your account is ready. Here are three good first steps:`,
      steps: platform.steps, ctaLabel: `Open ${platform.name}`, ctaUrl: platform.url,
      unsubscribeUrl, settingsUrl: "https://blipmood.netlify.app/settings.html#notifications",
      reason: `You are receiving this because you created a ${platform.name} account.`}) };
}
function newYearEmail({name, year = 2027, platformKey = "blipmood", unsubscribeUrl = null} = {}) {
  const platform = PLATFORMS[platformKey] || PLATFORMS.blipmood;
  const first = String(name || "").trim().split(/\s+/)[0].slice(0, 40);
  return { subject: `Happy New Year — new live Spaces features are ready on your ${platform.name} account`,
    ...shell({platform,
      heading: `Happy New Year${first ? ", " + first : ""}.`,
      intro: `We wish you a healthy, successful ${year}. This is a service update about your ${platform.name} account: live Spaces has been improved since you last visited, with a main speaker spotlight, room cover pictures, frames, live gifts and gift wall, live chat, reactions, speaking requests and a mini-player while browsing. No action is required. Your account remains as you left it.`,
      steps: platform.steps, ctaLabel: `Open live Spaces`, ctaUrl: "https://blipmood.netlify.app/spaces.html",
      unsubscribeUrl, settingsUrl: "https://blipmood.netlify.app/settings.html#notifications",
      reason: `You are receiving this seasonal greeting because you have a ${platform.name} account and opted in to community email updates.`}) };
}
module.exports = {PLATFORMS, welcomeEmail, newYearEmail};
