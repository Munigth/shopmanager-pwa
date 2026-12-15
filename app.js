"use strict";

const STORAGE_KEY = "shopmanager-data-v1";
const LOCK_DELAY = 2 * 60 * 1000;
const FAILED_PIN_DELAY = 30 * 1000;
const modal = document.querySelector("#modal");
const content = document.querySelector("#content");
const lockScreen = document.querySelector("#lock-screen");
const titles = {
  home: "Vue d’ensemble",
  products: "Produits",
  sales: "Nouvelle vente",
  stock: "Gestion du stock",
  reports: "Rapports",
  settings: "Réglages"
};
let currentView = "home";
let cart = {};
let installPrompt = null;
let inactivityTimer = null;
let lastActivity = Date.now();
let noticeTimer = null;
let storageProblem = "";
let state = loadState();

function emptyState() {
  return {
    settings: { store: "", manager: "", pinEnabled: true, pinHash: "" },
    products: [],
    sales: [],
    movements: [],
    security: { failedAttempts: 0, lockedUntil: 0 }
  };
}

function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return emptyState();
    const value = JSON.parse(stored);
    if (!value || !value.settings || !Array.isArray(value.products) || !Array.isArray(value.sales) || !Array.isArray(value.movements)) {
      throw new Error("La structure des données locales est invalide.");
    }
    value.security = value.security || { failedAttempts: 0, lockedUntil: 0 };
    return value;
  } catch (error) {
    storageProblem = error.message || "Les données locales sont illisibles.";
    return emptyState();
  }
}

function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const max = 480;
      const ratio = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.72));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image illisible.")); };
    image.src = url;
  });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function commit(next) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  state = next;
  updateIdentity();
}

function id() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatMoney(value) {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Number(value) || 0)} FCFA`;
}

function formatDate(value, options) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return new Intl.DateTimeFormat("fr-FR", options || { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

function localDay(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function notify(message, type) {
  const notice = document.querySelector("#notice");
  notice.textContent = message;
  notice.className = `notice show${type === "error" ? " error" : ""}`;
  try {
    if (notice.matches(":popover-open")) notice.hidePopover();
    notice.showPopover();
  } catch (error) { /* navigateur sans popover : le message reste affiché en haut de page */ }
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.className = "notice";
    try { notice.hidePopover(); } catch (error) { /* ignoré */ }
  }, type === "error" ? 5000 : 3200);
}

function updateIdentity() {
  const settings = state.settings;
  document.querySelector("#store-name").textContent = settings.store || "Ma boutique";
  document.querySelector("#manager-name").textContent = settings.manager ? `Gérant · ${settings.manager}` : "Espace de gestion";
  document.querySelector("#avatar-initials").textContent = (settings.manager || settings.store || "SM")
    .split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function svg(name) {
  const paths = {
    box: '<path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z"/><path d="m3.8 7.7 8.2 4.5 8.2-4.5M12 12.2V21"/>',
    money: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M7 9h.01M17 15h.01"/>',
    chart: '<path d="M4 20V4m0 16h17"/><path d="M8 16v-4m5 4V8m5 8V5"/>',
    alert: '<path d="m12 3 9 16H3l9-16Z"/><path d="M12 9v4m0 3h.01"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.2 4.2"/>',
    barcode: '<path d="M4 5v14m3-14v14m3-14v14m3-14v14m3-14v14m3-14v14m2-11v8"/>'
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.box}</svg>`;
}

function moneyTotal(list) {
  return list.reduce((sum, sale) => sum + (sale.cancelled ? 0 : Number(sale.total) || 0), 0);
}

function todaySales() {
  const today = localDay(Date.now());
  return state.sales.filter((sale) => !sale.cancelled && localDay(sale.date) === today);
}

function lowStockProducts() {
  return state.products.filter((product) => product.stock <= product.threshold);
}

function stockStatus(product) {
  if (product.stock <= 0) return { label: "Rupture", className: "danger" };
  if (product.stock <= product.threshold) return { label: "Stock faible", className: "warning" };
  return { label: "Disponible", className: "" };
}

function emptyStateMarkup(title, detail, action) {
  return `<div class="empty-state"><span class="empty-mark">${svg("box")}</span><strong>${title}</strong><span>${detail}</span>${action || ""}</div>`;
}

function metricCard(label, value, icon, sub, money) {
  return `<article class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon">${svg(icon)}</span></div><div class="metric-value${money ? " money" : ""}">${value}</div><div class="metric-sub">${sub}</div></article>`;
}

function pageHeading(title, description, action) {
  return `<div class="page-heading"><div><h2>${title}</h2><p>${description}</p></div>${action || ""}</div>`;
}

function setView(view) {
  if (!titles[view]) return;
  stopScanner();
  currentView = view;
  document.querySelectorAll(".nav-link[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  document.querySelector("#page-title").textContent = titles[view];
  render();
}

function render() {
  updateIdentity();
  if (currentView === "home") content.innerHTML = renderHome();
  if (currentView === "products") content.innerHTML = renderProducts();
  if (currentView === "sales") content.innerHTML = renderSales();
  if (currentView === "stock") content.innerHTML = renderStock();
  if (currentView === "reports") content.innerHTML = renderReports();
  if (currentView === "settings") content.innerHTML = renderSettings();
  document.querySelectorAll(".nav-link[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === currentView);
  });
}

function renderHome() {
  const sales = todaySales();
  const dailyTotal = moneyTotal(sales);
  const profit = sales.reduce((sum, sale) => sum + sale.items.reduce((cost, item) => cost + (item.price - item.cost) * item.quantity, 0) - sale.discount, 0);
  const low = lowStockProducts().length;
  const recent = [...state.sales].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
  const table = recent.length ? `<div class="table-wrap"><table class="table-panel"><thead><tr><th>Transaction</th><th>Heure</th><th>Paiement</th><th>Total</th><th>État</th></tr></thead><tbody>${recent.map((sale) => `
    <tr class="${sale.cancelled ? "cancelled-row" : ""}" data-sale-id="${escapeHtml(sale.id)}" tabindex="0" role="button" aria-label="Détail de la vente ${formatMoney(sale.total)}">
      <td><strong>${escapeHtml(sale.reference)}</strong><span class="cell-sub">${sale.items.length} article${sale.items.length > 1 ? "s" : ""}</span></td>
      <td>${formatDate(sale.date, { hour: "2-digit", minute: "2-digit" })}</td><td>${escapeHtml(sale.payment)}</td><td class="mono">${formatMoney(sale.total)}</td>
      <td><span class="status ${sale.cancelled ? "cancelled" : ""}">${sale.cancelled ? "Annulée" : "Validée"}</span></td>
    </tr>`).join("")}</tbody></table></div>` : emptyStateMarkup("Aucune vente enregistrée", "Vos dernières transactions apparaîtront ici.", '<button class="button button-light button-small" data-view="sales">Commencer une vente</button>');
  const day = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  document.querySelector("#today-label").textContent = day.charAt(0).toUpperCase() + day.slice(1);
  return `
    <section class="hero-card"><div class="hero-copy"><div class="hero-label">Chiffre d’affaires du jour</div><div class="hero-amount">${formatMoney(dailyTotal)}</div><div class="hero-period">Total des ventes validées aujourd’hui</div></div><div class="hero-badge"><span></span> Activité locale</div></section>
    <section class="metric-grid">
      ${metricCard("Produits", state.products.length, "box", "Références en catalogue")}
      ${metricCard("Bénéfice estimé", formatMoney(profit), "money", "Marge après remises", true)}
      ${metricCard("Stock à surveiller", low, "alert", `${low} référence${low !== 1 ? "s" : ""} sous le seuil`)}
      ${metricCard("Transactions du jour", sales.length, "chart", "Ventes non annulées")}
    </section>
    <section class="dashboard-grid">
      <article class="panel"><div class="panel-heading"><h3>Activité récente</h3><button class="text-button" data-view="sales">Nouvelle vente</button></div>${table}</article>
      <article class="panel"><div class="panel-heading"><h3>État du stock</h3><button class="text-button" data-view="stock">Tout voir</button></div><div class="panel-body">${low ? `<div class="alert-list">${lowStockProducts().slice(0, 4).map((product) => `<div class="alert-item"><div class="alert-name"><span class="alert-indicator${product.stock === 0 ? " red" : ""}"></span><div><strong>${escapeHtml(product.name)}</strong><small>${product.stock === 0 ? "Plus aucun article" : `${product.stock} restant${product.stock > 1 ? "s" : ""}`}</small></div></div><span class="status ${product.stock === 0 ? "danger" : "warning"}">${product.stock === 0 ? "Rupture" : "Faible"}</span></div>`).join("")}</div>` : emptyStateMarkup("Stock en bon état", "Aucune alerte pour le moment.")}</div></article>
    </section>`;
}

function renderProducts() {
  const search = document.querySelector("#product-search")?.value.toLowerCase() || "";
  const category = document.querySelector("#category-filter")?.value || "";
  const categories = [...new Set(state.products.map((product) => product.category).filter(Boolean))].sort();
  const products = state.products.filter((product) => {
    const matchesText = `${product.name} ${product.barcode || ""}`.toLowerCase().includes(search);
    return matchesText && (!category || product.category === category);
  });
  const rows = products.length ? products.map((product) => {
    const status = stockStatus(product);
    const percent = product.threshold > 0 ? Math.min(100, Math.round(product.stock / Math.max(product.threshold * 2, product.stock, 1) * 100)) : (product.stock > 0 ? 100 : 0);
    return `<tr><td><div class="product-name-cell"><span class="table-photo">${product.photo ? `<img src="${escapeHtml(product.photo)}" alt="">` : escapeHtml(product.name.slice(0, 1).toUpperCase())}</span><div><strong>${escapeHtml(product.name)}</strong><span class="cell-sub">${escapeHtml(product.category || "Sans catégorie")}</span></div></div></td><td class="mono">${formatMoney(product.price)}</td><td class="mono">${formatMoney(product.cost)}</td><td><div class="stock-cell"><span>${product.stock}</span><span class="stock-level"><span class="${product.stock === 0 ? "out" : product.stock <= product.threshold ? "low" : ""}" style="width:${percent}%"></span></span></div></td><td><span class="status ${status.className}">${status.label}</span></td><td><span class="row-actions"><button class="icon-button" data-action="edit-product" data-id="${escapeHtml(product.id)}" aria-label="Modifier ${escapeHtml(product.name)}">${svg("box")}</button><button class="icon-button" data-action="delete-product" data-id="${escapeHtml(product.id)}" aria-label="Supprimer ${escapeHtml(product.name)}">×</button></span></td></tr>`;
  }).join("") : `<tr><td colspan="6">${emptyStateMarkup("Aucun produit trouvé", state.products.length ? "Essayez une autre recherche ou catégorie." : "Ajoutez votre premier produit pour commencer.")}</td></tr>`;
  return `${pageHeading("Catalogue des produits", `${state.products.length} référence${state.products.length !== 1 ? "s" : ""} enregistrée${state.products.length !== 1 ? "s" : ""}`, `<button class="button" data-action="add-product">${svg("plus")} Ajouter un produit</button>`)}
    <div class="toolbar"><div class="toolbar-left"><input id="product-search" class="field search-field" type="search" placeholder="Rechercher un produit ou code-barres…" value="${escapeHtml(search)}" aria-label="Rechercher un produit"><select id="category-filter" class="select" aria-label="Filtrer par catégorie"><option value="">Toutes les catégories</option>${categories.map((item) => `<option value="${escapeHtml(item)}"${item === category ? " selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></div><div class="toolbar-right"><button class="button button-outline" data-view="stock">Voir le stock</button></div></div>
    <article class="panel"><div class="table-wrap"><table><thead><tr><th>Produit</th><th>Prix de vente</th><th>Prix d’achat</th><th>Stock</th><th>État</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></article>`;
}

function renderSales() {
  const products = state.products.filter((product) => product.stock > 0);
  const search = document.querySelector("#sale-search")?.value.toLowerCase() || "";
  const payment = document.querySelector("#sale-payment")?.value || "Espèces";
  const filtered = products.filter((product) => `${product.name} ${product.category} ${product.barcode || ""}`.toLowerCase().includes(search));
  const cartItems = Object.entries(cart).map(([productId, quantity]) => {
    const product = state.products.find((item) => item.id === productId);
    return product ? { product, quantity } : null;
  }).filter(Boolean);
  const subtotal = cartItems.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const discount = Math.min(subtotal, Math.max(0, Number(document.querySelector("#sale-discount")?.value) || 0));
  const cartHtml = cartItems.length ? cartItems.map(({ product, quantity }) => `<div class="cart-line"><div><strong>${escapeHtml(product.name)}</strong><small>${formatMoney(product.price)} × ${quantity}</small></div><div class="quantity-control"><button data-action="cart-quantity" data-id="${escapeHtml(product.id)}" data-delta="-1" aria-label="Retirer une unité">−</button><span>${quantity}</span><button data-action="cart-quantity" data-id="${escapeHtml(product.id)}" data-delta="1" aria-label="Ajouter une unité">+</button></div></div>`).join("") : emptyStateMarkup("Panier vide", "Sélectionnez un produit pour démarrer.", "");
  const productHtml = filtered.length ? filtered.map((product) => `<button class="sale-product" data-action="add-to-cart" data-id="${escapeHtml(product.id)}"><span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category || "Sans catégorie")} · Stock ${product.stock}</small></span><span class="sale-price">${formatMoney(product.price)}</span></button>`).join("") : emptyStateMarkup("Aucun produit disponible", state.products.length ? "Vérifiez les niveaux de stock ou la recherche." : "Ajoutez d’abord des produits au catalogue.");
  return `${pageHeading("Encaisser une vente", "Ajoutez des articles au panier, puis choisissez le mode de paiement.", `<button class="button button-outline" data-action="open-scanner">${svg("barcode")} Scanner un code</button>`)}
    <div class="sale-layout"><section><div class="toolbar"><input id="sale-search" class="field search-field" type="search" placeholder="Rechercher dans les produits…" aria-label="Rechercher dans les produits"><span class="cell-sub">${products.length} produit${products.length !== 1 ? "s" : ""} en stock</span></div><div class="sale-products">${productHtml}</div></section>
    <aside class="panel cart-panel"><div class="panel-heading"><h3>Panier</h3><span class="cell-sub">${cartItems.reduce((sum, item) => sum + item.quantity, 0)} article(s)</span></div><div class="panel-body">
      <form id="barcode-form" class="scanner-row"><input id="barcode-input" name="barcode" class="field" placeholder="Code-barres manuel" aria-label="Code-barres"><button class="button button-outline button-small" type="submit" aria-label="Ajouter le code-barres">${svg("search")}</button></form>
      <div class="scan-notice">Le scan caméra dépend de la prise en charge du navigateur. La saisie du code reste disponible.</div>
      <div class="cart-lines">${cartHtml}</div>
      <div class="cart-fields"><label class="form-label">Remise (FCFA)<input id="sale-discount" class="field" type="number" min="0" step="1" value="${Math.min(subtotal, Math.max(0, Number(document.querySelector("#sale-discount")?.value) || 0))}"></label>
      <label class="form-label">Paiement<select id="sale-payment" class="select"><option${payment === "Espèces" ? " selected" : ""}>Espèces</option><option${payment === "Orange Money" ? " selected" : ""}>Orange Money</option><option${payment === "MTN MoMo" ? " selected" : ""}>MTN MoMo</option></select></label></div>
      <div class="cart-summary"><div class="summary-row"><span>Sous-total</span><strong>${formatMoney(subtotal)}</strong></div><div class="summary-row"><span>Remise</span><strong>− ${formatMoney(discount)}</strong></div><div class="summary-row total"><span>Total à payer</span><strong>${formatMoney(subtotal - discount)}</strong></div><button class="button full-width" data-action="checkout"${cartItems.length ? "" : " disabled"}>Valider la vente</button></div>
    </div></aside></div>
    <article class="panel table-panel" style="margin-top:16px"><div class="panel-heading"><h3>Ventes récentes</h3><button class="text-button" data-action="all-sales">Toutes les ventes</button></div>${recentSalesTable()}</article>`;
}

function recentSalesTable() {
  const sales = [...state.sales].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
  if (!sales.length) return `<div class="panel-body">${emptyStateMarkup("Pas encore de transaction", "Les ventes validées apparaîtront ici.")}</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Référence</th><th>Date</th><th>Paiement</th><th>Total</th><th></th></tr></thead><tbody>${sales.map((sale) => `<tr class="${sale.cancelled ? "cancelled-row" : ""}" data-sale-id="${escapeHtml(sale.id)}" tabindex="0"><td><strong>${escapeHtml(sale.reference)}</strong></td><td>${formatDate(sale.date)}</td><td>${escapeHtml(sale.payment)}</td><td class="mono">${formatMoney(sale.total)}</td><td><span class="status ${sale.cancelled ? "cancelled" : ""}">${sale.cancelled ? "Annulée" : "Détail"}</span></td></tr>`).join("")}</tbody></table></div>`;
}

function renderStock() {
  const low = lowStockProducts();
  const movements = [...state.movements].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8);
  const rows = state.products.length ? state.products.slice().sort((a, b) => a.name.localeCompare(b.name, "fr")).map((product) => {
    const status = stockStatus(product);
    return `<tr><td><strong>${escapeHtml(product.name)}</strong><span class="cell-sub">${escapeHtml(product.category || "Sans catégorie")}</span></td><td><strong>${product.stock}</strong><span class="cell-sub">Seuil : ${product.threshold}</span></td><td><span class="status ${status.className}">${status.label}</span></td><td><button class="button button-outline button-small" data-action="restock" data-id="${escapeHtml(product.id)}">Réapprovisionner</button></td></tr>`;
  }).join("") : `<tr><td colspan="4">${emptyStateMarkup("Aucun produit en stock", "Ajoutez des produits au catalogue pour suivre les entrées et sorties.")}</td></tr>`;
  const movementRows = movements.length ? movements.map((movement) => `<tr><td>${formatDate(movement.date)}</td><td><strong>${escapeHtml(movement.productName)}</strong></td><td class="${movement.quantity >= 0 ? "movement-in" : "movement-out"}">${movement.quantity > 0 ? "+" : ""}${movement.quantity}</td><td>${escapeHtml(movement.reason)}</td></tr>`).join("") : `<tr><td colspan="4">${emptyStateMarkup("Aucun mouvement enregistré", "Les entrées, ventes et annulations seront listées ici.")}</td></tr>`;
  return `${pageHeading("Suivi des quantités", "Consultez les niveaux et enregistrez les réapprovisionnements.")}
    <section class="metric-grid">${metricCard("Références", state.products.length, "box", "Produits suivis")}${metricCard("Articles en stock", state.products.reduce((sum, product) => sum + product.stock, 0), "chart", "Quantité totale")}${metricCard("Alertes", low.length, "alert", "Stock faible ou nul")}${metricCard("Mouvements récents", state.movements.length, "money", "Entrées, ventes et annulations")}</section>
    ${low.length ? `<article class="panel" style="margin-bottom:15px"><div class="panel-heading"><h3>Alertes de stock</h3><span class="cell-sub">${low.length} à surveiller</span></div><div class="panel-body"><div class="alert-list">${low.map((product) => `<div class="alert-item"><div class="alert-name"><span class="alert-indicator${product.stock === 0 ? " red" : ""}"></span><div><strong>${escapeHtml(product.name)}</strong><small>${product.stock === 0 ? "Rupture de stock" : `${product.stock} disponible${product.stock > 1 ? "s" : ""} · Seuil ${product.threshold}`}</small></div></div><button class="button button-outline button-small" data-action="restock" data-id="${escapeHtml(product.id)}">Réapprovisionner</button></div>`).join("")}</div></div></article>` : ""}
    <article class="panel" style="margin-bottom:15px"><div class="panel-heading"><h3>Inventaire</h3><button class="text-button" data-view="products">Gérer les produits</button></div><div class="table-wrap"><table><thead><tr><th>Produit</th><th>Quantité</th><th>État</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></article>
    <article class="panel"><div class="panel-heading"><h3>Mouvements récents</h3><span class="cell-sub">${movements.length} affiché(s)</span></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Produit</th><th>Variation</th><th>Motif</th></tr></thead><tbody>${movementRows}</tbody></table></div></article>`;
}

function dateOffset(days) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date;
}

function salesBetween(start, end) {
  return state.sales.filter((sale) => !sale.cancelled && new Date(sale.date) >= start && new Date(sale.date) < end);
}

function renderReports() {
  const todayStart = dateOffset(0);
  const weekStart = dateOffset(-6);
  const previousStart = dateOffset(-13);
  const previousEnd = dateOffset(-6);
  const weekSales = salesBetween(weekStart, new Date(todayStart.getTime() + 86400000));
  const prevSales = salesBetween(previousStart, previousEnd);
  const currentTotal = moneyTotal(weekSales);
  const previousTotal = moneyTotal(prevSales);
  const difference = previousTotal ? Math.round((currentTotal - previousTotal) / previousTotal * 100) : null;
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = dateOffset(index - 6);
    const next = new Date(day.getTime() + 86400000);
    return { day, total: moneyTotal(salesBetween(day, next)) };
  });
  const max = Math.max(1, ...days.map((day) => day.total));
  const chart = days.map((item, index) => `<div class="chart-column"><span class="chart-value">${item.total ? new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(item.total) : "—"}</span><div class="chart-bar-wrap"><span class="chart-bar${index === 6 ? " today" : ""}" style="height:${Math.max(3, item.total / max * 100)}%"></span></div><span class="chart-label">${new Intl.DateTimeFormat("fr-FR", { weekday: "short" }).format(item.day).replace(".", "")}</span></div>`).join("");
  const productSales = new Map();
  state.sales.filter((sale) => !sale.cancelled).forEach((sale) => sale.items.forEach((item) => {
    const current = productSales.get(item.productId) || { name: item.name, quantity: 0, total: 0 };
    current.quantity += item.quantity;
    current.total += item.price * item.quantity;
    productSales.set(item.productId, current);
  }));
  const best = [...productSales.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 3);
  const growth = difference === null ? "Pas de semaine de comparaison" : `${difference > 0 ? "+" : ""}${difference}% par rapport aux 7 jours précédents`;
  const topRows = best.length ? best.map((product, index) => `<div class="report-top-row"><span class="rank">0${index + 1}</span><div><strong>${escapeHtml(product.name)}</strong><small>${product.quantity} vendu${product.quantity !== 1 ? "s" : ""}</small></div><strong class="mono">${formatMoney(product.total)}</strong></div>`).join("") : emptyStateMarkup("Pas encore de ventes", "Les produits les plus vendus seront calculés automatiquement.");
  return `${pageHeading("Performance de la boutique", "Chiffre d’affaires sur 7 jours et produits les plus vendus.", `<button class="button button-outline" data-action="print-report">Exporter le rapport PDF</button>`)}
    <section class="report-summary">${metricCard("Chiffre d’affaires · 7 jours", formatMoney(currentTotal), "money", growth, true)}${metricCard("Transactions", weekSales.length, "chart", "Ventes non annulées cette semaine")}${metricCard("Produits vendus", weekSales.reduce((sum, sale) => sum + sale.items.reduce((count, item) => count + item.quantity, 0), 0), "box", "Unités sur les 7 derniers jours")}</section>
    <section class="dashboard-grid"><article class="panel"><div class="panel-heading"><h3>Ventes par jour</h3><span class="cell-sub">7 derniers jours</span></div><div class="panel-body"><div class="chart">${chart}</div></div></article><article class="panel"><div class="panel-heading"><h3>Meilleures ventes</h3><span class="cell-sub">Depuis le début</span></div><div class="panel-body"><div class="report-top">${topRows}</div></div></article></section>`;
}

function renderSettings() {
  return `${pageHeading("Profil et données", "Personnalisez votre espace et gérez vos sauvegardes.")}
    <section class="settings-grid">
      <article class="panel settings-card"><h3>Informations de la boutique</h3><p>Le nom et le prénom du gérant apparaissent dans votre espace.</p><form id="profile-form" class="settings-form"><label class="form-label">Nom de la boutique<input class="field" name="store" maxlength="60" required value="${escapeHtml(state.settings.store)}"></label><label class="form-label">Prénom du gérant<input class="field" name="manager" maxlength="40" required value="${escapeHtml(state.settings.manager)}"></label><button class="button" type="submit">Enregistrer les informations</button></form></article>
      <article class="panel settings-card"><h3>Verrouillage par code PIN</h3><p>${state.settings.pinEnabled ? "Le code est demandé à l’ouverture et après deux minutes d’inactivité." : "Le verrouillage par code PIN est désactivé."}</p><form id="pin-form" class="settings-form"><label class="form-label">Ancien code PIN<input class="field" name="oldPin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="current-password" required></label><label class="form-label">${state.settings.pinEnabled ? "Nouveau code PIN (laisser vide pour désactiver)" : "Nouveau code PIN (4 chiffres)"}<input class="field" name="newPin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password"></label><button class="button button-outline" type="submit">${state.settings.pinEnabled ? "Modifier le code" : "Activer le code"}</button></form></article>
      <article class="panel settings-card"><h3>Sauvegarde et restauration</h3><p>Exportez les données du catalogue, des ventes et des codes-barres dans un fichier JSON. Les photos (réduites) sont incluses.</p><div class="settings-actions"><button class="button button-outline" data-action="export-backup">Télécharger la sauvegarde</button><button class="button button-outline" data-action="import-backup">Importer un fichier JSON</button><input id="backup-file" type="file" accept=".json,application/json" hidden></div></article>
      <article class="panel settings-card"><h3>Export au format CSV</h3><p>Téléchargez un fichier séparé pour le catalogue, les ventes ou les mouvements de stock. Les fichiers utilisent le séparateur point-virgule et s’ouvrent dans un tableur. Les photos et le code PIN ne sont pas exportés.</p><div class="settings-actions"><button class="button button-outline" data-action="export-products-csv">Produits CSV</button><button class="button button-outline" data-action="export-sales-csv">Ventes CSV</button><button class="button button-outline" data-action="export-movements-csv">Mouvements CSV</button></div></article>
      <article class="panel settings-card"><h3>Verrouillage et stockage</h3><p>Vos données restent dans le stockage local de ce navigateur. Elles ne sont ni synchronisées ni chiffrées.</p><div class="security-note">Le code PIN limite l’accès à l’interface sur cet appareil, mais ne remplace pas un compte sécurisé ni une sauvegarde externe. Gardez une copie JSON à jour.</div><div class="settings-actions"><button class="button button-outline" data-action="forgot-pin">Réinitialiser l’application</button><button class="button button-outline" data-action="install-app">Installer l’application</button></div></article>
    </section>`;
}

function openModal(title, body, footer) {
  modal.innerHTML = `<div class="modal-header"><h2>${title}</h2><button class="icon-button" data-action="close-modal" aria-label="Fermer">×</button></div><div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ""}`;
  modal.showModal();
}

function closeModal() {
  if (modal.open) modal.close();
}

function productForm(product) {
  const current = product || { name: "", category: "", price: "", cost: "", stock: "", threshold: "", barcode: "", photo: "" };
  openModal(product ? "Modifier le produit" : "Ajouter un produit", `<form id="product-form" class="form-grid">
    <input type="hidden" name="id" value="${escapeHtml(current.id || "")}"><input type="hidden" name="photo" value="${escapeHtml(current.photo || "")}">
    <label class="form-label span-two">Nom du produit<input class="field" name="name" maxlength="80" required value="${escapeHtml(current.name)}" placeholder="Ex. Savon traditionnel"></label>
    <label class="form-label">Catégorie<input class="field" name="category" maxlength="40" value="${escapeHtml(current.category)}" placeholder="Ex. Hygiène"></label>
    <label class="form-label">Code-barres<span class="scanner-row"><input class="field" name="barcode" maxlength="80" value="${escapeHtml(current.barcode)}" placeholder="Saisie manuelle"><button class="button button-outline button-small" type="button" data-action="scan-product-barcode" aria-label="Scanner le code-barres">${svg("barcode")}</button></span></label>
    <label class="form-label">Prix de vente (FCFA)<input class="field" name="price" type="number" min="0" step="1" required value="${escapeHtml(current.price)}"></label>
    <label class="form-label">Prix d’achat (FCFA)<input class="field" name="cost" type="number" min="0" step="1" required value="${escapeHtml(current.cost)}"></label>
    <label class="form-label">Quantité en stock<input class="field" name="stock" type="number" min="0" step="1" required value="${escapeHtml(current.stock)}"></label>
    <label class="form-label">Seuil d’alerte<input class="field" name="threshold" type="number" min="0" step="1" required value="${escapeHtml(current.threshold)}"></label>
    <label class="form-label span-two">Photo (facultative)<input class="field" name="photoFile" type="file" accept="image/*"></label>
  </form>`, `<button class="button button-outline" data-action="close-modal">Annuler</button><button class="button" type="submit" form="product-form">Enregistrer</button>`);
}

function allSalesTable(day) {
  const sales = [...state.sales].filter((sale) => !day || localDay(sale.date) === day).sort((a, b) => new Date(b.date) - new Date(a.date));
  if (!sales.length) return emptyStateMarkup("Aucune vente", day ? "Aucune vente à cette date." : "Les ventes validées apparaîtront ici.");
  return `<div class="table-wrap"><table><thead><tr><th>Référence</th><th>Date</th><th>Paiement</th><th>Total</th><th></th></tr></thead><tbody>${sales.map((sale) => `<tr class="${sale.cancelled ? "cancelled-row" : ""}" data-sale-id="${escapeHtml(sale.id)}" tabindex="0"><td><strong>${escapeHtml(sale.reference)}</strong></td><td>${formatDate(sale.date)}</td><td>${escapeHtml(sale.payment)}</td><td class="mono">${formatMoney(sale.total)}</td><td><span class="status ${sale.cancelled ? "cancelled" : ""}">${sale.cancelled ? "Annulée" : "Détail"}</span></td></tr>`).join("")}</tbody></table></div>`;
}

function openAllSales() {
  openModal("Toutes les ventes", `<label class="form-label">Filtrer par date<input id="all-sales-date" class="field" type="date"></label><div id="all-sales-list">${allSalesTable("")}</div>`,
    `<button class="button" data-action="close-modal">Fermer</button>`);
}

function openSaleDetail(saleId) {
  const sale = state.sales.find((item) => item.id === saleId);
  if (!sale) return;
  const items = sale.items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${item.quantity}</td><td>${formatMoney(item.price)}</td><td>${formatMoney(item.quantity * item.price)}</td></tr>`).join("");
  const body = `<p class="modal-copy">${escapeHtml(sale.reference)} · ${formatDate(sale.date)} · ${escapeHtml(sale.payment)}</p><div class="table-wrap"><table><thead><tr><th>Article</th><th>Qté</th><th>Prix</th><th>Total</th></tr></thead><tbody>${items}</tbody></table></div><div class="cart-summary"><div class="summary-row"><span>Sous-total</span><strong>${formatMoney(sale.subtotal)}</strong></div><div class="summary-row"><span>Remise</span><strong>− ${formatMoney(sale.discount)}</strong></div><div class="summary-row total"><span>Total</span><strong>${formatMoney(sale.total)}</strong></div>${sale.cancelled ? '<span class="status cancelled">Vente annulée</span>' : ""}</div>`;
  const footer = `${sale.cancelled ? "" : `<button class="button button-danger" data-action="cancel-sale" data-id="${escapeHtml(sale.id)}">Annuler la vente</button>`}<button class="button button-outline" data-action="share-receipt" data-id="${escapeHtml(sale.id)}">Partager le reçu</button><a class="button button-outline" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(receiptText(sale))}">WhatsApp</a><a class="button button-outline" href="sms:?&body=${encodeURIComponent(receiptText(sale))}">SMS</a><a class="button button-outline" href="mailto:?subject=${encodeURIComponent(`Reçu ${sale.reference} — ${state.settings.store || "Ma boutique"}`)}&body=${encodeURIComponent(receiptText(sale))}">E-mail</a><button class="button" data-action="close-modal">Fermer</button>`;
  openModal("Détail de la vente", body, footer);
}

function askConfirmation(title, message, confirmLabel, action, idValue) {
  openModal(title, `<p class="modal-copy">${message}</p>`, `<button class="button button-outline" data-action="close-modal">Retour</button><button class="button button-danger" data-action="${action}"${idValue ? ` data-id="${escapeHtml(idValue)}"` : ""}>${confirmLabel}</button>`);
}

function addMovement(target, product, quantity, reason) {
  target.movements.push({ id: id(), productId: product.id, productName: product.name, quantity, reason, date: new Date().toISOString() });
}

function addToCart(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product || product.stock <= 0) {
    notify("Ce produit est en rupture de stock.", "error");
    return;
  }
  const quantity = cart[productId] || 0;
  if (quantity >= product.stock) {
    notify(`Stock insuffisant : ${product.stock} disponible(s).`, "error");
    return;
  }
  cart[productId] = quantity + 1;
  render();
}

function addByBarcode(value) {
  const code = value.trim();
  if (!code) return;
  const product = state.products.find((item) => item.barcode === code);
  if (!product) {
    notify("Code-barres inconnu. Vérifiez le code ou ajoutez le produit.", "error");
    return;
  }
  if (product.stock <= 0) {
    notify(`${product.name} est en rupture de stock.`, "error");
    return;
  }
  addToCart(product.id);
  const input = document.querySelector("#barcode-input");
  if (input) input.value = "";
}

function checkout() {
  const items = Object.entries(cart).map(([productId, quantity]) => {
    const product = state.products.find((item) => item.id === productId);
    return product ? { product, quantity } : null;
  }).filter(Boolean);
  if (!items.length) return notify("Ajoutez au moins un produit au panier.", "error");
  const problem = items.find(({ product, quantity }) => quantity > product.stock);
  if (problem) return notify(`Stock insuffisant pour ${problem.product.name}. Vente non enregistrée.`, "error");
  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const discount = Math.min(subtotal, Math.max(0, Number(document.querySelector("#sale-discount")?.value) || 0));
  const payment = document.querySelector("#sale-payment")?.value || "Espèces";
  const saleDate = new Date().toISOString();
  const next = clone(state);
  const sale = {
    id: id(),
    reference: `V-${new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" }).format(new Date()).replace("/", "")}-${String(Date.now()).slice(-5)}`,
    date: saleDate,
    items: items.map(({ product, quantity }) => ({ productId: product.id, name: product.name, quantity, price: product.price, cost: product.cost })),
    subtotal, discount, total: subtotal - discount, payment, cancelled: false
  };
  items.forEach(({ product, quantity }) => {
    const updated = next.products.find((item) => item.id === product.id);
    updated.stock -= quantity;
    addMovement(next, updated, -quantity, "Vente");
  });
  next.sales.push(sale);
  try {
    commit(next);
    cart = {};
    render();
    notify("Vente enregistrée et stock mis à jour.");
    openSaleDetail(sale.id);
  } catch (error) {
    notify(`Impossible d’enregistrer la vente : ${error.message}`, "error");
  }
}

function cancelSale(saleId) {
  const next = clone(state);
  const sale = next.sales.find((item) => item.id === saleId);
  if (!sale || sale.cancelled) return notify("Cette vente est déjà annulée.", "error");
  sale.items.forEach((item) => {
    const product = next.products.find((entry) => entry.id === item.productId);
    if (!product) return;
    product.stock += item.quantity;
    addMovement(next, product, item.quantity, "Annulation de vente");
  });
  sale.cancelled = true;
  sale.cancelledAt = new Date().toISOString();
  try {
    commit(next);
    closeModal();
    render();
    notify("Vente annulée et stock restitué.");
  } catch (error) {
    notify(`Impossible d’annuler la vente : ${error.message}`, "error");
  }
}

function restockProduct(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  openModal("Réapprovisionner le stock", `<p class="modal-copy">Ajouter des unités à <strong>${escapeHtml(product.name)}</strong>. Stock actuel : ${product.stock}.</p><form id="restock-form" class="settings-form"><input type="hidden" name="id" value="${escapeHtml(product.id)}"><label class="form-label">Quantité à ajouter<input class="field" name="quantity" type="number" min="1" step="1" required value="1"></label></form>`, `<button class="button button-outline" data-action="close-modal">Annuler</button><button class="button" type="submit" form="restock-form">Enregistrer l’entrée</button>`);
}

function saveProduct(form) {
  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  const barcode = String(data.get("barcode") || "").trim();
  const numbers = ["price", "cost", "stock", "threshold"].map((key) => Number(data.get(key)));
  if (!name || numbers.some((number) => !Number.isFinite(number) || number < 0) || !Number.isInteger(numbers[2]) || !Number.isInteger(numbers[3])) {
    return notify("Vérifiez les informations et quantités du produit.", "error");
  }
  const productId = String(data.get("id") || "");
  if (barcode && state.products.some((item) => item.barcode === barcode && item.id !== productId)) {
    return notify("Ce code-barres est déjà attribué à un autre produit.", "error");
  }
  const file = data.get("photoFile");
  const existing = state.products.find((item) => item.id === productId);
  const finish = (photo) => {
    const next = clone(state);
    const product = {
      id: productId || id(), name, category: String(data.get("category") || "").trim(),
      barcode, price: numbers[0], cost: numbers[1], stock: numbers[2], threshold: numbers[3],
      photo: photo || ""
    };
    const index = next.products.findIndex((item) => item.id === product.id);
    if (index >= 0) next.products[index] = product;
    else next.products.push(product);
    if (existing && existing.stock !== product.stock) addMovement(next, product, product.stock - existing.stock, "Ajustement manuel");
    try {
      commit(next);
      closeModal();
      render();
      notify(existing ? "Produit mis à jour." : "Produit ajouté.");
    } catch (error) {
      notify(`Impossible d’enregistrer le produit : ${error.message}`, "error");
    }
  };
  if (file && file.size) {
    if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) return notify("Choisissez une image de moins de 15 Mo.", "error");
    resizeImage(file).then(finish).catch(() => notify("La photo n’a pas pu être lue.", "error"));
  } else {
    finish(String(data.get("photo") || existing?.photo || ""));
  }
}

function deleteProduct(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product) return;
  if (state.sales.some((sale) => !sale.cancelled && sale.items.some((item) => item.productId === productId))) {
    return notify("Annulez d’abord les ventes actives de ce produit avant de le supprimer.", "error");
  }
  askConfirmation("Supprimer ce produit ?", `« ${escapeHtml(product.name)} » sera retiré du catalogue. Les ventes déjà enregistrées sont conservées.`, "Supprimer", "confirm-delete-product", productId);
}

function exportBackup() {
  const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `shopmanager-sauvegarde-${localDay(Date.now())}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  notify("Sauvegarde téléchargée.");
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (typeof value === "string" && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(filename, headers, rows) {
  const contents = [headers, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n");
  const blob = new Blob(["\uFEFF", contents], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify(`${filename} téléchargé.`);
}

function exportProductsCsv() {
  const headers = ["Boutique", "Gérant", "ID produit", "Nom", "Catégorie", "Code-barres", "Prix de vente (FCFA)", "Prix d’achat (FCFA)", "Stock", "Seuil d’alerte"];
  const rows = state.products.map((product) => [
    state.settings.store, state.settings.manager, product.id, product.name, product.category,
    product.barcode, product.price, product.cost, product.stock, product.threshold
  ]);
  downloadCsv(`shopmanager-produits-${localDay(Date.now())}.csv`, headers, rows);
}

function exportSalesCsv() {
  const headers = ["Boutique", "Gérant", "ID vente", "Référence", "Date", "Paiement", "Articles", "Sous-total (FCFA)", "Remise (FCFA)", "Total (FCFA)", "Annulée"];
  const rows = [...state.sales]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map((sale) => [
      state.settings.store, state.settings.manager, sale.id, sale.reference, sale.date, sale.payment,
      sale.items.map((item) => `${item.name} x ${item.quantity} (${formatMoney(item.price)})`).join(" | "),
      sale.subtotal, sale.discount, sale.total, sale.cancelled ? "Oui" : "Non"
    ]);
  downloadCsv(`shopmanager-ventes-${localDay(Date.now())}.csv`, headers, rows);
}

function exportMovementsCsv() {
  const headers = ["Boutique", "Gérant", "ID mouvement", "Date", "ID produit", "Produit", "Variation", "Motif"];
  const rows = [...state.movements]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .map((movement) => [
      state.settings.store, state.settings.manager, movement.id, movement.date, movement.productId,
      movement.productName, movement.quantity, movement.reason
    ]);
  downloadCsv(`shopmanager-mouvements-${localDay(Date.now())}.csv`, headers, rows);
}

function validBackup(value) {
  const data = value?.data;
  if (value?.version !== 1 || !data?.settings || !Array.isArray(data.products) || !Array.isArray(data.sales) || !Array.isArray(data.movements)) return false;
  const productIds = new Set();
  for (const product of data.products) {
    if (!product || typeof product.id !== "string" || productIds.has(product.id) || typeof product.name !== "string") return false;
    productIds.add(product.id);
    if (![product.price, product.cost, product.stock, product.threshold].every((number) => Number.isFinite(number) && number >= 0)) return false;
    if (!Number.isInteger(product.stock) || !Number.isInteger(product.threshold)) return false;
    if (typeof product.barcode !== "string" || (product.barcode && data.products.some((other) => other !== product && other.barcode === product.barcode))) return false;
  }
  if (typeof data.settings.store !== "string" || typeof data.settings.manager !== "string" || typeof data.settings.pinEnabled !== "boolean" || typeof data.settings.pinHash !== "string") return false;
  if (!/^[a-f0-9]{64}$/i.test(data.settings.pinHash)) return false;
  const saleIds = new Set();
  for (const sale of data.sales) {
    if (!sale || typeof sale.id !== "string" || saleIds.has(sale.id) || typeof sale.reference !== "string" ||
      typeof sale.date !== "string" || Number.isNaN(new Date(sale.date).getTime()) ||
      !Number.isFinite(sale.total) || !Number.isFinite(sale.subtotal) || !Number.isFinite(sale.discount) ||
      sale.subtotal < 0 || sale.discount < 0 || sale.discount > sale.subtotal || sale.total !== sale.subtotal - sale.discount ||
      !["Espèces", "Orange Money", "MTN MoMo"].includes(sale.payment) || typeof sale.cancelled !== "boolean" ||
      !Array.isArray(sale.items) || !sale.items.length) return false;
    saleIds.add(sale.id);
    if (!sale.items.every((item) => item && typeof item.productId === "string" && typeof item.name === "string" &&
      Number.isInteger(item.quantity) && item.quantity > 0 && Number.isFinite(item.price) && item.price >= 0 &&
      Number.isFinite(item.cost) && item.cost >= 0 && (sale.cancelled || productIds.has(item.productId)))) return false;
  }
  if (!data.movements.every((movement) => movement && typeof movement.id === "string" &&
    typeof movement.productName === "string" && Number.isInteger(movement.quantity) &&
    typeof movement.reason === "string" && typeof movement.date === "string" && !Number.isNaN(new Date(movement.date).getTime()))) return false;
  data.security = data.security && Number.isInteger(data.security.failedAttempts) &&
    Number.isFinite(data.security.lockedUntil) ? data.security : { failedAttempts: 0, lockedUntil: 0 };
  return true;
}

function importBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let imported;
    try {
      imported = JSON.parse(String(reader.result));
    } catch {
      notify("Le fichier n’est pas un JSON valide.", "error");
      return;
    }
    if (!validBackup(imported)) {
      notify("Ce fichier ne correspond pas à une sauvegarde ShopManager valide.", "error");
      return;
    }
    openModal("Remplacer les données ?", `<p class="modal-copy">L’import remplacera le catalogue, les ventes, les réglages et l’historique de stock de cet appareil. Cette action est irréversible sans autre sauvegarde.</p>`, `<button class="button button-outline" data-action="close-modal">Annuler</button><button class="button button-danger" data-action="confirm-import">Remplacer les données</button>`);
    modal.dataset.pendingImport = JSON.stringify(imported.data);
  };
  reader.onerror = () => notify("Le fichier de sauvegarde n’a pas pu être lu.", "error");
  reader.readAsText(file);
}

function receiptText(sale) {
  const lines = [
    state.settings.store || "Ma boutique",
    `Reçu ${sale.reference}`,
    formatDate(sale.date),
    `Paiement : ${sale.payment}`,
    "",
    ...sale.items.map((item) => `${item.name} × ${item.quantity} — ${formatMoney(item.price * item.quantity)}`),
    "",
    `Sous-total : ${formatMoney(sale.subtotal)}`,
    `Remise : ${formatMoney(sale.discount)}`,
    `Total : ${formatMoney(sale.total)}`,
    sale.cancelled ? "VENTE ANNULÉE" : ""
  ].filter(Boolean);
  return lines.join("\n");
}

async function shareReceipt(saleId) {
  const sale = state.sales.find((item) => item.id === saleId);
  if (!sale) return;
  const text = receiptText(sale);
  try {
    if (navigator.share) await navigator.share({ title: `Reçu ${sale.reference}`, text });
    else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      notify("Reçu copié. Vous pouvez le coller dans WhatsApp, SMS ou un e-mail.");
    } else {
      const link = document.createElement("a");
      link.href = `mailto:?subject=${encodeURIComponent(`Reçu ${sale.reference}`)}&body=${encodeURIComponent(text)}`;
      link.click();
    }
  } catch (error) {
    if (error.name !== "AbortError") notify(`Impossible de partager le reçu : ${error.message}`, "error");
  }
}

function printReport() {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - 29);
  start.setHours(0, 0, 0, 0);
  const sales = state.sales.filter((sale) => new Date(sale.date) >= start && new Date(sale.date) <= end)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const total = moneyTotal(sales);
  const rows = sales.map((sale) => `<tr class="${sale.cancelled ? "cancelled-row" : ""}"><td>${formatDate(sale.date)}</td><td>${escapeHtml(sale.reference)}</td><td>${escapeHtml(sale.items.map((item) => `${item.name} × ${item.quantity}`).join(", "))}</td><td>${escapeHtml(sale.payment)}</td><td>${sale.cancelled ? "Annulée" : formatMoney(sale.total)}</td></tr>`).join("");
  document.querySelector(".print-sheet")?.remove();
  const sheet = document.createElement("section");
  sheet.className = "print-sheet";
  sheet.innerHTML = `<h1>${escapeHtml(state.settings.store || "ShopManager")} — Rapport des ventes</h1><p>${escapeHtml(state.settings.manager || "")} · ${formatDate(start, { day: "2-digit", month: "long", year: "numeric" })} au ${formatDate(end, { day: "2-digit", month: "long", year: "numeric" })}</p><p><strong>Chiffre d’affaires net : ${formatMoney(total)}</strong> · ${sales.length} transaction(s), annulées incluses dans le tableau.</p><table><thead><tr><th>Date</th><th>Référence</th><th>Articles</th><th>Paiement</th><th>Total</th></tr></thead><tbody>${rows || '<tr><td colspan="5">Aucune vente pour cette période.</td></tr>'}</tbody></table>`;
  document.body.append(sheet);
  window.print();
  setTimeout(() => sheet.remove(), 1000);
}

async function pinDigest(pin) {
  if (!crypto.subtle) throw new Error("Le code PIN nécessite un navigateur sécurisé (HTTPS ou localhost).");
  const bytes = new TextEncoder().encode(pin);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function renderSetup() {
  lockScreen.hidden = false;
  lockScreen.innerHTML = `<section class="lock-card"><a class="brand" href="./"><span class="brand-mark">${svg("box")}</span><span>ShopManager<small>Gestion de boutique</small></span></a><h2>Configurer votre boutique</h2><p>Renseignez votre profil et créez un code PIN à 4 chiffres. Vos données seront stockées sur cet appareil.</p>${storageProblem ? `<p class="lock-error">${escapeHtml(storageProblem)} Effacez les données locales corrompues pour recommencer.</p><button class="button button-danger full-width" data-action="forgot-pin">Effacer les données locales</button>` : ""}<form id="setup-form" class="lock-form"><label class="form-label">Nom de la boutique<input class="field" name="store" maxlength="60" required></label><label class="form-label">Prénom du gérant<input class="field" name="manager" maxlength="40" required></label><label class="form-label">Créer un code PIN<input class="field pin-field" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required></label><label class="form-label">Confirmer le code PIN<input class="field pin-field" name="confirmPin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required></label><button class="button full-width" type="submit"${storageProblem ? " disabled" : ""}>Créer mon espace</button></form></section>`;
}

function renderLock() {
  lockScreen.hidden = false;
  const remaining = Math.max(0, Math.ceil((state.security.lockedUntil - Date.now()) / 1000));
  lockScreen.innerHTML = `<section class="lock-card"><a class="brand" href="./"><span class="brand-mark">${svg("box")}</span><span>ShopManager<small>${escapeHtml(state.settings.store || "Gestion de boutique")}</small></span></a><h2>Code de déverrouillage</h2><p>Entrez votre code PIN à 4 chiffres pour continuer.</p><form id="unlock-form" class="lock-form"><input class="field pin-field" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="current-password" aria-label="Code PIN" required${remaining ? " disabled" : ""}><div class="lock-error" id="lock-error" role="status">${remaining ? `Réessayez dans ${remaining} seconde(s).` : ""}</div><button class="button full-width" type="submit"${remaining ? " disabled" : ""}>Déverrouiller</button></form><button class="link-button" data-action="forgot-pin">Code oublié ? Réinitialiser les données</button></section>`;
  if (remaining) setTimeout(renderLock, Math.min(remaining * 1000, 1000));
}

function unlock() {
  lastActivity = Date.now();
  lockScreen.hidden = true;
  lockScreen.innerHTML = "";
  armInactivityTimer();
  render();
}

function lockApp() {
  clearTimeout(inactivityTimer);
  cart = {};
  stopScanner();
  if (state.settings.pinEnabled && state.settings.pinHash) renderLock();
}

function armInactivityTimer() {
  if (!state.settings.pinEnabled || !state.settings.pinHash || lockScreen.hidden === false) return;
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(lockApp, LOCK_DELAY);
}

function startScanner(targetSelector) {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    notify("Le scan caméra n’est pas pris en charge ici. Saisissez le code-barres manuellement.", "error");
    return;
  }
  openModal("Scanner un code-barres", `<p class="modal-copy">Placez le code dans le cadre.${targetSelector ? " Le code sera ajouté à la fiche produit." : " Le produit correspondant sera ajouté au panier."}</p><video class="modal-video" id="scanner-video" autoplay playsinline></video><p class="modal-copy" id="scanner-status">Démarrage de la caméra…</p>`, `<button class="button button-outline" data-action="close-modal">Fermer</button>`);
  const video = document.querySelector("#scanner-video");
  const status = document.querySelector("#scanner-status");
  let stream;
  let active = true;
  modal.addEventListener("close", () => { active = false; stream?.getTracks().forEach((track) => track.stop()); }, { once: true });
  navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } }).then(async (camera) => {
    stream = camera;
    if (!active) return camera.getTracks().forEach((track) => track.stop());
    video.srcObject = stream;
    const formats = await BarcodeDetector.getSupportedFormats?.();
    const detector = new BarcodeDetector(formats?.length ? { formats } : undefined);
    const scan = async () => {
      if (!active || video.readyState < 2) return active && requestAnimationFrame(scan);
      try {
        const codes = await detector.detect(video);
        if (codes.length) {
          active = false;
          stream.getTracks().forEach((track) => track.stop());
          closeModal();
          if (targetSelector) {
            const input = document.querySelector(targetSelector);
            if (input) {
              input.value = codes[0].rawValue;
              input.focus();
              notify("Code-barres ajouté à la fiche produit.");
            }
          } else {
            addByBarcode(codes[0].rawValue);
          }
          return;
        }
      } catch (error) {
        status.textContent = `Lecture impossible : ${error.message}`;
        return;
      }
      if (active) requestAnimationFrame(scan);
    };
    requestAnimationFrame(scan);
  }).catch((error) => {
    status.textContent = `Caméra inaccessible : ${error.message}. Vérifiez les permissions ou saisissez le code manuellement.`;
  });
}

function stopScanner() {
  if (modal.open && document.querySelector("#scanner-video")) closeModal();
}

async function handleSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  // form.id peut être masqué par un champ <input name="id"> : on lit l'attribut
  const formId = form.getAttribute("id");
  if (formId === "product-form") {
    event.preventDefault();
    saveProduct(form);
  } else if (formId === "restock-form") {
    event.preventDefault();
    const data = new FormData(form);
    const quantity = Number(data.get("quantity"));
    const next = clone(state);
    const product = next.products.find((item) => item.id === data.get("id"));
    if (!product || !Number.isInteger(quantity) || quantity <= 0 || product.stock + quantity > Number.MAX_SAFE_INTEGER) return notify("Saisissez une quantité valide.", "error");
    product.stock += quantity;
    addMovement(next, product, quantity, "Réapprovisionnement");
    try {
      commit(next);
      closeModal();
      render();
      notify("Stock réapprovisionné.");
    } catch (error) {
      notify(`Impossible d’enregistrer le mouvement : ${error.message}`, "error");
    }
  } else if (formId === "profile-form") {
    event.preventDefault();
    const data = new FormData(form);
    const next = clone(state);
    next.settings.store = String(data.get("store")).trim();
    next.settings.manager = String(data.get("manager")).trim();
    try {
      commit(next);
      notify("Informations de la boutique mises à jour.");
      render();
    } catch (error) {
      notify(`Impossible d’enregistrer les réglages : ${error.message}`, "error");
    }
  } else if (formId === "pin-form") {
    event.preventDefault();
    const data = new FormData(form);
    const oldPin = String(data.get("oldPin") || "");
    const newPin = String(data.get("newPin") || "");
    let oldDigest;
    try {
      oldDigest = await pinDigest(oldPin);
    } catch (error) {
      return notify(error.message, "error");
    }
    if (oldDigest !== state.settings.pinHash) return notify("L’ancien code PIN est incorrect.", "error");
    if (newPin && !/^\d{4}$/.test(newPin)) return notify("Le nouveau code doit contenir exactement 4 chiffres.", "error");
    if (!newPin && !state.settings.pinEnabled) return notify("Saisissez un nouveau code à 4 chiffres pour activer le verrouillage.", "error");
    const next = clone(state);
    next.settings.pinEnabled = Boolean(newPin);
    if (newPin) {
      try {
        next.settings.pinHash = await pinDigest(newPin);
      } catch (error) {
        return notify(error.message, "error");
      }
    }
    next.security = { failedAttempts: 0, lockedUntil: 0 };
    try {
      commit(next);
      notify(newPin ? "Code PIN mis à jour." : "Verrouillage PIN désactivé.");
      render();
      if (newPin) armInactivityTimer();
      else clearTimeout(inactivityTimer);
    } catch (error) {
      notify(`Impossible d’enregistrer le code : ${error.message}`, "error");
    }
  } else if (formId === "setup-form") {
    event.preventDefault();
    const data = new FormData(form);
    const pin = String(data.get("pin"));
    if (pin !== String(data.get("confirmPin"))) return notify("Les deux codes PIN ne correspondent pas.", "error");
    try {
      const next = emptyState();
      next.settings.store = String(data.get("store")).trim();
      next.settings.manager = String(data.get("manager")).trim();
      next.settings.pinHash = await pinDigest(pin);
      commit(next);
      storageProblem = "";
      renderLock();
      document.querySelector("#unlock-form input[name=pin]")?.focus();
    } catch (error) {
      notify(`Impossible de créer l’espace : ${error.message}`, "error");
    }
  } else if (formId === "unlock-form") {
    event.preventDefault();
    const pin = String(new FormData(form).get("pin") || "");
    if (state.security.lockedUntil > Date.now()) return renderLock();
    let digest;
    try {
      digest = await pinDigest(pin);
    } catch (error) {
      const errorNode = document.querySelector("#lock-error");
      if (errorNode) errorNode.textContent = error.message;
      return;
    }
    if (digest === state.settings.pinHash) {
      const next = clone(state);
      next.security = { failedAttempts: 0, lockedUntil: 0 };
      try {
        commit(next);
        unlock();
      } catch (error) {
        const errorNode = document.querySelector("#lock-error");
        if (errorNode) errorNode.textContent = `Impossible d’enregistrer : ${error.message}`;
      }
      return;
    }
    const next = clone(state);
    next.security.failedAttempts = (next.security.failedAttempts || 0) + 1;
    if (next.security.failedAttempts >= 5) {
      next.security.failedAttempts = 0;
      next.security.lockedUntil = Date.now() + FAILED_PIN_DELAY;
    }
    try {
      commit(next);
      renderLock();
      const errorNode = document.querySelector("#lock-error");
      if (errorNode && next.security.lockedUntil <= Date.now()) errorNode.textContent = `Code incorrect (${next.security.failedAttempts}/5).`;
    } catch (error) {
      const errorNode = document.querySelector("#lock-error");
      if (errorNode) errorNode.textContent = `Impossible d’enregistrer la tentative : ${error.message}`;
    }
  } else if (formId === "barcode-form") {
    event.preventDefault();
    addByBarcode(String(new FormData(form).get("barcode") || ""));
  }
}

function handleClick(event) {
  const button = event.target.closest("[data-view], [data-action]");
  if (!button) return;
  if (button.dataset.view) {
    event.preventDefault();
    setView(button.dataset.view);
    return;
  }
  const action = button.dataset.action;
  const selectedId = button.dataset.id;
  if (action === "close-modal") closeModal();
  if (action === "add-product") productForm();
  if (action === "edit-product") {
    const product = state.products.find((item) => item.id === selectedId);
    if (product) productForm(product);
  }
  if (action === "delete-product") deleteProduct(selectedId);
  if (action === "confirm-delete-product") {
    const next = clone(state);
    next.products = next.products.filter((item) => item.id !== selectedId);
    try {
      commit(next);
      closeModal();
      render();
      notify("Produit supprimé.");
    } catch (error) {
      notify(`Impossible de supprimer le produit : ${error.message}`, "error");
    }
  }
  if (action === "add-to-cart") addToCart(selectedId);
  if (action === "cart-quantity") {
    const product = state.products.find((item) => item.id === selectedId);
    if (!product) return;
    const quantity = cart[selectedId] || 0;
    const desired = quantity + Number(button.dataset.delta);
    if (desired > product.stock) return notify(`Stock insuffisant : ${product.stock} disponible(s).`, "error");
    if (desired <= 0) delete cart[selectedId];
    else cart[selectedId] = desired;
    render();
  }
  if (action === "checkout") checkout();
  if (action === "all-sales") openAllSales();
  if (action === "restock") restockProduct(selectedId);
  if (action === "open-scanner") startScanner();
  if (action === "scan-product-barcode") startScanner('#product-form input[name="barcode"]');
  if (action === "cancel-sale") askConfirmation("Annuler cette vente ?", "Le stock des produits sera restitué. La vente restera visible comme annulée dans l’historique.", "Confirmer l’annulation", "confirm-cancel-sale", selectedId);
  if (action === "confirm-cancel-sale") cancelSale(selectedId);
  if (action === "share-receipt") shareReceipt(selectedId);
  if (action === "export-backup") exportBackup();
  if (action === "export-products-csv") exportProductsCsv();
  if (action === "export-sales-csv") exportSalesCsv();
  if (action === "export-movements-csv") exportMovementsCsv();
  if (action === "import-backup") document.querySelector("#backup-file")?.click();
  if (action === "confirm-import") {
    try {
      const data = JSON.parse(modal.dataset.pendingImport || "");
      if (!validBackup({ version: 1, data })) throw new Error("Sauvegarde invalide.");
      commit(data);
      modal.dataset.pendingImport = "";
      closeModal();
      cart = {};
      render();
      notify("Sauvegarde restaurée.");
    } catch (error) {
      notify(`Import impossible : ${error.message}`, "error");
    }
  }
  if (action === "forgot-pin") askConfirmation("Réinitialiser ShopManager ?", "Cette action efface les données locales de l’application. Exportez d’abord une sauvegarde JSON si vous souhaitez pouvoir restaurer vos données.", "Effacer et recommencer", "confirm-reset");
  if (action === "confirm-reset") {
    localStorage.removeItem(STORAGE_KEY);
    state = emptyState();
    storageProblem = "";
    closeModal();
    lockScreen.hidden = true;
    renderSetup();
  }
  if (action === "print-report") printReport();
  if (action === "install-app") installApp();
}

function handleInput(event) {
  if (event.target.id === "product-search" || event.target.id === "category-filter") {
    const value = event.target.value;
    const focused = event.target.id;
    render();
    const replacement = document.querySelector(`#${focused}`);
    if (replacement) {
      replacement.value = value;
      replacement.focus();
      if (replacement.setSelectionRange && focused === "product-search") replacement.setSelectionRange(value.length, value.length);
    }
  }
  if (event.target.id === "all-sales-date") {
    const list = document.querySelector("#all-sales-list");
    if (list) list.innerHTML = allSalesTable(event.target.value);
  }
  if (event.target.id === "sale-search") {
    const value = event.target.value;
    render();
    const replacement = document.querySelector("#sale-search");
    replacement.value = value;
    replacement.focus();
    replacement.setSelectionRange(value.length, value.length);
  }
  if (event.target.id === "sale-discount") {
    const subtotal = Object.entries(cart).reduce((sum, [productId, quantity]) => {
      const product = state.products.find((item) => item.id === productId);
      return sum + (product ? product.price * quantity : 0);
    }, 0);
    const discount = Math.min(subtotal, Math.max(0, Number(event.target.value) || 0));
    const summary = content.querySelectorAll(".cart-summary .summary-row strong");
    if (summary[1]) summary[1].textContent = `− ${formatMoney(discount)}`;
    if (summary[2]) summary[2].textContent = formatMoney(subtotal - discount);
  }
}

function handleChange(event) {
  if (event.target.id === "backup-file") {
    importBackup(event.target.files?.[0]);
    event.target.value = "";
  }
  if (event.target.name === "photoFile" && event.target.files?.[0]) {
    const file = event.target.files[0];
    if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) return notify("Choisissez une image de moins de 15 Mo.", "error");
    resizeImage(file).then((photo) => {
      const hidden = document.querySelector('#product-form input[name="photo"]');
      if (hidden) hidden.value = photo;
      notify("Photo prête à être enregistrée.");
    }).catch(() => notify("La photo n’a pas pu être lue.", "error"));
  }
}

function handleRowOpen(event) {
  const row = event.target.closest("[data-sale-id]");
  if (row && !event.target.closest("button")) openSaleDetail(row.dataset.saleId);
}

function installApp() {
  if (!installPrompt) {
    notify("Utilisez le menu du navigateur puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».");
    return;
  }
  installPrompt.prompt();
  installPrompt.userChoice.finally(() => { installPrompt = null; document.querySelector("#install-button").hidden = true; });
}

document.addEventListener("submit", handleSubmit);
document.addEventListener("click", handleClick);
document.addEventListener("input", handleInput);
document.addEventListener("change", handleChange);
document.addEventListener("click", handleRowOpen);
document.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches("[data-sale-id]")) openSaleDetail(event.target.dataset.saleId);
});
document.querySelector("#install-button").addEventListener("click", installApp);
document.addEventListener("keydown", (event) => {
  if (!lockScreen.hidden && event.key === "Escape") event.preventDefault();
});
["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
  document.addEventListener(eventName, () => {
    if (lockScreen.hidden) { lastActivity = Date.now(); armInactivityTimer(); }
  }, { passive: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && lockScreen.hidden && state.settings.pinEnabled && state.settings.pinHash &&
    Date.now() - lastActivity >= LOCK_DELAY) lockApp();
});
function updateConnection() {
  const text = document.querySelector("#connection-text");
  if (text) text.textContent = navigator.onLine ? "En ligne" : "Hors ligne";
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
updateConnection();
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  document.querySelector("#install-button").hidden = false;
});

document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
updateIdentity();
if (storageProblem) renderSetup();
else if (!state.settings.pinHash) renderSetup();
else if (state.settings.pinEnabled) renderLock();
else unlock();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./service-worker.js").catch((error) => {
    console.error("Enregistrement hors ligne impossible :", error);
    notify("La mise en cache hors ligne n’a pas pu être activée.");
  });
}
