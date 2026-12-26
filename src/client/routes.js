// Routes view: the encounter table (normal) / cards (soullink), the Pokémon
// picker, status/nickname editing, drag-to-reorder, and encounter persistence.
import {
  $,
  el,
  input,
  icon,
  iconBtn,
  toast,
  renderSprite,
  routesArea,
  softDelete,
} from "./dom.js";
import { state, runHeaders } from "./state.js";
import { api, CLIENT_ID } from "./api.js";
import {
  displayName,
  spriteUrl,
  resolvePokemon,
  filterPokedex,
  hasEvolution,
} from "./pokedex.js";
import { closeAllCombos, positionCombo } from "./combo.js";
import { recomputeDupes, applyDupeBadges, playerLabel, getDupe } from "./dupes.js";
import { MANUAL_STATUSES, STATUS_LABELS, STATUS_COLORS } from "./constants.js";
import { showInfo, evolve } from "./info.js";

let dragEl = null;
let pendingRoutesRefresh = false;

export async function loadRoutesData() {
  pendingRoutesRefresh = false;
  if (!state.activeRunId) {
    state.routes = [];
    renderRoutes();
    return;
  }
  // Skeleton while fetching — but only when there's nothing on screen yet
  // (initial load / run switch), never over content during a live refresh.
  if (!routesArea.querySelector("[data-route-id]")) renderSkeleton();
  try {
    state.routes = await api(`/api/runs/${state.activeRunId}/routes`, {
      headers: runHeaders(),
    });
  } catch (err) {
    toast(err.message, "error");
    state.routes = [];
  }
  renderRoutes();
}

function renderSkeleton() {
  routesArea.innerHTML = "";
  const wrap = el("div", "skeleton-rows");
  for (let i = 0; i < 4; i++) {
    const row = el("div", "skeleton-row");
    row.append(el("div", "sk sk-name"), el("div", "sk sk-sprite"), el("div", "sk sk-wide"));
    wrap.appendChild(row);
  }
  routesArea.appendChild(wrap);
}

/** WS told us routes changed — refetch, but never clobber an in-progress edit. */
export function refreshRoutes() {
  const ae = document.activeElement;
  if (ae && ae.closest && ae.closest("#routes-area")) {
    pendingRoutesRefresh = true;
    return;
  }
  loadRoutesData();
}
routesArea.addEventListener("focusout", () => {
  setTimeout(() => {
    const ae = document.activeElement;
    if (pendingRoutesRefresh && !(ae && ae.closest && ae.closest("#routes-area")))
      loadRoutesData();
  }, 120);
});

const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)");

/** Full re-render with a soft cross-fade where supported. */
export function renderRoutes() {
  if (document.startViewTransition && !REDUCED_MOTION.matches)
    document.startViewTransition(paintRoutes);
  else paintRoutes();
}

function paintRoutes() {
  routesArea.innerHTML = "";
  if (!state.session) return;
  if (!state.routes.length) {
    const empty = el("p", "empty-note");
    empty.textContent = "No routes yet. Add the first place you can catch something.";
    routesArea.appendChild(empty);
  } else if (state.session.mode === "soullink") {
    const cards = el("div", "cards");
    for (const route of state.routes) cards.appendChild(buildSoullinkCard(route));
    routesArea.appendChild(cards);
    enableDrag(cards, ".route-card");
  } else {
    const wrap = el("div", "table-wrap");
    const table = el("table", "routes-table");
    table.innerHTML = `<thead><tr>
      <th class="col-route">Route</th><th class="col-sprite"></th>
      <th class="col-pokemon">Pokémon</th><th class="col-nick">Nickname</th>
      <th class="col-status">Status</th><th class="col-actions"></th></tr></thead>`;
    const tbody = el("tbody");
    for (const route of state.routes) tbody.appendChild(buildNormalRow(route));
    table.appendChild(tbody);
    wrap.appendChild(table);
    routesArea.appendChild(wrap);
    enableDrag(tbody, "tr");
  }
  renderRunStats();
  recomputeDupes();
}

/** Header chips summarizing the active run, computed from local state so they
 *  update in the same paint as any encounter edit. */
export function renderRunStats() {
  const host = $("#run-stats");
  if (!host) return;
  const counts = { caught: 0, boxed: 0, fainted: 0, missed: 0, bro_failed: 0 };
  for (const route of state.routes)
    for (const e of route.encounters) if (e.status) counts[e.status]++;
  host.innerHTML = "";
  const bar = el("div", "tally");
  for (const [status, n] of Object.entries(counts)) {
    if (!n) continue;
    const seg = el("i");
    seg.style.flexGrow = n;
    seg.style.background = STATUS_COLORS[status];
    bar.appendChild(seg);
  }
  const chips = el("div", "stat-chips");
  host.append(bar, chips);
  const chip = (status, always = false) => {
    const n = counts[status];
    if (!n && !always) return;
    const c = el("span", "stat-chip");
    c.dataset.status = status;
    const dot = el("i", "stat-dot");
    dot.style.background = STATUS_COLORS[status];
    const num = el("b");
    num.textContent = n;
    const label = el("span");
    label.textContent = STATUS_LABELS[status];
    c.append(dot, num, label);
    chips.appendChild(c);
  };
  chip("caught", true);
  chip("boxed");
  chip("fainted");
  chip("missed");
  chip("bro_failed");
  renderParty();
}

const isAlive = (e) => e?.status === "caught" && !!e.pokemon_id;

/** Compact sprite strip of the living team; in soullink one tile per linked
 *  pair (player 1 left, player 2 right), so it's clear who falls with whom. */
function renderParty() {
  const host = $("#party-strip");
  if (!host) return;
  const soullink = state.session?.mode === "soullink";
  const alive = state.routes.filter((r) => r.encounters.some(isAlive));
  host.hidden = !alive.length;
  host.innerHTML = "";
  if (!alive.length) return;
  const label = el("h2", "party-label");
  label.textContent = soullink ? "Pairs" : "Team";
  const count = el("span");
  count.textContent = alive.length;
  label.appendChild(count);
  const mons = el("div", "party-mons");
  for (const route of alive) {
    if (!soullink) {
      mons.appendChild(partyMon(route.encounters.find(isAlive), route));
      continue;
    }
    const pair = el("div", "party-pair");
    pair.setAttribute("role", "group");
    pair.setAttribute("aria-label", route.name);
    const [first, second] = [0, 1].map((slot) =>
      partyMon(route.encounters.find((e) => e.slot === slot), route, slot),
    );
    pair.append(first, icon("link"), second);
    mons.appendChild(pair);
  }
  host.append(label, mons);
}

/** One Pokémon in the strip; `slot` is set for soullink partners, where the
 *  side may still be uncaught or no longer alive. */
function partyMon(e, route, slot) {
  const item = el("div", "party-mon");
  const box = el("div", "mon");
  const name = el("span", "party-name");
  const who = slot == null ? "" : ` · ${playerLabel(slot)}`;
  if (e?.pokemon_id) {
    name.textContent = e.nickname || displayName(e.pokemon_name);
    const img = document.createElement("img");
    img.src = e.sprite_url || spriteUrl(e.pokemon_id);
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    box.appendChild(img);
  } else name.textContent = "No partner";
  const out = !isAlive(e);
  if (out) item.classList.add("out");
  const status = out && e?.status ? ` (${STATUS_LABELS[e.status]})` : "";
  item.title = `${name.textContent}${status} — ${route.name}${who}`;
  item.append(box, name);
  return item;
}

// ---- Drag-to-reorder ----
function dragHandle() {
  const h = el("span", "drag-handle");
  h.appendChild(icon("grip"));
  h.title = "Drag to reorder";
  h.draggable = true;
  h.addEventListener("dragstart", (e) => {
    dragEl = h.closest("[data-route-id]");
    if (!dragEl) return;
    dragEl.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragEl.dataset.routeId);
    try {
      e.dataTransfer.setDragImage(dragEl, 12, 12);
    } catch {
      /* ignore */
    }
  });
  h.addEventListener("dragend", () => {
    if (dragEl) dragEl.classList.remove("dragging");
    dragEl = null;
    persistOrder();
  });
  return h;
}

function enableDrag(container, itemSelector) {
  container.addEventListener("dragover", (e) => {
    if (!dragEl || !container.contains(dragEl)) return;
    e.preventDefault();
    const after = dragAfter(container, itemSelector, e.clientY);
    if (after == null) container.appendChild(dragEl);
    else if (after !== dragEl) container.insertBefore(dragEl, after);
  });
}

function dragAfter(container, itemSelector, y) {
  const items = [...container.querySelectorAll(`${itemSelector}:not(.dragging)`)];
  let closest = { offset: -Infinity, el: null };
  for (const child of items) {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) closest = { offset, el: child };
  }
  return closest.el;
}

async function persistOrder() {
  const ids = [...routesArea.querySelectorAll("[data-route-id]")].map((node) =>
    Number(node.dataset.routeId),
  );
  if (!ids.length) return;
  const order = new Map(ids.map((id, i) => [id, i]));
  state.routes.sort((a, b) => order.get(a.id) - order.get(b.id));
  try {
    await api(`/api/runs/${state.activeRunId}/reorder`, {
      method: "PUT",
      body: JSON.stringify({ order: ids }),
      headers: runHeaders(),
    });
  } catch (err) {
    toast(err.message, "error");
    loadRoutesData();
  }
}

function rerenderRoute(routeId) {
  const route = state.routes.find((r) => r.id === routeId);
  const old = routesArea.querySelector(`[data-route-id="${routeId}"]`);
  if (!route || !old) return;
  old.replaceWith(
    state.session.mode === "soullink"
      ? buildSoullinkCard(route)
      : buildNormalRow(route),
  );
  renderRunStats();
  applyDupeBadges();
}

function buildNormalRow(route) {
  const enc = route.encounters[0];
  const tr = el("tr");
  tr.dataset.routeId = route.id;
  if (enc?.status) tr.dataset.status = enc.status;

  const nameTd = el("td", "route-name-cell");
  const nameWrap = el("div", "route-name-wrap");
  nameWrap.appendChild(dragHandle());
  nameWrap.appendChild(routeNameInput(route));
  nameTd.appendChild(nameWrap);

  const spriteTd = el("td", "col-sprite");
  const box = el("div", "sprite-box");
  if (enc) box.dataset.encId = enc.id;
  renderSprite(box, enc?.sprite_url);
  spriteTd.appendChild(box);

  const pokeTd = el("td", "pokemon-cell");
  pokeTd.appendChild(buildEncounterPicker(enc, box));

  const nickTd = el("td", "nick-cell");
  nickTd.appendChild(nickInput(enc));

  const statusTd = el("td", "col-status");
  statusTd.appendChild(statusControl(enc));

  const actionsTd = el("td", "col-actions");
  actionsTd.append(...encActions(enc), deleteRouteBtn(route));

  tr.append(nameTd, spriteTd, pokeTd, nickTd, statusTd, actionsTd);
  return tr;
}

function buildSoullinkCard(route) {
  const card = el("div", "route-card");
  card.dataset.routeId = route.id;

  const head = el("div", "card-head");
  head.appendChild(dragHandle());
  head.appendChild(routeNameInput(route));
  head.appendChild(deleteRouteBtn(route));
  card.appendChild(head);

  const body = el("div", "card-body");
  for (const slot of [0, 1]) {
    if (slot === 1) body.appendChild(linkNode(route));
    const enc = route.encounters.find((e) => e.slot === slot);
    const panel = el("div", "enc-panel");
    if (enc?.status) panel.dataset.status = enc.status;

    const label = el("div", "enc-player");
    label.textContent = playerLabel(slot);

    const top = el("div", "enc-top");
    const fields = el("div", "enc-fields");
    const box = el("div", "sprite-box");
    if (enc) box.dataset.encId = enc.id;
    renderSprite(box, enc?.sprite_url);
    fields.append(buildEncounterPicker(enc, box), nickInput(enc));
    top.append(box, fields);

    const statusRow = el("div", "enc-status-row");
    statusRow.append(statusControl(enc), ...encActions(enc));

    panel.append(label, top, statusRow);
    body.appendChild(panel);
  }
  card.appendChild(body);
  return card;
}

/** The chain between two linked encounters; broken once either side is lost. */
function linkNode(route) {
  const lost = route.encounters.some((e) =>
    ["fainted", "missed", "bro_failed"].includes(e.status),
  );
  const node = el("div", "link-node" + (lost ? " broken" : ""));
  node.appendChild(icon(lost ? "unlink" : "link"));
  return node;
}

function routeNameInput(route) {
  const i = input(route.name, "Route name");
  i.classList.add("route-name");
  i.setAttribute("aria-label", "Route name");
  i.addEventListener("change", async () => {
    const prev = route.name;
    const name = i.value.trim() || route.name;
    i.value = name;
    route.name = name; // optimistic
    try {
      await api(`/api/routes/${route.id}`, {
        method: "PUT",
        body: JSON.stringify({ name }),
        headers: runHeaders(),
      });
      flashSaved(route.id);
    } catch (err) {
      route.name = prev;
      i.value = prev;
      toast(err.message, "error");
    }
  });
  return i;
}

function nickInput(enc) {
  const i = input(enc?.nickname || "", "Nickname");
  i.classList.add("nick");
  i.setAttribute("aria-label", "Nickname");
  i.disabled = !enc;
  i.addEventListener("change", () =>
    patchEncounter(enc, { nickname: i.value.trim() || null }),
  );
  return i;
}

function statusOptions(enc) {
  const opts = [["", "—"], ...MANUAL_STATUSES.map((s) => [s, STATUS_LABELS[s]])];
  if (enc?.status === "bro_failed") opts.push(["bro_failed", STATUS_LABELS.bro_failed]);
  return opts;
}

/** Colored status pill: click opens a popup menu; ↑/↓ cycles directly. */
function statusControl(enc) {
  const btn = el("button", "status-pill");
  btn.type = "button";
  btn.disabled = !enc;
  const cur = enc?.status || "";
  btn.dataset.status = cur;
  const dot = el("i", "stat-dot");
  dot.style.background = STATUS_COLORS[cur] || "var(--muted)";
  const label = el("span", "pill-label");
  label.textContent = cur ? STATUS_LABELS[cur] : "—";
  btn.append(dot, label, icon("chevron"));
  btn.title = "Status";
  btn.setAttribute("aria-label", `Status: ${cur ? STATUS_LABELS[cur] : "none"}`);
  btn.addEventListener("click", () => openStatusMenu(btn, enc));
  btn.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    ev.preventDefault();
    const opts = statusOptions(enc).map(([v]) => v);
    const i = opts.indexOf(enc?.status || "");
    const next = opts[(i + (ev.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length];
    patchEncounter(enc, { status: next || null });
  });
  return btn;
}

function openStatusMenu(btn, enc) {
  closeAllCombos();
  const list = el("ul", "combo-list status-menu");
  for (const [v, l] of statusOptions(enc)) {
    const li = el("li", "combo-item" + ((enc?.status || "") === v ? " active" : ""));
    const dot = el("i", "stat-dot");
    dot.style.background = STATUS_COLORS[v] || "var(--muted)";
    const name = el("span");
    name.textContent = l;
    li.append(dot, name);
    li.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      closeAllCombos();
      if ((enc?.status || "") !== v) patchEncounter(enc, { status: v || null });
    });
    list.appendChild(li);
  }
  document.body.appendChild(list);
  positionCombo(btn, list);
}

function encActions(enc) {
  const has = !!enc?.pokemon_id;
  const infoBtn = iconBtn("info", "Base stats & abilities");
  infoBtn.disabled = !has;
  infoBtn.addEventListener("click", () => showInfo(enc));
  const evolveBtn = iconBtn("evolve", "Evolve");
  evolveBtn.disabled = !has;
  evolveBtn.addEventListener("click", () => evolve(enc));
  // No evolution data on hand at render time — check async and disable if the
  // Pokémon has nothing further to evolve into.
  if (has)
    hasEvolution(enc.pokemon_id).then((can) => {
      if (!can) {
        evolveBtn.disabled = true;
        evolveBtn.title = "No further evolution";
      }
    });
  return [infoBtn, evolveBtn];
}

function deleteRouteBtn(route) {
  const b = iconBtn("trash", "Delete route", "del");
  b.addEventListener("click", () => {
    const idx = state.routes.findIndex((r) => r.id === route.id);
    if (idx < 0) return;
    // Disappear instantly; the DELETE fires only after the undo window
    // (keepalive so it still lands if the tab closes first).
    state.routes.splice(idx, 1);
    if (state.routes.length) {
      routesArea.querySelector(`[data-route-id="${route.id}"]`)?.remove();
      renderRunStats();
    } else renderRoutes(); // shows the empty note
    softDelete({
      label: `Deleted "${route.name}"`,
      commit: () =>
        fetch(`/api/routes/${route.id}`, {
          method: "DELETE",
          headers: { ...runHeaders(), "x-client-id": CLIENT_ID },
          keepalive: true,
        }),
      restore: () => {
        state.routes.splice(Math.min(idx, state.routes.length), 0, route);
        renderRoutes();
      },
    });
  });
  return b;
}

const ENC_FIELDS = ["pokemon_id", "pokemon_name", "sprite_url", "nickname", "status"];
const encEquals = (a, b) => a && b && ENC_FIELDS.every((k) => a[k] === b[k]);

/** Optimistic update: apply locally + re-render immediately, send the PUT in
 *  the background, reconcile with the server response, roll back on error. */
export async function patchEncounter(enc, fields) {
  if (!enc) return;
  const before = { ...enc };
  Object.assign(enc, fields);

  // Predict the soullink partner-status propagation the server will do, so
  // the card updates in one paint instead of after the round trip.
  let partner = null;
  let partnerBefore = null;
  if ("status" in fields && state.session?.mode === "soullink") {
    const route = state.routes.find((r) => r.id === enc.route_id);
    partner = route?.encounters.find((e) => e.slot !== enc.slot) || null;
    const st = fields.status;
    const ps =
      st === "fainted" || st === "missed"
        ? "bro_failed"
        : st === "boxed"
          ? "boxed"
          : st === "caught" && partner?.status === "boxed"
            ? "caught"
            : null;
    if (partner && ps) {
      partnerBefore = { ...partner };
      partner.status = ps;
    } else {
      partner = null;
    }
  }
  rerenderRoute(enc.route_id);
  recomputeDupes(); // background — don't block the paint

  try {
    const res = await api(`/api/encounters/${enc.id}`, {
      method: "PUT",
      body: JSON.stringify(fields),
      headers: runHeaders(),
    });
    // Only re-render if the server result differs from the optimistic state
    // (it normally won't — this avoids stealing focus mid-edit).
    const cur = state.routes
      .find((r) => r.id === res.encounter.route_id)
      ?.encounters.find((e) => e.id === res.encounter.id);
    const clean =
      encEquals(cur, res.encounter) && (!res.partner || encEquals(partner, res.partner));
    applyEncounter(res.encounter);
    if (res.partner) applyEncounter(res.partner);
    if (!clean) {
      rerenderRoute(res.encounter.route_id);
      recomputeDupes();
    }
    flashSaved(enc.route_id);
  } catch (err) {
    Object.assign(enc, before);
    if (partner && partnerBefore) Object.assign(partner, partnerBefore);
    rerenderRoute(enc.route_id);
    recomputeDupes();
    toast(err.message, "error");
  }
}

/** Brief green pulse on a route's row/card once its write is confirmed. */
function flashSaved(routeId) {
  const node = routesArea.querySelector(`[data-route-id="${routeId}"]`);
  if (!node) return;
  node.classList.remove("saved-flash");
  void node.offsetWidth; // restart the animation
  node.classList.add("saved-flash");
}

function applyEncounter(e) {
  const route = state.routes.find((r) => r.id === e.route_id);
  if (!route) return;
  const i = route.encounters.findIndex((x) => x.id === e.id);
  // Merge in place — row controls hold references to these objects, and a
  // replacement would leave them mutating a stale copy (breaking the next
  // optimistic update).
  if (i >= 0) Object.assign(route.encounters[i], e);
  else route.encounters.push(e);
}

// ---- Pokémon picker (custom dropdown with sprite thumbnails) ----
function buildEncounterPicker(enc, spriteBox) {
  const wrap = el("div", "combo");
  const inp = input(enc?.pokemon_name ? displayName(enc.pokemon_name) : "", "Pick or type…");
  inp.setAttribute("aria-label", "Pokémon");
  inp.disabled = !enc;
  wrap.appendChild(inp);

  let list = null;
  let filtered = [];
  let activeIdx = -1;
  let committed = enc?.pokemon_name ? displayName(enc.pokemon_name) : "";

  const closeList = () => {
    if (list) list.remove();
    list = null;
    filtered = [];
    activeIdx = -1;
  };
  const positionList = () => {
    if (list) positionCombo(inp, list);
  };
  const commit = async (entry, rawText) => {
    let fields;
    if (entry) {
      committed = entry.display;
      inp.value = entry.display;
      renderSprite(spriteBox, spriteUrl(entry.id));
      fields = {
        pokemon_id: entry.id,
        pokemon_name: entry.apiName,
        sprite_url: spriteUrl(entry.id),
      };
    } else if (rawText) {
      committed = rawText;
      renderSprite(spriteBox, null);
      fields = { pokemon_id: null, pokemon_name: rawText, sprite_url: null };
    } else {
      committed = "";
      renderSprite(spriteBox, null);
      fields = { pokemon_id: null, pokemon_name: null, sprite_url: null };
    }
    if ((entry || rawText) && !enc.status) fields.status = "caught";
    closeList();
    await patchEncounter(enc, fields);
    if (entry) {
      const info = getDupe(enc.id);
      if (info) {
        const who = state.session?.mode === "soullink" ? ` (${playerLabel(info.slot)})` : "";
        toast(
          `Dupe! ${entry.display}'s evolution line is already an encounter on ${info.routeName}${who}.`,
          "warn",
        );
      }
    }
  };
  const setActive = (idx) => {
    if (!list) return;
    const items = [...list.children];
    if (!items.length) return;
    activeIdx = (idx + items.length) % items.length;
    items.forEach((li, i) => li.classList.toggle("active", i === activeIdx));
    items[activeIdx].scrollIntoView({ block: "nearest" });
  };
  const renderList = () => {
    const q = inp.value.trim().toLowerCase();
    filtered = q ? filterPokedex(q) : [];
    closeAllCombos();
    list = null;
    if (!filtered.length) return;
    list = el("ul", "combo-list");
    filtered.forEach((e, i) => {
      const li = el("li", "combo-item" + (i === 0 ? " active" : ""));
      const img = document.createElement("img");
      img.className = "combo-sprite";
      img.src = spriteUrl(e.id);
      img.alt = "";
      img.loading = "lazy";
      const name = el("span");
      name.textContent = e.display;
      const idTag = el("span", "combo-id");
      idTag.textContent = `#${e.id}`;
      li.append(img, name, idTag);
      li.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        commit(e);
      });
      list.appendChild(li);
    });
    document.body.appendChild(list);
    activeIdx = 0;
    positionList();
  };

  inp.addEventListener("focus", () => {
    if (inp.value.trim()) renderList();
  });
  inp.addEventListener("input", renderList);
  inp.addEventListener("keydown", (ev) => {
    if (!list) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setActive(activeIdx + 1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setActive(activeIdx - 1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (filtered[activeIdx]) commit(filtered[activeIdx]);
    } else if (ev.key === "Escape") {
      closeList();
    }
  });
  inp.addEventListener("blur", () => {
    setTimeout(() => {
      closeList();
      const text = inp.value.trim();
      if (text === committed) return;
      if (!text) return commit(null, "");
      const hit = resolvePokemon(text);
      commit(hit, hit ? null : text);
    }, 120);
  });

  return wrap;
}
