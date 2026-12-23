// Small DOM helpers, the routes container ref, and the modal.

export const $ = (sel) => document.querySelector(sel);
export const routesArea = $("#routes-area");

export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function el(tag, className) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}

export function input(value, placeholder) {
  const i = document.createElement("input");
  i.type = "text";
  i.value = value;
  i.placeholder = placeholder || "";
  i.autocomplete = "off";
  return i;
}

/** An icon from the SVG sprite in index.html. */
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

export function iconBtn(iconName, title, cls) {
  const b = el("button", "icon-btn" + (cls ? ` ${cls}` : ""));
  b.appendChild(icon(iconName));
  b.title = title;
  b.setAttribute("aria-label", title);
  b.type = "button";
  return b;
}

/** kind: "" (neutral), "error" or "warn". */
export function toast(msg, kind = "") {
  const node = el("div", "toast" + (kind ? ` ${kind}` : ""));
  if (kind) node.appendChild(icon("warn"));
  const text = el("span");
  text.textContent = msg;
  node.appendChild(text);
  $("#toasts").appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

/** Toast with an action button (e.g. Undo). Returns { dismiss }. */
export function toastAction(msg, actionLabel, onAction, ms = 5000) {
  const node = el("div", "toast toast-action");
  const text = el("span");
  text.textContent = msg;
  const btn = el("button", "toast-btn");
  btn.type = "button";
  btn.textContent = actionLabel;
  node.append(text, btn);
  $("#toasts").appendChild(node);
  const timer = setTimeout(() => node.remove(), ms);
  const dismiss = () => {
    clearTimeout(timer);
    node.remove();
  };
  btn.addEventListener("click", () => {
    dismiss();
    onAction();
  });
  return { dismiss };
}

// ---- soft delete: remove instantly, commit after a grace window ----
// The item disappears from the UI at once; the DELETE only fires when the
// undo window closes (or the page hides), so "Undo" costs nothing.
const pendingDeletes = new Set();

export function softDelete({ label, commit, restore, ms = 5000 }) {
  let done = false;
  const fire = () => {
    if (done) return;
    done = true;
    pendingDeletes.delete(fire);
    try {
      commit();
    } catch {
      /* page may be unloading */
    }
  };
  pendingDeletes.add(fire);
  const t = setTimeout(fire, ms);
  toastAction(
    label,
    "Undo",
    () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      pendingDeletes.delete(fire);
      restore();
    },
    ms,
  );
}
// Flush pending deletes if the tab closes/navigates before the window ends
// (commits use fetch keepalive so the request survives unload).
addEventListener("pagehide", () => {
  for (const fire of [...pendingDeletes]) fire();
});

/** Open a persistent tool panel in a modal; the panel node is moved into the
 *  modal and moved back to its hidden home on close (state survives). */
export function openToolModal(node, { wide = false } = {}) {
  const home = node.parentElement;
  const modal = openModal(node, { onClose: () => home.appendChild(node) });
  if (wide) modal.classList.add("modal-wide");
  return modal;
}

export function renderSprite(box, url) {
  box.innerHTML = "";
  if (url) {
    box.classList.remove("empty");
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => {
      box.classList.add("empty");
      img.remove();
    });
    box.appendChild(img);
  } else {
    box.classList.add("empty");
  }
}

// ---- Modal ----
let onCloseCb = null;
let returnFocus = null;
function escClose(e) {
  if (e.key !== "Escape") return;
  // Only keyboard dismissal restores focus: a focused routes control holds
  // back live-sync refreshes, so a mouse close must not put focus back there.
  const target = returnFocus;
  closeModal();
  if (target?.isConnected) target.focus();
}
export function closeModal() {
  document.querySelector(".modal-overlay")?.remove();
  $("#app").inert = false;
  returnFocus = null;
  document.removeEventListener("keydown", escClose);
  const cb = onCloseCb;
  onCloseCb = null;
  if (cb) cb(); // fires for every dismissal path (X, overlay, Escape)
}
export function openModal(contentNode, { onClose } = {}) {
  closeModal();
  onCloseCb = onClose || null;
  returnFocus = document.activeElement;
  const overlay = el("div", "modal-overlay");
  const modal = el("div", "modal");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.tabIndex = -1;
  const close = iconBtn("x", "Close");
  close.classList.add("modal-close");
  close.addEventListener("click", closeModal);
  modal.append(close, contentNode);
  overlay.appendChild(modal);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) closeModal();
  });
  document.body.appendChild(overlay);
  document.addEventListener("keydown", escClose);
  $("#app").inert = true;
  modal.focus({ preventScroll: true });
  return modal;
}

/** Designed replacement for window.confirm(); resolves true (confirmed) or
 *  false (cancelled / dismissed any other way). */
export function confirmModal({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const content = el("div", "confirm");
    const h = el("h2");
    h.textContent = title;
    const p = el("p", "confirm-msg");
    p.textContent = message;
    const actions = el("div", "confirm-actions");
    const cancel = el("button", "btn");
    cancel.type = "button";
    cancel.textContent = cancelLabel;
    const ok = el("button", "btn primary" + (danger ? " danger" : ""));
    ok.type = "button";
    ok.textContent = confirmLabel;
    actions.append(cancel, ok);
    content.append(h, p, actions);

    cancel.addEventListener("click", closeModal); // → onClose → finish(false)
    ok.addEventListener("click", () => {
      finish(true);
      closeModal();
    });
    openModal(content, { onClose: () => finish(false) });
    ok.focus();
  });
}
