const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const CORP="https://share.google/4QSObGwgGunRN3llb";
const TECH="https://share.google/Utq1HDeg6E3AzAFCC";
const REVIEW="https://g.page/r/Ccbc-RTMPyL8ECE/review";
test("homepage carries About Timzee Corp and Google Business links in schema and footer",()=>{
  const html=fs.readFileSync("index.html","utf8");
  for(const url of [CORP,TECH,REVIEW]) assert.ok(html.includes(url),url);
  assert.match(html,/About Timzee Corp:/);
  assert.match(html,/Salawudeen Timileyin Ayomide \(Timzee\)/);
  const ld=html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  const data=JSON.parse(ld);
  const sameAs=data.publisher.parentOrganization.sameAs;
  assert.ok(sameAs.includes(CORP)&&sameAs.includes(TECH));
});
test("build-time injector carries Google sameAs for public pages",()=>{
  const src=fs.readFileSync("scripts/inject-social-meta.mjs","utf8");
  assert.ok(src.includes(CORP)&&src.includes(TECH));
});
