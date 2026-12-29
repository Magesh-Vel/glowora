const $ = s => document.querySelector(s), view = $("#view");
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const cart = () => JSON.parse(localStorage.getItem("cart") || "{}");
const save = c => localStorage.setItem("cart", JSON.stringify(c));
const cats = ["Skincare", "Makeup", "Haircare", "Body Care"];
const options = (list, sel) => list.map(x => `<option ${x === sel ? "selected" : ""}>${x}</option>`).join("");
const form = f => Object.fromEntries(new FormData(f));

async function api(path, method = "GET", body) {
  const r = await fetch("/api" + path, { method, body: body && JSON.stringify(body),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + localStorage.getItem("token") } });
  const data = await r.json();
  if (!r.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Check the details you entered");
  return data;
}
function add(id, n = 1) {
  const c = cart(); c[id] = Math.min(20, (c[id] || 0) + n);
  if (c[id] <= 0) delete c[id];
  save(c);
}
const card = p => `<div class="card"><div class="img"></div>
  <h3><a href="#/product/${p.id}">${esc(p.name)}</a></h3>
  <p>INR ${p.price} / ${p.stock ? "In stock" : "Out of stock"}</p>
  <button ${p.stock ? "" : "disabled"} onclick="add(${p.id});this.textContent='Added'">Add to Cart</button></div>`;
const grid = list => `<div class="grid">${list.map(card).join("") || "No products found"}</div>`;

const pages = {
  async "" () {
    view.innerHTML = `<div class="hero"><h1>Everyday care, made simple</h1><a href="#/shop">Shop Now</a></div>
      <h2>Shop by Category</h2><p>${cats.map(c => `<a href="#/shop/${encodeURIComponent(c)}">${c}</a>`).join(" | ")}</p>
      <h2>Featured Products</h2>${grid((await api("/products")).slice(0, 4))}`;
  },
  async shop(cat) {
    view.innerHTML = `<h1>All Products</h1><input id="q" placeholder="Search">
      <select id="category"><option value="">All categories</option>${options(cats, decodeURIComponent(cat || ""))}</select>
      <select id="sort"><option value="">Recommended</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select><div id="list"></div>`;
    const load = async () => $("#list").innerHTML = grid(await api("/products?" +
      new URLSearchParams({ q: $("#q").value, category: $("#category").value, sort: $("#sort").value })));
    $("#q").oninput = $("#category").onchange = $("#sort").onchange = load;
    await load();
  },
  async product(id) {
    const all = await api("/products"), p = all.find(x => x.id == id);
    view.innerHTML = `<div class="img"></div><h1>${esc(p.name)}</h1><h2>INR ${p.price}</h2><p>${esc(p.description)}</p>
      <input id="qty" type="number" value="1" min="1" max="20"> <button onclick="add(${p.id}, +$('#qty').value)">Add to Cart</button>
      <h2>Related Products</h2>${grid(all.filter(x => x.category === p.category && x.id != id).slice(0, 4))}`;
  },
  async cart() {
    const c = cart(), items = (await api("/products")).filter(p => c[p.id]);
    const total = items.reduce((s, p) => s + p.price * c[p.id], 0);
    view.innerHTML = `<h1>Cart and Checkout</h1>${items.map(p => `<p>${esc(p.name)} INR ${p.price}
      <button onclick="add(${p.id},-1);route()">-</button> ${c[p.id]} <button onclick="add(${p.id},1);route()">+</button></p>`).join("")}
      <h2>Total: INR ${total}</h2><form id="f"><input name="phone" placeholder="Phone" required>
      <textarea name="address" placeholder="Delivery address" required></textarea><button>Place Order</button></form>`;
    submit(async d => {
      await api("/orders", "POST", { ...d, items: Object.entries(cart()).map(([id, qty]) => ({ product_id: +id, qty })) });
      save({}); location.hash = "#/orders";
    });
  },
  async orders() {
    const list = await api("/orders");
    view.innerHTML = `<h1>My Orders</h1>` + (list.map(o => `<div class="card"><b>#GLW-${o.id}</b> · INR ${o.total}
      <p>${o.items.map(i => `${esc(i.name)} × ${i.qty}`).join(", ")}</p>Status: ${o.status}</div>`).join("") || "No orders yet");
  },
  async login() {
    view.innerHTML = `<h1>Login or register</h1><form id="f"><input name="name" placeholder="Name (only to register)">
      <input name="email" type="email" placeholder="Email" required><input name="password" type="password" minlength="8" placeholder="Password" required>
      <button value="login">Login</button><button value="register">Register</button></form>`;
    submit(async (d, action) => {
      localStorage.setItem("token", (await api("/" + action, "POST", d)).token);
      location.hash = "#/";
    });
  },
  async admin() {
    const d = await api("/admin/dashboard"), list = await api("/products");
    view.innerHTML = `<h1>Dashboard</h1><p>Orders: <b>${d.count}</b> | Sales: <b>INR ${d.sales}</b> | Low stock: <b>${d.low}</b></p>
      <h2>Recent Orders</h2>${d.orders.map(o => `<p>#GLW-${o.id} INR ${o.total}
      <select onchange="api('/admin/orders/${o.id}','PATCH',{status:this.value}).catch(e=>alert(e.message))">${options(["Placed","Confirmed","Processing","Shipped","Delivered"], o.status)}</select></p>`).join("")}
      <h2>Products</h2><div class="scroll"><table>${list.map(p => `<tr><td>${esc(p.name)}</td><td>${p.category}</td><td>INR ${p.price}</td><td>${p.stock}</td><td><button data-id="${p.id}">Edit</button></td></tr>`).join("")}</table></div>
      <h2>Add / Edit Product</h2><form id="f"><input name="name" placeholder="Product name" required><select name="category">${options(cats)}</select>
      <textarea name="description" placeholder="Description"></textarea><input name="price" type="number" min="1" placeholder="Price" required>
      <input name="stock" type="number" min="0" placeholder="Stock quantity" required><button>Save Product</button></form>`;
    let editing;
    view.querySelectorAll("[data-id]").forEach(b => b.onclick = () => {
      const p = list.find(x => x.id == b.dataset.id); editing = p.id;
      for (const k of ["name", "category", "description", "price", "stock"]) $("#f").elements[k].value = p[k];
    });
    submit(async v => { await api("/products" + (editing ? "/" + editing : ""), editing ? "PUT" : "POST", v); route(); });
  }
};
function submit(fn) {
  $("#f").onsubmit = async e => {
    e.preventDefault();
    try { await fn(form(e.target), e.submitter?.value); } catch (err) { alert(err.message); }
  };
}
async function route() {
  const [, name = "", arg] = location.hash.split("/");
  try { await (pages[name] || pages[""])(arg); }
  catch (e) { view.textContent = e.message + ". Please log in from Account if this page needs it."; }
}
onhashchange = route;
route();
