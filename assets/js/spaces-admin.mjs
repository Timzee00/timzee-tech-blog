// Live Spaces admin: gift catalogue, platform gift switch, report inbox,
// rooms and gift history. Loaded by admin/dashboard.html (Live Spaces tab).
// Same Supabase client pattern as admin.js. Every section fails on its own
// with a plain message, so a not-yet-applied migration never breaks the
// rest of the dashboard. Staff authorization is enforced server-side by
// the spaces_admin_* RPCs / RLS; this UI never trusts a browser role.
import { supabase as supabaseClient } from "./supabase.js";

const supabase = supabaseClient || window.supabase;
const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString("en-NG");
const shortId = id => (id ? String(id).slice(0, 8) + "…" : "—");
const when = value => {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString("en-NG");
};
const el = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  if (text) node.textContent = String(text);
  if (className) node.className = className;
  return node;
};
const button = (label, onClick, className = "btn ghost sm") => {
  const b = el("button", label, className);
  b.type = "button";
  b.addEventListener("click", () => void onClick(b));
  return b;
};

let loaded = false;
let gifts = [];

function setStatus(text, tone = "") {
  const node = $("spacesAdminStatus");
  if (!node) return;
  node.textContent = text;
  node.dataset.tone = tone;
}
function sectionError(containerId, what, error) {
  const box = $(containerId);
  if (!box) return;
  box.replaceChildren(el("p",
    what + " is not available yet. If the Live Spaces migration has not been applied, apply it and refresh. (" +
    (error?.message || "unknown error") + ")", "spaces-admin-error"));
}
async function rpc(name, args) {
  if (!supabase) throw new Error("Supabase client failed to initialize.");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

// ---------- Platform gifts on/off ----------
async function setPlatformGifts(enabled, btn) {
  if (!confirm((enabled ? "Turn live gifts ON" : "Turn live gifts OFF") + " for the whole platform?")) return;
  btn.disabled = true;
  try {
    await rpc("admin_spaces_set_gifts_enabled", { p_enabled: enabled });
    setStatus("Platform gifts are now " + (enabled ? "ON." : "OFF."), "ok");
    const box = $("spacesAdminGiftsToggle");
    if (box) box.checked = enabled;
  } catch (error) {
    setStatus("Could not change the platform gift switch: " + (error.message || error) +
      " — the admin_spaces_set_gifts_enabled migration may not be applied yet.", "error");
  } finally { btn.disabled = false; }
}

// ---------- Gift catalogue ----------
function fillGiftForm(gift) {
  const form = $("spacesAdminGiftForm");
  if (!form) return;
  form.elements.id.value = gift?.id || "";
  form.elements.name.value = gift?.name || "";
  form.elements.price_qb.value = gift?.price_qb ?? gift?.qb ?? "";
  form.elements.tier.value = gift?.tier ?? "";
  form.elements.host_share_pct.value =
    gift?.host_share_bps != null ? gift.host_share_bps / 100 : 50;
  form.elements.video_path.value = gift?.video_path || gift?.video || "";
  form.elements.thumb_path.value = gift?.thumb_path || gift?.thumb || "";
  form.elements.sort_order.value = gift?.sort_order ?? "";
  form.elements.active.checked = gift ? gift.active !== false : true;
  $("spacesAdminGiftFormTitle").textContent = gift ? "Edit gift: " + gift.name : "Add a gift";
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function giftPayload(form) {
  const pct = Number(form.elements.host_share_pct.value);
  return {
    id: form.elements.id.value.trim(),
    name: form.elements.name.value.trim(),
    price_qb: Math.round(Number(form.elements.price_qb.value)),
    tier: form.elements.tier.value.trim() || "standard",
    host_share_bps: Number.isFinite(pct) ? Math.round(pct * 100) : 5000,
    video_path: form.elements.video_path.value.trim(),
    thumb_path: form.elements.thumb_path.value.trim() || null,
    sort_order: form.elements.sort_order.value === "" ? null : Math.round(Number(form.elements.sort_order.value)),
    active: form.elements.active.checked
  };
}
async function upsertGift(payload) {
  // Preferred: staff-checked RPC. Fallback: direct table upsert (RLS still
  // decides); retry with only the original prototype columns if the newer
  // catalogue columns are not migrated yet.
  try {
    await rpc("admin_gift_upsert", {
      p_id: payload.id, p_name: payload.name, p_price_qb: payload.price_qb,
      p_tier: payload.tier, p_host_share_bps: payload.host_share_bps,
      p_video_path: payload.video_path, p_thumb_path: payload.thumb_path,
      p_sort_order: payload.sort_order, p_active: payload.active
    });
    return;
  } catch (rpcError) {
    const { error } = await supabase.from("gift_catalogue").upsert(payload, { onConflict: "id" });
    if (!error) return;
    const minimal = {
      id: payload.id, name: payload.name,
      price_qb: payload.price_qb, video_path: payload.video_path, active: payload.active
    };
    const retry = await supabase.from("gift_catalogue").upsert(minimal, { onConflict: "id" });
    if (retry.error) throw new Error((rpcError.message || rpcError) + " / " + retry.error.message);
  }
}
async function saveGift(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = giftPayload(form);
  if (!payload.id || !payload.name || !(payload.price_qb > 0) || !payload.video_path) {
    setStatus("Gift needs an id, name, price above 0 QB and a video path.", "error");
    return;
  }
  if (payload.host_share_bps < 0 || payload.host_share_bps > 10000) {
    setStatus("Host share must be between 0% and 100%.", "error");
    return;
  }
  try {
    await upsertGift(payload);
    setStatus("Gift saved: " + payload.name + ".", "ok");
    fillGiftForm(null);
    await loadGifts();
  } catch (error) {
    setStatus("Gift could not be saved: " + (error.message || error), "error");
  }
}
async function toggleGiftActive(gift) {
  const next = gift.active === false;
  if (!confirm((next ? "Resume" : "Pause") + " gift “" + gift.name + "”?" +
    (next ? "" : " It will disappear from the gift panel."))) return;
  try {
    await upsertGift({
      id: gift.id, name: gift.name, price_qb: gift.price_qb ?? gift.qb,
      tier: gift.tier ?? null, host_share_bps: gift.host_share_bps ?? 5000,
      video_path: gift.video_path || gift.video || "",
      thumb_path: gift.thumb_path || gift.thumb || null,
      sort_order: gift.sort_order ?? null, active: next
    });
    setStatus("Gift " + (next ? "resumed" : "paused") + ": " + gift.name + ".", "ok");
    await loadGifts();
  } catch (error) {
    setStatus("Could not " + (next ? "resume" : "pause") + " the gift: " + (error.message || error), "error");
  }
}
async function deleteGift(gift) {
  if (!confirm("Delete gift “" + gift.name + "” permanently? Past gift history may block this; pausing is safer.")) return;
  try {
    try { await rpc("admin_gift_delete", { p_id: gift.id }); }
    catch {
      const { error } = await supabase.from("gift_catalogue").delete().eq("id", gift.id);
      if (error) throw error;
    }
    setStatus("Gift deleted: " + gift.name + ".", "ok");
    await loadGifts();
  } catch (error) {
    setStatus("Gift could not be deleted: " + (error.message || error) + " — try pausing it instead.", "error");
  }
}
async function loadGifts() {
  const box = $("spacesAdminGiftList");
  if (!box) return;
  try {
    let result = await supabase.from("gift_catalogue").select("*").order("sort_order", { ascending: true });
    if (result.error) result = await supabase.from("gift_catalogue").select("*");
    if (result.error) throw result.error;
    gifts = result.data || [];
    if (!gifts.length) {
      box.replaceChildren(el("p", "No gifts in the catalogue yet. Add the first one with the form above.", "hint"));
      return;
    }
    const table = el("table", "", "admin-table");
    const head = el("thead");
    const hr = el("tr");
    for (const label of ["Gift", "Price", "Tier", "Host share", "Status", "Actions"]) hr.append(el("th", label));
    head.append(hr); table.append(head);
    const body = el("tbody");
    for (const gift of gifts) {
      const row = el("tr");
      const nameCell = el("td");
      if (gift.thumb_path || gift.thumb) {
        const img = el("img", "", "spaces-admin-thumb");
        img.src = gift.thumb_path || gift.thumb; img.alt = ""; img.loading = "lazy";
        nameCell.append(img);
      }
      nameCell.append(el("strong", gift.name), el("div", gift.id, "hint"));
      const actions = el("td", "", "spaces-admin-actions");
      actions.append(
        button("Edit", () => fillGiftForm(gift)),
        button(gift.active === false ? "Resume" : "Pause", () => toggleGiftActive(gift)),
        button("Delete", () => deleteGift(gift))
      );
      row.append(
        nameCell,
        el("td", fmt(gift.price_qb ?? gift.qb) + " QB"),
        el("td", gift.tier ?? "—"),
        el("td", gift.host_share_bps != null ? (gift.host_share_bps / 100) + "%" : "50%"),
        el("td", gift.active === false ? "Paused" : "Active"),
        actions
      );
      body.append(row);
    }
    table.append(body);
    const wrap = el("div", "", "table-wrap"); wrap.append(table);
    box.replaceChildren(wrap);
  } catch (error) {
    sectionError("spacesAdminGiftList", "The gift catalogue", error);
  }
}

// ---------- Reports inbox ----------
const REPORT_ACTIONS = [
  ["warn", "Warn host"], ["end_room", "End room"], ["hide_room", "Hide room"],
  ["ban_room", "Ban from room"], ["ban_platform", "Ban from platform"],
  ["dismiss_report", "Dismiss"], ["resolve_report", "Resolve"]
];
async function moderate(args, label) {
  if (!confirm(label + "? This is recorded as a staff moderation action.")) return;
  try {
    await rpc("admin_spaces_moderate", args);
    setStatus(label + " — done.", "ok");
    await Promise.all([loadReports(), loadRooms()]);
  } catch (error) {
    setStatus(label + " failed: " + (error.message || error) +
      " — the admin_spaces_moderate migration may not be applied yet.", "error");
  }
}
async function loadReports() {
  const box = $("spacesAdminReports");
  if (!box) return;
  try {
    const { data, error } = await supabase.from("spaces_reports")
      .select("*").order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    if (!data?.length) {
      box.replaceChildren(el("p", "No Space reports. The inbox is clear.", "hint"));
      return;
    }
    const list = el("div", "", "spaces-admin-stack");
    for (const report of data) {
      const card = el("article", "", "spaces-admin-card");
      card.append(
        el("strong", (report.review_status || "pending") + " · " + when(report.created_at)),
        el("p", report.reason || "(no reason given)"),
        el("p", "Room " + shortId(report.room_id) + " · reporter " + shortId(report.reporter_id) +
          " · reported " + shortId(report.reported_id), "hint")
      );
      const actions = el("div", "", "spaces-admin-actions");
      for (const [action, label] of REPORT_ACTIONS) {
        actions.append(button(label, () =>
          moderate({ p_report: report.id, p_room: report.room_id, p_target_user: report.reported_id || null, p_action: action }, label + " (report " + shortId(report.id) + ")")));
      }
      card.append(actions);
      list.append(card);
    }
    box.replaceChildren(list);
  } catch (error) {
    sectionError("spacesAdminReports", "The reports inbox", error);
  }
}

// ---------- Rooms ----------
async function loadRooms() {
  const box = $("spacesAdminRooms");
  if (!box) return;
  try {
    const { data, error } = await supabase.from("spaces_rooms")
      .select("*").order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    if (!data?.length) {
      box.replaceChildren(el("p", "No Spaces yet.", "hint"));
      return;
    }
    const table = el("table", "", "admin-table");
    const head = el("thead"); const hr = el("tr");
    for (const label of ["Room", "Status", "Visibility", "Host", "Created", "Actions"]) hr.append(el("th", label));
    head.append(hr); table.append(head);
    const body = el("tbody");
    for (const room of data) {
      const row = el("tr");
      const hidden = room.hidden === true || room.is_hidden === true;
      const actions = el("td", "", "spaces-admin-actions");
      if (room.status !== "ended") {
        actions.append(button("End", () =>
          moderate({ p_room: room.id, p_action: "end_room" }, "End room “" + (room.title || shortId(room.id)) + "”")));
      }
      actions.append(hidden
        ? button("Unhide", () => moderate({ p_room: room.id, p_action: "unhide_room" }, "Unhide room “" + (room.title || shortId(room.id)) + "”"))
        : button("Hide", () => moderate({ p_room: room.id, p_action: "hide_room" }, "Hide room “" + (room.title || shortId(room.id)) + "”")));
      row.append(
        el("td", room.title || shortId(room.id)),
        el("td", (room.status || "—") + (hidden ? " · hidden" : "")),
        el("td", room.visibility || "—"),
        el("td", shortId(room.owner_id)),
        el("td", when(room.created_at)),
        actions
      );
      body.append(row);
    }
    table.append(body);
    const wrap = el("div", "", "table-wrap"); wrap.append(table);
    box.replaceChildren(wrap);
  } catch (error) {
    sectionError("spacesAdminRooms", "The rooms list", error);
  }
}

// ---------- Gift history ----------
async function loadGiftHistory() {
  const box = $("spacesAdminGiftHistory");
  if (!box) return;
  try {
    const { data, error } = await supabase.from("gift_events")
      .select("*").order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    if (!data?.length) {
      box.replaceChildren(el("p", "No gifts have been sent yet.", "hint"));
      return;
    }
    const table = el("table", "", "admin-table");
    const head = el("thead"); const hr = el("tr");
    for (const label of ["When", "Gift", "Price", "Host got", "Platform", "Sender → Host", "Room"]) hr.append(el("th", label));
    head.append(hr); table.append(head);
    const body = el("tbody");
    for (const event of data) {
      const row = el("tr");
      row.append(
        el("td", when(event.created_at)),
        el("td", event.gift_id + (event.quantity > 1 ? " ×" + event.quantity : "")),
        el("td", fmt(event.price_qb) + " QB"),
        el("td", fmt(event.host_qb) + " QB"),
        el("td", fmt(event.platform_qb) + " QB"),
        el("td", shortId(event.sender_id) + " → " + shortId(event.host_id)),
        el("td", shortId(event.room_id))
      );
      body.append(row);
    }
    table.append(body);
    const wrap = el("div", "", "table-wrap"); wrap.append(table);
    box.replaceChildren(wrap);
  } catch (error) {
    sectionError("spacesAdminGiftHistory", "Gift history", error);
  }
}

async function loadAll() {
  if (!supabase) {
    setStatus("Supabase client failed to initialize, so Live Spaces admin cannot load.", "error");
    return;
  }
  setStatus("Loading Live Spaces…");
  await Promise.all([loadGifts(), loadReports(), loadRooms(), loadGiftHistory()]);
  setStatus("Live Spaces loaded. Sections that are not migrated yet say so in place.");
}

function init() {
  const panel = document.querySelector('[data-panel="spaces"]');
  if (!panel) return;
  $("spacesAdminGiftForm")?.addEventListener("submit", saveGift);
  $("spacesAdminGiftReset")?.addEventListener("click", () => fillGiftForm(null));
  $("spacesAdminRefresh")?.addEventListener("click", () => void loadAll());
  $("spacesAdminGiftsOn")?.addEventListener("click", e => void setPlatformGifts(true, e.currentTarget));
  $("spacesAdminGiftsOff")?.addEventListener("click", e => void setPlatformGifts(false, e.currentTarget));
  const ensure = () => { if (!loaded) { loaded = true; void loadAll(); } };
  document.querySelector('.admin-nav button[data-tab="spaces"]')
    ?.addEventListener("click", ensure);
  if (panel.style.display === "block") ensure();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
else init();
