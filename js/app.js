import { BANKS } from "./config.js";
import { loadState, saveState } from "./storage.js";
import { recognizeImage } from "./ocr.js";
import { parseOffers } from "./parser.js";
import { $, showToast, renderOffers, renderFilters, renderHistory, renderReviewRows, addReviewRow } from "./ui.js";

const state = loadState();
let activeFilter = "Все";
let pendingOffers = [];
function refresh() {
  renderOffers(state.offers, activeFilter);
  renderFilters(BANKS, activeFilter, bank => { activeFilter = bank; refresh(); });
  renderHistory(state.history);
}
function recordHistory(label) {
  state.history.unshift({ label, date: new Date().toISOString() });
  state.history = state.history.slice(0, 30);
}
$("#openUploadButton").addEventListener("click", () => $("#screenshotInput").click());
$("#screenshotInput").addEventListener("change", async event => {
  const files = [...event.target.files || []];
  if (!files.length) return;
  pendingOffers = [];
  $("#reviewDialog").showModal();
  $("#recognitionStatus").textContent = `Обрабатываем ${files.length} изображений…`;
  let detectedBank = "Другой";
  try {
    for (let index = 0; index < files.length; index++) {
      $("#recognitionStatus").textContent = `Распознаём изображение ${index + 1} из ${files.length}…`;
      const text = await recognizeImage(files[index], progress => {
        $("#recognitionStatus").textContent = `Распознаём изображение ${index + 1}: ${progress}%`;
      });
      const parsed = parseOffers(text);
      if (parsed.bank !== "Другой") detectedBank = parsed.bank;
      pendingOffers.push(...parsed.offers);
    }
    pendingOffers = pendingOffers.filter((item,index,array) => array.findIndex(other => other.category === item.category && other.rate === item.rate) === index);
    $("#bankSelect").value = detectedBank;
    $("#recognitionStatus").textContent = pendingOffers.length ? `Найдено категорий: ${pendingOffers.length}. Проверьте результат.` : "Не удалось уверенно найти категории. Добавьте их вручную.";
    renderReviewRows(pendingOffers);
  } catch (error) {
    $("#recognitionStatus").textContent = error.message || "Ошибка распознавания.";
    renderReviewRows([]);
  } finally { event.target.value = ""; }
});
$("#addRowButton").addEventListener("click", () => addReviewRow($("#recognizedRows")));
$("#saveOffersButton").addEventListener("click", () => {
  const bank = $("#bankSelect").value;
  const rows = [...$("#recognizedRows").querySelectorAll(".recognized-row")];
  const clean = rows.map(row => ({ category: row.children[0].value.trim(), rate: Number(row.children[1].value), bank, period: "", limit: "" }))
    .filter(item => item.category && Number.isFinite(item.rate) && item.rate > 0 && item.rate <= 100);
  if (!clean.length) { showToast("Добавьте хотя бы одну корректную категорию."); return; }
  const now = new Date().toISOString();
  clean.forEach(item => {
    const existing = state.offers.findIndex(old => old.bank === bank && old.category.toLowerCase() === item.category.toLowerCase());
    const offer = { ...item, updatedAt: now };
    if (existing >= 0) state.offers[existing] = offer; else state.offers.push(offer);
  });
  recordHistory(`Обновлены предложения: ${bank} · ${clean.length}`);
  if (!saveState(state)) { showToast("Не удалось сохранить данные в браузере."); return; }
  $("#reviewDialog").close(); activeFilter = "Все"; refresh(); showToast("Предложения сохранены.");
});
$("#clearHistoryButton").addEventListener("click", () => {
  state.history = []; saveState(state); renderHistory(state.history); showToast("История очищена.");
});
$("#showAllButton").addEventListener("click", () => { activeFilter = "Все"; refresh(); });
$("#profileButton").addEventListener("click", () => showToast("Профиль появится в следующей версии."));
refresh();
