const assert = require("node:assert");
const fs = require("node:fs");
const {welcomeEmail, newYearEmail, PLATFORMS} = require("../netlify/functions/_lib/email-templates.js");
const unsub = "https://blipmood.netlify.app/unsubscribe.html?token=x";
for (const mail of [welcomeEmail({name:"Timzee Test",unsubscribeUrl:unsub}),
                    newYearEmail({name:"Timzee Test",unsubscribeUrl:unsub})]) {
  assert.ok(mail.subject.length > 5);
  assert.ok(mail.html.includes("blipmood-wordmark-dark.png"), "logo");
  assert.ok(mail.html.includes("#076f64"), "brand teal");
  assert.ok(mail.html.includes("Unsubscribe"), "unsubscribe html");
  assert.ok(mail.text.includes("Unsubscribe: " + unsub), "unsubscribe text");
  assert.ok(!/password/i.test(mail.subject));
  assert.ok(mail.text.includes("never ask for your password"));
  assert.ok(mail.html.includes("max-width:560px"), "mobile width");
}
assert.ok(welcomeEmail({}).subject.includes("welcome to Blipmood"));
assert.ok(newYearEmail({year:2027}).subject.includes("Happy New Year"));
for (const k of ["pdf_exam","jar"]) assert.ok(PLATFORMS[k].steps.length === 3);
const worker = fs.readFileSync("netlify/functions/email-worker.js","utf8");
assert.ok(worker.includes('"new_year_greeting"') && worker.includes("community_digest"));
const sql = fs.readFileSync("supabase/migrations/20270102010000_welcome_new_year_email.sql","utf8");
assert.ok(sql.includes("enabled boolean not null default false"), "campaign paused default");
assert.ok(sql.includes("p_dry_run boolean default true"), "dry-run default");
assert.ok(sql.includes("community_digest = true"), "opt-in only");
console.log("email-welcome-new-year: all assertions passed");
