const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('spaces v4 cover, pin, chat and viewport',()=>{
 const html=read('spaces.html'),js=read('assets/js/live-spaces.mjs'),css=read('assets/css/live-spaces.css');
 assert.match(html,/viewport-fit=cover/);assert.match(html,/cover/i);assert.match(html,/chat/i);
 assert.match(js,/pinnedSpeakerId/);assert.match(js,/spaces_host_pin_speaker/);
 assert.match(js,/spaces_chat_messages/);assert.match(js,/blipmood:space-context/);
 assert.match(css,/overflow-x:\s*clip|minmax\(0/);
});
test('gifts v4 catalogue, drama, skip and context',()=>{
 const js=read('assets/js/live-gifts.mjs');
 assert.match(js,/gift_catalogue/);assert.match(js,/send_live_gift/);
 assert.match(js,/Skip/);assert.match(js,/prefers-reduced-motion/);
 assert.match(js,/blipmood:space-context/);
});
test('admin spaces control',()=>{
 const html=read('admin/dashboard.html'),js=read('assets/js/spaces-admin.mjs');
 assert.match(html,/Live Spaces/);assert.match(js,/admin_gift_upsert/);
 assert.match(js,/admin_spaces_moderate/);assert.match(js,/admin_spaces_set_gifts_enabled/);
});
test('migration v4 idempotent admin and moderation',()=>{
 const sql=read('supabase/migrations/20270101120000_spaces_v4_gifts_admin_moderation.sql');
 for(const s of ['cover_url','pinned_speaker_id','gift_catalogue','spaces_bans','spaces_warnings','spaces_chat_messages','admin_spaces_moderate','send_live_gift','enable row level security'])assert.match(sql,new RegExp(s,'i'),s);
});
