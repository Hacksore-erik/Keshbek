export const $ = selector => document.querySelector(selector);
export function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  const text = String(message || "");
  window.dispatchEvent(new CustomEvent("cashbackus:toast", {detail:{message:text}}));
  const isError = /не удалось|ошиб|недоступ|не выполн|не удалось|проверьте/i.test(text);
  const isSuccess = /успеш|сохранен|синхронизир|подключён|подтверждён|загружен/i.test(text);
  toast.textContent = text;
  toast.classList.toggle("toast--error", isError);
  toast.classList.toggle("toast--success", isSuccess && !isError);
  toast.classList.toggle("toast--info", !isError && !isSuccess);
  toast.classList.remove("visible");
  // Restart the entrance animation for consecutive messages.
  void toast.offsetWidth;
  toast.classList.add("visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("visible"), 4800);
}
export function renderOffers(offers, filter = "Все", category = "Все") {
  const list = $("#offerList");
  const bankVisible = filter === "Все" ? offers : offers.filter(item => item.bank === filter);
  const visible = category === "Все" ? bankVisible : bankVisible.filter(item => item.category === category);
  if (!visible.length) { list.innerHTML = '<div class="empty-state">Пока нет предложений. Добавьте скриншот или создайте категорию вручную.</div>'; return; }
  list.innerHTML = visible.map(item => {
    const bankClass = bankStyle(item.bank);
    const initials = bankInitials(item.bank);
    const detail = item.condition || item.period || "Срок не указан";
    return `<article class="offer-card"><div class="bank-mark ${bankClass}" aria-hidden="true"><span>${initials}</span></div><div class="offer-main"><strong>${escapeHtml(item.category)}</strong><span>${escapeHtml(item.bank)} · ${escapeHtml(detail)}</span></div><div class="offer-rate">${Number(item.rate)}%</div></article>`;
  }).join("");
}
export function renderCategories(offers, active, onSelect) {
  const root = $("#selectedCategories");
  const grouped = [...new Set(offers.map(item => item.category).filter(Boolean))]
    .map(category => {
      const matches = offers.filter(item => item.category === category);
      const best = Math.max(...matches.map(item => Number(item.rate) || 0));
      return { category, matches, best };
    })
    .sort((a, b) => b.best - a.best || a.category.localeCompare(b.category, "ru"));
  if (!grouped.length) {
    root.innerHTML = '<div class="empty-state category-empty">Здесь появятся категории, которые вы добавите из банковских предложений.</div>';
    return;
  }
  root.innerHTML = grouped.map(({category, matches, best}) => {
    const selected = category === active;
    const icon = categoryIcon(category);
    return `<button class="selected-category ${selected ? "active" : ""}" data-category="${escapeHtml(category)}" aria-pressed="${selected}">
      <span class="category-icon" aria-hidden="true">${icon}</span>
      <span class="category-name">${escapeHtml(category)}</span>
      <strong class="category-best">до ${best}%</strong>
      <span class="category-meta">${matches.length} ${matches.length === 1 ? "предложение" : "предложения"}</span>
    </button>`;
  }).join("");
  root.querySelectorAll("button").forEach(button => button.addEventListener("click", () => onSelect(button.dataset.category)));
}
function categoryIcon(category) {
  const value = String(category).toLowerCase();
  if (/продукт|пятероч|пятёроч|магазин|супермаркет/.test(value)) return "🛒";
  if (/кафе|ресторан|фастфуд|еда/.test(value)) return "🍔";
  if (/такси/.test(value)) return "🚕";
  if (/транспорт|путешеств|авиа/.test(value)) return "✈️";
  if (/цвет/.test(value)) return "💐";
  if (/книг/.test(value)) return "📚";
  if (/аптек|здоров/.test(value)) return "💊";
  if (/одежд|обув/.test(value)) return "👟";
  if (/ювелир|украшен/.test(value)) return "💎";
  if (/дом|ремонт/.test(value)) return "🏠";
  if (/связь|интернет/.test(value)) return "📱";
  return "✦";
}
export function renderFilters(banks, active, onSelect) {
  const root = $("#bankFilters");
  root.innerHTML = banks.map(bank => `<button class="filter-chip ${bank === active ? "active" : ""}" data-bank="${escapeHtml(bank)}">${escapeHtml(bank)}</button>`).join("");
  root.querySelectorAll("button").forEach(button => button.addEventListener("click", () => onSelect(button.dataset.bank)));
}
export function renderHistory(history) {
  $("#historyList").innerHTML = history.length ? history.slice(0,6).map(item => {
    const archived = Array.isArray(item.offers) && item.offers.length
      ? `<small class="history-archive">${item.offers.map(offer => `${escapeHtml(offer.category)} · ${Number(offer.rate)}%`).join(" · ")}</small>`
      : "";
    return `<div class="history-item"><strong>${escapeHtml(item.label)}</strong><span>${new Date(item.date).toLocaleDateString("ru-RU")}</span>${archived}</div>`;
  }).join("") : '<div class="empty-state">Изменения появятся здесь после добавления предложений.</div>';
}
export function renderReviewRows(offers) {
  const root = $("#recognizedRows");
  root.innerHTML = "";
  (offers.length ? offers : [{category:"",rate:"",condition:""}]).forEach(item => addReviewRow(root, item));
  updateReviewCount();
}
export function addReviewRow(root, item = {category:"",rate:"",condition:""}) {
  const row = document.createElement("article");
  row.className = "recognized-row";
  const icon = categoryIcon(item.category || "");
  row.innerHTML = `
    <span class="recognized-icon" aria-hidden="true">${icon}</span>
    <input class="recognized-category" aria-label="Категория" placeholder="Например, рестораны">
    <input class="recognized-rate" aria-label="Процент кэшбэка" type="number" min="0" max="100" step="0.1" placeholder="%" inputmode="decimal">
    <button class="recognized-delete" type="button" aria-label="Удалить категорию">×</button>
    <input class="recognized-condition" aria-label="Условие или ограничение" placeholder="Условие: от 1 000 ₽ (необязательно)">
  `;
  row.querySelector(".recognized-category").value = item.category || "";
  row.querySelector(".recognized-rate").value = item.rate ?? "";
  row.querySelector(".recognized-condition").value = item.condition || "";
  row.querySelector(".recognized-category").addEventListener("input", event => {
    row.querySelector(".recognized-icon").textContent = categoryIcon(event.target.value);
    updateReviewCount();
  });
  row.querySelector(".recognized-rate").addEventListener("input", updateReviewCount);
  row.querySelector(".recognized-delete").addEventListener("click", () => {
    row.remove();
    updateReviewCount();
  });
  root.append(row);
  updateReviewCount();
}
function updateReviewCount() {
  const rows = [...$("#recognizedRows").querySelectorAll(".recognized-row")];
  const valid = rows.filter(row => row.querySelector(".recognized-category").value.trim() &&
    Number(row.querySelector(".recognized-rate").value) > 0);
  const counter = $("#recognizedCount");
  if (counter) counter.textContent = `Заполнено: ${valid.length} из ${rows.length}`;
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
