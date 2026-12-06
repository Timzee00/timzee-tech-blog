const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const helper = import("../assets/js/data/keyset-pages.mjs");

test("keyset pagination retrieves every row beyond common PostgREST page caps", async () => {
  const { fetchAllKeysetRows } = await helper;
  const source = Array.from({ length: 1207 }, (_, index) => ({
    id: String(1207 - index).padStart(5, "0"),
    value: index
  }));
  const calls = [];
  const rows = await fetchAllKeysetRows(async ({ cursor, limit }) => {
    calls.push({ cursor, limit });
    // Simulate a server-side max_rows setting lower than the requested limit.
    const page = source.filter(row => cursor === null || row.id < cursor).slice(0, Math.min(limit, 100));
    calls[calls.length - 1].returned = page.length;
    return { data: page, error: null };
  }, {
    pageSize: 250,
    cursorForRow: row => row.id
  });

  assert.equal(rows.length, 1207);
  assert.deepEqual(rows.map(row => row.id), source.map(row => row.id));
  assert.equal(calls.length, 14, "short server-capped pages must continue until an empty page");
  assert.equal(calls[0].cursor, null);
  assert.equal(calls[1].cursor, "01108");
  assert.equal(calls[12].cursor, "00008");
  assert.equal(calls[13].cursor, "00001");
  assert.equal(calls[12].returned, 7);
  assert.equal(calls[13].returned, 0);
});

test("keyset pagination returns an empty result without extra requests", async () => {
  const { fetchAllKeysetRows } = await helper;
  let calls = 0;
  const rows = await fetchAllKeysetRows(async () => {
    calls += 1;
    return { data: [], error: null };
  }, { cursorForRow: row => row.id });
  assert.deepEqual(rows, []);
  assert.equal(calls, 1);
});

test("keyset pagination propagates backend errors instead of treating them as empty data", async () => {
  const { fetchAllKeysetRows } = await helper;
  const failure = Object.assign(new Error("RLS denied"), { code: "42501" });
  await assert.rejects(
    fetchAllKeysetRows(async () => ({ data: null, error: failure }), {
      cursorForRow: row => row.id
    }),
    error => error === failure && error.code === "42501"
  );
});

test("a non-empty page without a usable cursor fails rather than looping", async () => {
  const { fetchAllKeysetRows } = await helper;
  await assert.rejects(
    fetchAllKeysetRows(async () => ({ data: [{ id: "" }], error: null }), {
      pageSize: 1,
      cursorForRow: row => row.id
    }),
    /without a usable cursor/
  );
});

test("repeated cursors are detected before duplicate pages can loop forever", async () => {
  const { fetchAllKeysetRows } = await helper;
  let calls = 0;
  await assert.rejects(
    fetchAllKeysetRows(async () => {
      calls += 1;
      return { data: [{ id: "same" }], error: null };
    }, {
      pageSize: 1,
      maxPages: 10,
      cursorForRow: row => row.id
    }),
    /repeated a cursor/
  );
  assert.equal(calls, 2);
});

test("pagination stops at the explicit safety limit", async () => {
  const { fetchAllKeysetRows } = await helper;
  let calls = 0;
  await assert.rejects(
    fetchAllKeysetRows(async () => {
      calls += 1;
      return { data: [{ id: String(calls) }], error: null };
    }, {
      pageSize: 1,
      maxPages: 3,
      cursorForRow: row => row.id
    }),
    /exceeded the safety limit of 3 pages/
  );
  assert.equal(calls, 3);
});

test("pagination validates page size before making a request", async () => {
  const { fetchAllKeysetRows } = await helper;
  let called = false;
  await assert.rejects(
    fetchAllKeysetRows(async () => {
      called = true;
      return { data: [], error: null };
    }, { pageSize: 1001, cursorForRow: row => row.id }),
    /pageSize must be an integer/
  );
  assert.equal(called, false);
});

test("chat startup uses keyset pages for preferences, friendships and group memberships", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../assets/js/chat-v2.js"), "utf8");
  assert.match(source, /fetchAllKeysetRows/);
  assert.match(source, /chat_personal_views[\s\S]*?\.order\("thread_id",\{ascending:false\}\)[\s\S]*?\.lt\("thread_id",cursor\)/);
  assert.match(source, /friendships[\s\S]*?\.order\("id",\{ascending:false\}\)[\s\S]*?\.lt\("id",cursor\)/);
  assert.match(source, /chat_members[\s\S]*?\.select\("id,thread_id[\s\S]*?\.order\("id",\{ascending:false\}\)[\s\S]*?\.lt\("id",cursor\)/);
  assert.match(source, /fetchAllKeysetRows\([\s\S]*?get_my_direct_message_partners/);
  assert.doesNotMatch(source, /\.limit\(250\)/);
});
