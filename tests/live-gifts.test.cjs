const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');
test('gift catalogue prices and receiver split',async()=>{
 const {GIFTS,receiverQb}=await import('../assets/js/live-gifts.mjs');
 assert.equal(GIFTS.length,9);
 assert.deepEqual(GIFTS.map(g=>g.qb),[2,5,25,50,100,200,1500,5000,10000]);
 assert.deepEqual(GIFTS.map(receiverQb),[1,2,12,25,50,100,750,2500,5000]);
 for(const g of GIFTS){assert.ok(fs.existsSync(g.video),g.video);assert.ok(fs.existsSync(g.thumb),g.thumb)}
});
test('spaces gift UI and broadcast hook',()=>{
 const html=fs.readFileSync('spaces.html','utf8'),js=fs.readFileSync('assets/js/live-spaces.mjs','utf8');
 assert.match(html,/giftGrid/);assert.match(html,/Demo prototype/);assert.match(html,/giftSend/);assert.match(html,/giftHistory/);assert.match(html,/giftTopup/);
 assert.match(js,/topic:"gifts"/);assert.match(js,/blipmood:gift-received/);
});
test('migration has RLS and atomic RPC',()=>{
 const sql=fs.readFileSync('supabase/migrations/20261226140500_live_gifts_prototype.sql','utf8');
 assert.match(sql,/enable row level security/);assert.match(sql,/send_live_gift/);assert.match(sql,/insufficient QB/);
});
