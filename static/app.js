/* Glowora front end — hash router, no build step. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");

const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "INR " + Number(n || 0).toLocaleString("en-IN");
const CATS = ["Skincare", "Makeup", "Haircare", "Body Care"];
const STATUSES = ["Placed", "Confirmed", "Processing", "Shipped", "Delivered"];

/* ---------- state ---------- */
const store = {
  get token() { return localStorage.getItem("token") || ""; },
  set token(v) { v ? localStorage.setItem("token", v) : localStorage.removeItem("token"); },
  get isAdmin() { return localStorage.getItem("is_admin") === "1"; },
  set isAdmin(v) { localStorage.setItem("is_admin", v ? "1" : "0"); },
  get verified() { return localStorage.getItem("verified") !== "0"; },
  set verified(v) { localStorage.setItem("verified", v ? "1" : "0"); },
  get name() { return localStorage.getItem("name") || ""; },
  set name(v) { localStorage.setItem("name", v || ""); },
  get cart() { try { return JSON.parse(localStorage.getItem("cart")) || {}; } catch { return {}; } },
  set cart(c) { localStorage.setItem("cart", JSON.stringify(c)); },
  clear() { ["token", "is_admin", "name", "verified"].forEach(k => localStorage.removeItem(k)); },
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
// admin view: is this product below its own alert level? (0 means the alert is off)
const lowStock = p => p.stock === 0 || (p.low_stock_at > 0 && p.stock < p.low_stock_at);
const thumb = p => p.image
  ? `<div class="thumb"><img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy"></div>`
  : `<div class="thumb muted small">PRODUCT IMAGE</div>`;

function cartCount() { return Object.values(store.cart).reduce((a, b) => a + b, 0); }
function refreshBadges() {
  const c = cartCount(), cb = $("#cartCount");
  cb.hidden = !c; cb.textContent = c;
  const wb = $("#wishCount");
  wb.hidden = !wishIds.size; wb.textContent = wishIds.size;
  $("#adminLink").hidden = !store.isAdmin;
}
function addToCart(id, n = 1) {
  const c = store.cart;
  c[id] = Math.max(0, Math.min(20, (c[id] || 0) + n));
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
    btn?.setAttribute("aria-pressed", String(!on));
    toast(on ? "Removed from wishlist" : "Added to wishlist");
    refreshBadges();
    if (currentRoute() === "wishlist") route();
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
  ? `${score(rating)} out of 5, ${count} review${count === 1 ? "" : "s"}`
  : "No reviews yet";
// compact line for product cards
const ratingLine = p => p.reviews
  ? `<div class="small rating" title="${starLabel(p.rating, p.reviews)}">
       ${stars(p.rating)} <span class="muted">${score(p.rating)} (${p.reviews})</span></div>`
  : `<div class="small muted rating">No reviews yet</div>`;

// one review, with Edit/Delete when it belongs to the person reading it
const reviewCard = (r, mine) => `<article class="review">
  <div class="row" style="justify-content:space-between">
    <div>
      <span class="stars">${stars(r.rating)}</span>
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
  <h3 style="font-size:1rem;margin-top:0">${existing ? "Edit your review" : "Write a review"}</h3>
  <label for="rvRating">Your rating</label>
  <select id="rvRating" name="rating" required>
    ${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${existing && existing.rating === n ? "selected" : ""}>
      ${"&#9733;".repeat(n)} ${n} star${n === 1 ? "" : "s"}</option>`).join("")}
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
      ? `<div class="stack" style="margin-top:14px">${list.map(r => reviewCard(r, r.id === mineId)).join("")}</div>`
      : `<p class="empty">No reviews yet. Be the first to review this product.</p>`}`;
}

function productCard(p) {
  const out = p.stock === 0;
  return `<article class="product">
    <a href="#/product/${p.id}" aria-label="${esc(p.name)}">${thumb(p)}</a>
    <div class="body">
      <h3><a href="#/product/${p.id}">${esc(p.name)}</a></h3>
      ${ratingLine(p)}
      <div class="price">${money(p.price)}</div>
      <div class="small ${stockClass(p.stock)}">${stockText(p.stock)}</div>
      <div class="acts">
        <button class="btn-sm" data-add="${p.id}" ${out ? "disabled" : ""}>
          ${out ? "Unavailable" : "Add to Cart"}</button>
        <button class="heart btn-sm" data-wish="${p.id}" aria-pressed="${wishIds.has(p.id)}"
          aria-label="Wishlist ${esc(p.name)}" title="Wishlist">&#9825;</button>
      </div>
    </div></article>`;
}
const productGrid = list => list.length
  ? `<div class="grid">${list.map(productCard).join("")}</div>`
  : `<p class="empty">No products matched. Try a different search or filter.</p>`;

function accountSide(active) {
  const items = [["#/account", "Profile"], ["#/orders", "My Orders"],
                 ["#/wishlist", "Wishlist"], ["#/addresses", "Addresses"]];
  return `<nav class="side" aria-label="Account">
    <span class="side-title">My Account</span>
    ${items.map(([h, t]) => `<a href="${h}" class="${active === t ? "active" : ""}">${t}</a>`).join("")}
    <button class="btn-link" data-logout style="text-align:left">Log out</button></nav>`;
}
// how many products need restocking; refreshed whenever an admin page loads
let alertCount = 0;
async function refreshAlertCount() {
  try { alertCount = (await api("/admin/alerts")).total; }
  catch { alertCount = 0; }
}

function adminSide(active) {
  const items = [["#/admin", "Dashboard"], ["#/admin/products", "Products"],
                 ["#/admin/orders", "Orders"], ["#/admin/customers", "Customers"],
                 ["#/admin/offers", "Offers"], ["#/admin/reviews", "Reviews"],
                 ["#/admin/alerts", "Stock Alerts"], ["#/admin/reports", "Reports"]];
  return `<nav class="side" aria-label="Admin">
    <span class="side-title">Glowora Admin</span>
    ${items.map(([h, t]) => `<a href="${h}" class="${active === t ? "active" : ""}">${t}${
      t === "Stock Alerts" && alertCount
        ? ` <span class="badge badge-bad">${alertCount}</span>` : ""}</a>`).join("")}</nav>`;
}
const CANCELLED = "Cancelled";

// Cancelled is an end state, not a step, so the steps are replaced rather than
// part-filled — a half-lit timeline would suggest it is still on its way.
const timeline = (status, o) => status === CANCELLED
  ? `<div class="note cancelled-note">
      <strong>This order was cancelled.</strong>
      ${o && o.cancelled ? `<span class="small"> ${esc(fmtDate(o.cancelled))}</span>` : ""}
      ${o && o.cancel_reason
        ? `<div class="small" style="margin-top:4px">Reason: ${esc(o.cancel_reason)}</div>` : ""}
      <div class="small muted" style="margin-top:4px">The items went back into stock.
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
  return `<div class="panel" style="margin-top:16px">
    <h2 style="font-size:1rem">Cancel this order</h2>
    <p class="small muted">${esc(note)}</p>
    <form id="cancelForm">
      <label for="cxReason">Reason <span class="muted small">(optional)</span></label>
      <input id="cxReason" name="reason" maxlength="200"
        placeholder="Changed my mind" autocomplete="off">
      <div class="row" style="margin-top:10px">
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
  const { items } = await api("/products?limit=8");
  const offers = await api("/offers").catch(() => []);
  view.innerHTML = `
    <section class="hero">
      <p class="small" style="letter-spacing:.14em">FEATURED COLLECTION</p>
      <h1>Everyday care, made simple</h1>
      <p>Skincare, make-up and body care picked for daily use — honest formulas, fair prices.</p>
      <p><a class="cta" href="#/shop">Shop Now</a></p>
    </section>
    ${offers.length ? `<p>${offers.map(o =>
      `<span class="tag">${esc(o.code)} — ${o.percent}% off${o.min_total ? ` above ${money(o.min_total)}` : ""}</span>`).join("")}</p>` : ""}
    <h2>Shop by Category</h2>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:28px">
      ${CATS.map(c => `<a class="card center" href="#/shop/${encodeURIComponent(c)}">${c}</a>`).join("")}
    </div>
    <h2>Featured Products</h2>
    ${productGrid(items.slice(0, 8))}`;
};

pages.categories = async () => {
  const { items } = await api("/products?limit=100");
  view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Categories</p><h1>Categories</h1>` +
    CATS.map(c => {
      const list = items.filter(p => p.category === c).slice(0, 4);
      return `<section style="margin-bottom:30px">
        <div class="shop-head"><h2>${c}</h2>
          <a href="#/shop/${encodeURIComponent(c)}">View all ${c} &rarr;</a></div>
        ${productGrid(list)}</section>`;
    }).join("");
};

pages.offers = async () => {
  const offers = await api("/offers");
  view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Offers</p>
    <h1>Offers</h1>
    ${offers.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(230px,1fr))">
      ${offers.map(o => `<div class="card">
        <h3>${o.percent}% off</h3>
        <p class="muted small">${esc(o.title || "Use this code at checkout")}</p>
        <p><span class="tag">${esc(o.code)}</span></p>
        <p class="small muted">${o.min_total ? `On orders above ${money(o.min_total)}` : "On any order"}</p>
      </div>`).join("")}</div>`
      : `<p class="empty">No offers running right now.</p>`}
    <p class="note" style="margin-top:20px">Enter the code in your cart to apply the discount.
      Delivery is free on orders above INR 999.</p>`;
};

pages.shop = async (cat) => {
  const f = shopFilters;
  if (cat !== undefined) f.category = decodeURIComponent(cat || "");
  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> / Shop${f.category ? " / " + esc(f.category) : ""}</p>
    <div class="shop">
      <aside class="filters panel">
        <h2>Filters</h2>
        <details open><summary>Category</summary>
          <label for="fCat" class="small">Choose a category</label>
          <select id="fCat"><option value="">All categories</option>
            ${CATS.map(c => `<option ${c === f.category ? "selected" : ""}>${c}</option>`).join("")}
          </select></details>
        <details open><summary>Price range</summary>
          <div class="row">
            <input id="fMin" type="number" min="0" placeholder="Min" value="${f.min_price || ""}" style="width:46%">
            <input id="fMax" type="number" min="0" placeholder="Max" value="${f.max_price || ""}" style="width:46%">
          </div></details>
        <details open><summary>Product type</summary>
          <label for="fSort" class="small">Sort order</label>
          <select id="fSort">
            <option value="">Recommended</option>
            <option value="low" ${f.sort === "low" ? "selected" : ""}>Price: low to high</option>
            <option value="high" ${f.sort === "high" ? "selected" : ""}>Price: high to low</option>
            <option value="name" ${f.sort === "name" ? "selected" : ""}>Name A–Z</option>
          </select></details>
        <details open><summary>Availability</summary>
          <select id="fAvail">
            <option value="">All products</option>
            <option value="in" ${f.availability === "in" ? "selected" : ""}>In stock</option>
            <option value="out" ${f.availability === "out" ? "selected" : ""}>Out of stock</option>
          </select></details>
        <p style="margin-top:14px"><button class="btn-ghost btn-sm" id="fClear">Clear filters</button></p>
      </aside>
      <section>
        <div class="shop-head">
          <h1 style="margin:0">${f.category || "All Products"}</h1>
          <input id="fQ" type="search" placeholder="Search products" value="${esc(f.q)}" style="max-width:260px">
        </div>
        <p class="muted small" id="count">Loading…</p>
        <div id="list"></div>
      </section>
    </div>`;

  const load = async () => {
    const qs = new URLSearchParams({ limit: 100 });
    for (const k of ["q", "category", "sort", "availability"]) if (f[k]) qs.set(k, f[k]);
    for (const k of ["min_price", "max_price"]) if (f[k]) qs.set(k, f[k]);
    try {
      const { items, total } = await api("/products?" + qs);
      $("#count").textContent = `Showing ${items.length} of ${total} product${total === 1 ? "" : "s"}`;
      $("#list").innerHTML = productGrid(items);
    } catch (e) { $("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  const bind = (sel, key, ev = "change") =>
    $(sel).addEventListener(ev, e => { f[key] = e.target.value; load(); });
  bind("#fCat", "category"); bind("#fSort", "sort"); bind("#fAvail", "availability");
  bind("#fMin", "min_price", "input"); bind("#fMax", "max_price", "input");
  let t; $("#fQ").addEventListener("input", e => {
    clearTimeout(t); f.q = e.target.value; t = setTimeout(load, 220);
  });
  $("#fClear").addEventListener("click", () => {
    Object.assign(f, { q: "", category: "", sort: "", min_price: "", max_price: "", availability: "" });
    pages.shop();
  });
  await load();
};
const shopFilters = { q: "", category: "", sort: "", min_price: "", max_price: "", availability: "" };

pages.product = async (id) => {
  const p = await api("/products/" + id);
  const imgs = p.image ? [p.image, p.image, p.image, p.image] : [];
  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> /
      <a href="#/shop/${encodeURIComponent(p.category)}">${esc(p.category)}</a> / ${esc(p.name)}</p>
    <div class="detail">
      <div class="gallery">
        <div class="main" id="mainImg">${p.image
          ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">`
          : `<div class="center muted" style="padding:40%">MAIN PRODUCT IMAGE</div>`}</div>
        ${imgs.length ? `<div class="strip">${imgs.map((src, i) =>
          `<button data-img="${esc(src)}" aria-current="${i === 0}">
            <img src="${esc(src)}" alt="View ${i + 1} of ${esc(p.name)}"></button>`).join("")}</div>` : ""}
      </div>
      <div>
        <h1>${esc(p.name)}</h1>
        <p class="rating">${p.reviews
          ? `${stars(p.rating)} <strong>${score(p.rating)}</strong>
             <button class="btn-link small" id="toReviews">${p.reviews} review${p.reviews === 1 ? "" : "s"}</button>`
          : `<span class="muted small">No reviews yet</span>`}</p>
        <p class="price" style="font-size:1.7rem">${money(p.price)}</p>
        <p class="${stockClass(p.stock)}">Availability: ${stockText(p.stock)}</p>
        <h2 style="font-size:1rem;margin-top:18px">Product description</h2>
        <p class="muted">${esc(p.description || "No description yet.")}</p>
        <div class="row" style="margin:18px 0">
          <span class="qty">
            <button data-step="-1" aria-label="Decrease quantity">&minus;</button>
            <input id="qty" type="number" value="1" min="1" max="20" aria-label="Quantity">
            <button data-step="1" aria-label="Increase quantity">+</button>
          </span>
        </div>
        <div class="row">
          <button id="addBtn" ${p.stock === 0 ? "disabled" : ""}>
            ${p.stock === 0 ? "Out of stock" : "Add to Cart"}</button>
          <button class="heart" data-wish="${p.id}" aria-pressed="${wishIds.has(p.id)}">
            &#9825; Wishlist</button>
        </div>
      </div>
    </div>
    <section id="reviewsBox" style="margin-top:36px">
      <h2>Customer Reviews</h2>
      ${reviewsBlock(p)}
    </section>
    <h2 style="margin-top:36px">Related Products</h2>
    ${productGrid(p.related || [])}`;

  const qty = $("#qty");
  $$("[data-step]").forEach(b => b.addEventListener("click", () =>
    qty.value = Math.max(1, Math.min(20, (+qty.value || 1) + +b.dataset.step))));
  $$("[data-img]").forEach(b => b.addEventListener("click", () => {
    $("#mainImg").innerHTML = `<img src="${esc(b.dataset.img)}" alt="${esc(p.name)}">`;
    $$("[data-img]").forEach(x => x.setAttribute("aria-current", String(x === b)));
  }));
  $("#addBtn")?.addEventListener("click", () => {
    addToCart(p.id, Math.max(1, Math.min(20, +qty.value || 1)));
    toast(`${p.name} added to cart`);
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

pages.cart = async () => {
  const cart = store.cart, ids = Object.keys(cart).map(Number);
  if (!ids.length) {
    view.innerHTML = `<h1>Cart</h1>
      <p class="empty">Your cart is empty.<br><br><a class="cta" href="#/shop">Browse products</a></p>`;
    return;
  }
  const { items: all } = await api("/products?limit=100");
  if (loggedIn()) {
    // the cached flag can be stale if they confirmed in another tab
    try { store.verified = (await api("/me")).verified; } catch { /* stay with what we have */ }
  }
  const lines = ids.map(id => all.find(p => p.id === id)).filter(Boolean);
  // drop anything that vanished from the catalogue
  ids.filter(id => !lines.some(p => p.id === id)).forEach(id => setQty(id, 0));

  const subtotal = lines.reduce((s, p) => s + p.price * cart[p.id], 0);
  const addresses = loggedIn() ? await api("/addresses").catch(() => []) : [];

  view.innerHTML = `
    <p class="crumb"><a href="#/">Home</a> / Cart</p>
    <h1>Cart and Checkout</h1>
    <div class="checkout">
      <div>
        <section class="panel">
          <h2 style="font-size:.82rem;letter-spacing:.08em;text-transform:uppercase" class="muted">Cart items</h2>
          ${lines.map(p => `<div class="line">
            ${thumb(p)}
            <div>
              <a href="#/product/${p.id}"><strong>${esc(p.name)}</strong></a>
              <div class="small muted">${money(p.price)} each</div>
              <button class="btn-link small" data-remove="${p.id}">Remove</button>
            </div>
            <div style="text-align:right">
              <span class="qty">
                <button data-dec="${p.id}" aria-label="Decrease">&minus;</button>
                <input value="${cart[p.id]}" data-qty="${p.id}" type="number" min="1" max="20" aria-label="Quantity of ${esc(p.name)}">
                <button data-inc="${p.id}" aria-label="Increase">+</button>
              </span>
              <div style="margin-top:6px"><strong>${money(p.price * cart[p.id])}</strong></div>
            </div></div>`).join("")}
        </section>

        <section class="panel" style="margin-top:18px">
          <h2 style="font-size:.82rem;letter-spacing:.08em;text-transform:uppercase" class="muted">Delivery details</h2>
          ${!loggedIn() ? `<p class="note">You need an account to place an order.
            <a href="#/login">Log in or register</a>.</p>` : ""}
          ${addresses.length ? `<label for="addrPick">Use a saved address</label>
            <select id="addrPick"><option value="">Enter a new address</option>
              ${addresses.map(a => `<option value="${a.id}">${esc(a.label)} — ${esc(a.name)}, ${esc(a.line)}</option>`).join("")}
            </select>` : ""}
          <form id="orderForm" novalidate>
            <div class="form-grid">
              <div><label for="oName">Customer name</label>
                <input id="oName" name="name" value="${esc(store.name)}" maxlength="80" required
                       autocomplete="name"></div>
              <div><label for="oPhone">Phone</label>
                <input id="oPhone" name="phone" inputmode="tel" minlength="10" maxlength="20" required
                       autocomplete="tel"></div>
            </div>
            <label for="oAddr">Delivery address</label>
            <textarea id="oAddr" name="address" minlength="5" maxlength="300" required
                      autocomplete="street-address"></textarea>
            <div class="pay">
              <p class="pay-note"><strong>Cash on Delivery</strong><br>
                <span class="small muted">Pay the courier when it arrives. This is the only payment method.</span></p>
            </div>
            ${loggedIn() && !store.verified ? verifyNotice() : ""}
            <button id="placeBtn"
              ${loggedIn() && store.verified ? "" : "disabled"}>Place Order</button>
          </form>
        </section>
      </div>

      <aside class="panel summary">
        <h2 style="font-size:.82rem;letter-spacing:.08em;text-transform:uppercase" class="muted">Order summary</h2>
        <div class="row" style="margin-bottom:10px">
          <input id="coupon" placeholder="Coupon code" style="flex:1" maxlength="20">
          <button class="btn-ghost btn-sm" id="applyBtn">Apply</button>
        </div>
        <div id="couponMsg" class="small"></div>
        <div class="sum-row"><span>Subtotal</span><span id="sSub">${money(subtotal)}</span></div>
        <div class="sum-row"><span>Discount</span><span id="sDisc">${money(0)}</span></div>
        <div class="sum-row"><span>Delivery</span><span id="sDel"></span></div>
        <div class="sum-total"><span>Total</span><span id="sTotal"></span></div>
        <p class="small muted" style="margin-top:10px">Free delivery on orders above INR 999.</p>
      </aside>
    </div>`;

  let discount = 0, code = "";
  const paint = () => {
    const payable = subtotal - discount;
    const delivery = payable >= 999 ? 0 : 49;
    $("#sSub").textContent = money(subtotal);
    $("#sDisc").textContent = discount ? "- " + money(discount) : money(0);
    $("#sDel").textContent = delivery ? money(delivery) : "Free";
    $("#sTotal").textContent = money(payable + delivery);
  };
  paint();

  $("#applyBtn").addEventListener("click", async () => {
    const v = $("#coupon").value.trim();
    const msg = $("#couponMsg");
    if (!v) { discount = 0; code = ""; msg.textContent = ""; return paint(); }
    try {
      const r = await api(`/offers/check?code=${encodeURIComponent(v)}&subtotal=${subtotal}`);
      discount = r.discount; code = r.code;
      msg.innerHTML = `<span class="pill ok">${esc(r.code)} applied — ${r.percent}% off</span>`;
    } catch (e) {
      discount = 0; code = "";
      msg.innerHTML = `<span class="pill bad">${esc(e.message)}</span>`;
    }
    paint();
  });

  bindResend();
  $("#addrPick")?.addEventListener("change", e => {
    const a = addresses.find(x => String(x.id) === e.target.value);
    if (!a) return;
    $("#oName").value = a.name; $("#oPhone").value = a.phone;
    $("#oAddr").value = [a.line, a.city, a.pincode].filter(Boolean).join(", ");
  });
  $$("[data-inc]").forEach(b => b.addEventListener("click", () => { addToCart(+b.dataset.inc, 1); route(); }));
  $$("[data-dec]").forEach(b => b.addEventListener("click", () => { addToCart(+b.dataset.dec, -1); route(); }));
  $$("[data-remove]").forEach(b => b.addEventListener("click", () => { setQty(+b.dataset.remove, 0); route(); }));
  $$("[data-qty]").forEach(i => i.addEventListener("change", () => { setQty(+i.dataset.qty, +i.value); route(); }));

  $("#orderForm").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = $("#placeBtn");
    const fd = new FormData(e.target);
    btn.disabled = true; btn.textContent = "Placing…";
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
      box.className = "err"; box.textContent = err.message;
      e.target.prepend(box);
    }
  });
};

pages.wishlist = async () => {
  if (!loggedIn()) return needLogin("Wishlist");
  const list = await api("/wishlist");
  wishIds = new Set(list.map(p => p.id)); refreshBadges();
  view.innerHTML = `<div class="with-side">${accountSide("Wishlist")}<section>
    <h1>Wishlist</h1>
    ${list.length ? productGrid(list)
      : `<p class="empty">Nothing saved yet. Tap the &#9825; on any product.</p>`}
  </section></div>`;
};

pages.account = async () => {
  if (!loggedIn()) return needLogin("Profile");
  const me = await api("/me");
  store.name = me.name;
  store.verified = me.verified;
  view.innerHTML = `<div class="with-side">${accountSide("Profile")}<section>
    <h1>Profile</h1>
    ${me.verified
      ? `<p class="small"><span class="pill ok">Email confirmed</span></p>`
      : verifyNotice("Check your spam folder if it has not arrived.")}
    <div class="panel form-narrow">
      <form id="profileForm">
        <label for="pName">Name</label>
        <input id="pName" name="name" value="${esc(me.name)}" required maxlength="80" autocomplete="name">
        <label for="pPhone">Phone</label>
        <input id="pPhone" name="phone" value="${esc(me.phone)}" maxlength="20" inputmode="tel" autocomplete="tel">
        <label for="pEmail">Email</label><input id="pEmail" value="${esc(me.email)}" disabled>
        <p class="small muted">Email cannot be changed.</p>
        <button>Save changes</button>
      </form>
    </div>
    <div class="panel form-narrow" style="margin-top:18px">
      <h2 style="font-size:1rem">Change password</h2>
      <form id="pwForm">
        <label for="cur">Current password</label>
        <input id="cur" name="current" type="password" minlength="8" required autocomplete="current-password">
        <label for="new">New password</label>
        <input id="new" name="new" type="password" minlength="8" required autocomplete="new-password">
        <button class="btn-ghost">Update password</button>
      </form>
    </div>
  </section></div>`;

  bindResend();
  onSubmit("#profileForm", async fd => {
    const u = await api("/me", "PUT", { name: fd.get("name"), phone: fd.get("phone") });
    store.name = u.name; toast("Profile saved");
  });
  onSubmit("#pwForm", async (fd, form) => {
    const r = await api("/me/password", "PUT", { current: fd.get("current"), new: fd.get("new") });
    // the change signs out other devices; this one carries on with a fresh token
    if (r.token) { store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || "";
                   store.verified = r.verified !== false; }
    form.reset(); toast("Password updated. Other devices have been signed out.");
  });
};

pages.addresses = async () => {
  if (!loggedIn()) return needLogin("Addresses");
  const list = await api("/addresses");
  view.innerHTML = `<div class="with-side">${accountSide("Addresses")}<section>
    <h1>Addresses</h1>
    ${list.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">
      ${list.map(a => `<div class="card">
        <span class="pill">${esc(a.label)}</span>
        <p style="margin:8px 0 2px"><strong>${esc(a.name)}</strong><br>
        <span class="small muted">${esc(a.phone)}</span></p>
        <p class="small">${esc([a.line, a.city, a.pincode].filter(Boolean).join(", "))}</p>
        <button class="btn-link small" data-del-addr="${a.id}">Delete</button>
      </div>`).join("")}</div>` : `<p class="empty">No saved addresses yet.</p>`}
    <div class="panel form-narrow" style="margin-top:20px">
      <h2 style="font-size:1rem">Add an address</h2>
      <form id="addrForm">
        <div class="form-grid">
          <div><label for="aLabel">Label</label><input id="aLabel" name="label" value="Home" maxlength="30"></div>
          <div><label for="aName">Full name</label><input id="aName" name="name" required maxlength="80"
            autocomplete="name"></div>
        </div>
        <label for="aPhone">Phone</label>
        <input id="aPhone" name="phone" inputmode="tel" minlength="10" maxlength="20" required autocomplete="tel">
        <label for="aLine">Address</label>
        <textarea id="aLine" name="line" minlength="5" maxlength="200" required
          autocomplete="street-address"></textarea>
        <div class="form-grid">
          <div><label for="aCity">City</label><input id="aCity" name="city" maxlength="60"
            autocomplete="address-level2"></div>
          <div><label for="aPin">Pincode</label><input id="aPin" name="pincode" maxlength="10"
            inputmode="numeric" autocomplete="postal-code"></div>
        </div>
        <button>Save address</button>
      </form>
    </div>
  </section></div>`;

  $$("[data-del-addr]").forEach(b => b.addEventListener("click", async () => {
    try { await api("/addresses/" + b.dataset.delAddr, "DELETE"); toast("Address deleted"); route(); }
    catch (e) { toast(e.message); }
  }));
  onSubmit("#addrForm", async fd => {
    await api("/addresses", "POST", Object.fromEntries(fd));
    toast("Address saved"); route();
  });
};

pages.orders = async (id) => {
  if (!loggedIn()) return needLogin("My Orders");
  if (id) {
    const o = await api("/orders/" + id);
    view.innerHTML = `<div class="with-side">${accountSide("My Orders")}<section>
      <p class="crumb"><a href="#/orders">My Orders</a> / #GLW-${o.id}</p>
      <h1>Order #GLW-${o.id}</h1>
      <p class="muted small">Placed ${fmtDate(o.created)} · ${esc(o.payment)} · ${o.items.length} item(s)</p>
      ${timeline(o.status, o)}
      <div class="panel">
        ${o.items.map(i => `<div class="line">
          ${thumb(i)}
          <div><strong>${esc(i.name)}</strong>
            <div class="small muted">${money(i.price)} × ${i.qty}</div></div>
          <div><strong>${money(i.price * i.qty)}</strong></div></div>`).join("")}
        <div class="sum-row"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
        ${o.discount ? `<div class="sum-row"><span>Discount ${o.coupon ? `(${esc(o.coupon)})` : ""}</span>
          <span>- ${money(o.discount)}</span></div>` : ""}
        <div class="sum-row"><span>Delivery</span><span>${o.delivery ? money(o.delivery) : "Free"}</span></div>
        <div class="sum-total"><span>Total</span><span>${money(o.total)}</span></div>
      </div>
      <div class="panel" style="margin-top:16px">
        <h2 style="font-size:1rem">Delivery address</h2>
        <p class="small">${esc(o.name)}<br>${esc(o.phone)}<br>${esc(o.address)}</p>
      </div>
      ${canCancel(o)
        ? cancelPanel(o.id, store.isAdmin
            ? "The items go back into stock straight away. A delivered order cannot "
              + "be cancelled here."
            : "You can cancel while the order still says Placed. "
              + "Once we confirm it, message us and we will sort it out.")
        : o.status === CANCELLED ? ""
        : `<p class="small muted" style="margin-top:16px">This order is already
             ${esc(o.status.toLowerCase())}, so it can no longer be cancelled here.
             ${store.isAdmin ? "" : `<a href="#/help">Contact us</a> and we will help.`}</p>`}
    </section></div>`;
    bindCancel(o.id, () => pages.orders(id));
    return;
  }
  const list = await api("/orders");
  view.innerHTML = `<div class="with-side">${accountSide("My Orders")}<section>
    <h1>Order History</h1>
    ${list.length ? `<div class="scroll panel" style="padding:0">
      <table><thead><tr><th>Order ID</th><th>Date</th><th>Total</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(o => `<tr>
        <td><a href="#/orders/${o.id}">#GLW-${o.id}</a></td>
        <td>${fmtDate(o.created)}</td>
        <td>${money(o.total)}</td>
        <td>${statusPill(o.status)}</td>
        <td><a class="small" href="#/orders/${o.id}">View</a></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">No orders yet. <a href="#/shop">Start shopping</a>.</p>`}
  </section></div>`;
};

pages.login = async () => {
  if (loggedIn()) { location.hash = "#/account"; return; }
  view.innerHTML = `<h1>Log in or register</h1>
    <div class="panel form-narrow">
      <form id="authForm">
        <label for="aN">Name <span class="muted small">(register only)</span></label>
        <input id="aN" name="name" maxlength="80" autocomplete="name">
        <label for="aE">Email</label>
        <input id="aE" name="email" type="email" required autocomplete="email">
        <label for="aP">Password</label>
        <input id="aP" name="password" type="password" minlength="8" required autocomplete="current-password">
        <p class="small muted">At least 8 characters.</p>
        <div class="row">
          <button name="action" value="login">Log in</button>
          <button class="btn-ghost" name="action" value="register">Register</button>
        </div>
        <p class="small" style="margin-top:12px"><a href="#/forgot">Forgot your password?</a></p>
      </form>
    </div>`;
  $("#authForm").addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const action = e.submitter?.value || "login";
    $$(".err", e.target).forEach(n => n.remove());
    try {
      const body = { email: fd.get("email"), password: fd.get("password") };
      if (action === "register") body.name = fd.get("name") || "Customer";
      const r = await api("/" + action, "POST", body);
      store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || "";
      store.verified = r.verified !== false;
      await loadWishIds();
      toast(action === "login" ? "Welcome back"
        : "Account created. Check your email to confirm it.");
      location.hash = r.is_admin ? "#/admin" : "#/";
    } catch (err) {
      const p = document.createElement("p");
      p.className = "err"; p.textContent = err.message;
      e.target.prepend(p);
    }
  });
};

pages.verify = async (verifyToken) => {
  const fail = msg => {
    view.innerHTML = `<h1>Confirm your email</h1>
      <div class="panel form-narrow">
        <p class="err">${esc(msg)}</p>
        <p class="small muted">Log in and use <strong>Send it again</strong> on your
          Profile page to get a fresh link.</p>
        <p class="small"><a href="#/account">Go to Profile</a></p>
      </div>`;
  };
  if (!verifyToken) return fail("That link is incomplete. Please use the full link from your email.");
  try {
    const r = await api("/verify", "POST", { token: verifyToken });
    if (loggedIn()) store.verified = true;
    view.innerHTML = `<h1>Email confirmed</h1>
      <div class="panel form-narrow">
        <p>Thank you — <strong>${esc(r.email)}</strong> is confirmed.
          You can place orders now.</p>
        <p class="small"><a href="#/shop">Start shopping</a>
          &nbsp;·&nbsp; <a href="#/cart">Go to your cart</a></p>
      </div>`;
  } catch (e) {
    fail(e.message);
  }
};

pages.forgot = async () => {
  view.innerHTML = `<h1>Forgot your password?</h1>
    <div class="panel form-narrow">
      <p class="muted small">Enter the email you signed up with and we will send you
        a link to choose a new password.</p>
      <form id="forgotForm">
        <label for="fgEmail">Email</label>
        <input id="fgEmail" name="email" type="email" required autocomplete="email">
        <div class="row" style="margin-top:12px">
          <button>Send reset link</button>
          <a class="small" href="#/login">Back to log in</a>
        </div>
      </form>
    </div>`;
  onSubmit("#forgotForm", async fd => {
    const r = await api("/forgot-password", "POST", { email: fd.get("email") });
    // the same answer either way, so the page cannot be used to find out who has an account
    view.innerHTML = `<h1>Check your email</h1>
      <div class="panel form-narrow">
        <p>${esc(r.message)}</p>
        <p class="small muted">The link works once and expires in 30 minutes.
          If it does not arrive, check your spam folder.</p>
        <p class="small"><a href="#/login">Back to log in</a></p>
      </div>`;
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
  const { valid } = await api("/reset-password?token=" + encodeURIComponent(resetToken));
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
        <input id="rsPw" name="password" type="password" minlength="8" required
               autocomplete="new-password">
        <label for="rsPw2">Repeat it</label>
        <input id="rsPw2" name="confirm" type="password" minlength="8" required
               autocomplete="new-password">
        <p class="small muted">At least 8 characters. Saving this will sign you out
          of every other device.</p>
        <button>Save new password</button>
      </form>
    </div>`;
  onSubmit("#resetForm", async fd => {
    if (fd.get("password") !== fd.get("confirm")) throw new Error("Both passwords must match");
    const r = await api("/reset-password", "POST",
      { token: resetToken, password: fd.get("password") });
    store.token = r.token; store.isAdmin = r.is_admin; store.name = r.name || "";
    store.verified = r.verified !== false;
    await loadWishIds(); refreshBadges();
    toast("Password changed. You are signed in.");
    location.hash = r.is_admin ? "#/admin" : "#/";
  });
};

pages.help = async () => {
  view.innerHTML = `<p class="crumb"><a href="#/">Home</a> / Help</p>
    <h1>Help &amp; Policies</h1>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">
      <div class="card"><h2 style="font-size:1rem">Shipping</h2>
        <p class="small muted">Orders are packed within 24 hours. Delivery is free above INR 999, otherwise INR 49.</p></div>
      <div class="card"><h2 style="font-size:1rem">Returns</h2>
        <p class="small muted">Unopened items can be returned within 7 days of delivery.</p></div>
      <div class="card"><h2 style="font-size:1rem">Contact</h2>
        <p class="small muted">Write to care@glowora.example — we reply within one working day.</p></div>
      <div class="card"><h2 style="font-size:1rem">Privacy</h2>
        <p class="small muted">We store only what is needed to deliver your order. Passwords are hashed.</p></div>
    </div>`;
};

/* ---------- admin ---------- */
function adminGuard() {
  if (!loggedIn()) { needLogin("Admin"); return false; }
  if (!store.isAdmin) {
    view.innerHTML = `<h1>Admin</h1><p class="err">This account is not an admin.</p>
      <p class="small muted">Run <code>python seed.py your@email.com</code> to grant access, then log in again.</p>`;
    return false;
  }
  return true;
}

pages.admin = async (section) => {
  if (!adminGuard()) return;
  const which = section || "dashboard";
  await refreshAlertCount();   // so the menu badge is right on every admin page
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
            · ${o.items.length} item${o.items.length === 1 ? "" : "s"}</div>
          ${o.cancel_reason
            ? `<div class="small cx-reason">&ldquo;${esc(o.cancel_reason)}&rdquo;</div>`
            : `<div class="small muted">No reason given</div>`}
        </div>
        <div class="cx-total"><strong>${money(o.total)}</strong>
          <div class="small muted">back in stock</div></div>
      </div>`).join("")}
      ${d.cancelled > list.length
        ? `<p class="small muted" style="margin:10px 0 0">Showing the latest
             ${list.length} of ${d.cancelled}.
             <a href="#/admin/orders">See all orders &rarr;</a></p>`
        : ""}
    </div>`;
}

async function adminDashboard() {
  const d = await api("/admin/dashboard");
  view.innerHTML = `<div class="with-side">${adminSide("Dashboard")}<section>
    <h1>Dashboard</h1>
    <div class="stats">
      <div class="stat"><div class="k">Orders</div><div class="v">${d.count}</div></div>
      <div class="stat"><div class="k">Sales</div><div class="v">${money(d.sales)}</div></div>
      <div class="stat"><div class="k">Low stock</div><div class="v">${d.low}</div>
        ${d.low ? `<a class="small" href="#/admin/alerts">See what to restock &rarr;</a>` : ""}</div>
      <div class="stat"><div class="k">Customers</div><div class="v">${d.customers}</div></div>
    </div>
    ${d.cancelled ? `<p class="small muted">Orders and Sales leave out
      cancelled orders.</p>` : ""}
    ${cancellationPanel(d)}
    <h2>Recent Orders</h2>
    ${d.orders.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Order / Customer</th><th>Date</th><th>Total</th><th>Status</th></tr></thead>
      <tbody>${d.orders.map(o => `<tr>
        <td><a href="#/orders/${o.id}">#GLW-${o.id}</a><div class="small muted">${esc(o.name || "Customer")}</div></td>
        <td>${fmtDate(o.created)}</td><td>${money(o.total)}</td>
        <td>${statusCell(o)}</td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="empty">No orders yet.</p>`}
    <p style="margin-top:18px"><a href="#/admin/reports">View the sales report &rarr;</a></p>
  </section></div>`;
  bindStatus();
}

// A cancelled order has had its stock returned, so it must not be moved back
// into the flow; the dropdown is replaced by the end state instead.
const statusCell = o => o.status === CANCELLED
  ? `${statusPill(o.status)}${o.cancel_reason
      ? `<div class="small muted">${esc(o.cancel_reason)}</div>` : ""}`
  : `<select data-status="${o.id}">${STATUSES.map(st =>
      `<option ${st === o.status ? "selected" : ""}>${st}</option>`).join("")}</select>`;

function bindStatus() {
  $$("[data-status]").forEach(sel => sel.addEventListener("change", async () => {
    try {
      await api("/admin/orders/" + sel.dataset.status, "PATCH", { status: sel.value });
      toast("Order #GLW-" + sel.dataset.status + " → " + sel.value);
    } catch (e) { toast(e.message); route(); }
  }));
}

async function adminOrders() {
  const d = await api("/admin/dashboard");
  view.innerHTML = `<div class="with-side">${adminSide("Orders")}<section>
    <h1>Orders</h1>
    ${d.orders.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
      <tbody>${d.orders.map(o => `<tr>
        <td><a href="#/orders/${o.id}">#GLW-${o.id}</a></td>
        <td>${esc(o.name || "—")}<div class="small muted">${esc(o.phone)}</div></td>
        <td>${fmtDate(o.created)}</td>
        <td>${o.items.length}</td>
        <td>${money(o.total)}</td>
        <td>${statusCell(o)}</td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="empty">No orders yet.</p>`}
  </section></div>`;
  bindStatus();
}

async function adminCustomers() {
  const list = await api("/admin/customers");
  view.innerHTML = `<div class="with-side">${adminSide("Customers")}<section>
    <h1>Customers</h1>
    ${list.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Orders</th><th>Spent</th><th>Joined</th></tr></thead>
      <tbody>${list.map(c => `<tr>
        <td>${esc(c.name)}</td>
        <td class="small">${esc(c.email)}<br>
          <span class="pill ${c.verified ? "ok" : "warn"} small">${
            c.verified ? "Confirmed" : "Not confirmed"}</span></td>
        <td class="small">${esc(c.phone || "—")}</td><td>${c.orders}</td>
        <td>${money(c.spent)}</td><td class="small">${fmtDate(c.created)}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="empty">No customers yet.</p>`}
  </section></div>`;
}

async function adminAlerts() {
  const d = await api("/admin/alerts");
  const urgency = p => p.stock === 0
    ? `<span class="pill bad">Out of stock</span>`
    : `<span class="pill warn">${p.stock} left</span>`;
  view.innerHTML = `<div class="with-side">${adminSide("Stock Alerts")}<section>
    <h1>Stock Alerts</h1>
    ${d.total
      ? `<p class="muted small">${d.out_of_stock} out of stock · ${d.low} running low.
           Most urgent first.</p>
         <div class="scroll panel" style="padding:0"><table>
           <thead><tr><th>Product</th><th>Category</th><th>Stock</th>
             <th>Alert below</th><th>Status</th><th></th></tr></thead>
           <tbody>${d.items.map(p => `<tr>
             <td><div class="row" style="gap:10px;flex-wrap:nowrap">
               <span style="width:40px;flex:0 0 40px">${thumb(p)}</span>
               <span>${esc(p.name)}</span></div></td>
             <td class="small">${esc(p.category)}</td>
             <td><strong>${p.stock}</strong></td>
             <td class="small muted">${p.low_stock_at || "off"}</td>
             <td>${urgency(p)}${p.alerted
               ? ` <span class="small muted">· emailed</span>` : ""}</td>
             <td><a class="small" href="#/admin/products">Restock &rarr;</a></td>
           </tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">Every product is above its alert level. Nothing to restock.</p>`}
    <p class="small muted" style="margin-top:16px">
      Every admin is emailed the moment a product first drops to zero or below its
      level — once per product, not on every order. Restocking it above the level
      arms the warning again.</p>
    <p class="small muted">
      Set each product's level with <strong>Alert me below</strong> on the
      <a href="#/admin/products">Products</a> page. A level of 0 switches the alert off,
      but anything at zero stock is always listed.</p>
  </section></div>`;
}

async function adminReviews() {
  const list = await api("/admin/reviews");
  const avg = list.length
    ? (list.reduce((s, r) => s + r.rating, 0) / list.length).toFixed(1) : null;
  view.innerHTML = `<div class="with-side">${adminSide("Reviews")}<section>
    <h1>Reviews</h1>
    <p class="muted small">${list.length
      ? `${list.length} review${list.length === 1 ? "" : "s"} · ${avg} stars on average`
      : "Nothing to moderate yet."}</p>
    ${list.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Product</th><th>Rating</th><th>Review</th><th>Customer</th><th>Date</th><th></th></tr></thead>
      <tbody>${list.map(r => `<tr>
        <td class="small">${esc(r.product)}</td>
        <td class="small" style="white-space:nowrap">${stars(r.rating)}</td>
        <td class="small">${r.body ? esc(r.body) : `<span class="muted">No comment</span>`}</td>
        <td class="small">${esc(r.name)}<br><span class="muted">${esc(r.email)}</span></td>
        <td class="small" style="white-space:nowrap">${fmtDate(r.created)}</td>
        <td><button class="btn-link small" data-drop="${r.id}">Delete</button></td>
      </tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">No reviews have been written yet.</p>`}
  </section></div>`;

  $$("[data-drop]").forEach(b => b.addEventListener("click", async () => {
    try {
      await api("/reviews/" + b.dataset.drop, "DELETE");
      toast("Review removed");
      await adminReviews();
    } catch (e) { toast(e.message); }
  }));
}

async function adminReports() {
  const r = await api("/admin/report?days=14");
  const max = Math.max(1, ...r.points.map(p => p.sales));
  const totalSales = r.points.reduce((s, p) => s + p.sales, 0);
  const totalOrders = r.points.reduce((s, p) => s + p.orders, 0);
  view.innerHTML = `<div class="with-side">${adminSide("Reports")}<section>
    <h1>Sales Report</h1>
    <p class="muted small">Last ${r.days} days · ${totalOrders} orders · ${money(totalSales)}</p>
    <div class="panel">
      ${r.points.length ? `<div class="chart">${r.points.map(p => `
        <div class="bar" title="${p.day}: ${money(p.sales)} from ${p.orders} order(s)">
          <i style="height:${Math.round(p.sales / max * 100)}%"></i>
          <span>${p.day.slice(5)}</span></div>`).join("")}</div>`
        : `<p class="empty">No sales in this period yet.</p>`}
    </div>
    ${r.points.length ? `<div class="scroll panel" style="padding:0;margin-top:18px"><table>
      <thead><tr><th>Date</th><th>Orders</th><th>Sales</th></tr></thead>
      <tbody>${r.points.map(p => `<tr><td>${p.day}</td><td>${p.orders}</td><td>${money(p.sales)}</td></tr>`).join("")}
      </tbody></table></div>` : ""}
  </section></div>`;
}

async function adminOffers() {
  const list = await api("/admin/offers");
  view.innerHTML = `<div class="with-side">${adminSide("Offers")}<section>
    <h1>Offers</h1>
    ${list.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Code</th><th>Title</th><th>Percent</th><th>Min total</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(o => `<tr>
        <td><strong>${esc(o.code)}</strong></td><td class="small">${esc(o.title)}</td>
        <td>${o.percent}%</td><td>${money(o.min_total)}</td>
        <td><span class="pill ${o.active ? "ok" : "bad"}">${o.active ? "Active" : "Off"}</span></td>
        <td><button class="btn-link small" data-del-offer="${o.id}">Delete</button></td></tr>`).join("")}
      </tbody></table></div>` : `<p class="empty">No offers yet.</p>`}
    <div class="panel form-narrow" style="margin-top:20px">
      <h2 style="font-size:1rem">Add an offer</h2>
      <form id="offerForm">
        <label for="oCode">Code</label><input id="oCode" name="code" placeholder="GLOW10" required minlength="3" maxlength="20">
        <label for="oTitle">Title</label><input id="oTitle" name="title" maxlength="80" placeholder="10% off your order">
        <div class="form-grid">
          <div><label for="oPct">Percent off</label><input id="oPct" name="percent" type="number" min="1" max="90" value="10" required></div>
          <div><label for="oMin">Minimum total</label><input id="oMin" name="min_total" type="number" min="0" value="0"></div>
        </div>
        <button>Save offer</button>
      </form>
    </div>
  </section></div>`;
  $$("[data-del-offer]").forEach(b => b.addEventListener("click", async () => {
    try { await api("/admin/offers/" + b.dataset.delOffer, "DELETE"); toast("Offer deleted"); route(); }
    catch (e) { toast(e.message); }
  }));
  onSubmit("#offerForm", async fd => {
    await api("/admin/offers", "POST", {
      code: fd.get("code"), title: fd.get("title"),
      percent: +fd.get("percent"), min_total: +fd.get("min_total") || 0,
    });
    toast("Offer saved"); route();
  });
}

async function adminProducts() {
  const q = adminProductFilter.q, cat = adminProductFilter.category;
  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (cat) qs.set("category", cat);
  const list = await api("/admin/products?" + qs);
  view.innerHTML = `<div class="with-side">${adminSide("Products")}<section>
    <div class="shop-head"><h1 style="margin:0">Products</h1>
      <button id="newBtn" class="btn-ghost btn-sm">+ Add Product</button></div>
    <div class="row" style="margin-bottom:14px">
      <input id="apQ" placeholder="Search products" value="${esc(q)}" style="max-width:240px">
      <select id="apCat" style="max-width:200px"><option value="">All categories</option>
        ${CATS.map(c => `<option ${c === cat ? "selected" : ""}>${c}</option>`).join("")}</select>
    </div>
    ${list.length ? `<div class="scroll panel" style="padding:0"><table>
      <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock / Status</th><th></th></tr></thead>
      <tbody>${list.map(p => `<tr>
        <td><div class="row" style="gap:10px;flex-wrap:nowrap">
          <span style="width:40px;flex:0 0 40px">${thumb(p)}</span>
          <span>${esc(p.name)}</span></div></td>
        <td>${esc(p.category)}</td><td>${money(p.price)}</td>
        <td>${p.stock} /
          <span class="pill ${!p.active ? "bad" : p.stock === 0 ? "bad" : lowStock(p) ? "warn" : "ok"}">
          ${!p.active ? "Hidden" : p.stock === 0 ? "Out of stock" : lowStock(p) ? "Low stock" : "Active"}</span></td>
        <td><button class="btn-link small" data-edit="${p.id}">Edit</button>
          ${p.active ? `<button class="btn-link small" data-hide="${p.id}">Hide</button>` : ""}</td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="empty">No products matched.</p>`}

    <div class="panel" id="formPanel" style="margin-top:20px">
      <h2 style="font-size:1rem" id="formTitle">Add / Edit Product</h2>
      <form id="prodForm">
        <div class="form-grid">
          <div><label for="fName">Product name</label><input id="fName" name="name" required maxlength="120"></div>
          <div><label for="fCat2">Category</label><select id="fCat2" name="category">
            ${CATS.map(c => `<option>${c}</option>`).join("")}</select></div>
        </div>
        <label for="fDesc">Description</label><textarea id="fDesc" name="description" maxlength="2000"></textarea>
        <div class="form-grid">
          <div><label for="fPrice">Price</label><input id="fPrice" name="price" type="number" min="1" required></div>
          <div><label for="fStock">Stock quantity</label><input id="fStock" name="stock" type="number" min="0" required></div>
          <div><label for="fLow">Alert me below</label>
            <input id="fLow" name="low_stock_at" type="number" min="0" max="10000" value="10" required>
            <span class="small muted">0 turns the alert off</span></div>
        </div>
        <label for="fFile">Product image upload</label>
        <input id="fFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif">
        <p class="small muted">JPG, PNG, WEBP or GIF, up to 2 MB.</p>
        <div id="preview" style="max-width:150px"></div>
        <input type="hidden" id="fImage" name="image">
        <div class="row" style="margin-top:12px">
          <button id="saveBtn">Save Product</button>
          <button type="button" class="btn-ghost" id="resetBtn">Clear</button>
        </div>
      </form>
    </div>
  </section></div>`;

  let editing = null;
  const form = $("#prodForm");
  const setImage = src => {
    $("#fImage").value = src || "";
    $("#preview").innerHTML = src ? `<img src="${esc(src)}" alt="Preview" style="border-radius:9px;margin-top:8px">` : "";
  };
  const reset = () => {
    editing = null; form.reset(); setImage("");
    form.elements.low_stock_at.value = 10;
    $("#formTitle").textContent = "Add / Edit Product";
  };

  let t;
  $("#apQ").addEventListener("input", e => {
    clearTimeout(t); adminProductFilter.q = e.target.value;
    t = setTimeout(adminProducts, 220);
  });
  $("#apCat").addEventListener("change", e => {
    adminProductFilter.category = e.target.value; adminProducts();
  });
  $("#newBtn").addEventListener("click", () => { reset(); $("#fName").focus(); });
  $("#resetBtn").addEventListener("click", reset);

  $$("[data-edit]").forEach(b => b.addEventListener("click", () => {
    const p = list.find(x => x.id === +b.dataset.edit);
    editing = p.id;
    $("#formTitle").textContent = "Editing: " + p.name;
    form.elements.name.value = p.name;
    form.elements.category.value = p.category;
    form.elements.description.value = p.description;
    form.elements.price.value = p.price;
    form.elements.stock.value = p.stock;
    form.elements.low_stock_at.value = p.low_stock_at;
    setImage(p.image);
    $("#formPanel").scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  $$("[data-hide]").forEach(b => b.addEventListener("click", async () => {
    try { await api("/products/" + b.dataset.hide, "DELETE"); toast("Product hidden"); adminProducts(); }
    catch (e) { toast(e.message); }
  }));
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
        image: fd.get("image") || "", active: true,
      };
      await api("/products" + (editing ? "/" + editing : ""), editing ? "PUT" : "POST", body);
      toast(editing ? "Product updated" : "Product added");
      adminProducts();
    } catch (err) {
      toast(err.message);
    } finally { btn.disabled = false; }
  });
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
      p.className = "err"; p.textContent = err.message;
      form.prepend(p);
    } finally { if (btn) btn.disabled = false; }
  });
}
/* ---------- email confirmation ---------- */
// shown wherever an unconfirmed account is held up; the button re-sends the link
function verifyNotice(extra = "") {
  return `<div class="note" id="verifyNotice">
    <strong>Confirm your email before ordering.</strong><br>
    <span class="small">We sent a link when you registered. ${esc(extra)}</span>
    <div class="row" style="margin-top:8px">
      <button type="button" class="btn-ghost btn-sm" id="resendVerify">Send it again</button>
    </div>
  </div>`;
}

// call after rendering any page that may contain a verifyNotice
function bindResend() {
  const b = $("#resendVerify");
  if (!b) return;
  b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      const r = await api("/resend-verification", "POST");
      toast(r.message || "Link sent");
      if (r.verified) { store.verified = true; route(); }
    } catch (e) {
      toast(e.message);
    } finally { b.disabled = false; }
  });
}

function needLogin(what) {
  view.innerHTML = `<h1>${esc(what)}</h1>
    <p class="empty">Please <a href="#/login">log in</a> to see this page.</p>`;
}

/* ---------- router ---------- */
const currentRoute = () => (location.hash.split("/")[1] || "");

async function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const name = parts[0] || "";
  const arg = parts[1] ? decodeURIComponent(parts[1]) : undefined;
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
      await page(arg);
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
  if (add) { addToCart(+add.dataset.add); toast("Added to cart"); return; }
  const wish = e.target.closest("[data-wish]");
  if (wish) { toggleWish(+wish.dataset.wish, wish); return; }
  if (e.target.closest("[data-logout]")) {
    store.clear(); wishIds = new Set(); refreshBadges();
    toast("Logged out"); location.hash = "#/";
  }
});
$("#burger").addEventListener("click", () => {
  const nav = $("#nav"), open = nav.classList.toggle("open");
  $("#burger").setAttribute("aria-expanded", String(open));
});
$("#searchForm").addEventListener("submit", e => {
  e.preventDefault();
  shopFilters.q = $("#globalSearch").value;
  shopFilters.category = "";
  location.hash = "#/shop";
  if (currentRoute() === "shop") route();
});

window.addEventListener("hashchange", route);
$("#year").textContent = new Date().getFullYear();

(async () => {
  await loadWishIds();
  refreshBadges();
  route();
})();
