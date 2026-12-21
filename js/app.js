import { BANKS } from "./config.js?v=beta-1.7";
import { loadState, saveState } from "./storage.js?v=beta-1.7";
import { recognizeImage } from "./ocr.js?v=beta-1.7";
import { parseOffers } from "./parser.js?v=beta-1.36";
import { $, showToast, renderOffers, renderCategories, renderFilters, renderHistory, renderReviewRows, addReviewRow } from "./ui.js?v=beta-1.43";

const state = loadState();

// Prevent Safari from restoring a mid-page scroll position on app launch.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
window.addEventListener("load", () => window.scrollTo({ top: 0, left: 0, behavior: "instant" }), { once: true });
let activeFilter = "Все";
let activeCategory = "Все";
let pendingOffers = [];
let isRecognizing = false;

function refresh() {
  renderCategories(state.offers, activeCategory, category => { activeCategory = activeCategory === category ? "Все" : category; refresh(); });
  renderOffers(state.offers, activeFilter, activeCategory);
  renderFilters(BANKS, activeFilter, bank => { activeFilter = bank; refresh(); });
  renderHistory(state.history);
}

function openAddMethod() { $("#addMethodDialog").hidden = false; document.body.classList.add("entry-open"); window.scrollTo(0, 0); }
$("#navAddButton").addEventListener("click", openAddMethod);
$("#closeAddMethod").addEventListener("click", () => { $("#addMethodDialog").hidden = true; document.body.classList.remove("entry-open"); });
$("#addByScreenshot").addEventListener("click", () => {
  if (!isRecognizing) $("#screenshotInput").click();
});
document.querySelectorAll(".bank-picker").forEach(picker => {
  picker.addEventListener("click", event => {
    const button = event.target.closest(".bank-choice");
    if (!button) return;
    const select = document.getElementById(picker.dataset.target);
    select.value = button.dataset.bank;
    syncBankPicker(picker.dataset.target);
    picker.querySelectorAll(".bank-choice").forEach(item => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
  });
});

function syncBankPicker(selectId) {
  const select = document.getElementById(selectId);
  const picker = document.querySelector(`.bank-picker[data-target="${selectId}"]`);
  if (!select || !picker) return;
  picker.querySelectorAll(".bank-choice").forEach(button => {
    const active = button.dataset.bank === select.value;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const customId = selectId === "bankSelect" ? "otherBankName" : "quickOtherBankName";
  const wrap = document.getElementById(customId + "Wrap");
  if (wrap) wrap.hidden = select.value !== "Другой";
}

function getBankName(selectId, customId) {
  const selected = document.getElementById(selectId).value;
  if (selected !== "Другой") return selected;
  return document.getElementById(customId).value.trim();
}

$("#addManually").addEventListener("click", () => {
  $("#addMethodDialog").hidden = true;
  pendingOffers = [];
  $("#reviewDialog").classList.add("manual-entry");
  $("#reviewEyebrow").textContent = "РУЧНОЕ ДОБАВЛЕНИЕ";
  $("#reviewTitle").textContent = "Ручной ввод";
  $("#saveOffersButton").textContent = "Сохранить";
  $("#bankSelect").value = "Другой"; $("#otherBankName").value = ""; syncBankPicker("bankSelect");
  $("#recognitionStatus").textContent = "Выберите банк, укажите категорию и процент. Условие можно пропустить.";
  renderReviewRows([]);
  $("#reviewDialog").hidden = false; document.body.classList.add("entry-open"); window.scrollTo(0, 0);
});
$("#openUploadButton").addEventListener("click", openAddMethod);

$("#screenshotInput").addEventListener("change", async event => {
  const files = [...(event.target.files || [])];
  if (!files.length || isRecognizing) return;

  $("#addMethodDialog").hidden = true;
  isRecognizing = true;
  pendingOffers = [];
  $("#openUploadButton").disabled = true;
  $("#openUploadButton").textContent = "Распознаём…";
  $("#reviewDialog").classList.remove("manual-entry");
  $("#reviewEyebrow").textContent = "ПРОВЕРКА РАСПОЗНАВАНИЯ";
  $("#reviewTitle").textContent = "Проверьте данные";
  $("#saveOffersButton").textContent = "Сохранить предложения";
  $("#reviewDialog").hidden = false; document.body.classList.add("entry-open"); window.scrollTo(0, 0);
  $("#recognitionStatus").textContent = `Подготовка: ${files.length} изображений…`;

  const detectedBanks = new Set();
  let failedFiles = 0;
  try {
    for (let index = 0; index < files.length; index++) {
      $("#recognitionStatus").textContent = `Распознаём изображение ${index + 1} из ${files.length}…`;
      try {
        const result = await recognizeImage(files[index], progress => {
          $("#recognitionStatus").textContent = `Изображение ${index + 1} из ${files.length}: ${progress}%`;
        });
        const parsed = parseOffers(result);
        if (parsed.bank !== "Другой") detectedBanks.add(parsed.bank);
        pendingOffers.push(...parsed.offers);
      } catch (error) {
        failedFiles++;
        console.warn("Ошибка обработки изображения", files[index].name, error);
        $("#recognitionStatus").textContent = `Не удалось обработать ${files[index].name}: ${error?.message || "ошибка OCR"}`;
      }
    }

    pendingOffers = pendingOffers.filter((item, index, array) =>
      array.findIndex(other => other.category.toLowerCase() === item.category.toLowerCase() && other.rate === item.rate) === index
    );
    $("#bankSelect").value = detectedBanks.size === 1 ? [...detectedBanks][0] : "Другой";
    const message = pendingOffers.length
      ? `Найдено категорий: ${pendingOffers.length}. Проверьте результат.`
      : "Категории не распознаны уверенно. Добавьте их вручную.";
    $("#recognitionStatus").textContent = failedFiles
      ? `${message} Не обработано файлов: ${failedFiles}.`
      : message;
    renderReviewRows(pendingOffers);
  } finally {
    isRecognizing = false;
    $("#openUploadButton").disabled = false;
    $("#openUploadButton").textContent = "Добавить скриншоты";
    event.target.value = "";
  }
});

$("#addRowButton").addEventListener("click", () => addReviewRow($("#recognizedRows")));

$("#addQuickEntry").addEventListener("click", () => {
  $("#addMethodDialog").hidden = true;
  $("#quickBankSelect").value = "Другой"; $("#quickOtherBankName").value = ""; syncBankPicker("quickBankSelect");
  $("#quickEntryText").value = "";
  $("#quickEntryPage").hidden = false;
  document.body.classList.add("entry-open");
  window.scrollTo(0, 0);
});

$("#closeQuickEntry").addEventListener("click", () => {
  $("#quickEntryPage").hidden = true;
  $("#addMethodDialog").hidden = false;
  document.body.classList.add("entry-open");
  window.scrollTo(0, 0);
});

$("#quickEntryClear").addEventListener("click", () => {
  $("#quickEntryText").value = "";
  $("#quickEntryText").focus();
});

$("#quickEntryApply").addEventListener("click", () => {
  const lines = $("#quickEntryText").value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const parsed = [];
  const invalid = [];

  for (const line of lines) {
    const match = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
    if (!match) { invalid.push(line); continue; }
    const rate = Number(match[1].replace(",", "."));
    const left = line.slice(0, match.index).replace(/[|;—–,:\s-]+$/g, "").trim();
    const right = line.slice(match.index + match[0].length).replace(/^[|;—–,:\s-]+/g, "").trim();
    const category = left;
    const condition = right;
    if (!category || category.length > 55 || !(rate > 0 && rate <= 100)) { invalid.push(line); continue; }
    parsed.push({category, rate, condition});
  }

  if (!parsed.length) {
    showToast("Не получилось разобрать список. Пример: Кафе — 5%.");
    return;
  }

  pendingOffers = parsed;
  $("#bankSelect").value = $("#quickBankSelect").value;
  $("#otherBankName").value = $("#quickOtherBankName").value;
  syncBankPicker("bankSelect");
  $("#reviewEyebrow").textContent = "БЫСТРЫЙ ВВОД · ПРОВЕРКА";
  $("#reviewTitle").textContent = "Проверьте категории";
  $("#recognitionStatus").textContent = invalid.length
    ? `Добавлено: ${parsed.length}. Не разобрано строк: ${invalid.length}. Исправьте их перед сохранением.`
    : `Распознано категорий: ${parsed.length}. Проверьте и сохраните.`;
  renderReviewRows(parsed);
  $("#quickEntryPage").hidden = true;
  $("#reviewDialog").hidden = false;
  window.scrollTo(0, 0);
});

$("#closeEntryPage").addEventListener("click", () => {
  $("#reviewDialog").hidden = true;
  $("#addMethodDialog").hidden = false;
  document.body.classList.add("entry-open");
  window.scrollTo(0, 0);
});

$("#saveOffersButton").addEventListener("click", () => {
  const bank = getBankName("bankSelect", "otherBankName");
  if (!bank) { showToast("Укажите название банка."); $("#otherBankName").focus(); return; }
  const rows = [...$("#recognizedRows").querySelectorAll(".recognized-row")];
  const clean = rows.map(row => ({
    category: row.querySelector(".recognized-category").value.trim(),
    rate: Number(row.querySelector(".recognized-rate").value),
    condition: row.querySelector(".recognized-condition").value.trim(),
    bank,
    period: "",
    limit: ""
  })).filter(item =>
    item.category && Number.isFinite(item.rate) && item.rate > 0 && item.rate <= 100
  );

  if (!clean.length) {
    showToast("Добавьте хотя бы одну корректную категорию.");
    return;
  }

  const nextState = {
    offers: state.offers.map(item => ({ ...item })),
    history: state.history.slice()
  };
  const now = new Date().toISOString();
  clean.forEach(item => {
    const existing = nextState.offers.findIndex(old =>
      old.bank === bank && old.category.toLowerCase() === item.category.toLowerCase()
    );
    const offer = { ...item, updatedAt: now };
    if (existing >= 0) nextState.offers[existing] = offer;
    else nextState.offers.push(offer);
  });
  nextState.history.unshift({ label: `Обновлены предложения: ${bank} · ${clean.length}`, date: now });
  nextState.history = nextState.history.slice(0, 30);

  if (!saveState(nextState)) {
    showToast("Не удалось сохранить данные. Освободите место в браузере и повторите.");
    return;
  }

  state.offers = nextState.offers;
  state.history = nextState.history;
  $("#reviewDialog").hidden = true; document.body.classList.remove("entry-open");
  activeFilter = "Все";
  activeCategory = "Все";
  refresh();
  showToast("Предложения сохранены.");
});

$("#clearHistoryButton").addEventListener("click", () => {
  const nextState = { offers: state.offers, history: [] };
  if (!saveState(nextState)) {
    showToast("Не удалось очистить историю.");
    return;
  }
  state.history = [];
  renderHistory(state.history);
  showToast("История очищена.");
});

$("#showAllButton").addEventListener("click", () => { activeFilter = "Все"; activeCategory = "Все"; refresh(); });
$("#resetCategoryButton").addEventListener("click", () => { activeCategory = "Все"; refresh(); });
function setPage(page) {
  $("#addMethodDialog").hidden = true;
  document.body.classList.remove("entry-open");
  const home = page === "home" || page === "offers" || page === "cashback";
  $("main").hidden = !home;
  $("#historyPage").hidden = page !== "history";
  $("#profilePage").hidden = page !== "profile";
  document.querySelectorAll(".nav-item[data-page]").forEach(item => item.classList.toggle("active", item.dataset.page === page));
  if (page === "offers") $("#selectedCategories").scrollIntoView({ behavior: "smooth", block: "start" });
  if (page === "cashback") $("#offerList").scrollIntoView({ behavior: "smooth", block: "start" });
}
document.querySelectorAll(".nav-item[data-page]").forEach(item => item.addEventListener("click", () => setPage(item.dataset.page)));
$("#profileButton").addEventListener("click", () => setPage("profile"));
document.querySelectorAll("[data-profile-action]").forEach(item => item.addEventListener("click", () => {
  const labels = {banks:"Мои банки",categories:"Избранные категории",notifications:"Уведомления",settings:"Настройки",help:"Помощь и поддержка",privacy:"Политика конфиденциальности"};
  showToast(labels[item.dataset.profileAction] + " — раздел в разработке.");
}));
$("#editProfileButton").addEventListener("click", () => showToast("Редактирование профиля появится позже."));
refresh();

// Hide splash only after local data has been read and the first UI render has painted.
requestAnimationFrame(() => requestAnimationFrame(() => {
  document.body.classList.add("app-ready");
}));

// Re-render saved cashback after the page becomes visible again.
window.addEventListener("pageshow", () => refresh());
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

(() => {
  const carousel = $("#promoCarousel");
  if (!carousel) return;
  const slides = [...carousel.querySelectorAll(".promo-slide")];
  const dots = [...carousel.querySelectorAll(".promo-dot")];
  if (slides.length < 2) return;
  let current = 0;
  let timer;
  let startX = 0;
  const show = index => {
    current = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.classList.toggle("active", i === current);
      slide.setAttribute("aria-hidden", String(i !== current));
    });
    dots.forEach((dot, i) => {
      dot.classList.toggle("active", i === current);
      dot.setAttribute("aria-pressed", String(i === current));
    });
  };
  const restart = () => {
    window.clearInterval(timer);
    timer = window.setInterval(() => show(current + 1), 5000);
  };
  dots.forEach((dot, i) => dot.addEventListener("click", () => { show(i); restart(); }));
  carousel.addEventListener("touchstart", event => { startX = event.changedTouches[0].clientX; }, {passive:true});
  carousel.addEventListener("touchend", event => {
    const delta = event.changedTouches[0].clientX - startX;
    if (Math.abs(delta) > 40) { show(current + (delta < 0 ? 1 : -1)); restart(); }
  }, {passive:true});
  carousel.addEventListener("mouseenter", () => window.clearInterval(timer));
  carousel.addEventListener("mouseleave", restart);
  document.addEventListener("visibilitychange", () => document.hidden ? window.clearInterval(timer) : restart());
  show(0);
  restart();
})();
