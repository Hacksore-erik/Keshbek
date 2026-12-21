export const $ = selector => document.querySelector(selector);
export function showToast(message) {
  const toast = $("#toast"); toast.textContent = message; toast.classList.add("visible");
  window.clearTimeout(showToast.timer); showToast.timer = window.setTimeout(() => toast.classList.remove("visible"), 2600);
}
export function renderOffers(offers, filter = "Все") {
  const list = $("#offerList");
  const visible = filter === "Все" ? offers : offers.filter(item => item.bank === filter);
  $("#activeCount").textContent = offers.length;
  $("#bankCount").textContent = new Set(offers.map(item => item.bank)).size;
  if (!visible.length) { list.innerHTML = '<div class="empty-state">Пока нет предложений. Добавьте скриншот или создайте категорию вручную.</div>'; return; }
  list.innerHTML = visible.map(item => {
    const bankClass = bankStyle(item.bank);
    const initials = bankInitials(item.bank);
    return `<article class="offer-card"><div class="bank-mark ${bankClass}" aria-hidden="true"><span>${initials}</span></div><div class="offer-main"><strong>${escapeHtml(item.category)}</strong><span>${escapeHtml(item.bank)} · ${escapeHtml(item.period || "Срок не указан")}</span></div><div class="offer-rate">${Number(item.rate)}%</div></article>`;
  }).join("");
}
export function renderFilters(banks, active, onSelect) {
  const root = $("#bankFilters");
  root.innerHTML = banks.map(bank => `<button class="filter-chip ${bank === active ? "active" : ""}" data-bank="${escapeHtml(bank)}">${escapeHtml(bank)}</button>`).join("");
  root.querySelectorAll("button").forEach(button => button.addEventListener("click", () => onSelect(button.dataset.bank)));
}
export function renderHistory(history) {
  $("#historyList").innerHTML = history.length ? history.slice(0,6).map(item => `<div class="history-item"><strong>${escapeHtml(item.label)}</strong><span>${new Date(item.date).toLocaleDateString("ru-RU")}</span></div>`).join("") : '<div class="empty-state">Изменения появятся здесь после добавления предложений.</div>';
}
export function renderReviewRows(offers) {
  const root = $("#recognizedRows");
  root.innerHTML = "";
  (offers.length ? offers : [{category:"",rate:"",period:"",limit:""}]).forEach(item => addReviewRow(root, item));
}
export function addReviewRow(root, item = {category:"",rate:""}) {
  const row = document.createElement("div"); row.className = "recognized-row";
  row.innerHTML = '<input aria-label="Категория" placeholder="Категория"><input aria-label="Процент" type="number" min="0" max="100" step="0.1" placeholder="%"><button type="button" aria-label="Удалить">×</button>';
  row.children[0].value = item.category || ""; row.children[1].value = item.rate ?? "";
  row.children[2].addEventListener("click", () => row.remove()); root.append(row);
}
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char])); }

function bankStyle(bank) {
  const value = String(bank || "").toLowerCase();
  if (value.includes("альфа")) return "bank-mark--alfa";
  if (value.includes("т-") || value.includes("тинькофф") || value.includes("тбанк")) return "bank-mark--t";
  if (value.includes("сбер")) return "bank-mark--sber";
  if (value.includes("втб")) return "bank-mark--vtb";
  return "bank-mark--other";
}
function bankInitials(bank) {
  const value = String(bank || "").toLowerCase();
  if (value.includes("альфа")) return "А";
  if (value.includes("т-") || value.includes("тинькофф") || value.includes("тбанк")) return "Т";
  if (value.includes("сбер")) return "С";
  if (value.includes("втб")) return "В";
  return value.slice(0, 1).toUpperCase() || "?";
}
