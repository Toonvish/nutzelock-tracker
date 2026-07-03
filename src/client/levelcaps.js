// Level caps (gym leaders, Elite Four, …) for the active run.
import { $, el, toast, softDelete } from "./dom.js";
import { api, CLIENT_ID } from "./api.js";
import { state, runHeaders } from "./state.js";

export async function loadCaps() {
  if (!state.activeRunId) return;
  try {
    state.levelCaps = await api(`/api/runs/${state.activeRunId}/level-caps`, {
      headers: runHeaders(),
    });
  } catch {
    state.levelCaps = [];
  }
  renderCaps();
}

export function renderCaps() {
  const list = $("#caps-list");
  list.innerHTML = "";
  if (!state.levelCaps.length) {
    const empty = el("span", "caps-empty muted");
    empty.textContent = "No level caps yet — add gym leaders, Elite Four, etc.";
    list.appendChild(empty);
    return;
  }
  for (const cap of state.levelCaps) list.appendChild(buildCapChip(cap));
}

function buildCapChip(cap) {
  const chip = el("div", "cap-chip" + (cap.cleared ? " cleared" : ""));
  const name = el("span", "cap-name");
  name.textContent = cap.name;
  const lv = el("span", "cap-lv");
  lv.textContent = cap.level != null ? `Lv ${cap.level}` : "—";
  chip.append(name, lv);
  const del = el("button", "cap-del");
  del.type = "button";
  del.textContent = "×";
  del.title = "Remove";
  del.addEventListener("click", (e) => {
    e.stopPropagation();
    deleteCap(cap);
  });
  chip.append(del);
  chip.title = cap.cleared ? "Cleared — click to unmark" : "Click to mark cleared";
  chip.addEventListener("click", () => toggleCap(cap));
  return chip;
}

async function toggleCap(cap) {
  const prev = cap.cleared;
  cap.cleared = prev ? 0 : 1; // optimistic
  renderCaps();
  try {
    const updated = await api(`/api/level-caps/${cap.id}`, {
      method: "PUT",
      body: JSON.stringify({ cleared: !prev }),
      headers: runHeaders(),
    });
    Object.assign(cap, updated);
  } catch (err) {
    cap.cleared = prev;
    renderCaps();
    toast(err.message);
  }
}

function deleteCap(cap) {
  const idx = state.levelCaps.indexOf(cap);
  if (idx < 0) return;
  state.levelCaps.splice(idx, 1); // disappear instantly, commit after undo window
  renderCaps();
  softDelete({
    label: `Removed "${cap.name}"`,
    commit: () =>
      fetch(`/api/level-caps/${cap.id}`, {
        method: "DELETE",
        headers: { ...runHeaders(), "x-client-id": CLIENT_ID },
        keepalive: true,
      }),
    restore: () => {
      state.levelCaps.splice(Math.min(idx, state.levelCaps.length), 0, cap);
      renderCaps();
    },
  });
}
