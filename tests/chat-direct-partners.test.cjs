const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const migrationPath = "supabase/migrations/20261206092600_direct_message_partner_lookup.sql";

test("direct-message peer lookup returns IDs through caller RLS, not message content", () => {
  const sql = read(migrationPath);
  assert.match(sql, /create or replace function public\.get_my_direct_message_partners\([\s\S]*?p_before uuid,[\s\S]*?p_limit integer/i);
  assert.match(sql, /returns table\s*\(partner_id uuid\)/i);
  assert.match(sql, /language sql\s+stable\s+security invoker/i);
  assert.match(sql, /set search_path\s*=\s*''/i);
  assert.match(sql, /dm\.sender_id = \(select auth\.uid\(\)\)[\s\S]*?dm\.recipient_id is not null/i);
  assert.match(sql, /dm\.recipient_id = \(select auth\.uid\(\)\)[\s\S]*?dm\.sender_id is not null/i);
  assert.match(sql, /\bunion\b/i, "both message directions must be combined without duplicate peers");
  assert.match(sql, /candidates\.partner_id <> \(select auth\.uid\(\)\)/i);
  assert.match(sql, /candidates\.partner_id < p_before/i);
  assert.match(sql, /order by candidates\.partner_id desc/i);
  assert.match(sql, /limit least\(greatest\(coalesce\(p_limit, 500\), 1\), 1000\)/i);
  assert.match(sql, /revoke all on function public\.get_my_direct_message_partners\(uuid, integer\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.get_my_direct_message_partners\(uuid, integer\) to authenticated/i);
  assert.match(sql, /chat_personal_clear_visibility/i, "document why SECURITY INVOKER is required");
  assert.doesNotMatch(sql, /security definer|insert into|update public\.direct_messages|delete from public\.direct_messages/i);
});

test("chat startup discovers all visible DM peers with one bounded result, not a message sample", () => {
  const client = read("assets/js/chat-v2.js");
  const start = client.indexOf("async function loadAllChatData(");
  const end = client.indexOf("async function loadThreadPreviews(", start);
  assert.ok(start >= 0 && end > start, "chat data loading must remain a clear module boundary");
  const loader = client.slice(start, end);
  assert.match(loader, /fetchAllKeysetRows\(\(\{cursor,limit\}\)=>[\s\S]*?supabase\.rpc\("get_my_direct_message_partners",\{p_before:cursor,p_limit:limit\}\)/);
  assert.match(loader, /cursorForRow:row=>row\.partner_id/);
  assert.match(loader, /directPartnerRows\.map\(row=>row\.partner_id\)/);
  assert.match(loader, /state\.personalViews\.keys\(\)/, "saved conversations without currently visible messages remain discoverable");
  assert.doesNotMatch(loader, /from\("direct_messages"\)|\.limit\(250\)/);
});
