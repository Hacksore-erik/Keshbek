import { BANKS } from "./config.js";
import { loadState, saveState } from "./storage.js";
import { recognizeImage } from "./ocr.js";
import { parseOffers } from "./parser.js";
import { $, showToast, renderOffers, renderFilters, renderHistory, renderReviewRows, addReviewRow } from "./ui.js";

const state = loadState();
let activeFilter = "Все";
let pendingOffers = [];
let isRecognizing = false;

function refresh() {
  renderOffers(state.offers, activeFilter);
  renderFilters(BANKS, activeFilter, bank => { activeFilter = bank; refresh(); });
  renderHistory(state.history);
}

function recordHistory(label) {
  state.history.unshift({ label, date: new Date().toISOString() });
  state.history = state.history.slice(0, 30);
}

$("#openUploadButton").addEventListener("click", () => {
  if (!isRecognizing) $("#screenshotInput").click();
});

$("#screenshotInput").addEventListener("change", async event => {
  const files = [...(event.target.files || [])];
  if (!files.length || isRecognizing) return;

  isRecognizing = true;
  pendingOffers = [];
  $("#openUploadButton").disabled = true;
  $("#openUploadButton").textContent = "Распознаём…";
  $("#reviewDialog").showModal();
  $("#recognitionStatus").textContent = `Подготовка: ${files.length} изображений…`;

  let detectedBank = "Другой";
  let failedFiles = 0;
  try {
    for (let index = 0; index < files.length; index++) {
      $("#recognitionStatus").textContent = `Распознаём изображение ${index + 1} из ${files.length}…`;
      try {
        const text = await recognizeImage(files[index], progress => {
          $("#recognitionStatus").textContent = `Изображение ${index + 1} из ${files.length}: ${progress}%`;
        });
        const parsed = parseOffers(text);
        if (parsed.bank !== "Другой" && detectedBank !== "Другой" && detectedBank !== parsed.bank) {
          detectedBank = "Другой";
        } else if (parsed.bank !== "Другой") {
          detectedBank = parsed.bank;
        }
        pendingOffers.push(...parsed.offers);
      } catch (error) {
        failedFiles++;
        console.warn("Ошибка обработки изображения", files[index].name, error);
      }
    }

    pendingOffers = pendingOffers.filter((item, index, array) =>
      array.findIndex(other => other.category === item.category && other.rate === item.rate) === index
    );
    $("#bankSelect").value = detectedBank;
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

$("#saveOffersButton").addEventListener("click", () => {
  const bank = $("#bankSelect").value;
  const rows = [...$("#recognizedRows").querySelectorAll(".recognized-row")];
  const clean = rows.map(row => ({
    category: row.children[0].value.trim(),
    rate: Number(row.children[1].value),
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
  $("#reviewDialog").close();
  activeFilter = "Все";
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

$("#showAllButton").addEventListener("click", () => { activeFilter = "Все"; refresh(); });
$("#profileButton").addEventListener("click", () => showToast("Профиль появится в следующей версии."));
refresh();
