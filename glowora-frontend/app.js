/* Glowora front end — hash router, no build step. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");

const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "₹" + Number(n || 0).toLocaleString("en-IN");
// Mirrors FREE_DELIVERY_OVER / DELIVERY_FEE in glowora-backend/app/main.py,
// which decide the
// real charge. Kept here so no page hardcodes the figures in its copy.
const FREE_DELIVERY_OVER = 999, DELIVERY_FEE = 49;
// The server tests payable >= FREE_DELIVERY_OVER, so 999 exactly ships free.
// "from" says that; "above" would be a rupee out.
const freeDeliveryNote = () => `Free delivery from ${money(FREE_DELIVERY_OVER)}.`;
const CATS = ["Skincare", "Makeup", "Haircare", "Body Care"];
const STATUSES = ["Placed", "Confirmed", "Processing", "Shipped", "Delivered"];

/* ---------- state ---------- */
const store = {
  get token() { return localStorage.getItem("token") || ""; },
  set token(v) { v ? localStorage.setItem("token", v) : localStorage.removeItem("token"); },
  get isAdmin() { return localStorage.getItem("is_admin") === "1"; },
  set isAdmin(v) { localStorage.setItem("is_admin", v ? "1" : "0"); },
  get name() { return localStorage.getItem("name") || ""; },
  set name(v) { localStorage.setItem("name", v || ""); },
  // a code sent over from the Offers page, applied once the cart opens
  get coupon() { return localStorage.getItem("coupon") || ""; },
  set coupon(v) { v ? localStorage.setItem("coupon", v) : localStorage.removeItem("coupon"); },
  get cart() { try { return JSON.parse(localStorage.getItem("cart")) || {}; } catch { return {}; } },
  set cart(c) { localStorage.setItem("cart", JSON.stringify(c)); },
  clear() { ["token", "is_admin", "name"].forEach(k => localStorage.removeItem(k)); },
};
const loggedIn = () => !!store.token;
let wishIds = new Set();

/* ---------- api ---------- */
async function api(path, method = "GET", body) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (store.token) headers.Authorization = "Bearer " + store.token;
  const r = await fetch("/api" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401) { store.clear(); throw new Error("Please log in to continue"); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(detail(data));
  return data;
}
function detail(d) {
  if (typeof d.detail === "string") return d.detail;
  if (Array.isArray(d.detail)) {
    const f = d.detail[0];
    const where = f?.loc?.slice(1).join(" ") || "input";
    return `${where}: ${f?.msg || "is not valid"}`;
  }
  return "Something went wrong. Please check the details you entered.";
}
async function upload(file) {
  const fd = new FormData();
  fd.append("file", file);
  const r = await fetch("/api/upload", {
    method: "POST", headers: { Authorization: "Bearer " + store.token }, body: fd,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(detail(data));
  return data.image;
}

/* ---------- ui helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}
const stockClass = s => s === 0 ? "stock-out" : s < 10 ? "stock-low" : "stock-in";
const stockText = s => s === 0 ? "Out of stock" : s < 10 ? `Only ${s} left` : "In stock";
// How many of one product may be in the basket. 20 is the old flat ceiling;
// stock is the real one, and the server enforces it at checkout. The cart knew
// this and the product page did not, so a product with six in stock offered
// twenty, took them, and only refused at the end with "Only 6 left of ...".
const ceiling = p => Math.max(1, Math.min(20, p.stock));
// admin view: is this product below its own alert level? (0 means the alert is off)
const lowStock = p => p.stock === 0 || (p.low_stock_at > 0 && p.stock < p.low_stock_at);
// seed.py builds each placeholder SVG from the first letter of the first two
// words ("Hydration Cream" -> HC). A product with no image at all gets the same
// initials drawn in markup, so the grid keeps one square tile throughout.
const initials = name => (String(name || "").match(/\S+/g) || [])
  .slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
const thumb = p => p.image
  ? `<div class="thumb"><img src="${esc(p.image)}" alt="${esc(p.name)}"
      loading="lazy" decoding="async" width="900" height="900"></div>`
  : `<div class="thumb initials" role="img" aria-label="${esc(p.name)}"
      ><span aria-hidden="true">${esc(initials(p.name))}</span></div>`;

function cartCount() { return Object.values(store.cart).reduce((a, b) => a + b, 0); }
function refreshBadges() {
  const c = cartCount(), cb = $("#cartCount");
  cb.hidden = !c; cb.textContent = c;
  const wb = $("#wishCount");
  wb.hidden = !wishIds.size; wb.textContent = wishIds.size;
  $("#adminLink").hidden = !store.isAdmin;
}
function addToCart(id, n = 1, max = 20) {
  const c = store.cart;
  c[id] = Math.max(0, Math.min(Math.min(max, 20), (c[id] || 0) + n));
  if (!c[id]) delete c[id];
  store.cart = c;
  refreshBadges();
}
function setQty(id, n) {
  const c = store.cart;
  n = Math.max(0, Math.min(20, n));
  if (n) c[id] = n; else delete c[id];
  store.cart = c;
  refreshBadges();
}
async function loadWishIds() {
  if (!loggedIn()) { wishIds = new Set(); refreshBadges(); return; }
  try { wishIds = new Set((await api("/wishlist")).map(p => p.id)); }
  catch { wishIds = new Set(); }
  refreshBadges();
}
async function toggleWish(id, btn) {
  if (!loggedIn()) { toast("Please log in to use your wishlist"); location.hash = "#/login"; return; }
  const on = wishIds.has(id);
  try {
    await api("/wishlist/" + id, on ? "DELETE" : "POST");
    on ? wishIds.delete(id) : wishIds.add(id);
    markWish(btn, !on);
    toast(on ? "Removed from wishlist" : "Added to wishlist");
    refreshBadges();
    // Removing from the wishlist page used to redraw it: the page blanked to
    // "Loading…", fetched the list again and scrolled back to the top, so
    // clearing the eighteenth of twenty sent the reader to the first. Take the
    // one card out instead. Anything other than a removal still redraws.
    if (currentRoute() === "wishlist") { if (on) dropWishCard(id); else route(); }
  } catch (e) { toast(e.message); }
}

/* ---------- reusable blocks ---------- */
/* ---------- reviews ---------- */
// filled stars for the whole part of the score, hollow for the rest
const stars = n => {
  const full = Math.round(Number(n) || 0);
  return `<span class="stars">${"&#9733;".repeat(full)}${"&#9734;".repeat(5 - full)}</span>`;
};
// always one decimal, so the page never mixes "4.5" with a bare "3"
const score = n => Number(n || 0).toFixed(1);
const starLabel = (rating, count) => count
  ? `${score(rating)} out of 5, ${plural(count, "review")}`
  : "No reviews yet";
// stars() draws glyphs; on their own a screen reader gets five characters and
// no number, so the figure is spelled out beside them.
const ratingCell = n => `<span aria-hidden="true">${stars(n)}</span
  ><span class="sr-only">${n} out of 5</span>`;
// compact line for product cards
const ratingLine = p => p.reviews
  ? `<div class="small rating" title="${starLabel(p.rating, p.reviews)}">
       ${stars(p.rating)} <span class="muted">${score(p.rating)} (${p.reviews})</span></div>`
  : "";   // a card says nothing rather than "No reviews yet"

// one review, with Edit/Delete when it belongs to the person reading it
const reviewCard = (r, mine) => `<article class="review">
  <div class="row between">
    <div>
      ${ratingCell(r.rating)}
      <strong>${esc(r.name || "Customer")}</strong>
      <span class="pill ok small">Verified purchase</span>
    </div>
    <span class="small muted">${fmtDate(r.created)}</span>
  </div>
  ${r.body ? `<p>${esc(r.body)}</p>` : `<p class="muted small">No comment left.</p>`}
  ${mine ? `<div class="row">
    <button class="btn-link small" data-edit-review="${r.id}">Edit</button>
    <button class="btn-link small" data-del-review="${r.id}">Delete</button></div>` : ""}
</article>`;

// the review form: a 1-5 choice plus optional words
const reviewForm = (pid, existing) => `<form id="reviewForm" class="panel" data-pid="${pid}">
  <h3 class="h-sm mt-0">${existing ? "Edit your review" : "Write a review"}</h3>
  <label for="rvRating">Your rating</label>
  <select id="rvRating" name="rating" required>
    ${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${existing && existing.rating === n ? "selected" : ""}>
      ${"&#9733;".repeat(n)} ${plural(n, "star")}</option>`).join("")}
  </select>
  <label for="rvBody">Your review <span class="muted small">(optional)</span></label>
  <textarea id="rvBody" name="body" maxlength="1000"
    placeholder="What did you like or dislike?">${esc(existing ? existing.body : "")}</textarea>
  <div class="row">
    <button>${existing ? "Save changes" : "Post review"}</button>
    ${existing ? `<button type="button" class="btn-ghost" id="rvCancel">Cancel</button>` : ""}
  </div>
</form>`;

function reviewsBlock(p) {
  const list = p.review_list || [];
  const mineId = p.my_review ? p.my_review.id : null;
  let invite;
  if (p.can_review) {
    invite = reviewForm(p.id, null);
  } else if (p.my_review) {
    invite = `<p class="note small">You reviewed this product. Use Edit below to change it.</p>`;
  } else if (!loggedIn()) {
    invite = `<p class="note small"><a href="#/login">Log in</a> to review a product you have ordered.</p>`;
  } else if (!p.bought) {
    invite = `<p class="note small">Only customers who have ordered this product can review it.</p>`;
  } else {
    invite = "";
  }
  return `${invite}
    ${list.length
      ? `<div class="stack mt-14">${list.map(r => reviewCard(r, r.id === mineId)).join("")}</div>`
      : `<p class="empty">No reviews yet. Be the first to review this product.</p>`}`;
}

// The heart is a toggle, so its name has to say what pressing it will do now.
// The markup said "Add to wishlist" whatever the state, which was wrong on
// every card of the wishlist page, where everything is saved by definition.
const wishLabel = (name, saved) =>
  saved ? `Remove ${name} from wishlist` : `Add ${name} to wishlist`;
const wishTitle = saved => saved ? "Remove from wishlist" : "Add to wishlist";
// Used after a toggle, so the name changes with the state rather than keeping
// whatever it was rendered with.
function markWish(btn, saved) {
  if (!btn) return;
  btn.setAttribute("aria-pressed", String(saved));
  const name = btn.dataset.wishName;
  if (name) btn.setAttribute("aria-label", wishLabel(name, saved));
  btn.title = wishTitle(saved);
}

function productCard(p) {
  const out = p.stock === 0;
  const saved = wishIds.has(p.id);
  return `<article class="product">
    <a href="#/product/${p.id}" aria-label="${esc(p.name)}">${thumb(p)}</a>
    <div class="body">
      <h3><a href="#/product/${p.id}">${esc(p.name)}</a></h3>
      ${ratingLine(p)}
      <div class="price">${money(p.price)}</div>
      <div class="small ${stockClass(p.stock)}">${stockText(p.stock)}</div>
      <div class="acts">
        <button class="btn-sm add" data-add="${p.id}" data-max="${ceiling(p)}"
          ${out ? "disabled" : ""}>
          ${out ? "Unavailable" : "Add to Cart"}</button>
        <button class="heart btn-sm" data-wish="${p.id}" data-wish-name="${esc(p.name)}"
          aria-pressed="${saved}" aria-label="${esc(wishLabel(p.name, saved))}"
          title="${wishTitle(saved)}"
          ><span aria-hidden="true">&#9825;</span></button>
      </div>
    </div></article>`;
}
const productGrid = (list, cls = "") => list.length
  ? `<div class="grid ${cls}">${list.map(productCard).join("")}</div>`
  : `<p class="empty">No products matched. Try a different search or filter.</p>`;

/* ---------- offers ---------- */
// An offer's condition, said once and derived from the data, so a card never
// states it twice. The stored title is not printed: every title in the data
// restates the percentage and the minimum, which is what these two lines say.
// offerCondition reads as the tail of a sentence ("on any order"), so it needs
// a capital when it starts one. Done before escaping: patching the first letter
// afterwards would miss anything that escaped into an entity.
const sentence = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const offerCondition = o => o.min_total
  ? `on orders from ${money(o.min_total)}` : "on any order";
// The strongest offer on the board: the biggest cut, and where two match, the
// one that is easier to qualify for.
const bestOffer = list => list.slice()
  .sort((a, b) => b.percent - a.percent || a.min_total - b.min_total)[0] || null;

/* ---------- categories ---------- */
// One line each, describing the range rather than any particular product.
const CAT_BLURB = {
  "Skincare": "Cleansers, serums and daily moisturisers.",
  "Makeup": "Everyday colour with a soft, natural finish.",
  "Haircare": "Oils and treatments for shine and scalp care.",
  "Body Care": "Lotions and butters for lasting softness.",
};
// One photograph per category, in glowora-frontend/img. Kept next to CATS so the two
// cannot drift apart, and keyed by the category name the tiles already use.
// The alt text describes the picture rather than repeating the category, which
// the link's own text says a few pixels away.
const CAT_IMAGE = {
  "Skincare": ["cat-skincare", "Plain white cleanser bottles beside folded towels"],
  "Makeup": ["cat-makeup", "An eyeshadow palette, powder compacts and brushes laid out"],
  "Haircare": ["cat-haircare", "Plain bottles of hair oil, shampoo and conditioner beside a smooth stone"],
  "Body Care": ["cat-bodycare", "Two plain white lotion tubes resting on a towel"],
};
// Every tile sits below the fold on both pages that use it, so all of them load
// lazily. A category with no picture falls back to the labelled stand-in rather
// than to a broken image. aria-hidden on that one because the link's own text
// already names the category.
const catImage = c => {
  const img = CAT_IMAGE[c];
  return img
    ? `<img class="cat-img" src="/img/${img[0]}.webp" alt="${esc(img[1])}"
        loading="lazy" decoding="async" width="1100" height="733">`
    : `<span class="ph cat-img" aria-hidden="true"
        ><span class="ph-label">${esc(c)}<br><span class="ph-sub">image to come</span></span></span>`;
};
function accountSide(active) {
  const items = [["#/account", "Profile"], ["#/orders", "My Orders"],
                 ["#/wishlist", "Wishlist"], ["#/addresses", "Addresses"]];
  return `<nav class="side" aria-label="Account">
    <span class="side-title">My Account</span>
    ${items.map(([h, t]) => `<a href="${h}" class="${active === t ? "active" : ""}">${t}</a>`).join("")}
    <button class="side-btn" data-logout>Log out</button></nav>`;
}
// how many products need restocking; refreshed whenever an admin page loads
let alertCount = 0;
async function refreshAlertCount() {
  try { alertCount = (await api("/admin/alerts")).total; }
  catch { alertCount = 0; }
}

// On its own the number read as "Stock Alerts 3", which could be a quantity of
// anything; the badge says what it counts.
const alertBadge = n => n
  ? ` <span class="badge badge-bad">${n}<span class="sr-only"> needing restock</span></span>`
  : "";

function adminSide(active) {
  const items = [["#/admin", "Dashboard"], ["#/admin/products", "Products"],
                 ["#/admin/orders", "Orders"], ["#/admin/customers", "Customers"],
                 ["#/admin/offers", "Offers"], ["#/admin/reviews", "Reviews"],
                 ["#/admin/alerts", "Stock Alerts"], ["#/admin/reports", "Reports"]];
  return `<nav class="side" aria-label="Admin">
    <span class="side-title">Glowora Admin</span>
    ${items.map(([h, t]) => `<a href="${h}" class="${active === t ? "active" : ""}">${t}${
      t === "Stock Alerts"
        ? `<span id="alertBadge">${alertBadge(alertCount)}</span>` : ""}</a>`).join("")}</nav>`;
}

// The dashboard puts its menu up before it knows the number, and its own reply
// carries it, so the badge is filled in afterwards instead of fetched twice.
function setAlertBadge(n) {
  alertCount = n;
  const slot = $("#alertBadge");
  if (slot) slot.innerHTML = alertBadge(n);
}
const CANCELLED = "Cancelled";

// Cancelled is an end state, not a step, so the steps are replaced rather than
// part-filled — a half-lit timeline would suggest it is still on its way.
const timeline = (status, o) => status === CANCELLED
  ? `<div class="note cancelled-note">
      <strong>This order was cancelled.</strong>
      ${o && o.cancelled ? `<span class="small"> ${esc(fmtDate(o.cancelled))}</span>` : ""}
      ${o && o.cancel_reason
        ? `<div class="small mt-4">Reason: ${esc(o.cancel_reason)}</div>` : ""}
      <div class="small muted mt-4">The items went back into stock.
        Nothing is owed — this order was Cash on Delivery.</div>
    </div>`
  : `<ul class="timeline">${STATUSES.map((s, i) =>
      `<li class="${i <= STATUSES.indexOf(status) ? "done" : ""}">${s}</li>`).join("")}</ul>`;

// Mirrors the server: a customer may cancel only while the order is still
// Placed, while an admin may cancel anything not yet Delivered. The server
// decides either way — this only decides whether to offer the button.
const canCancel = o => o.status !== CANCELLED && (store.isAdmin
  ? o.status !== "Delivered"
  : o.status === "Placed");

// A small inline panel rather than window.confirm(), so there is room for the
// optional reason and so it looks like the rest of the site.
function cancelPanel(id, note) {
  return `<div class="panel mt-16">
    <h2 class="h-sm">Cancel this order</h2>
    <p class="small muted">${esc(note)}</p>
    <form id="cancelForm">
      <label for="cxReason">Reason <span class="muted small">(optional)</span></label>
      <input id="cxReason" name="reason" maxlength="200"
        placeholder="Changed my mind" autocomplete="off">
      <div class="row mt-10">
        <button class="btn-bad" id="cxGo">Cancel order</button>
        <a class="btn-ghost btn-sm" href="#/orders/${id}">Keep it</a>
      </div>
    </form>
  </div>`;
}

// `after` runs on success; both pages use it to re-render themselves
function bindCancel(id, after) {
  const form = $("#cancelForm");
  if (!form) return;
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = $("#cxGo");
    btn.disabled = true;
    try {
      const reason = $("#cxReason").value.trim();
      await api(`/orders/${id}/cancel`, "POST", { reason });
      toast("Order cancelled. The items are back in stock.");
      await after();
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
}

function statusPill(status) {
  const kind = status === "Delivered" ? "ok" : status === CANCELLED ? "bad" : "";
  return `<span class="pill ${kind}">${esc(status)}</span>`;
}
const fmtDate = s => s ? new Date(s).toLocaleDateString("en-IN",
  { day: "numeric", month: "short", year: "numeric" }) : "";

/* ---------- pages ---------- */
const pages = {};

pages[""] = async () => {
  // Both go out before either is awaited, so they travel together rather than
  // one behind the other. A product list that will not load becomes null here
  // instead of throwing: it should cost the shelf below and not the landing
  // page, which is what it did -- hero, banner and all four tiles were replaced
  // by "Something went wrong", though not one of them needs a product.
  // Array.isArray, not just a catch: a reply that arrives but is not the shape
  // the page expects would otherwise throw below, after the hero is on screen,
  // and route() would paint its error over the lot.
  const wantItems = api("/products?limit=8")
    .then(r => Array.isArray(r.items) ? r.items : null, () => null);
  const wantOffers = api("/offers").then(r => Array.isArray(r) ? r : [], () => []);

  // The hero needs nothing from the server, so it is written straight away.
  // Behind those two awaits it could not even enter the document until both
  // round trips had finished -- and with it the one image on the site marked
  // fetchpriority="high", which is the thing the page is judged on.
  view.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="small tracked">FEATURED COLLECTION</p>
        <h1>Everyday care, made simple</h1>
        <p>Skincare, make-up and body care picked for daily use — honest formulas, fair prices.</p>
        <p><a class="cta" href="#/shop">Shop Now</a></p>
      </div>
      <img class="hero-img" src="/img/hero.webp" width="1600" height="1200"
        alt="Cotton pads, cotton buds and open jars of cream arranged on a white surface"
        fetchpriority="high" decoding="async">
    </section>
    <div id="belowHero"></div>`;

  // Everything under the hero is written in one go, so the page fills downward
  // into space that was empty. Dropping the banner in on its own would have
  // shoved the category row and the shelf below it down the page a moment
  // after they had settled.
  const [items, offers] = await Promise.all([wantItems, wantOffers]);
  const best = bestOffer(offers);
  const shelf = items === null
    // The shelf failed by itself, so it says so by itself. productGrid's words
    // are "try a different search or filter", and this page has neither.
    ? `<p class="empty">These could not be loaded just now.
        <br><a class="cta mt-18" href="#/shop">Go to the shop</a></p>`
    : items.length ? productGrid(items, "grid-4")
    : `<p class="empty">Nothing in the shop just now.</p>`;
  $("#belowHero").innerHTML = `
    ${best ? `<section class="offer-banner">
      <p class="m-0"><strong>${best.percent}% off</strong> ${offerCondition(best)} with code
        <span class="code">${esc(best.code)}</span></p>
      <a href="#/offers">See all offers &rarr;</a>
    </section>` : ""}
    <h2>Shop by Category</h2>
    <ul class="grid grid-4 mb-28">
      ${CATS.map(c => `<li><a class="cat-tile" href="#/shop/${encodeURIComponent(c)}">
        ${catImage(c)}<h3 class="cat-name">${esc(c)}</h3></a></li>`).join("")}
    </ul>
    <h2>Featured Products</h2>
    ${shelf}
    ${items && items.length
      ? `<p class="mt-18"><a href="#/shop">See all products &rarr;</a></p>` : ""}`;
};

pages.categories = async () => {
  // The tiles do not depend on the counts, so they go up first and the numbers
  // drop in underneath. Awaiting all four held the whole page -- pictures and
  // all -- behind the slowest of them, with nothing on screen but "Loading".
  // The count line is written out empty so that filling it moves nothing.
  view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Categories</p>
    <h1>Categories</h1>
    <p class="muted">Four ranges, built around what a daily routine actually needs.</p>
    <ul class="grid grid-cats mt-20">
      ${CATS.map(c => `<li><a class="cat-card" href="#/shop/${encodeURIComponent(c)}">
        ${catImage(c)}
        <span class="cat-body">
          <h2 class="cat-name">${esc(c)}</h2>
          <span class="small muted">${esc(CAT_BLURB[c] || "")}</span>
          <span class="small cat-count"></span>
        </span></a></li>`).join("")}
    </ul>
    <p class="mt-18"><a href="#/shop">Browse all products &rarr;</a></p>`;

  // One small call per category, read for its total, so the count stays right
  // however many products there are rather than however many one page returns.
  const slots = $$(".cat-count");
  await Promise.all(CATS.map((c, i) => api(`/products?limit=1&category=${encodeURIComponent(c)}`)
    .then(({ total }) => {
      if (typeof total !== "number" || !slots[i]) return;
      // An empty range is a fact worth saying, and it should not be dressed up
      // in the colour the page uses for a number worth clicking.
      slots[i].className = total ? "small cat-count" : "small muted";
      slots[i].textContent = total ? plural(total, "product") : "No products yet";
    })
    // One count that will not load should not take its tile -- or the three
    // beside it -- down with it. The link still works, so the line stays empty
    // rather than carrying an error nobody can act on.
    .catch(() => {})));
};

pages.offers = async () => {
  const offers = await api("/offers");
  // Most of these carry a minimum, and the basket is on this device, so the
  // page can say which ones it already reaches. Without it the only way to
  // find out was to apply a code and be turned away by the cart. One extra
  // request, and only when there is a basket to measure.
  const ids = Object.keys(store.cart).map(Number);
  let subtotal = 0;
  if (ids.length) {
    const { items } = await api("/products?limit=100").catch(() => ({ items: [] }));
    subtotal = items.reduce((t, p) => t + p.price * (store.cart[p.id] || 0), 0);
  }
  const reaches = o => !o.min_total || subtotal >= o.min_total;
  view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Offers</p>
    <h1>Offers</h1>
    ${offers.length ? `<div class="grid grid-230">
      ${offers.map(o => `<article class="card offer">
        <h2 class="offer-pc">${o.percent}% off</h2>
        <p class="small muted m-0">${esc(sentence(offerCondition(o)))}.</p>
        <p class="m-0"><span class="code">${esc(o.code)}</span></p>
        ${subtotal ? `<p class="small m-0 ${reaches(o) ? "ok" : "muted"}">${reaches(o)
          ? "Your cart reaches this."
          : `Your cart is ${money(o.min_total - subtotal)} short.`}</p>` : ""}
        <div class="offer-acts">
          <button class="btn-ghost btn-sm" data-copy="${esc(o.code)}">Copy code</button>
          <button class="btn-sm" data-apply="${esc(o.code)}">Apply to cart</button>
        </div>
      </article>`).join("")}</div>`
      : `<p class="empty">No offers running right now.</p>`}
    <p class="note mt-20">Enter the code in your cart to apply the discount.
      ${freeDeliveryNote()}</p>`;

  $$("[data-copy]").forEach(b => b.addEventListener("click", async () => {
    const code = b.dataset.copy;
    try {
      await navigator.clipboard.writeText(code);
      // the toast carries the news to a screen reader; it is a live region,
      // and a button relabelling itself is not announced
      b.textContent = "Copied"; b.classList.add("copied");
      toast(`Code ${code} copied`);
      setTimeout(() => { b.textContent = "Copy code"; b.classList.remove("copied"); }, 1800);
    } catch {
      toast(`Copy this code: ${code}`);   // no clipboard permission, or no https
    }
  }));
  $$("[data-apply]").forEach(b => b.addEventListener("click", () => {
    const code = b.dataset.apply;
    store.coupon = code;                  // the cart picks this up and applies it
    // With an empty basket the cart page returns before it ever reads the code,
    // so this used to land on "Your cart is empty", say nothing about the offer,
    // and leave the code to appear by itself in some later basket. Keep it, but
    // say that is what happened, and go where there is something to add.
    if (!Object.keys(store.cart).length) {
      toast(`${code} saved — it will be applied once your cart has something in it`);
      location.hash = "#/shop";
      return;
    }
    location.hash = "#/cart";
  }));
};

// The URL is where the search term lives now, so a reload, Back, or a pasted
// link all land on the same results. shopFilters still holds it between
// renders; the URL is what survives leaving the page.
const shopUrl = (q, category) =>
  "#/shop" + (category ? "/" + encodeURIComponent(category) : "") +
  (q ? "?q=" + encodeURIComponent(q) : "");

pages.shop = async (cat, query) => {
  const f = shopFilters;
  // Only when the page is entered from a URL: a filter change re-renders
  // without one, and must not lose what is set.
  if (query) {
    f.q = query.get("q") || "";
    // The category lives in the path, so an address with none means every
    // product. It used to be left alone unless one was named, so pressing Shop
    // in the nav after browsing Makeup went on filtering by Makeup -- heading,
    // request and all -- while the address bar said #/shop. The term was
    // already reset here in exactly that situation; the category was not.
    f.category = cat ? decodeURIComponent(cat) : "";
    const box = $("#globalSearch");
    if (box) box.value = f.q;             // the header box is outside #view
  }
  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> / Shop${f.category ? " / " + esc(f.category) : ""}</p>
    ${f.q ? `<div class="shop-head"><h1 class="m-0">Results for &ldquo;${esc(f.q)}&rdquo;</h1>
      <button class="btn-ghost btn-sm" id="clearQ">Clear search</button></div>` : ""}
    <div class="shop">
      <aside class="filters panel">
        <h2>Filters</h2>
        <details class="filter-box" id="filterBox"${WIDE.matches ? " open" : ""}>
          <summary class="filter-summary">Filters</summary>
          <div class="filter-body">
        <details open><summary>Category</summary>
          <label for="fCat" class="small">Choose a category</label>
          <select id="fCat"><option value="">All categories</option>
            ${CATS.map(c => `<option ${c === f.category ? "selected" : ""}>${c}</option>`).join("")}
          </select></details>
        <details open><summary>Price range</summary>
          <div class="row">
            <div class="flex-1">
              <label for="fMin" class="small">Min</label>
              <div class="affixed"><span class="affix" aria-hidden="true">₹</span>
                <input id="fMin" type="number" min="0" inputmode="numeric"
                       value="${f.min_price || ""}"></div>
            </div>
            <div class="flex-1">
              <label for="fMax" class="small">Max</label>
              <div class="affixed"><span class="affix" aria-hidden="true">₹</span>
                <input id="fMax" type="number" min="0" inputmode="numeric"
                       value="${f.max_price || ""}"></div>
            </div>
          </div></details>
        <details open><summary>Availability</summary>
          <select id="fAvail">
            <option value="">All products</option>
            <option value="in" ${f.availability === "in" ? "selected" : ""}>In stock</option>
            <option value="out" ${f.availability === "out" ? "selected" : ""}>Out of stock</option>
          </select></details>
        <p class="mt-14"><button class="btn-ghost btn-sm" id="fClear">Clear filters</button></p>
          </div>
        </details>
      </aside>
      <section>
        <h1>${f.category || "All Products"}</h1>
        <div id="chips"></div>
        <div class="list-head">
          <p class="muted small m-0" id="count" role="status" aria-live="polite">Loading…</p>
          <div class="sort-by">
            <label for="fSort" class="small m-0">Sort by</label>
            <select id="fSort">
              <option value="">Recommended</option>
              <option value="low" ${f.sort === "low" ? "selected" : ""}>Price: low to high</option>
              <option value="high" ${f.sort === "high" ? "selected" : ""}>Price: high to low</option>
              <option value="name" ${f.sort === "name" ? "selected" : ""}>Name A–Z</option>
            </select>
          </div>
        </div>
        <div id="list"></div>
        <p class="more-wrap"><button class="btn-ghost" id="more" hidden>Load more</button></p>
      </section>
    </div>`;

  // Every filter that can be shown as a removable tag. Sort is not one: it
  // orders the results rather than narrowing them.
  const CHIPS = {
    q: v => `Search: ${v}`,
    category: v => `Category: ${v}`,
    min_price: v => `Min ${money(v)}`,
    max_price: v => `Max ${money(v)}`,
    availability: v => v === "in" ? "In stock" : "Out of stock",
  };
  // The header box lives outside #view, so a re-render will not clear it; the
  // search tag and that box have to be cleared together or they disagree.
  const clearQueryBox = () => { const g = $("#globalSearch"); if (g) g.value = ""; };
  // The category also lives in the URL (#/shop/Skincare). Dropping it has to
  // clear that too, or the address bar keeps naming a category the page is no
  // longer filtered by -- and a reload would bring it back.
  const atCategoryUrl = () => currentRoute() === "shop" && location.hash !== "#/shop";
  // The term and the category both live in the URL, so dropping either has to
  // rewrite it: otherwise the address bar still names a search the page is no
  // longer filtered by, and a reload brings it straight back.
  const drop = key => {
    f[key] = "";
    if (key === "q") clearQueryBox();
    const want = shopUrl(f.q, f.category);
    if (location.hash !== want) location.hash = want;
    else pages.shop();            // redraws the crumb and heading along with the tags
  };
  const paintChips = () => {
    const on = Object.keys(CHIPS).filter(k => f[k]);
    const box = $("#chips");
    box.innerHTML = on.length ? `<div class="chips">
      <span class="small muted">Filters</span>
      ${on.map(k => `<button class="chip" data-drop="${k}"
          aria-label="Remove filter ${esc(CHIPS[k](f[k]))}"><span>${esc(CHIPS[k](f[k]))}</span
          ><span class="chip-x" aria-hidden="true">&times;</span></button>`).join("")}
      <button class="btn-link btn-sm" id="chipsClear">Clear all</button></div>` : "";
    $$("[data-drop]", box).forEach(b =>
      b.addEventListener("click", () => drop(b.dataset.drop)));
    const all = $("#chipsClear");
    if (all) all.addEventListener("click", () => { clearQueryBox(); $("#fClear").click(); });
  };

  // Typing 1500 into the price box used to fire four searches, one per key,
  // and whichever answered last won: the slowest request could land after the
  // newest and repaint the grid with results for "15". Every load now takes a
  // number and only the newest one is allowed to paint. The cart guards its
  // coupon check the same way.
  let loadSeq = 0, shown = 0;
  // The server will return up to 100 at once. Asking for fewer keeps the first
  // screen quick and gives "Load more" something to do; before this the page
  // asked for 100 and simply had no way to show a 101st product.
  const PAGE = 24;

  const load = async (append = false) => {
    const seq = ++loadSeq;
    const list = $("#list"), more = $("#more");
    if (!append) { shown = 0; paintChips(); }

    // Both ends of the range are free text, so they can be set to a span that
    // cannot hold anything. Say which way round it is rather than returning a
    // blank grid and letting the reader work it out.
    const lo = Number(f.min_price), hi = Number(f.max_price);
    if (f.min_price && f.max_price && lo > hi) {
      list.innerHTML = `<p class="empty">The lowest price is above the highest
        (${money(lo)} to ${money(hi)}). Lower the minimum or raise the maximum.</p>`;
      $("#count").textContent = "Nothing to show";
      more.hidden = true;
      return;
    }

    list.setAttribute("aria-busy", "true");
    more.disabled = true;
    const qs = new URLSearchParams({ limit: PAGE, offset: shown });
    for (const k of ["q", "category", "sort", "availability"]) if (f[k]) qs.set(k, f[k]);
    for (const k of ["min_price", "max_price"]) if (f[k]) qs.set(k, f[k]);
    try {
      const { items, total } = await api("/products?" + qs);
      if (seq !== loadSeq) return;          // a newer load has overtaken this one
      shown += items.length;
      const grid = $(".grid", list);
      if (append && grid) grid.insertAdjacentHTML("beforeend", items.map(productCard).join(""));
      else list.innerHTML = productGrid(items);
      $("#count").textContent = total
        ? `Showing ${shown} of ${plural(total, "product")}`
        : "No products match these filters";
      // Arriving from a category tile is not filtering, so blaming the filters
      // named something the visitor never touched. Sort is left out of the
      // test: it reorders an empty list, it does not empty it.
      const onlyCat = f.category && !f.min_price && !f.max_price && !f.availability;
      if (!total) { list.innerHTML = `<p class="empty">${f.q
          ? `Nothing matched &ldquo;${esc(f.q)}&rdquo;.`
          : onlyCat ? `There is nothing in ${esc(f.category)} just now.`
          : "Nothing matched these filters."}
        <br><button class="cta mt-18" id="showAll">View all products</button></p>`;
        // optional: this runs inside load()'s try, so a miss here would be
        // caught and painted as an error over the results it just wrote
        $("#showAll")?.addEventListener("click", () => $("#fClear").click());
      }
      more.hidden = shown >= total;
      more.textContent = `Load more (${total - shown} to go)`;
    } catch (e) {
      if (seq !== loadSeq) return;
      list.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      more.hidden = true;
    } finally {
      if (seq === loadSeq) { list.removeAttribute("aria-busy"); more.disabled = false; }
    }
  };

  // A number box fires on every keystroke, so the price fields wait until the
  // typing stops. The dropdowns are a single deliberate choice and do not.
  const later = (fn, ms = 350) => {
    let t;
    return () => { clearTimeout(t); t = setTimeout(fn, ms); };
  };
  const soon = later(() => load());
  const bind = (sel, key, ev = "change", run = () => load()) =>
    $(sel).addEventListener(ev, e => { f[key] = e.target.value; run(); });
  bind("#fSort", "sort"); bind("#fAvail", "availability");
  // The category has a place in the address -- #/shop/Skincare, which every
  // category tile already links to -- so the identical choice made here belongs
  // there too. Without it the same filter was bookmarkable one way round and
  // not the other, and a reload or Back dropped it.
  //
  // replaceState rather than assigning the hash: that fires hashchange, which
  // redraws the page and would take focus off the select that was just used.
  // The Help page keeps its own address honest the same way.
  $("#fCat").addEventListener("change", e => {
    f.category = e.target.value;
    history.replaceState(null, "", shopUrl(f.q, f.category));
    load();
  });
  bind("#fMin", "min_price", "input", soon); bind("#fMax", "max_price", "input", soon);
  $("#more").addEventListener("click", () => load(true));
  $("#fClear").addEventListener("click", () => {
    Object.assign(f, { q: "", category: "", sort: "", min_price: "", max_price: "", availability: "" });
    clearQueryBox();
    if (location.hash !== "#/shop") location.hash = "#/shop";
    else pages.shop();
  });
  // Clear search leaves every other filter where it is: it undoes the search,
  // not the whole page.
  $("#clearQ")?.addEventListener("click", () => drop("q"));
  await load();
};
const shopFilters = { q: "", category: "", sort: "", min_price: "", max_price: "", availability: "" };
// Above 900px the filter panel is always open and its disclosure arrow hidden;
// below, it collapses, so a narrow screen does not open on a column of filters
// with the first product somewhere under the fold. One listener for the life of
// the page: binding it per render would stack a new one on every redraw.
const WIDE = window.matchMedia("(min-width:901px)");
WIDE.addEventListener("change", e => {
  const box = $("#filterBox");
  if (box) box.open = e.matches;
});

pages.product = async (id) => {
  const p = await api("/products/" + id);
  const top = ceiling(p);
  // One photograph per product, so there is nothing to switch between. The
  // strip below stays in the markup for when a product has several, and simply
  // does not render while there is only one: four copies of one picture read as
  // four angles that are not there.
  const imgs = p.image ? [p.image] : [];
  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> /
      <a href="#/shop/${encodeURIComponent(p.category)}">${esc(p.category)}</a> / ${esc(p.name)}</p>
    <div class="detail">
      <div class="gallery">
        <div class="main" id="mainImg">${p.image
          ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" width="900" height="900"
              fetchpriority="high" decoding="async">`
          : `<div class="initials initials-lg" role="img" aria-label="${esc(p.name)}"
            ><span aria-hidden="true">${esc(initials(p.name))}</span></div>`}</div>
        ${imgs.length > 1 ? `<div class="strip">${imgs.map((src, i) =>
          `<button data-img="${esc(src)}" aria-current="${i === 0}">
            <img src="${esc(src)}" alt="View ${i + 1} of ${esc(p.name)}"></button>`).join("")}</div>` : ""}
      </div>
      <div>
        <h1>${esc(p.name)}</h1>
        <p class="rating">${p.reviews
          ? `<span aria-hidden="true">${stars(p.rating)}</span>
             <strong>${score(p.rating)}</strong><span class="sr-only"> out of 5</span>
             <button class="btn-link small" id="toReviews">${plural(p.reviews, "review")}</button>`
          : `<span class="muted small">No reviews yet</span>`}</p>
        <p class="price price-lg">${money(p.price)}</p>
        <p class="${stockClass(p.stock)}">Availability: ${stockText(p.stock)}</p>
        <h2 class="h-sm mt-18">Product description</h2>
        <p class="muted">${esc(p.description || "No description yet.")}</p>
        <div class="row my-18">
          <span class="qty">
            <button data-step="-1" aria-label="Decrease quantity">&minus;</button>
            <input id="qty" type="number" value="1" min="1" max="${top}"
                   inputmode="numeric" aria-label="Quantity"
                   ${p.stock === 0 ? "disabled" : ""}>
            <button data-step="1" aria-label="Increase quantity">+</button>
          </span>
          ${top < 20 && p.stock > 0
            ? `<span class="small muted" id="qtyNote">${plural(top, "is the most", "are the most")} we can send</span>`
            : ""}
        </div>
        <div class="row">
          <button id="addBtn" ${p.stock === 0 ? "disabled" : ""}>
            ${p.stock === 0 ? "Out of stock" : "Add to Cart"}</button>
          <button class="heart" data-wish="${p.id}" data-wish-name="${esc(p.name)}"
            aria-pressed="${wishIds.has(p.id)}"
            aria-label="${esc(wishLabel(p.name, wishIds.has(p.id)))}"
            title="${wishTitle(wishIds.has(p.id))}"
            ><span aria-hidden="true">&#9825;</span> Wishlist</button>
        </div>
      </div>
    </div>
    <section id="reviewsBox" class="mt-36">
      <h2>Customer Reviews</h2>
      ${reviewsBlock(p)}
    </section>
    ${(p.related || []).length ? `<h2 class="mt-36">Related Products</h2>
    ${productGrid(p.related)}` : ""}`;

  const qty = $("#qty");
  const hold = n => Math.max(1, Math.min(top, n));
  $$("[data-step]").forEach(b => b.addEventListener("click", () =>
    qty.value = hold((+qty.value || 1) + +b.dataset.step)));
  // The arrows were clamped but the box itself was not, so a typed 99 stood
  // there looking accepted until Add to Cart quietly reduced it.
  qty.addEventListener("change", () => { qty.value = hold(+qty.value || 1); });
  $$("[data-img]").forEach(b => b.addEventListener("click", () => {
    $("#mainImg").innerHTML = `<img src="${esc(b.dataset.img)}" alt="${esc(p.name)}">`;
    $$("[data-img]").forEach(x => x.setAttribute("aria-current", String(x === b)));
  }));
  $("#addBtn")?.addEventListener("click", () => {
    const want = hold(+qty.value || 1);
    qty.value = want;
    const had = store.cart[p.id] || 0;
    if (had >= top) return toast(`Your basket already holds all ${top} we have`);
    addToCart(p.id, want, top);
    const got = (store.cart[p.id] || 0) - had;
    toast(got < want
      ? `Added ${got} — that is all we have`
      : `${p.name} added to cart`);
  });
  $("#toReviews")?.addEventListener("click", () =>
    $("#reviewsBox").scrollIntoView({ behavior: "smooth", block: "start" }));
  bindReviews(p);
};

/* Wires the review form and the Edit / Delete buttons on the product page.
   After any change it re-renders the page, so the average updates too. */
function bindReviews(p) {
  const reload = () => pages.product(String(p.id));

  // onSubmit hands the callback (FormData, form) and shows any error on the form
  const bindForm = () => onSubmit("#reviewForm", async (fd, form) => {
    const body = { rating: +fd.get("rating"), body: fd.get("body") || "" };
    const rid = form.dataset.rid;          // set only when editing
    if (rid) await api("/reviews/" + rid, "PUT", body);
    else await api("/reviews", "POST", { product_id: p.id, ...body });
    toast(rid ? "Review updated" : "Thanks for your review");
    await reload();
  });
  bindForm();

  $("[data-edit-review]")?.addEventListener("click", () => {
    // my_review exists, so can_review is false and no form is on the page yet
    $("#reviewsBox").querySelector("h2")
      .insertAdjacentHTML("afterend", reviewForm(p.id, p.my_review));
    const form = $("#reviewForm");
    form.dataset.rid = p.my_review.id;
    bindForm();
    $("#rvCancel").addEventListener("click", reload);
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("[data-del-review]")?.addEventListener("click", async e => {
    const id = e.currentTarget.dataset.delReview;
    try {
      await api("/reviews/" + id, "DELETE");
      toast("Review removed");
      await reload();
    } catch (err) { toast(err.message); }
  });
}

// Cart and checkout share a page, which means the delivery form is sitting
// there, half filled in, while the basket is still being adjusted. Changing a
// quantity used to call route(): the page was rebuilt from scratch, so a typed
// address, a typed phone number and an applied coupon all went with it. Every
// quantity change is applied in place now, and nothing outside the line that
// changed is touched.
pages.cart = async () => {
  const ids = Object.keys(store.cart).map(Number);
  if (!ids.length) {
    view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Cart</p>
      <section class="gate">
        <div class="panel gate-card">
          <h1 class="gate-title">Your cart is empty</h1>
          <p class="muted m-0">Nothing here yet. Anything you add is kept on this
            device, so you can come back to it.</p>
          ${store.coupon ? `<p class="note m-0">Code
            <span class="code">${esc(store.coupon)}</span> is waiting, and goes on
            as soon as there is something to put it against.</p>` : ""}
          <div class="gate-acts">
            <a class="cta" href="#/shop">Browse products</a>
            <a class="cta cta-ghost" href="#/offers">See the offers</a>
          </div>
        </div>
      </section>`;
    return;
  }
  // The addresses are for the saved-address picker and have nothing to do with
  // the lines, so the request goes out now and is awaited once the lines are
  // settled, rather than queueing behind them.
  const wantAddresses = loggedIn() ? api("/addresses").catch(() => []) : Promise.resolve([]);

  const { items: all, total } = await api("/products?limit=100");
  const byId = new Map(all.map(p => [p.id, p]));
  // The server caps /products at 100 rows however many are asked for. Past
  // that, an id missing from the page is no evidence the product has gone --
  // it may simply be on a page nobody asked for -- and this page took it as
  // evidence and deleted the line, without a word, from a basket the customer
  // had filled. /products/{id} answers 404 only when a product has really
  // gone, so each straggler is asked about by name.
  const unseen = ids.filter(id => !byId.has(id));
  if (unseen.length && total > all.length)
    for (const p of await Promise.all(unseen.map(id => api(`/products/${id}`).catch(() => null))))
      if (p) byId.set(p.id, p);

  const lines = ids.map(id => byId.get(id)).filter(Boolean);
  const inCart = p => store.cart[p.id] || 0;
  const notes = [];

  // What is left after that really has gone: withdrawn from sale, or deleted.
  // Taking it out is right; doing it in silence was not.
  const dropped = ids.filter(id => !byId.has(id));
  dropped.forEach(id => setQty(id, 0));
  if (dropped.length) notes.push(dropped.length === 1
    ? "An item in your basket is no longer on sale, and has been taken out"
    : `${dropped.length} items in your basket are no longer on sale, and have been taken out`);

  // The basket is kept on the device, so stock can fall between visits. A line
  // left above what is left would render its old quantity against a lower max,
  // total up at that quantity, and be refused by the server at the very end.
  // Bring it down first, and say so, so the figures are the real ones.
  const trimmed = lines.filter(p => p.stock > 0 && inCart(p) > ceiling(p));
  if (trimmed.length) {
    trimmed.forEach(p => setQty(p.id, ceiling(p)));
    notes.push(`Stock has changed — ${trimmed.map(p => `${p.name} is now ${ceiling(p)}`).join(", ")}`);
  }
  // One toast, not two. toast() writes over whatever is on screen and resets
  // its timer, so a second call would wipe the first before it could be read.
  if (notes.length) { refreshBadges(); toast(notes.join(". ") + "."); }
  if (!lines.length) return route();        // the whole basket had gone stale

  const addresses = await wantAddresses;
  const lineRow = p => `<div class="line" data-line="${p.id}">
    ${thumb(p)}
    <div>
      <a href="#/product/${p.id}"><strong>${esc(p.name)}</strong></a>
      <div class="small muted">${money(p.price)} each</div>
      <div class="small ${stockClass(p.stock)}" data-cap="${p.id}"></div>
      <button class="btn-link small" data-remove="${p.id}">Remove</button>
    </div>
    <div class="text-right">
      <span class="qty">
        <button type="button" data-dec="${p.id}" aria-label="One fewer ${esc(p.name)}">&minus;</button>
        <input value="${inCart(p)}" data-qty="${p.id}" type="number" min="1"
               max="${ceiling(p)}" inputmode="numeric"
               aria-label="Quantity of ${esc(p.name)}">
        <button type="button" data-inc="${p.id}" aria-label="One more ${esc(p.name)}">+</button>
      </span>
      <div class="mt-6"><strong data-total="${p.id}"></strong></div>
    </div></div>`;

  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> / Cart</p>
    <h1>Cart and Checkout</h1>
    <div class="checkout">
      <div>
        <section class="panel">
          <h2 class="muted eyebrow">Cart items <span class="muted" id="lineCount"></span></h2>
          ${lines.map(lineRow).join("")}
          <p class="m-0 mt-10"><a href="#/shop">Continue shopping</a></p>
        </section>

        <section class="panel mt-18">
          <h2 class="muted eyebrow">Delivery details</h2>
          ${loggedIn() ? "" : `<p class="note">An order needs an account.
            <a href="#/login">Log in</a> or
            <a href="#/login/register">create one</a> — your cart is kept.</p>`}
          ${addresses.length ? `<label for="addrPick">Use a saved address</label>
            <select id="addrPick"><option value="">Enter a new address</option>
              ${addresses.map(a => `<option value="${a.id}">${esc(a.label)} — ${esc(a.name)}, ${esc(a.line)}</option>`).join("")}
            </select>` : ""}
          <form id="orderForm">
            <fieldset ${loggedIn() ? "" : "disabled"}>
              <div class="form-grid">
                <div><label for="oName">Customer name</label>
                  <input id="oName" name="name" value="${esc(store.name)}" maxlength="80"
                         required autocomplete="name"></div>
                <div><label for="oPhone">Phone</label>
                  <input id="oPhone" name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}"
                         maxlength="10" required autocomplete="tel"
                         title="10 digits, starting with 6, 7, 8 or 9">
                  <p class="small muted m-0 mt-4">10 digits, starting with 6, 7, 8 or 9.</p></div>
              </div>
              <label for="oAddr">Delivery address</label>
              <textarea id="oAddr" name="address" minlength="5" maxlength="300" required
                        autocomplete="street-address"></textarea>
              <div class="pay">
                <p class="pay-note"><strong>Cash on Delivery</strong><br>
                  <span class="small muted">Pay the courier when it arrives. This is the
                    only payment method.</span></p>
              </div>
              <!-- the summary is a column away on a wide screen and a long scroll
                   above on a narrow one, so the figure being agreed to is repeated
                   at the point of agreeing to it -->
              <p class="pay-total">Total to pay <strong id="sTotal2"></strong></p>
              <p class="err m-0 mb-10" id="stockBlock" role="alert" hidden></p>
              <button id="placeBtn" class="auth-go"
                aria-describedby="stockBlock">Place Order</button>
            </fieldset>
          </form>
        </section>
      </div>

      <aside class="panel summary">
        <h2 class="muted eyebrow">Order summary</h2>
        <label for="coupon" class="small">Coupon code</label>
        <div class="row mb-10">
          <input id="coupon" class="flex-1" maxlength="20" autocomplete="off"
                 placeholder="e.g. GLOW10">
          <button type="button" class="btn-ghost btn-sm" id="applyBtn">Apply</button>
        </div>
        <div id="couponMsg" class="small" role="status"></div>
        <div class="sum-row"><span>Subtotal</span><span id="sSub"></span></div>
        <div class="sum-row"><span>Discount</span><span id="sDisc"></span></div>
        <div class="sum-row"><span>Delivery</span><span id="sDel"></span></div>
        <div class="sum-total"><span>Total</span><span id="sTotal"></span></div>
        <p class="small mt-10" id="freeNote" aria-live="polite"></p>
      </aside>
    </div>`;

  let discount = 0, code = "", subtotal = 0, checkSeq = 0;

  const paint = () => {
    subtotal = lines.reduce((t, p) => t + p.price * inCart(p), 0);
    const payable = Math.max(0, subtotal - discount);
    const delivery = payable >= FREE_DELIVERY_OVER ? 0 : DELIVERY_FEE;
    const n = lines.reduce((t, p) => t + inCart(p), 0);
    $("#lineCount").textContent = `(${plural(n, "item")})`;
    for (const p of lines) {
      $(`[data-total="${p.id}"]`).textContent = money(p.price * inCart(p));
      const cap = $(`[data-cap="${p.id}"]`);
      // a sold-out line will be refused at checkout, so it says so here
      cap.textContent = p.stock === 0 ? "Out of stock \u2014 remove this to order"
        : inCart(p) >= ceiling(p)
          ? (p.stock <= 20 ? `Only ${p.stock} in stock` : "Limit 20 per order")
          : (p.stock < 10 ? stockText(p.stock) : "");
      $(`[data-inc="${p.id}"]`).disabled = inCart(p) >= ceiling(p);
      $(`[data-dec="${p.id}"]`).disabled = inCart(p) <= 1;
    }
    // A line with nothing in stock will be refused by the server, and the page
    // knows it already. Hold the button and say which line, rather than letting
    // an address be filled in for an order that cannot be placed.
    const gone = lines.filter(p => p.stock === 0);
    const block = $("#stockBlock"), btn = $("#placeBtn");
    const why = gone.length
      ? `${gone.map(p => p.name).join(", ")} ${gone.length === 1 ? "is" : "are"} `
        + `out of stock. Remove ${gone.length === 1 ? "it" : "them"} to place this order.`
      : "";
    // Unhidden first, then written. role="alert" announces a change inside a
    // live region, and the text used to be put there while the element was
    // still hidden -- so by the time anything could observe it, nothing had
    // changed. .err carries a background, so it cannot simply stay on the page.
    block.hidden = !why;
    block.textContent = why;
    btn.disabled = gone.length > 0;

    $("#sSub").textContent = money(subtotal);
    $("#sDisc").textContent = discount ? "- " + money(discount) : money(0);
    $("#sDel").textContent = delivery ? money(delivery) : "Free";
    $("#sTotal").textContent = money(payable + delivery);
    $("#sTotal2").textContent = money(payable + delivery);
    // The server charges on the payable amount, after any discount, so the gap
    // is measured there too: a coupon can push an order back under the line.
    const gap = FREE_DELIVERY_OVER - payable;
    const note = $("#freeNote");
    note.textContent = gap > 0
      ? `Add ${money(gap)} more for free delivery.`
      : "This order qualifies for free delivery.";
    note.classList.toggle("muted", gap > 0);
    note.classList.toggle("ok", gap <= 0);
  };

  // A coupon is worth a percentage of the subtotal and may carry a minimum, so
  // it has to be re-checked whenever the basket changes: emptying it towards
  // the minimum should take the discount away rather than leave a stale figure
  // on screen. quiet re-checks keep the message if nothing has changed.
  const checkCoupon = async (v, quiet) => {
    const msg = $("#couponMsg"), seq = ++checkSeq;
    if (!v) { discount = 0; code = ""; msg.textContent = ""; return paint(); }
    try {
      const r = await api(`/offers/check?code=${encodeURIComponent(v)}&subtotal=${subtotal}`);
      if (seq !== checkSeq) return;             // a later change has overtaken this
      discount = r.discount; code = r.code;
      msg.innerHTML = `<span class="pill ok">${esc(r.code)} applied &mdash; ${r.percent}% off</span>`;
    } catch (e) {
      if (seq !== checkSeq) return;
      discount = 0; code = "";
      msg.innerHTML = `<span class="pill bad">${esc(e.message)}</span>`;
      if (quiet) msg.firstChild.textContent += " at this total";
    }
    paint();
  };

  // One quantity, changed in place. Nothing else on the page is rebuilt, so a
  // half-typed address survives it.
  const setLine = async (id, qty) => {
    const p = lines.find(x => x.id === id);
    if (!p) return;
    const next = Math.max(0, Math.min(ceiling(p), Math.floor(qty) || 0));
    setQty(id, next);
    refreshBadges();
    if (!next) {
      const row = $(`[data-line="${id}"]`), at = lines.indexOf(p);
      row.remove();
      lines.splice(at, 1);
      toast(`${p.name} removed`);
      if (!lines.length) return route();      // nothing left: show the empty cart
      // The Remove that was just pressed went with its row, so focus fell back
      // to <body> and the next Tab started again from the top of the page.
      // Hand it to the line that took this one's place, or to the new last one.
      const left = $$("[data-remove]");
      left[Math.min(at, left.length - 1)]?.focus();
    } else {
      $(`[data-qty="${id}"]`).value = next;
    }
    paint();
    if (code) await checkCoupon(code, true);
  };

  paint();

  // a code chosen on the Offers page, used once and then forgotten
  if (store.coupon) {
    $("#coupon").value = store.coupon;
    store.coupon = "";
    checkCoupon($("#coupon").value, false);
  }

  $("#applyBtn").addEventListener("click", () => checkCoupon($("#coupon").value.trim(), false));
  $("#coupon").addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); $("#applyBtn").click(); }
  });

  $("#addrPick")?.addEventListener("change", e => {
    const a = addresses.find(x => String(x.id) === e.target.value);
    if (!a) return;
    $("#oName").value = a.name; $("#oPhone").value = a.phone;
    $("#oAddr").value = [a.line, a.city, a.pincode].filter(Boolean).join(", ");
  });

  const typed = $$("#oName, #oPhone, #oAddr");
  // The browser measures required and minlength against what is in the box;
  // the server measures them against the trimmed value. Five spaces satisfied
  // minlength="5" and came back refused as "Address cannot be blank" a round
  // trip later. Trimming on the way out of a field makes the two agree, and
  // shows the reader an empty box rather than one that looks filled in.
  typed.forEach(el => el.addEventListener("blur", () => { el.value = el.value.trim(); }));
  // Setting .value from script fires no input event, so the picker filling
  // these in does not clear itself.
  const pick = $("#addrPick");
  if (pick) typed.forEach(el => el.addEventListener("input", () => { pick.value = ""; }));

  $$("[data-inc]").forEach(b => b.addEventListener("click",
    () => setLine(+b.dataset.inc, (store.cart[b.dataset.inc] || 0) + 1)));
  $$("[data-dec]").forEach(b => b.addEventListener("click",
    () => setLine(+b.dataset.dec, (store.cart[b.dataset.dec] || 0) - 1)));
  $$("[data-remove]").forEach(b => b.addEventListener("click",
    () => setLine(+b.dataset.remove, 0)));
  $$("[data-qty]").forEach(i => i.addEventListener("change", () => {
    // A typed 0 removes the line, as it always did. Anything that is not a
    // number at all -- an emptied box, or letters, which a number input hands
    // over as "" -- puts back what was there rather than deleting the line.
    const was = store.cart[i.dataset.qty], typed = parseInt(i.value, 10);
    setLine(+i.dataset.qty, Number.isFinite(typed) ? typed : was);
  }));

  $("#orderForm").addEventListener("submit", async e => {
    e.preventDefault();
    // Enter in a field submits without blurring it, so the trim has to happen
    // here too -- and the browser has to judge the trimmed text, which means
    // asking it again. reportValidity shows its own message on the first field
    // at fault, instead of sending spaces off to be refused by the server.
    $$("#oName, #oPhone, #oAddr", e.target).forEach(el => { el.value = el.value.trim(); });
    if (!e.target.reportValidity()) return;
    const btn = $("#placeBtn");
    const fd = new FormData(e.target);
    $$(".err", e.target).forEach(n => n.remove());
    btn.disabled = true; btn.textContent = "Placing\u2026";
    try {
      const order = await api("/orders", "POST", {
        name: fd.get("name"), phone: fd.get("phone"), address: fd.get("address"),
        coupon: code,
        items: Object.entries(store.cart).map(([id, qty]) => ({ product_id: +id, qty })),
      });
      store.cart = {}; refreshBadges();
      toast("Order placed");
      location.hash = "#/orders/" + order.id;
    } catch (err) {
      btn.disabled = false; btn.textContent = "Place Order";
      const box = document.createElement("p");
      box.className = "err"; box.setAttribute("role", "alert");
      box.textContent = err.message;
      e.target.prepend(box);
      box.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
};

// An empty wishlist is a dead end unless it points somewhere, and the same
// markup has to serve both the first render and the moment the last card goes.
const emptyWish = () => `<p class="empty" tabindex="-1">Nothing saved yet.
  Press the <span aria-hidden="true">&#9825;</span><span class="sr-only">heart</span>
  on any product to keep it here.<br><a class="cta mt-18" href="#/shop">Browse the shop</a></p>`;
const savedCount = n => n ? `${plural(n, "product")} saved` : "";

// Takes one card out of the grid without going back to the server. Keeps the
// count and the empty state honest, which a redraw used to do for free.
function dropWishCard(id) {
  const card = $(`[data-wish="${id}"]`)?.closest("article.product");
  const grid = card?.parentElement;
  if (!card || !grid) return route();          // not the shape we expected
  const at = $$("article.product", grid).indexOf(card);
  card.remove();
  const cards = $$("article.product", grid);
  // #wishSaved, not #wishCount: that id is the header badge's, and $ is
  // querySelector, so this line used to write "2 products saved" into the
  // little round badge in the nav and leave the page's own count stale.
  const count = $("#wishSaved");
  if (count) count.textContent = savedCount(cards.length);
  if (!cards.length) {
    const shown = wrap(emptyWish());
    grid.replaceWith(...shown);
    // the card that was focused has gone and taken the grid with it, so the
    // reader is put on the message that replaced it rather than on <body>
    return shown[0]?.focus?.();
  }
  // Same for a card removed from the middle: the heart that was pressed went
  // with it, focus fell back to <body>, and the next Tab started again from
  // the top of the page. Hand it to the card that took this one's place.
  $("[data-wish]", cards[Math.min(at, cards.length - 1)])?.focus();
}
// innerHTML on a fragment, so a string of markup can replace a live element
const wrap = html => {
  const t = document.createElement("template");
  t.innerHTML = html;
  return [...t.content.childNodes];      // materialised: replaceWith empties the live list
};

pages.wishlist = async () => {
  if (!loggedIn()) return needLogin("Wishlist");
  const list = await api("/wishlist");
  wishIds = new Set(list.map(p => p.id)); refreshBadges();
  view.innerHTML = `<div class="with-side with-side-mid">${accountSide("Wishlist")}<section>
    <h1>Wishlist</h1>
    <p class="muted small" id="wishSaved" role="status" aria-live="polite"
      >${savedCount(list.length)}</p>
    ${list.length ? productGrid(list) : emptyWish()}
  </section></div>`;
};

pages.account = async () => {
  if (!loggedIn()) return needLogin("Profile");
  const me = await api("/me");
  store.name = me.name;
  view.innerHTML = `<div class="with-side with-side-mid">${accountSide("Profile")}<section>
    <h1>Profile</h1>
    <div class="panel form-narrow">
      <form id="profileForm">
        <label for="pName">Name</label>
        <input id="pName" name="name" value="${esc(me.name)}" required maxlength="80" autocomplete="name">
        <label for="pPhone">Phone</label>
        <input id="pPhone" name="phone" value="${esc(me.phone)}" maxlength="10" inputmode="numeric"
               pattern="[6-9][0-9]{9}" autocomplete="tel" aria-describedby="pPhoneHint"
               title="10 digits, starting with 6, 7, 8 or 9">
        <p class="small muted" id="pPhoneHint">10 digits, starting with 6, 7, 8 or 9.
          Leave blank if you prefer.</p>
        <label for="pEmail">Email</label>
        <input id="pEmail" value="${esc(me.email)}" readonly aria-describedby="pEmailHint">
        <p class="small muted" id="pEmailHint">Email cannot be changed.</p>
        <button>Save changes</button>
      </form>
    </div>
    <div class="panel form-narrow mt-18">
      <h2 class="h-sm">Change password</h2>
      <p class="small muted" id="pwWarn">Changing this signs you out everywhere else.
        You will stay signed in here.</p>
      <form id="pwForm" aria-describedby="pwWarn">
        <!-- A password manager needs something to file the new password
             against, and looks inside this form to find it. Hidden from sight
             and from the tab order, but still a real field. -->
        <label class="sr-only" for="pwUser">Email</label>
        <input class="sr-only" id="pwUser" name="username" value="${esc(me.email)}"
               readonly tabindex="-1" autocomplete="username">
        <label for="cur">Current password</label>
        <input id="cur" name="current" type="password" minlength="8" maxlength="128"
               required autocomplete="current-password">
        <label for="new">New password</label>
        <input id="new" name="new" type="password" minlength="8" maxlength="128"
               required autocomplete="new-password" aria-describedby="pwHint">
        <p class="small muted" id="pwHint">8 to 128 characters. A passphrase is fine.</p>
        <label for="confirm">Confirm new password</label>
        <input id="confirm" name="confirm" type="password" minlength="8" maxlength="128"
               required autocomplete="new-password">
        <button class="btn-ghost mt-18">Update password</button>
      </form>
    </div>
  </section></div>`;

  onSubmit("#profileForm", async fd => {
    const u = await api("/me", "PUT", { name: fd.get("name"), phone: fd.get("phone") });
    store.name = u.name; toast("Profile saved");
  });
  onSubmit("#pwForm", async (fd, form) => {
    const next = fd.get("new"), confirm = fd.get("confirm");
    // caught by onSubmit, which prints it above the form. The server checks the
    // same thing, since the browser is not the only thing that can post here.
    if (next !== confirm) throw new Error("The new passwords do not match");
    const r = await api("/me/password", "PUT",
                        { current: fd.get("current"), new: next, confirm });
    // the change signs out other devices; this one carries on with a fresh token
    if (r.token) { store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || ""; }
    form.reset(); toast("Password updated. Other devices have been signed out.");
  });
};

// An address could be added and deleted but never corrected, though
// PUT /api/addresses/{aid} has always been there. A typo in a pincode meant
// deleting the whole thing and typing all six fields again.
const addrLines = a => esc([a.line, a.city, a.pincode].filter(Boolean).join(", "));

const addrActions = a => `<span class="acts">
  <button class="btn-link small" data-edit-addr="${a.id}"
    aria-label="Edit the ${esc(a.label)} address">Edit</button>
  <button class="btn-link small" data-del-addr="${a.id}"
    aria-label="Delete the ${esc(a.label)} address">Delete</button></span>`;

const addrConfirm = a => `<span class="acts">
  <span class="small">Delete this address?</span>
  <button class="btn-bad btn-sm" data-del-yes="${a.id}">Delete</button>
  <button class="btn-link small" data-del-no="${a.id}">Keep it</button></span>`;

pages.addresses = async () => {
  if (!loggedIn()) return needLogin("Addresses");
  const list = await api("/addresses");
  const find = id => list.find(a => a.id === +id);
  view.innerHTML = `<div class="with-side with-side-mid">${accountSide("Addresses")}<section>
    <h1>Addresses</h1>
    ${list.length ? `<div class="grid grid-240" id="addrList">
      ${list.map(a => `<div class="card" data-addr="${a.id}">
        <span class="pill">${esc(a.label)}</span>
        <p class="addr-name"><strong>${esc(a.name)}</strong><br>
        <span class="small muted">${esc(a.phone)}</span></p>
        <p class="small">${addrLines(a)}</p>
        <div data-acts="${a.id}">${addrActions(a)}</div>
      </div>`).join("")}</div>` : `<p class="empty">No saved addresses yet.</p>`}
    <div class="panel form-narrow mt-20" id="addrPanel">
      <h2 class="h-sm" id="addrTitle">Add an address</h2>
      <form id="addrForm">
        <div class="form-grid">
          <div><label for="aLabel">Label</label><input id="aLabel" name="label" value="Home" maxlength="30"></div>
          <div><label for="aName">Full name</label><input id="aName" name="name" required maxlength="80"
            autocomplete="name"></div>
        </div>
        <label for="aPhone">Phone</label>
        <input id="aPhone" name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}"
          maxlength="10" required autocomplete="tel" aria-describedby="aPhoneHint"
          title="10 digits, starting with 6, 7, 8 or 9">
        <p class="small muted" id="aPhoneHint">10 digits, starting with 6, 7, 8 or 9.</p>
        <label for="aLine">Address</label>
        <textarea id="aLine" name="line" minlength="5" maxlength="200" required
          autocomplete="street-address"></textarea>
        <div class="form-grid">
          <div><label for="aCity">City</label><input id="aCity" name="city" maxlength="60"
            autocomplete="address-level2"></div>
          <div><label for="aPin">Pincode</label><input id="aPin" name="pincode" maxlength="10"
            inputmode="numeric" autocomplete="postal-code"></div>
        </div>
        <div class="row mt-12">
          <button id="addrSave">Save address</button>
          <button type="button" class="btn-ghost" id="addrClear" hidden>Cancel</button>
        </div>
      </form>
    </div>
  </section></div>`;

  let editing = null;
  const form = $("#addrForm");
  const reset = () => {
    editing = null;
    form.reset();
    form.elements.label.value = "Home";
    $("#addrTitle").textContent = "Add an address";
    $("#addrSave").textContent = "Save address";
    $("#addrClear").hidden = true;
  };

  $("#addrClear").addEventListener("click", reset);

  $("#addrList")?.addEventListener("click", e => {
    const hit = e.target.closest("[data-edit-addr],[data-del-addr],[data-del-yes],[data-del-no]");
    if (!hit) return;
    const d = hit.dataset;
    const a = find(d.editAddr || d.delAddr || d.delYes || d.delNo);
    if (!a) return route();
    const slot = $(`[data-acts="${a.id}"]`);

    if (d.delAddr || d.delNo) {          // ask, or put the buttons back
      if (slot) slot.innerHTML = d.delAddr ? addrConfirm(a) : addrActions(a);
      return;
    }
    if (d.delYes) {
      hit.disabled = true;
      api("/addresses/" + a.id, "DELETE")
        .then(() => { toast("Address deleted"); route(); })
        .catch(err => { hit.disabled = false; toast(err.message); });
      return;
    }
    // Edit: fill the one form rather than build a second one per card
    editing = a.id;
    for (const k of ["label", "name", "phone", "line", "city", "pincode"])
      form.elements[k].value = a[k] || "";
    $("#addrTitle").textContent = "Editing the " + a.label + " address";
    $("#addrSave").textContent = "Save changes";
    $("#addrClear").hidden = false;
    $("#addrPanel").scrollIntoView({ behavior: "smooth", block: "center" });
    form.elements.name.focus();
  });

  // Named one by one rather than Object.fromEntries, so the form and AddressIn
  // stay the same shape whatever else the form grows.
  onSubmit("#addrForm", async fd => {
    const body = {
      label: fd.get("label") || "Home", name: fd.get("name"),
      phone: fd.get("phone"), line: fd.get("line"),
      city: fd.get("city") || "", pincode: fd.get("pincode") || "",
    };
    await api("/addresses" + (editing ? "/" + editing : ""), editing ? "PUT" : "POST", body);
    toast(editing ? "Address updated" : "Address saved");
    route();
  });
};

pages.orders = async (id) => {
  if (!loggedIn()) return needLogin("My Orders");
  if (id) {
    const o = await api("/orders/" + id);
    view.innerHTML = `<div class="with-side with-side-mid">${accountSide("My Orders")}<section>
      <p class="crumb"><a href="#/orders">My Orders</a> / #GLW-${o.id}</p>
      <h1>Order #GLW-${o.id}</h1>
      <p class="muted small">Placed ${fmtDate(o.created)} · ${esc(o.payment)}
        · ${plural(o.items.reduce((t, i) => t + i.qty, 0), "item")}</p>
      ${timeline(o.status, o)}
      <div class="panel">
        ${o.items.map(i => `<div class="line">
          ${thumb(i)}
          <div><a href="#/product/${i.product_id}"><strong>${esc(i.name)}</strong></a>
            <div class="small muted">${money(i.price)} × ${i.qty}</div></div>
          <div><strong>${money(i.price * i.qty)}</strong></div></div>`).join("")}
        <div class="sum-row"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
        ${o.discount ? `<div class="sum-row"><span>Discount ${o.coupon ? `(${esc(o.coupon)})` : ""}</span>
          <span>- ${money(o.discount)}</span></div>` : ""}
        <div class="sum-row"><span>Delivery</span><span>${o.delivery ? money(o.delivery) : "Free"}</span></div>
        <div class="sum-total"><span>Total</span><span>${money(o.total)}</span></div>
      </div>
      <div class="panel mt-16">
        <h2 class="h-sm">Delivery address</h2>
        <p class="small">${esc(o.name)}<br>${esc(o.phone)}<br>${esc(o.address)}</p>
      </div>
      ${canCancel(o)
        ? cancelPanel(o.id, store.isAdmin
            ? "The items go back into stock straight away. A delivered order cannot "
              + "be cancelled here."
            : "You can cancel while the order still says Placed. "
              + "Once we confirm it, message us and we will sort it out.")
        : o.status === CANCELLED ? ""
        : `<p class="small muted mt-16">This order is already
             ${esc(o.status.toLowerCase())}, so it can no longer be cancelled here.
             ${store.isAdmin ? "" : `<a href="#/help">Contact us</a> and we will help.`}</p>`}
    </section></div>`;
    bindCancel(o.id, () => pages.orders(id));
    return;
  }
  // The history arrived whole, however long it was, and every row of it was
  // rendered at once. It is the one list here that only ever grows, so it is
  // paged now, the same way the order book is.
  let shown = 0;
  view.innerHTML = `<div class="with-side with-side-mid">${accountSide("My Orders")}<section>
    <h1>Order History</h1>
    <p class="muted small" id="orderCount" role="status" aria-live="polite"></p>
    <div id="orderList"></div>
    <p class="m-0 mt-16"><button class="btn-ghost" id="moreOrders" hidden>Load more</button></p>
  </section></div>`;

  // historyRow, not orderRow: the order book has a module-level orderRow of its
  // own, and naming this the same shadowed it inside this function.
  const historyRow = o => `<tr>
    <td data-label="Order"><a href="#/orders/${o.id}">#GLW-${o.id}</a></td>
    <td data-label="Date">${fmtDate(o.created)}</td>
    <td data-label="Items">${esc(itemSummary(o))}</td>
    <td data-label="Total">${money(o.total)}</td>
    <td data-label="Status">${statusPill(o.status)}</td>
    </tr>`;

  const load = async append => {
    const btn = $("#moreOrders"), list = $("#orderList");
    btn.disabled = true; btn.textContent = "Loading…";
    try {
      const { items, total } = await api(`/orders?limit=${ORDER_PAGE}&offset=${append ? shown : 0}`);
      shown = append ? shown + items.length : items.length;
      if (!total) {
        list.innerHTML = `<p class="empty">No orders yet. <a href="#/shop">Start shopping</a>.</p>`;
      } else {
        if (!append) list.innerHTML = `<div class="scroll panel flush">
          <table class="orders"><thead><tr>
            <th scope="col">Order</th><th scope="col">Date</th><th scope="col">Items</th>
            <th scope="col">Total</th><th scope="col">Status</th>
          </tr></thead><tbody></tbody></table></div>`;
        // beforeend, so the rows already read keep their place rather than
        // being written out again underneath the reader
        $("tbody", list).insertAdjacentHTML("beforeend", items.map(historyRow).join(""));
      }
      // Says what is on screen against what there is, so the button is not the
      // only clue that this is a page rather than the lot.
      $("#orderCount").textContent = !total ? ""
        : shown < total ? `Showing ${shown} of ${plural(total, "order")}`
        : plural(total, "order");
      btn.hidden = shown >= total;
    } finally { btn.disabled = false; btn.textContent = "Load more"; }
  };

  // A failed Load more must not cost the rows already on screen, which is what
  // letting it reach route() would do.
  $("#moreOrders").addEventListener("click", () => load(true).catch(e => toast(e.message)));
  await load(false);
};

// 20 at a time, as the order book uses.
const ORDER_PAGE = 20;

// What is in an order, in one line. The list used to show only a number, a
// date and a total, so two orders a week apart were told apart by date alone.
// The list already carries its items, so this costs no extra request.
const itemSummary = o => {
  const names = (o.items || []).map(i => i.name);
  if (!names.length) return "";
  return names.length === 1 ? names[0]
    : `${names[0]} and ${plural(names.length - 1, "other")}`;
};

// Drawn inline rather than fetched: one less request, no icon dependency, and
// currentColor means they follow the button's own colour. aria-hidden on both,
// because the button carries the label -- an icon announces nothing by itself.
const EYE = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none"
  stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M1.8 12S5.4 5.8 12 5.8 22.2 12 22.2 12 18.6 18.2 12 18.2 1.8 12 1.8 12Z"/>
  <circle cx="12" cy="12" r="3.1"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none"
  stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M9.8 6A9.9 9.9 0 0 1 12 5.8c6.6 0 10.2 6.2 10.2 6.2a17.6 17.6 0 0 1-3.3 3.9"/>
  <path d="M6.3 7.5A17.4 17.4 0 0 0 1.8 12S5.4 18.2 12 18.2a10 10 0 0 0 4-.8"/>
  <path d="M10 10a2.8 2.8 0 0 0 4 4"/><path d="M3.2 3.2l17.6 17.6"/></svg>`;

// Two ways into the same account system, on one card. The forms are separate
// so each carries only its own fields: Enter in either one submits that form
// and nothing else, and a password manager is not handed a name box on a
// login. #/login opens on Log in, #/login/register on Create account.
pages.login = async (mode) => {
  if (loggedIn()) { location.hash = "#/account"; return; }
  const startOn = mode === "register" ? "reg" : "login";

  const pwField = (id, auto, hint) => `
    <label for="${id}">Password</label>
    <div class="pw">
      <input id="${id}" name="password" type="password" minlength="8" maxlength="128"
             required autocomplete="${auto}"${hint ? ` aria-describedby="${id}Hint"` : ""}>
      <button type="button" class="pw-show" data-pw="${id}" aria-pressed="false"
              aria-label="Show password" title="Show password">${EYE}</button>
    </div>
    ${hint ? `<p class="small muted m-0 mt-4" id="${id}Hint">8 to 128 characters.
      A passphrase is fine.</p>` : ""}`;

  view.innerHTML = `<section class="auth">
    <div class="panel auth-card">
      <h1 class="auth-title">Account</h1>

      <div class="tabs" role="tablist" aria-label="Log in or create an account">
        <button class="tab" role="tab" id="tabLogin" data-tab="login"
                aria-controls="paneLogin" aria-selected="${startOn === "login"}"
                tabindex="${startOn === "login" ? 0 : -1}">Log in</button>
        <button class="tab" role="tab" id="tabReg" data-tab="reg"
                aria-controls="paneReg" aria-selected="${startOn === "reg"}"
                tabindex="${startOn === "reg" ? 0 : -1}">Create account</button>
      </div>

      <form id="paneLogin" class="auth-form" role="tabpanel" aria-labelledby="tabLogin"
            ${startOn === "login" ? "" : "hidden"}>
        <label for="lE">Email</label>
        <input id="lE" name="email" type="email" required autocomplete="email">
        ${pwField("lP", "current-password", false)}
        <p class="small mt-12 m-0"><a href="#/forgot">Forgot your password?</a></p>
        <button class="auth-go">Log in</button>
      </form>

      <form id="paneReg" class="auth-form" role="tabpanel" aria-labelledby="tabReg"
            ${startOn === "reg" ? "" : "hidden"}>
        <label for="rN">Name</label>
        <input id="rN" name="name" maxlength="80" required autocomplete="name"
               pattern=".*\\S.*" title="Please enter your name">
        <label for="rE">Email</label>
        <input id="rE" name="email" type="email" required autocomplete="email">
        ${pwField("rP", "new-password", true)}
        <button class="auth-go">Create account</button>
      </form>
    </div>
  </section>`;

  const TABS = { login: { tab: $("#tabLogin"), pane: $("#paneLogin"), first: "#lE" },
                 reg:   { tab: $("#tabReg"),   pane: $("#paneReg"),   first: "#rN" } };

  // The URL follows the tab through replaceState, which does not fire
  // hashchange: a re-render here would wipe whatever had been typed.
  const show = (key, moveFocus) => {
    for (const [k, t] of Object.entries(TABS)) {
      const on = k === key;
      t.tab.setAttribute("aria-selected", on);
      t.tab.tabIndex = on ? 0 : -1;
      t.pane.hidden = !on;
    }
    history.replaceState(null, "", key === "reg" ? "#/login/register" : "#/login");
    if (moveFocus) { TABS[key].tab.focus(); $(TABS[key].first).focus(); }
  };

  const order = ["login", "reg"];
  $$(".tab").forEach(b => {
    b.addEventListener("click", () => show(b.dataset.tab, true));
    b.addEventListener("keydown", e => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      show(order[(order.indexOf(b.dataset.tab) + step + order.length) % order.length], true);
    });
  });

  $$(".pw-show").forEach(b => b.addEventListener("click", () => {
    const input = $("#" + b.dataset.pw);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    // a struck-through eye while the password is on screen, the plain one
    // while it is hidden -- the icon shows the state, not the action
    b.innerHTML = show ? EYE_OFF : EYE;
    b.setAttribute("aria-pressed", show);
    b.setAttribute("aria-label", show ? "Hide password" : "Show password");
    b.setAttribute("title", show ? "Hide password" : "Show password");
    input.focus();
  }));

  // The endpoint answers "Wrong email or password" either way and hashes a
  // dummy when there is no such account, so neither the wording nor the time
  // taken says whether the address is registered. That is worth keeping: the
  // message is shown exactly as it arrives.
  const submit = (form, action, busy) => form.addEventListener("submit", async e => {
    e.preventDefault();
    $$(".err", form).forEach(n => n.remove());
    const btn = $(".auth-go", form), label = btn.textContent;
    btn.disabled = true; btn.textContent = busy;
    try {
      const fd = new FormData(form);
      const body = { email: fd.get("email"), password: fd.get("password") };
      // The server trims this and refuses what is left if it is empty. It used
      // to be handed "Customer" instead, so someone who typed only spaces got an
      // account under that name rather than being asked for theirs.
      if (action === "register") body.name = (fd.get("name") || "").trim();
      const r = await api("/" + action, "POST", body);
      store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || "";
      await loadWishIds();
      toast(action === "login" ? "Welcome back" : "Account created");
      location.hash = r.is_admin ? "#/admin" : "#/";
    } catch (err) {
      const p = document.createElement("p");
      p.className = "err"; p.setAttribute("role", "alert");
      p.textContent = err.message;
      form.prepend(p);
      $(action === "register" ? "#rE" : "#lE").focus();
    } finally { btn.disabled = false; btn.textContent = label; }
  });
  submit($("#paneLogin"), "login", "Logging in\u2026");
  submit($("#paneReg"), "register", "Creating\u2026");
};

pages.forgot = async () => {
  view.innerHTML = `<h1>Forgot your password?</h1>
    <div class="panel form-narrow">
      <p class="muted small">Enter the email you signed up with and we will send you
        a link to choose a new password.</p>
      <form id="forgotForm">
        <label for="fgEmail">Email</label>
        <input id="fgEmail" name="email" type="email" required autocomplete="email">
        <div class="row mt-12">
          <button>Send reset link</button>
          <a class="small" href="#/login">Back to log in</a>
        </div>
      </form>
    </div>`;
  onSubmit("#forgotForm", async fd => {
    const r = await api("/forgot-password", "POST", { email: fd.get("email") });
    // The same answer either way, so the page cannot be used to find out who
    // has an account. The expiry comes back with it rather than being written
    // here, where a change to RESET_MINUTES would have left it behind.
    view.innerHTML = `<h1 tabindex="-1" id="fgDone">Check your email</h1>
      <div class="panel form-narrow">
        <p>${esc(r.message)}</p>
        <p class="small muted">The link works once and expires in
          ${plural(r.minutes, "minute")}. If it does not arrive, check your spam folder.</p>
        <p class="small"><a href="#/login">Back to log in</a></p>
      </div>`;
    // The form it replaced had the focus; without this it falls to the body and
    // a screen reader is told nothing happened.
    $("#fgDone").focus();
  });
};

pages.reset = async (resetToken) => {
  if (!resetToken) {
    view.innerHTML = `<h1>Reset password</h1>
      <p class="err">That link is incomplete. Please use the full link from your email.</p>
      <p class="small"><a href="#/forgot">Ask for a new link</a></p>`;
    return;
  }
  // check before asking for a new password, so a stale link fails fast
  const { valid, minutes } = await api("/reset-password?token=" + encodeURIComponent(resetToken));
  if (!valid) {
    view.innerHTML = `<h1>Reset password</h1>
      <div class="panel form-narrow">
        <p class="err">That reset link has expired or has already been used.</p>
        <p class="small"><a href="#/forgot">Ask for a new link</a></p>
      </div>`;
    return;
  }
  view.innerHTML = `<h1>Choose a new password</h1>
    <div class="panel form-narrow">
      <form id="resetForm">
        <label for="rsPw">New password</label>
        <input id="rsPw" name="password" type="password" minlength="8" maxlength="128"
               required autocomplete="new-password" aria-describedby="rsHint">
        <label for="rsPw2">Repeat it</label>
        <input id="rsPw2" name="confirm" type="password" minlength="8" maxlength="128"
               required autocomplete="new-password">
        <p class="small muted" id="rsHint">8 to 128 characters. Saving this will sign you
          out of every other device.</p>
        <p class="small muted">This link was good for ${plural(minutes, "minute")} and
          stops working once the password is saved.</p>
        <button>Save new password</button>
      </form>
    </div>`;
  onSubmit("#resetForm", async fd => {
    if (fd.get("password") !== fd.get("confirm")) throw new Error("Both passwords must match");
    const r = await api("/reset-password", "POST",
      { token: resetToken, password: fd.get("password") });
    store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || "";
    await loadWishIds(); refreshBadges();
    toast("Password changed. You are signed in.");
    location.hash = r.is_admin ? "#/admin" : "#/";
  });
};

// Static by design: no data is fetched, so there is nothing here that can be
// out of date except the words. Every figure quoted is read from the same
// constants the checkout charges from, so the policy cannot drift from the
// code. Anything the code does not know is marked rather than guessed.
const HELP_SECTIONS = [["shipping", "Shipping"], ["returns", "Returns"],
                       ["contact", "Contact"], ["privacy", "Privacy"],
                       ["faq", "FAQ"]];

// Everything on the Help page that is a fact about the business rather than
// about how the site works. These were written out as "[TO FILL]" in ten
// separate places in the markup, which published a developer's note to
// customers in a yellow dashed box and meant filling them in was ten edits.
// Fill one in here and it appears on the page; leave it empty and its line is
// left off, because a question with no answer is better not asked.
const HELP_FACTS = {
  deliveryTime: "",            // how long delivery takes
  deliveryArea: "",            // where we deliver
  returnHow: "",               // how to start a return
  refundWhen: "",              // when a refund arrives
  damaged: "",                 // damaged or wrong item
  email: "",                   // contact email
  phone: "",                   // contact phone
  hours: "",                   // working hours
  mailProvider: "",            // who sends reset and cancellation emails
  dataRequests: "",            // how to ask for a copy, or for deletion
};
// extra holds bullets that come from the code rather than from the shop, so a
// section can still have a list when none of its facts are filled in.
const factList = (pairs, extra = "") => {
  const have = pairs.filter(([k]) => HELP_FACTS[k])
    .map(([k, label]) => `<li><strong>${label}</strong> ${esc(HELP_FACTS[k])}</li>`).join("");
  return extra || have
    ? `<ul>${extra}${have}</ul>`
    : `<p class="muted small">Not published yet.</p>`;
};

const faqItem = (q, a) => `<details class="faq-item">
  <summary>${q}</summary><div class="faq-body">${a}</div></details>`;

pages.help = async (section) => {
  view.innerHTML = `<div class="prose">
    <p class="crumb"><a href="#/">Home</a> / Help</p>
    <h1>Help &amp; Policies</h1>
    <p class="muted">How delivery, returns and your details are handled.</p>

    <nav class="jump" aria-label="Sections on this page">
      ${HELP_SECTIONS.map(([id, label]) =>
        `<a href="#/help/${id}" data-jump="${id}">${label}</a>`).join("")}
    </nav>

    <section class="help-sec" id="sec-shipping">
      <h2 tabindex="-1">Shipping</h2>
      <p>Orders are packed within 24 hours of being placed.</p>
      ${factList([["deliveryTime", "How long it takes."],
                  ["deliveryArea", "Where we deliver."]],
        `<li><strong>Delivery charge.</strong> ${freeDeliveryNote()}
          Below that it is ${money(DELIVERY_FEE)}. The charge is worked out on
          what is left after any discount, so a coupon can take an order back
          under ${money(FREE_DELIVERY_OVER)}.</li>`)}
      <p class="small muted">Follow an order from
        <a href="#/orders">My Orders</a>: it moves from Placed to Confirmed,
        Processing, Shipped and Delivered.</p>
    </section>

    <section class="help-sec" id="sec-returns">
      <h2 tabindex="-1">Returns</h2>
      <p>Unopened items can be returned within 7 days of delivery.</p>
      ${factList([["returnHow", "How to start one."],
                  ["refundWhen", "When the refund arrives."],
                  ["damaged", "Damaged or wrong item."]])}
      <p class="small muted">A return is different from a cancellation. While an
        order still says Placed you can cancel it yourself and nothing ships.</p>
    </section>

    <section class="help-sec" id="sec-contact">
      <h2 tabindex="-1">Contact</h2>
      ${factList([["email", "Email."], ["phone", "Phone."],
                  ["hours", "Working hours."]])}
      <p class="small muted">Forgotten your password? Ask for a reset link from the
        <a href="#/forgot">log-in page</a> rather than writing in.</p>
    </section>

    <section class="help-sec" id="sec-privacy">
      <h2 tabindex="-1">Privacy</h2>
      <p>This describes what this site actually records, which is only what it
        needs to take an order and keep you signed in.</p>

      <h3 class="h-sm">What is stored</h3>
      <ul>
        <li><strong>Your account.</strong> Name, email, and a phone number if you
          give one. Your password is stored hashed, never as you typed it.</li>
        <li><strong>Orders.</strong> The delivery name, phone and address you
          enter, what you bought, the amounts, any coupon used, and the status.</li>
        <li><strong>Saved addresses.</strong> Only those you choose to save.</li>
        <li><strong>Wishlist.</strong> Which products you saved.</li>
        <li><strong>Reviews.</strong> Your rating and words, published beside the
          product with your name.</li>
      </ul>

      <h3 class="h-sm">What stays in your browser</h3>
      <p>Your basket, your sign-in token, your name and any coupon you picked are
        held on your own device and are not sent anywhere until you place an
        order. Clearing your browser data clears them. The site sets
        <strong>no cookies</strong>.</p>

      <h3 class="h-sm">Who else sees it</h3>
      <ul>
        <li><strong>Nobody, for advertising.</strong> There is no analytics,
          no advertising and no third-party tracking on this site.</li>
        <li><strong>Email.</strong> Password reset links and order cancellation
          notices are sent through an email provider${HELP_FACTS.mailProvider
            ? `: ${esc(HELP_FACTS.mailProvider)}` : ""}.</li>
      </ul>

      <h3 class="h-sm">Your data</h3>
      ${HELP_FACTS.dataRequests
        ? `<p>To ask for a copy of what is held about you, or to have it
            deleted: ${esc(HELP_FACTS.dataRequests)}</p>`
        : `<p>You can ask for a copy of what is held about you, or for it to be
            deleted. How to ask is not published yet.</p>`}
    </section>

    <section class="help-sec" id="sec-faq">
      <h2 tabindex="-1">FAQ</h2>
      <div class="faq">
        ${faqItem("Which payment methods can I use?",
          `<p>Cash on Delivery only. You pay the courier when the order arrives.
           No card or online payment is taken on this site, which is also why no
           payment details are ever stored.</p>`)}
        ${faqItem("Can I cancel an order?",
          `<p>Yes, while it still says <strong>Placed</strong>. Open it from
           <a href="#/orders">My Orders</a> and cancel there; the items go back
           into stock straight away.</p>
           <p>Once it has been confirmed the cancel button is gone, because it is
           already being prepared. Get in touch and we will sort it out.</p>`)}
        ${faqItem("How do coupons work?",
          `<p>Enter the code in your cart and press Apply. The discount is a
           percentage off your subtotal, and some codes only work above a
           minimum order.</p>
           <p><strong>One code per order.</strong> Applying another replaces the
           first. The delivery charge is worked out after the discount, so a
           large enough coupon can take the order back under
           ${money(FREE_DELIVERY_OVER)} and add ${money(DELIVERY_FEE)}.</p>`)}
        ${faqItem("Do I need an account to order?",
          `<p>Yes. An order has to belong to someone so it can be tracked and
           cancelled. You can browse and fill a basket without one \u2014 it is kept
           on your device until you sign in.</p>`)}
        ${faqItem("Where is my order?",
          `<p><a href="#/orders">My Orders</a> shows every order and where it has
           got to. The shop moves it one step at a time, so the stage you see is
           the stage it is at.</p>`)}
      </div>
    </section>
  </div>`;

  // route() scrolls to the top after a page renders, so a jump has to be
  // queued behind it rather than run during the render.
  const go = id => {
    const el = $("#sec-" + id);
    if (!el) return;
    setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      // Scrolling moved the page but not the reader's place in it: the next Tab
      // carried on from the jump link, and a screen reader stayed where it was.
      // The heading takes focus so both continue from the section asked for.
      // preventScroll, because focusing would otherwise scroll the heading into
      // view itself and lose the 86px .help-sec keeps clear of the sticky header.
      $("h2", el)?.focus({ preventScroll: true });
    }, 0);
  };
  if (section) go(section);

  // Jumping within a page the router already has open should not rebuild it,
  // which would shut every FAQ answer the reader had opened. The address bar
  // is kept honest with replaceState, which does not fire hashchange.
  $$("[data-jump]").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    history.replaceState(null, "", "#/help/" + a.dataset.jump);
    go(a.dataset.jump);
  }));
};

/* ---------- admin ---------- */
function adminGuard() {
  if (!loggedIn()) { needLogin("Admin"); return false; }
  if (!store.isAdmin) {
    // This told the reader to run `python seed.py your@email.com`, which is a
    // command for whoever runs the server, on a page any signed-in customer can
    // reach by typing #/admin. It also had nothing to click. The instruction
    // lives in the README, where the person who can act on it will look; this
    // page now reads like the rest of the site and offers a way out.
    view.innerHTML = `<section class="gate">
      <div class="panel gate-card">
        <h1 class="gate-title">Admin</h1>
        <p class="muted m-0">You are signed in, but this is not a staff account,
          so there is nothing here for it.</p>
        <div class="gate-acts">
          <a class="cta" href="#/">Back to the shop</a>
          <button class="cta cta-ghost" data-logout="#/login">Sign in as staff</button>
        </div>
        <p class="small muted m-0">Signing in as staff logs this account out first.</p>
      </div>
    </section>`;
    return false;
  }
  return true;
}

pages.admin = async (section) => {
  if (!adminGuard()) return;
  const which = section || "dashboard";
  // Every admin page needs the menu badge, but the dashboard's own reply
  // carries that count, so it fills it in itself. Fetching /admin/alerts here
  // as well asked the server for every restock product's full row -- 262 bytes
  // apiece -- to learn a number already on its way, and did it first, so the
  // page could not even start loading until that round trip came back.
  if (which !== "dashboard") await refreshAlertCount();
  if (which === "alerts") return adminAlerts();
  if (which === "dashboard") return adminDashboard();
  if (which === "products") return adminProducts();
  if (which === "orders") return adminOrders();
  if (which === "customers") return adminCustomers();
  if (which === "offers") return adminOffers();
  if (which === "reviews") return adminReviews();
  if (which === "reports") return adminReports();
  return adminDashboard();
};

// The same facts the cancellation email carries, on screen, so the shop can
// catch up without digging through an inbox.
const cancelledBy = o => o.cancelled_by === "shop" ? "cancelled by you"
  : o.cancelled_by === "customer" ? "cancelled by the customer"
  : "cancelled";        // blank on orders from before this was recorded

function cancellationPanel(d) {
  const list = d.cancellations || [];
  if (!list.length) return "";
  return `<h2>Recent Cancellations
      <span class="badge badge-bad">${d.cancelled}</span></h2>
    <div class="panel">
      ${list.map(o => `<div class="cx-row">
        <div>
          <a href="#/orders/${o.id}"><strong>#GLW-${o.id}</strong></a>
          <span class="small muted"> ${esc(o.name || "Customer")}</span>
          <div class="small muted">${esc(fmtDate(o.cancelled || o.created))}
            · ${esc(cancelledBy(o))}
            · ${plural(o.items, "item")}</div>
          ${o.cancel_reason
            ? `<div class="small cx-reason">&ldquo;${esc(o.cancel_reason)}&rdquo;</div>`
            : `<div class="small muted">No reason given</div>`}
        </div>
        <div class="cx-total"><strong>${money(o.total)}</strong>
          <div class="small muted">back in stock</div></div>
      </div>`).join("")}
      ${d.cancelled > list.length
        ? `<p class="small muted caption">Showing the latest
             ${list.length} of ${d.cancelled}.
             <a href="#/admin/orders">See all orders &rarr;</a></p>`
        : ""}
    </div>`;
}

async function adminDashboard() {
  // The menu is the only way around the admin pages, and it depends on none of
  // these figures, so it goes up first and they drop in underneath. It used to
  // wait behind two round trips; worse, a failure in either threw out to the
  // router, which replaced the whole thing with the shop's generic error page
  // -- no admin menu at all, and advice to log in and try again, addressed to
  // someone already signed in as staff.
  view.innerHTML = `<div class="with-side">${adminSide("Dashboard")}<section>
    <h1>Dashboard</h1>
    <div id="dashBody"><p class="muted">Loading&hellip;</p></div>
  </section></div>`;
  const body = $("#dashBody");
  let d;
  try {
    d = await api("/admin/dashboard");
  } catch (e) {
    body.innerHTML = `<p class="err">These figures could not be loaded.
        ${esc(e.message)}</p>
      <p><button class="cta" id="dashAgain">Try again</button></p>
      <p class="small muted m-0">The menu still works, so the other
        admin pages are reachable meanwhile.</p>`;
    $("#dashAgain").addEventListener("click", () => adminDashboard());
    return;
  }
  const restock = d.out_of_stock + d.low;
  setAlertBadge(restock);
  body.innerHTML = `
    <div class="stats">
      <div class="stat"><div class="k">Orders, all time</div><div class="v">${d.count}</div>
        ${d.count ? `<a class="small" href="#/admin/orders">Open the order book &rarr;</a>` : ""}</div>
      <div class="stat"><div class="k">Sales, all time</div><div class="v">${money(d.sales)}</div>
        ${d.count ? `<a class="small" href="#/admin/reports">See the sales report &rarr;</a>` : ""}</div>
      <div class="stat"><div class="k">Needs restocking</div><div class="v">${restock}</div>
        ${d.out_of_stock
          ? `<div class="small stock-out">${plural(d.out_of_stock, "product")} out of stock</div>`
          : ""}
        ${restock ? `<a class="small" href="#/admin/alerts">See what to restock &rarr;</a>` : ""}</div>
      <div class="stat"><div class="k">Customers</div><div class="v">${d.customers}</div>
        ${d.customers ? `<a class="small" href="#/admin/customers">Open the customer list &rarr;</a>` : ""}</div>
    </div>
    ${d.cancelled ? `<p class="small muted">Orders and Sales leave out
      cancelled orders.</p>` : ""}
    ${cancellationPanel(d)}
    <h2>Recent Orders</h2>
    ${d.orders.length ? `<div class="scroll panel flush"><table class="orders">
      <thead><tr><th scope="col">Order</th><th scope="col">Date</th>
        <th scope="col">Total</th><th scope="col">Status</th></tr></thead>
      <tbody>${d.orders.map(o => `<tr>
        <td data-label="Order"><div><a href="#/orders/${o.id}">#GLW-${o.id}</a>
          <div class="small muted">${esc(o.name || "Customer")}</div></div></td>
        <td data-label="Date">${fmtDate(o.created)}</td>
        <td data-label="Total">${money(o.total)}</td>
        <td data-label="Status">${statusCell(o)}</td>
      </tr>`).join("")}</tbody></table></div>
      ${d.count + d.cancelled > d.orders.length
        ? `<p class="small muted caption">The latest ${d.orders.length}.
             <a href="#/admin/orders">See all orders &rarr;</a></p>` : ""}`
      : `<p class="empty">No orders yet.</p>`}`;
  bindStatus();
}

// A cancelled order has had its stock returned, so it must not be moved back
// into the flow; the dropdown is replaced by the end state instead.
// Status only moves one step forward, so the dropdown offers where the order is
// and where it can go next. Delivered is the end of the line and gets a pill, like
// Cancelled, rather than a control that can only fail.
const statusCell = o => {
  if (o.status === CANCELLED)
    return `${statusPill(o.status)}${o.cancel_reason
      ? `<div class="small muted">${esc(o.cancel_reason)}</div>` : ""}`;
  const here = STATUSES.indexOf(o.status);
  if (here === STATUSES.length - 1) return statusPill(o.status);
  const choices = [o.status, STATUSES[here + 1]];
  // Without a name of its own a screen reader announces this as a bare
  // combo box: the row says which order it belongs to, the control did not.
  return `<select data-status="${o.id}" aria-label="Status of order #GLW-${o.id}"
    >${choices.map(st =>
    `<option ${st === o.status ? "selected" : ""}>${st}</option>`).join("")}</select>`;
};

// The PATCH reply carries the order back, so the cell is redrawn from it: the
// dropdown then offers the step after the one just set, instead of being left on
// a status it has already reached with nowhere further to go. Only the new cell
// is bound, so every other row keeps the one listener it already had.
function bindStatusSelect(sel) {
  sel.addEventListener("change", async () => {
    const id = sel.dataset.status, cell = sel.closest("td");
    sel.disabled = true;
    try {
      const o = await api("/admin/orders/" + id, "PATCH", { status: sel.value });
      toast("Order #GLW-" + id + " → " + o.status);
      if (!cell) return route();
      cell.innerHTML = statusCell(o);
      $$("[data-status]", cell).forEach(bindStatusSelect);
    } catch (e) {
      sel.disabled = false;
      toast(e.message);
      route();                     // the row is stale now, so redraw from the server
    }
  });
}

function bindStatus() {
  $$("[data-status]").forEach(bindStatusSelect);
}

const adminOrderFilter = { q: "", status: "" };

const orderRow = o => `<tr>
  <td data-label="Order"><a href="#/orders/${o.id}">#GLW-${o.id}</a></td>
  <td data-label="Customer"><div>${esc(o.name || "—")}
    <div class="small muted">${esc(o.phone || "no phone number")}</div></div></td>
  <td data-label="Date">${fmtDate(o.created)}</td>
  <td data-label="Items">${o.items.length}</td>
  <td data-label="Total">${money(o.total)}</td>
  <td data-label="Status">${statusCell(o)}</td>
</tr>`;

// This page used to read the dashboard's list, which stops at the twenty most
// recent, so an older order could not be reached at all and nothing said so.
// It has its own endpoint now, filtered and paged like the shop.
async function adminOrders() {
  const f = adminOrderFilter;
  view.innerHTML = `<div class="with-side">${adminSide("Orders")}<section>
    <h1>Orders</h1>
    <div class="row mb-14">
      <input id="aoQ" class="mw-240" value="${esc(f.q)}"
        placeholder="Name, phone or #GLW-1234"
        aria-label="Search orders by customer name, phone number or order number">
      <select id="aoStatus" class="mw-200" aria-label="Show only one status">
        <option value="">All statuses</option>
        ${[...STATUSES, CANCELLED].map(st =>
          `<option ${st === f.status ? "selected" : ""}>${st}</option>`).join("")}</select>
    </div>
    <p class="small muted" id="aoCount" role="status" aria-live="polite"></p>
    <div id="aoList"></div>
    <p class="more-wrap"><button class="btn-ghost" id="aoMore" hidden>Load more</button></p>
  </section></div>`;

  let seq = 0, shown = 0;
  const PAGE = 20;
  const list = $("#aoList"), more = $("#aoMore"), count = $("#aoCount");

  // Bind only the selects just added, so rows already on the page keep the one
  // listener they have rather than collecting another on every Load more.
  const addRows = (items, tbody) => {
    const t = document.createElement("template");
    t.innerHTML = items.map(orderRow).join("");
    $$("[data-status]", t.content).forEach(bindStatusSelect);
    tbody.append(t.content);
  };

  const load = async (append = false) => {
    const mine = ++seq;
    if (!append) shown = 0;
    list.setAttribute("aria-busy", "true");
    more.disabled = true;
    const qs = new URLSearchParams({ limit: PAGE, offset: shown });
    if (f.q) qs.set("q", f.q);
    if (f.status) qs.set("status", f.status);
    try {
      const { items, total } = await api("/admin/orders?" + qs);
      if (mine !== seq) return;        // a newer search has overtaken this one
      shown += items.length;
      const tbody = append && $("tbody", list);
      if (tbody) addRows(items, tbody);
      else {
        list.innerHTML = items.length
          ? `<div class="scroll panel flush"><table class="orders">
              <thead><tr><th scope="col">Order</th><th scope="col">Customer</th>
                <th scope="col">Date</th><th scope="col">Items</th>
                <th scope="col">Total</th><th scope="col">Status</th></tr></thead>
              <tbody></tbody></table></div>`
          : `<p class="empty">${f.q || f.status
              ? "No order matches that. Clear the search or pick another status."
              : "No orders yet."}</p>`;
        if (items.length) addRows(items, $("tbody", list));
      }
      count.textContent = total
        ? `Showing ${shown} of ${plural(total, "order")}`
        : "";
      more.hidden = shown >= total;
      more.textContent = `Load more (${total - shown} to go)`;
    } catch (e) {
      if (mine !== seq) return;
      list.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      count.textContent = "";
      more.hidden = true;
    } finally {
      if (mine === seq) { list.removeAttribute("aria-busy"); more.disabled = false; }
    }
  };

  let t;
  $("#aoQ").addEventListener("input", e => {
    f.q = e.target.value;
    clearTimeout(t); t = setTimeout(() => load(), 300);
  });
  $("#aoStatus").addEventListener("change", e => { f.status = e.target.value; load(); });
  more.addEventListener("click", () => load(true));
  load();
}

const adminCustomerFilter = { q: "", sort: "recent" };

// A customer who ordered once and cancelled counted zero on both figures,
// reading exactly like one who never ordered. Say which it is.
const orderCount = c => c.orders
  ? `${c.orders}${c.cancelled ? ` <span class="small muted">(+${c.cancelled} cancelled)</span>` : ""}`
  : c.cancelled
    ? `0 <span class="small muted">(${plural(c.cancelled, "cancelled order")})</span>`
    : `<span class="muted">None yet</span>`;

const customerRow = c => `<tr>
  <td data-label="Name">${esc(c.name || "—")}</td>
  <td data-label="Email" class="small"><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></td>
  <td data-label="Phone" class="small">${esc(c.phone || "—")}</td>
  <td data-label="Orders">${orderCount(c)}</td>
  <td data-label="Spent">${money(c.spent)}</td>
  <td data-label="Joined" class="small">${fmtDate(c.created)}</td>
  <td data-label="Orders list"><button class="btn-link small"
    data-customer="${esc(c.name || c.email)}"
    aria-label="See orders from ${esc(c.name || c.email)}">See orders &rarr;</button></td>
</tr>`;

// This used to fetch every customer at once and render them as one table.
async function adminCustomers() {
  const f = adminCustomerFilter;
  view.innerHTML = `<div class="with-side">${adminSide("Customers")}<section>
    <h1>Customers</h1>
    <div class="row mb-14">
      <input id="acQ" class="mw-240" value="${esc(f.q)}" placeholder="Name, email or phone"
        aria-label="Search customers by name, email or phone number">
      <select id="acSort" class="mw-200" aria-label="Order this list by">
        ${[["recent", "Newest first"], ["spent", "Highest spend first"],
           ["orders", "Most orders first"], ["name", "Name, A to Z"]].map(([v, t]) =>
          `<option value="${v}" ${v === f.sort ? "selected" : ""}>${t}</option>`).join("")}</select>
    </div>
    <p class="small muted" id="acCount" role="status" aria-live="polite"></p>
    <div id="acList"></div>
    <p class="more-wrap"><button class="btn-ghost" id="acMore" hidden>Load more</button></p>
    <p class="small muted mt-16">Orders and spend count orders that still stand.
      Cancelled ones are noted beside the count but are not added in.</p>
  </section></div>`;

  let seq = 0, shown = 0;
  const PAGE = 25;
  const list = $("#acList"), more = $("#acMore"), count = $("#acCount");

  const load = async (append = false) => {
    const mine = ++seq;
    if (!append) shown = 0;
    list.setAttribute("aria-busy", "true");
    more.disabled = true;
    const qs = new URLSearchParams({ limit: PAGE, offset: shown, sort: f.sort });
    if (f.q) qs.set("q", f.q);
    try {
      const { items, total } = await api("/admin/customers?" + qs);
      if (mine !== seq) return;        // a newer search has overtaken this one
      shown += items.length;
      const tbody = append && $("tbody", list);
      if (tbody) tbody.insertAdjacentHTML("beforeend", items.map(customerRow).join(""));
      else list.innerHTML = items.length
        ? `<div class="scroll panel flush"><table class="orders">
            <thead><tr><th scope="col">Name</th><th scope="col">Email</th>
              <th scope="col">Phone</th><th scope="col">Orders</th>
              <th scope="col">Spent</th><th scope="col">Joined</th>
              <th scope="col"><span class="sr-only">Orders list</span></th></tr></thead>
            <tbody>${items.map(customerRow).join("")}</tbody></table></div>`
        : `<p class="empty">${f.q
            ? "No customer matches that. Try part of a name, email or phone number."
            : "No customers yet."}</p>`;
      count.textContent = total ? `Showing ${shown} of ${plural(total, "customer")}` : "";
      more.hidden = shown >= total;
      more.textContent = `Load more (${total - shown} to go)`;
    } catch (e) {
      if (mine !== seq) return;
      list.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      count.textContent = "";
      more.hidden = true;
    } finally {
      if (mine === seq) { list.removeAttribute("aria-busy"); more.disabled = false; }
    }
  };

  let t;
  $("#acQ").addEventListener("input", e => {
    f.q = e.target.value;
    clearTimeout(t); t = setTimeout(() => load(), 300);
  });
  $("#acSort").addEventListener("change", e => { f.sort = e.target.value; load(); });
  more.addEventListener("click", () => load(true));

  // The hash router splits on "/", so a query string in the link would arrive
  // as part of the section name and land on the dashboard. The Orders page
  // reads its own filter, so set that and go.
  list.addEventListener("click", e => {
    const b = e.target.closest("[data-customer]");
    if (!b) return;
    adminOrderFilter.q = b.dataset.customer;
    adminOrderFilter.status = "";
    location.hash = "#/admin/orders";
  });
  load();
}

// The same two words the Products page uses for the same two states, so a
// product does not read "6 left" here and "Low stock" there.
const alertPill = p => p.stock === 0
  ? `<span class="pill bad">Out of stock</span>`
  : `<span class="pill warn">Low stock</span>`;

// How bad it is, in words, rather than repeating the Stock column's figure.
const alertSummary = d => {
  const parts = [];
  if (d.out_of_stock) parts.push(`${plural(d.out_of_stock, "product")} out of stock`);
  if (d.low) parts.push(`${d.out_of_stock ? d.low : plural(d.low, "product")} running low`);
  return `${parts.join(" \u00b7 ")}. Most urgent first.`;
};

async function adminAlerts() {
  const d = await api("/admin/alerts");
  view.innerHTML = `<div class="with-side">${adminSide("Stock Alerts")}<section>
    <h1>Stock Alerts</h1>
    ${d.total
      ? `<p class="muted small" role="status">${alertSummary(d)}</p>
         <div class="scroll panel flush"><table class="orders">
           <thead><tr><th scope="col">Product</th><th scope="col">Category</th>
             <th scope="col">Stock</th><th scope="col">Alert below</th>
             <th scope="col">Status</th>
             <th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
           <tbody>${d.items.map(p => `<tr>
             <td data-label="Product"><div class="row row-tight">
               <span class="thumb-cell">${thumb(p)}</span>
               <span>${esc(p.name)}</span></div></td>
             <td data-label="Category" class="small">${esc(p.category)}</td>
             <td data-label="Stock"><strong>${p.stock}</strong></td>
             <td data-label="Alert below" class="small muted">${p.low_stock_at || "off"}</td>
             <td data-label="Status">${alertPill(p)}${p.alerted
               ? ` <span class="small muted">\u00b7 alert emailed</span>` : ""}</td>
             <td data-label="Actions"><button class="btn-link small"
               data-restock="${esc(p.name)}"
               aria-label="Restock ${esc(p.name)}">Restock &rarr;</button></td>
           </tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">Every product is above its alert level. Nothing to restock.</p>`}
    <p class="small muted mt-16">
      Every admin is emailed the moment a product first drops to zero or below its
      level \u2014 once per product, not on every order. Restocking it above the level
      arms the warning again.</p>
    <p class="small muted">
      Set each product's level with <strong>Alert me below</strong> on the
      <a href="#/admin/products">Products</a> page. A level of 0 switches the alert off,
      but anything at zero stock is always listed.</p>
  </section></div>`;

  // Restock used to be a plain link to #/admin/products. That page keeps its
  // search between visits and nothing reset it, so after any earlier search
  // the product this row came from was not even on the list that opened.
  $("tbody", view)?.addEventListener("click", e => {
    const b = e.target.closest("[data-restock]");
    if (!b) return;
    adminProductFilter.q = b.dataset.restock;
    adminProductFilter.category = "";
    location.hash = "#/admin/products";
  });
}

const adminReviewFilter = { q: "", rating: "" };

// A review runs to a thousand characters. A long one is folded away rather
// than stretching the row, and opens in place.
const reviewBody = r => !r.body
  ? `<span class="muted">No comment</span>`
  : r.body.length <= 180
    ? esc(r.body)
    : `<details class="rv"><summary class="small">${plural(r.body.split(/\s+/).length,
        "word")} &mdash; read it</summary><p class="small m-0 mt-4">${esc(r.body)}</p></details>`;

const reviewRow = r => `<tr>
  <td data-label="Product" class="small">${esc(r.product)}</td>
  <td data-label="Rating" class="small nowrap">${ratingCell(r.rating)}</td>
  <td data-label="Review" class="small">${reviewBody(r)}</td>
  <td data-label="Customer" class="small">${esc(r.name)}
    <div class="muted">${esc(r.email)}</div></td>
  <td data-label="Date" class="small nowrap">${fmtDate(r.created)}</td>
  <td data-label="Actions">${reviewActions(r)}</td>
</tr>`;

const reviewActions = r => `<button class="btn-link small" data-drop="${r.id}"
  aria-label="Delete the review of ${esc(r.product)} by ${esc(r.name)}">Delete</button>`;

const reviewConfirm = r => `<span class="acts">
  <span class="small">Delete this for good?</span>
  <button class="btn-bad btn-sm" data-drop-yes="${r.id}">Delete</button>
  <button class="btn-link small" data-drop-no="${r.id}">Keep it</button></span>`;

// The list used to be fetched whole, and the empty state said the same thing
// twice: "Nothing to moderate yet." above "No reviews have been written yet."
async function adminReviews() {
  const f = adminReviewFilter;
  view.innerHTML = `<div class="with-side">${adminSide("Reviews")}<section>
    <h1>Reviews</h1>
    <div class="row mb-14">
      <input id="rvQ" class="mw-240" value="${esc(f.q)}" placeholder="Product, customer or wording"
        aria-label="Search reviews by product, customer or what they wrote">
      <select id="rvStars" class="mw-200" aria-label="Show only one rating">
        <option value="">Every rating</option>
        ${[5, 4, 3, 2, 1].map(n =>
          `<option value="${n}" ${String(n) === f.rating ? "selected" : ""}
            >${plural(n, "star")}</option>`).join("")}</select>
    </div>
    <p class="muted small" id="rvCount" role="status" aria-live="polite"></p>
    <div id="rvList"></div>
    <p class="more-wrap"><button class="btn-ghost" id="rvMore" hidden>Load more</button></p>
  </section></div>`;

  let seq = 0, shown = 0, page = [];
  const PAGE = 25;
  const list = $("#rvList"), more = $("#rvMore"), count = $("#rvCount");

  const load = async (append = false) => {
    const mine = ++seq;
    if (!append) { shown = 0; page = []; }
    list.setAttribute("aria-busy", "true");
    more.disabled = true;
    const qs = new URLSearchParams({ limit: PAGE, offset: shown });
    if (f.q) qs.set("q", f.q);
    if (f.rating) qs.set("rating", f.rating);
    try {
      const { items, total, average } = await api("/admin/reviews?" + qs);
      if (mine !== seq) return;        // a newer search has overtaken this one
      shown += items.length;
      page = append ? page.concat(items) : items;
      const tbody = append && $("tbody", list);
      if (tbody) tbody.insertAdjacentHTML("beforeend", items.map(reviewRow).join(""));
      else list.innerHTML = items.length
        ? `<div class="scroll panel flush"><table class="orders">
            <thead><tr><th scope="col">Product</th><th scope="col">Rating</th>
              <th scope="col">Review</th><th scope="col">Customer</th>
              <th scope="col">Date</th>
              <th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>${items.map(reviewRow).join("")}</tbody></table></div>`
        : `<p class="empty">${f.q || f.rating
            ? "No review matches that. Clear the search or choose another rating."
            : "No reviews have been written yet."}</p>`;
      // the average comes from the server, over everything that matched, not
      // from the rows on screen
      count.textContent = total
        ? `Showing ${shown} of ${plural(total, "review")} · ${average} stars on average`
        : "";
      more.hidden = shown >= total;
      more.textContent = `Load more (${total - shown} to go)`;
      bindDrop();
    } catch (e) {
      if (mine !== seq) return;
      list.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      count.textContent = "";
      more.hidden = true;
    } finally {
      if (mine === seq) { list.removeAttribute("aria-busy"); more.disabled = false; }
    }
  };

  // Bound to the tbody, which every full render replaces; view would survive
  // and collect one listener per render.
  let dropBound = null;
  function bindDrop() {
    const tb = $("tbody", list);
    if (!tb || tb === dropBound) return;
    dropBound = tb;
    tb.addEventListener("click", async e => {
      const hit = e.target.closest("[data-drop],[data-drop-yes],[data-drop-no]");
      if (!hit) return;
      const id = hit.dataset.drop || hit.dataset.dropYes || hit.dataset.dropNo;
      const r = page.find(x => x.id === +id);
      const td = hit.closest("td");
      if (!r || !td) return load();
      if (hit.dataset.drop) { td.innerHTML = reviewConfirm(r); return; }
      if (hit.dataset.dropNo) { td.innerHTML = reviewActions(r); return; }
      hit.disabled = true;
      try {
        await api("/reviews/" + r.id, "DELETE");
        toast("Review removed");
        await load();
      } catch (err) { hit.disabled = false; toast(err.message); }
    });
  }

  let t;
  $("#rvQ").addEventListener("input", e => {
    f.q = e.target.value;
    clearTimeout(t); t = setTimeout(() => load(), 300);
  });
  $("#rvStars").addEventListener("change", e => { f.rating = e.target.value; load(); });
  more.addEventListener("click", () => load(true));
  load();
}

/* ---------- sales report ---------- */

// The report endpoint groups by date, so it returns only the days that had an
// order. Charting those alone drew "the last 14 days" as a single bar. The
// quiet days are put back here, as zeroes, so the shape is the real one.
// Dates are built in UTC because func.date() on the server reads UTC
// timestamps; local time would shift the whole series by a day.
function fillDays(points, days) {
  const key = d => d.toISOString().slice(0, 10);
  const now = new Date();
  const all = new Set();
  for (let i = days - 1; i >= 0; i--)
    all.add(key(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(),
                                  now.getUTCDate() - i))));
  points.forEach(p => all.add(p.day));   // anything on the window's edge
  const have = new Map(points.map(p => [p.day, p]));
  return [...all].sort()
    .map(day => have.get(day) || { day, sales: 0, orders: 0 });
}

// A round number above the tallest bar, so the chart keeps a little headroom
// and its gridlines read as figures rather than as fractions of whatever the
// best day happened to be. The ladder is fine-grained on purpose: a coarse one
// either leaves the tallest bar touching the ceiling (a round max such as
// 1000 lands exactly on 1000) or doubles the scale and strands it halfway.
function niceMax(v) {
  if (!(v > 0)) return 100;
  const target = v / 0.92;
  const mag = 10 ** Math.floor(Math.log10(target));
  return Math.ceil(mag * [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .find(m => target <= mag * m));
}

const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;
// "2026-12-30" read as plain parts: new Date(str) would be parsed as UTC and
// then printed in local time, which can show the day before.
const fmtDay = d => {
  const [y, m, day] = d.split("-");
  return `${+day} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct",
                     "Nov","Dec"][+m - 1]} ${y}`;
};

const adminReportDays = { days: 14 };
const REPORT_PERIODS = [7, 14, 30, 90];

// At 90 days there is a date under every one of 90 bars, each in a 14px box:
// they collide into a grey smear. Thin them, keeping every span so the labels
// stay in step with the bars, and always keep the most recent day.
const dayLabel = (pts, i, every) =>
  (pts.length - 1 - i) % every === 0
    ? `${pts[i].day.slice(8)}/${pts[i].day.slice(5, 7)}` : "";

async function adminReports() {
  const r = await api("/admin/report?days=" + adminReportDays.days);
  const pts = fillDays(r.points, r.days);
  const totalSales = pts.reduce((s, p) => s + p.sales, 0);
  const totalOrders = pts.reduce((s, p) => s + p.orders, 0);
  const top = pts.reduce((a, b) => b.sales > a.sales ? b : a, pts[0] || null);
  const scale = niceMax(Math.max(...pts.map(p => p.sales), 0));
  const avg = totalOrders ? Math.round(totalSales / totalOrders) : 0;
  const sold = totalOrders > 0;
  const every = Math.ceil(pts.length / 14);   // how often to print a date

  view.innerHTML = `<div class="with-side">${adminSide("Reports")}<section>
    <div class="shop-head"><h1 class="m-0">Sales Report</h1>
      <select id="rpDays" class="mw-200" aria-label="How far back to report">
        ${REPORT_PERIODS.map(n => `<option value="${n}" ${n === r.days ? "selected" : ""}
          >Last ${n} days</option>`).join("")}</select></div>
    <p class="muted small" role="status">The last ${plural(r.days, "day")}, to
      ${fmtDay(pts[pts.length - 1].day)}. Cancelled orders are left out.</p>

    <div class="stats">
      <div class="stat"><div class="k">Orders</div><div class="v">${totalOrders}</div></div>
      <div class="stat"><div class="k">Sales</div><div class="v">${money(totalSales)}</div></div>
      <div class="stat"><div class="k">Average order</div>
        <div class="v">${sold ? money(avg) : "—"}</div></div>
      <div class="stat"><div class="k">Best day</div>
        <div class="v">${top && top.sales ? money(top.sales) : "—"}</div>
        ${top && top.sales ? `<div class="small muted">${fmtDay(top.day)}</div>` : ""}</div>
    </div>

    <div class="panel">
      ${sold ? `<figure class="chart-fig">
        <div class="chart-y" aria-hidden="true">
          ${[scale, scale / 2, 0].map(v => `<span>${money(v)}</span>`).join("")}
        </div>
        <div class="chart-scroll">
          <div class="chart-plot" role="img"
               aria-label="Daily sales for the last ${r.days} days. The table below gives the figures.">
            <div class="chart-lines" aria-hidden="true"><i></i><i></i><i></i></div>
            <div class="chart-bars">
              ${pts.map(p => `<div class="bar ${p.sales ? "" : "bar-0"}"
                title="${fmtDay(p.day)}: ${money(p.sales)} from ${plural(p.orders, "order")}"
                ><i data-height="${p.sales ? Math.max(2, Math.round(p.sales / scale * 100)) : 0}"></i></div>`).join("")}
            </div>
          </div>
          <div class="chart-x" aria-hidden="true">
            ${pts.map((p, i) => `<span>${dayLabel(pts, i, every)}</span>`).join("")}
          </div>
        </div>
      </figure>`
        : `<p class="empty">No sales in the last ${r.days} days.</p>`}
    </div>

    ${sold ? `<div class="scroll panel flush mt-18"><table class="orders">
      <thead><tr><th scope="col">Date</th><th scope="col" class="num">Orders</th>
        <th scope="col" class="num">Sales</th></tr></thead>
      <tbody>${pts.filter(p => p.orders).map(p => `<tr>
        <td data-label="Date">${fmtDay(p.day)}</td>
        <td data-label="Orders" class="num">${p.orders}</td>
        <td data-label="Sales" class="num">${money(p.sales)}</td></tr>`).join("")}
      </tbody>
      <tfoot><tr><td data-label="Total"><strong>Total</strong></td>
        <td data-label="Orders" class="num"><strong>${totalOrders}</strong></td>
        <td data-label="Sales" class="num"><strong>${money(totalSales)}</strong></td></tr></tfoot>
      </table>
      <p class="small muted caption">Days without an order are left out of the table;
        the chart still shows them.</p></div>` : ""}
  </section></div>`;

  // A bar's height is data, not design, so it cannot live in style.css. It is
  // set here rather than written as a style="..." attribute, so that a CSP in
  // front of the app can refuse those outright: assigning through el.style is
  // not an inline style as far as CSP is concerned, so the bars still draw.
  $$("[data-height]").forEach(i => { i.style.height = i.dataset.height + "%"; });

  $("#rpDays").addEventListener("change", e => {
    adminReportDays.days = +e.target.value;
    adminReports();
  });
}

// The Status column reported Active or Off and gave no way to change either:
// the only control was Delete, which destroys the record. Switching an offer
// off is the reversible thing an admin actually wants, so that is a button
// now, and Delete asks first.
const offerRow = o => `<tr>
  <td data-label="Code"><strong>${esc(o.code)}</strong></td>
  <td data-label="Title" class="small">${esc(o.title || "\u2014")}</td>
  <td data-label="Percent">${o.percent}%</td>
  <td data-label="Minimum">${o.min_total
    ? money(o.min_total) : `<span class="muted">No minimum</span>`}</td>
  <td data-label="Status"><span class="pill ${o.active ? "ok" : "bad"}"
    >${o.active ? "Active" : "Off"}</span></td>
  <td data-label="Actions">${offerActions(o)}</td>
</tr>`;

const offerActions = o => `<span class="acts">
  <button class="btn-link small" data-toggle-offer="${o.id}"
    aria-label="${o.active ? `Switch ${esc(o.code)} off, so it stops working at checkout`
                           : `Switch ${esc(o.code)} back on`}"
    >${o.active ? "Switch off" : "Switch on"}</button>
  <button class="btn-link small" data-del-offer="${o.id}"
    aria-label="Delete ${esc(o.code)} for good">Delete</button></span>`;

const offerConfirm = o => `<span class="acts">
  <span class="small">Delete <strong>${esc(o.code)}</strong> for good?</span>
  <button class="btn-bad btn-sm" data-del-yes="${o.id}">Delete</button>
  <button class="btn-link small" data-del-no="${o.id}">Keep it</button></span>`;

async function adminOffers() {
  const list = await api("/admin/offers");
  const find = id => list.find(o => o.id === +id);
  view.innerHTML = `<div class="with-side">${adminSide("Offers")}<section>
    <h1>Offers</h1>
    ${list.length ? `<div class="scroll panel flush"><table class="orders">
      <thead><tr><th scope="col">Code</th><th scope="col">Title</th>
        <th scope="col">Percent</th><th scope="col">Minimum</th>
        <th scope="col">Status</th>
        <th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${list.map(offerRow).join("")}</tbody></table></div>
      <p class="small muted mt-12">Switching an offer off stops it working at
        checkout and keeps it here, ready to switch back on. Deleting removes it
        for good.</p>` : `<p class="empty">No offers yet.</p>`}
    <div class="panel form-narrow mt-20">
      <h2 class="h-sm">Add an offer</h2>
      <form id="offerForm">
        <label for="oCode">Code</label>
        <input id="oCode" name="code" placeholder="GLOW10" required minlength="3" maxlength="20"
          pattern="[A-Za-z0-9]+" autocapitalize="characters" autocomplete="off"
          aria-describedby="oCodeHint">
        <p class="small muted" id="oCodeHint">Letters and numbers only, 3 to 20 of them.
          It is saved in capitals, so glow10 and GLOW10 are the same code.</p>
        <label for="oTitle">Title</label>
        <input id="oTitle" name="title" maxlength="80" placeholder="10% off your order">
        <div class="form-grid">
          <div><label for="oPct">Percent off</label>
            <input id="oPct" name="percent" type="number" min="1" max="90" step="1" value="10" required></div>
          <div><label for="oMin">Minimum total</label>
            <input id="oMin" name="min_total" type="number" min="0" step="1" value="0"
              aria-describedby="oMinHint">
            <span class="small muted" id="oMinHint">0 means any order qualifies</span></div>
        </div>
        <button>Save offer</button>
      </form>
    </div>
  </section></div>`;

  // Bound to the tbody, not to view: view survives every re-render, so a
  // listener there would stack up one per render and fire a click many times.
  // innerHTML above builds a fresh tbody each time, taking its listener with it.
  $("tbody", view)?.addEventListener("click", async e => {
    const hit = e.target.closest("[data-toggle-offer],[data-del-offer],[data-del-yes],[data-del-no]");
    if (!hit) return;
    const d = hit.dataset;

    if (d.delOffer || d.delNo) {              // just swap what the cell offers
      const o = find(d.delOffer || d.delNo);
      const td = hit.closest("td");
      if (o && td) td.innerHTML = d.delOffer ? offerConfirm(o) : offerActions(o);
      return;
    }

    const o = find(d.toggleOffer || d.delYes);
    if (!o) return adminOffers();
    hit.disabled = true;
    try {
      if (d.delYes) {
        await api("/admin/offers/" + o.id, "DELETE");
        toast(`${o.code} deleted`);
      } else {
        await api("/admin/offers/" + o.id, "PUT", {
          code: o.code, title: o.title, percent: o.percent,
          min_total: o.min_total, active: !o.active,
        });
        toast(o.active ? `${o.code} is off; it will not work at checkout`
                       : `${o.code} is on`);
      }
      adminOffers();
    } catch (err) { hit.disabled = false; toast(err.message); }
  });

  onSubmit("#offerForm", async fd => {
    await api("/admin/offers", "POST", {
      code: fd.get("code"), title: fd.get("title"),
      percent: +fd.get("percent"), min_total: +fd.get("min_total") || 0,
    });
    toast("Offer saved"); adminOffers();
  });
}

const AP_PAGE = 50;

// Says which filter emptied the list and offers to undo it. "No products
// matched." named neither the search term nor the category, and the only Clear
// on the page belongs to the form, which has nothing to do with either.
const emptyProducts = f => f.q
  ? `No product&rsquo;s name matches &ldquo;${esc(f.q)}&rdquo;${
      f.category ? ` in ${esc(f.category)}` : ""}.
     <br><button class="cta mt-18" data-ap-clear>Clear the search</button>`
  : f.category
    ? `Nothing in ${esc(f.category)} yet.
       <br><button class="cta mt-18" data-ap-clear>Show all categories</button>`
    : `No products yet. Use <strong>+ Add Product</strong> to add the first one.`;

async function adminProducts() {
  // The whole page used to be rebuilt on every pause in the search box, every
  // category change, and after every hide, show and save: the menu, the filters
  // and the Add-a-product form along with the rows. So touching the search box
  // after filling in that form threw the form away, uploaded image and all, and
  // left nothing focused -- the box on screen afterwards was a new element
  // carrying the old text, so the next letter typed went to the body. The shell
  // is painted once here and only the rows reload, which is how the order book
  // beside it already worked.
  const f = adminProductFilter;
  view.innerHTML = `<div class="with-side">${adminSide("Products")}<section>
    <div class="shop-head"><h1 class="m-0">Products</h1>
      <button id="newBtn" class="btn-ghost btn-sm">+ Add Product</button></div>
    <div class="row mb-14">
      <input id="apQ" class="mw-240" value="${esc(f.q)}" placeholder="Search products"
        aria-label="Search products by name">
      <select id="apCat" class="mw-200" aria-label="Show only one category">
        <option value="">All categories</option>
        ${CATS.map(c => `<option ${c === f.category ? "selected" : ""}>${c}</option>`).join("")}</select>
    </div>
    <p class="small muted" id="apCount" role="status" aria-live="polite"></p>
    <div id="apRows"></div>
    <p class="more-wrap"><button class="btn-ghost" id="apMore" hidden>Load more</button></p>

    <div class="panel mt-20" id="formPanel">
      <h2 class="h-sm" id="formTitle">Add a product</h2>
      <form id="prodForm">
        <div class="form-grid">
          <div><label for="fName">Product name</label><input id="fName" name="name" required maxlength="120"></div>
          <div><label for="fCat2">Category</label><select id="fCat2" name="category">
            ${CATS.map(c => `<option>${c}</option>`).join("")}</select></div>
        </div>
        <label for="fDesc">Description</label><textarea id="fDesc" name="description" maxlength="2000"></textarea>
        <div class="form-grid">
          <div><label for="fPrice">Price</label>
            <input id="fPrice" name="price" type="number" min="1" max="10000000" step="1" required></div>
          <div><label for="fStock">Stock quantity</label>
            <input id="fStock" name="stock" type="number" min="0" max="1000000" step="1" required></div>
          <div><label for="fLow">Alert me below</label>
            <input id="fLow" name="low_stock_at" type="number" min="0" max="10000" value="10" required>
            <span class="small muted">0 turns the alert off</span></div>
        </div>
        <label for="fFile">Product image upload</label>
        <input id="fFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif"
          aria-describedby="fFileHint">
        <p class="small muted" id="fFileHint">JPG, PNG, WEBP or GIF, up to 2 MB.</p>
        <div id="preview" class="mw-150"></div>
        <input type="hidden" id="fImage" name="image">
        <div class="row mt-12">
          <button id="saveBtn">Save Product</button>
          <button type="button" class="btn-ghost" id="resetBtn">Clear</button>
        </div>
      </form>
    </div>
  </section></div>`;

  // Hide sets active false and the form has no control for it, so saving an
  // edit with a hard-coded true quietly put a discontinued product back in the
  // shop. An edit now carries the product's own state, and Show is the one
  // control that changes it.
  let editing = null, editingActive = true;
  let seq = 0, shown = 0, loaded = [];
  const form = $("#prodForm");
  const rows = $("#apRows"), more = $("#apMore"), count = $("#apCount");

  const setImage = src => {
    $("#fImage").value = src || "";
    $("#preview").innerHTML = src ? `<img src="${esc(src)}" alt="Preview" class="preview-img">` : "";
  };
  const reset = () => {
    editing = null; editingActive = true; form.reset(); setImage("");
    form.elements.low_stock_at.value = 10;
    $("#formTitle").textContent = "Add a product";
  };

  const rowHtml = p => `<tr>
        <td data-label="Product"><div class="row row-tight">
          <span class="thumb-cell">${thumb(p)}</span>
          <span>${esc(p.name)}</span></div></td>
        <td data-label="Category">${esc(p.category)}</td>
        <td data-label="Price">${money(p.price)}</td>
        <td data-label="Stock">${p.stock}
          <span class="pill ${!p.active ? "bad" : p.stock === 0 ? "bad" : lowStock(p) ? "warn" : "ok"}">
          ${!p.active ? "Hidden" : p.stock === 0 ? "Out of stock" : lowStock(p) ? "Low stock" : "Active"}</span></td>
        <td data-label="Actions"><span class="acts"><button class="btn-link small" data-edit="${p.id}"
            aria-label="Edit ${esc(p.name)}">Edit</button>
          ${p.active
            ? `<button class="btn-link small" data-hide="${p.id}"
                 aria-label="Hide ${esc(p.name)} from the shop">Hide</button>`
            : `<button class="btn-link small" data-show="${p.id}"
                 aria-label="Put ${esc(p.name)} back in the shop">Show</button>`}</span></td>
      </tr>`;

  // Hiding has an endpoint of its own; putting something back does not, so that
  // saves the product as it stands with active set -- the same PUT an edit
  // uses, nothing else touched. Either way only the one row is redrawn, so
  // pages already fetched with Load more stay on screen and the figure in the
  // count stays right: a hidden product is still a product.
  const setActive = async (id, active, btn) => {
    const p = loaded.find(x => x.id === id);
    if (!p) return load();
    btn.disabled = true;
    try {
      if (active)
        await api("/products/" + id, "PUT", {
          name: p.name, category: p.category, description: p.description || "",
          price: p.price, stock: p.stock, low_stock_at: p.low_stock_at,
          image: p.image || "", active: true,
        });
      else
        await api("/products/" + id, "DELETE");
      p.active = active;
      toast(active ? `${p.name} is back in the shop` : `${p.name} is hidden from the shop`);
      const tr = btn.closest("tr");
      if (!tr) return;
      const t = document.createElement("template");
      t.innerHTML = rowHtml(p);
      bindRowButtons(t.content);
      // The control the reader just pressed is replaced by its opposite, so the
      // cursor goes onto that rather than falling to the top of the page.
      const next = $("[data-hide],[data-show]", t.content);
      tr.replaceWith(t.content);
      next?.focus();
    } catch (e) { btn.disabled = false; toast(e.message); }
  };

  const bindRowButtons = root => {
    $$("[data-edit]", root).forEach(b => b.addEventListener("click", () => {
      const p = loaded.find(x => x.id === +b.dataset.edit);
      if (!p) return;
      editing = p.id; editingActive = p.active;
      $("#formTitle").textContent = "Editing: " + p.name;
      form.elements.name.value = p.name;
      form.elements.category.value = p.category;
      form.elements.description.value = p.description;
      form.elements.price.value = p.price;
      form.elements.stock.value = p.stock;
      form.elements.low_stock_at.value = p.low_stock_at;
      setImage(p.image);
      $("#formPanel").scrollIntoView({ behavior: "smooth", block: "center" });
      // The form used to be scrolled to and left untouched, so a keyboard was
      // still back on the table and had to tab the length of it to reach this.
      $("#fName").focus({ preventScroll: true });
    }));
    $$("[data-hide]", root).forEach(b =>
      b.addEventListener("click", () => setActive(+b.dataset.hide, false, b)));
    $$("[data-show]", root).forEach(b =>
      b.addEventListener("click", () => setActive(+b.dataset.show, true, b)));
  };

  // Bind only the rows just added, so rows already on the page keep the one
  // listener they have rather than collecting another on every Load more.
  const addRows = (items, tbody) => {
    const t = document.createElement("template");
    t.innerHTML = items.map(rowHtml).join("");
    bindRowButtons(t.content);
    tbody.append(t.content);
  };

  const clearFilters = () => {
    f.q = ""; f.category = "";
    $("#apQ").value = ""; $("#apCat").value = "";
    load();
    $("#apQ").focus();
  };

  const load = async (append = false) => {
    const mine = ++seq;
    if (!append) shown = 0;
    rows.setAttribute("aria-busy", "true");
    more.disabled = true;
    const qs = new URLSearchParams({ limit: AP_PAGE, offset: shown });
    if (f.q) qs.set("q", f.q);
    if (f.category) qs.set("category", f.category);
    try {
      const { items, total } = await api("/admin/products?" + qs);
      if (mine !== seq) return;        // a newer search has overtaken this one
      loaded = append ? loaded.concat(items) : items;
      shown += items.length;
      const tbody = append && $("tbody", rows);
      if (tbody) addRows(items, tbody);
      else {
        rows.innerHTML = items.length
          ? `<div class="scroll panel flush"><table class="orders">
              <thead><tr><th scope="col">Product</th><th scope="col">Category</th>
                <th scope="col">Price</th><th scope="col">Stock</th>
                <th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
              <tbody></tbody></table></div>`
          : `<p class="empty">${emptyProducts(f)}</p>`;
        if (items.length) addRows(items, $("tbody", rows));
        else $$("[data-ap-clear]", rows).forEach(b =>
          b.addEventListener("click", clearFilters));
      }
      count.textContent = !total ? ""
        : shown < total ? `Showing ${shown} of ${plural(total, "product")}`
        : plural(total, "product");
      more.hidden = shown >= total;
      more.textContent = `Load more (${total - shown} to go)`;
    } catch (e) {
      if (mine !== seq) return;
      rows.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      count.textContent = "";
      more.hidden = true;
    } finally {
      if (mine === seq) { rows.removeAttribute("aria-busy"); more.disabled = false; }
    }
  };

  let t;
  $("#apQ").addEventListener("input", e => {
    f.q = e.target.value;
    clearTimeout(t); t = setTimeout(() => load(), 220);
  });
  $("#apCat").addEventListener("change", e => { f.category = e.target.value; load(); });
  more.addEventListener("click", () => load(true));
  $("#newBtn").addEventListener("click", () => { reset(); $("#fName").focus(); });
  $("#resetBtn").addEventListener("click", reset);

  $("#fFile").addEventListener("change", async e => {
    const file = e.target.files[0];
    if (!file) return;
    try { setImage(await upload(file)); toast("Image uploaded"); }
    catch (err) { toast(err.message); e.target.value = ""; }
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = $("#saveBtn");
    btn.disabled = true;
    try {
      const body = {
        name: fd.get("name"), category: fd.get("category"),
        description: fd.get("description") || "",
        price: +fd.get("price"), stock: +fd.get("stock"),
        low_stock_at: +fd.get("low_stock_at"),
        image: fd.get("image") || "", active: editing ? editingActive : true,
      };
      await api("/products" + (editing ? "/" + editing : ""), editing ? "PUT" : "POST", body);
      const added = !editing;
      toast(added ? "Product added" : "Product updated");
      // The page is no longer rebuilt around it, so the form is cleared here;
      // it used to be emptied as a side effect of the whole view being redrawn.
      reset();
      await load();
      if (added) $("#fName").focus();
    } catch (err) {
      toast(err.message);
    } finally { btn.disabled = false; }
  });

  await load();
}

const adminProductFilter = { q: "", category: "" };

/* ---------- shared form helper ---------- */
function onSubmit(sel, fn) {
  const form = $(sel);
  if (!form) return;
  form.addEventListener("submit", async e => {
    e.preventDefault();
    $$(".err", form).forEach(n => n.remove());
    const btn = form.querySelector("button:not([type=button])");
    if (btn) btn.disabled = true;
    try { await fn(new FormData(form), form); }
    catch (err) {
      const p = document.createElement("p");
      // role=alert, as the sign-in forms already do with their own handler: an
      // error put at the top of a form the reader has scrolled past, or cannot
      // see, is otherwise never announced. Every form built on this helper gets
      // it, which is all of them but sign-in.
      p.className = "err"; p.setAttribute("role", "alert");
      p.textContent = err.message;
      form.prepend(p);
    } finally { if (btn) btn.disabled = false; }
  });
}
// What each guarded page actually holds, so the prompt can say what signing
// in is for rather than only that it is required.
const GATED = {
  "Profile": "Your name, phone number and password are kept here.",
  "My Orders": "Follow an order on its way, and look back at earlier ones.",
  "Wishlist": "Saved products stay with your account, on whatever device you open it.",
  "Addresses": "Save an address once and checkout becomes a shorter job.",
  "Admin": "This area is for shop staff.",
};

function needLogin(what) {
  // #/login takes both, but someone who has no account should be able to see
  // that before they get there. Staff accounts are not self-serve, so the
  // admin gate does not offer to make one.
  const staff = what === "Admin";
  view.innerHTML = `<section class="gate">
    <div class="panel gate-card">
      <h1 class="gate-title">${esc(what)}</h1>
      <p class="muted m-0">${esc(GATED[what] || "Log in to see this page.")}</p>
      <div class="gate-acts">
        <a class="cta" href="#/login">Log in</a>
        ${staff ? "" : `<a class="cta cta-ghost" href="#/login/register">Create an account</a>`}
      </div>
      ${staff ? "" : `<p class="small muted m-0">One account keeps your orders, your
        wishlist and your saved addresses together.</p>
      <p class="small muted m-0">Whatever is in your cart stays on this device either way.</p>`}
    </div>
  </section>`;
}

/* ---------- router ---------- */
// "#/shop/Makeup?q=serum" -> name shop, arg Makeup, query {q: "serum"}.
// The query used to be part of the name, so "#/shop?q=serum" asked for a page
// called "shop?q=serum" and got Page not found.
function readHash(hash = location.hash) {
  const [path, qs] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/");
  return { name: parts[0] || "",
           arg: parts[1] ? decodeURIComponent(parts[1]) : undefined,
           query: new URLSearchParams(qs || "") };
}
const currentRoute = () => readHash().name;

// Assigning a hash that is already there fires no hashchange, so the page had
// to be redrawn by hand; doing both -- which the search did -- rendered twice.
const go = next => {
  if (location.hash === next) route();
  else location.hash = next;
};

async function route() {
  const { name, arg, query } = readHash();
  const page = pages[name];

  $$("#nav a, .cart-link").forEach(a => a.classList.toggle("active",
    a.getAttribute("href") === "#/" + name || (name === "" && a.getAttribute("href") === "#/")));
  $("#nav").classList.remove("open");
  $("#burger").setAttribute("aria-expanded", "false");

  view.innerHTML = `<p class="muted">Loading…</p>`;
  try {
    if (!page) {
      view.innerHTML = `<h1>Page not found</h1>
        <p class="empty">That page does not exist. <a href="#/">Go home</a>.</p>`;
    } else {
      await page(arg, query);
    }
  } catch (e) {
    view.innerHTML = `<h1>Something went wrong</h1><p class="err">${esc(e.message)}</p>
      <p class="small muted">If this page needs an account, <a href="#/login">log in</a> and try again.</p>`;
  }
  refreshBadges();
  window.scrollTo({ top: 0, behavior: "instant" });
}

/* ---------- global events ---------- */
document.addEventListener("click", e => {
  const add = e.target.closest("[data-add]");
  if (add) {
    const max = +add.dataset.max || 20;
    const now = store.cart[+add.dataset.add] || 0;
    if (now >= max) { toast(`That is all we have (${max})`); return; }
    addToCart(+add.dataset.add, 1, max);
    toast("Added to cart");
    return;
  }
  const wish = e.target.closest("[data-wish]");
  if (wish) { toggleWish(+wish.dataset.wish, wish); return; }
  const out = e.target.closest("[data-logout]");
  if (out) {
    store.clear(); wishIds = new Set(); refreshBadges();
    toast("Logged out");
    // A bare data-logout still means the shop front. The admin gate asks for
    // the log-in page instead, because that is where the reader was going and
    // pages.login sends anyone already signed in to their account.
    location.hash = out.dataset.logout || "#/";
  }
});
$("#burger").addEventListener("click", () => {
  const nav = $("#nav"), open = nav.classList.toggle("open");
  $("#burger").setAttribute("aria-expanded", String(open));
});
// The term goes into the URL, so a reload, Back, or a pasted link all land on
// the same results. It used to live only in shopFilters, which no page could
// recover after a refresh.
//
// go() rather than assigning and then calling route(): currentRoute() is read
// after the assignment, so it always said "shop" and the page was rendered
// once by hand and again by hashchange -- twice, from every page but #/shop.
$("#searchForm").addEventListener("submit", e => {
  e.preventDefault();
  const term = $("#globalSearch").value.trim();
  shopFilters.q = term;
  shopFilters.category = "";          // a search looks across the whole shop
  $("#nav").classList.remove("open"); // on a phone, get the menu out of the way
  $("#burger").setAttribute("aria-expanded", "false");
  go(shopUrl(term, ""));
});

// Spaces are not an answer. Trim every text box as the person leaves it, so
// the browser's own "required" check sees an empty field and says so, instead
// of letting "   " through to the server.
// Passwords are left exactly as typed; a space in one is part of it.
const TRIMMABLE = "input[type=text], input[type=search], input[type=tel], input:not([type]), textarea";
document.addEventListener("blur", e => {
  const el = e.target;
  if (el.matches?.(TRIMMABLE) && el.value !== el.value.trim())
    el.value = el.value.trim();
}, true);

window.addEventListener("hashchange", route);
$("#year").textContent = new Date().getFullYear();

(async () => {
  await loadWishIds();
  refreshBadges();
  route();
})();
