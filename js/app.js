import { BANKS } from "./config.js?v=beta-2.02";
import { loadState, saveState } from "./storage.js?v=beta-2.02";
import { recognizeImage } from "./ocr.js?v=beta-2.02";
import { parseOffers } from "./parser.js?v=beta-2.02";
import { $, showToast, renderOffers, renderCategories, renderFilters, renderHistory, renderReviewRows, addReviewRow } from "./ui.js?v=beta-2.02";

const state = loadState();

let cloudSyncReady = false;
let authVerified = false;
let authConnectionIssue = false;
let authCheckInProgress = false;
let cloudSyncTimer = null;
let cloudSyncBusy = false;
let cloudSyncPending = false;
const API_BASE = "https://bbagobeclastjo861ctv.containers.yandexcloud.net";
const AUTH_SESSION_KEY = "cashbackus:session:v1";


const DIAG_KEY = "cashbackus:diagnostics:v1";
function recordDiagnostic(type, message, details = {}) {
  try {
    const entries = JSON.parse(localStorage.getItem(DIAG_KEY) || "[]");
    const number = (entries.at(-1)?.number || 0) + 1;
    const entry = { id: `CB-${String(number).padStart(4,"0")}`, number, time:new Date().toISOString(), type, message:String(message || type).slice(0,500), details };
    entries.push(entry); localStorage.setItem(DIAG_KEY, JSON.stringify(entries.slice(-150))); return entry.id;
  } catch { return "CB-LOG-UNAVAILABLE"; }
}
window.addEventListener("cashbackus:toast", event => {
  const message = event.detail?.message || "Уведомление";
  recordDiagnostic(/не удалось|ошиб|не выполн|недоступ/i.test(message) ? "notification_error" : "notification", message);
});
window.addEventListener("error", event => recordDiagnostic("javascript_error", event.message || "Неизвестная ошибка JavaScript", {file:event.filename ? event.filename.split("/").pop() : "", line:event.lineno || null, column:event.colno || null}));
window.addEventListener("unhandledrejection", event => recordDiagnostic("unhandled_promise", event.reason?.message || String(event.reason || "Promise rejected")));
function clearDiagnosticJournal() {
  const button = $("#clearDiagnosticJournal");
  if (!button) return;
  if (!window.confirm("Очистить весь журнал ошибок на этом устройстве?")) return;
  try {
    localStorage.removeItem(DIAG_KEY);
    button.textContent = "Журнал очищен";
    button.disabled = true;
    updateAdminStatus();
    const downloadButton = $("#downloadDiagnosticJournal");
    if (downloadButton) downloadButton.textContent = "Скачать пустой журнал";
  } catch {
    showToast("Не удалось очистить журнал.");
  }
}

function downloadDiagnosticJournal() {
  let entries=[]; try { entries=JSON.parse(localStorage.getItem(DIAG_KEY)||"[]"); } catch {}
  const report={product:"Кэшбекус",appVersion:"beta 2.02",createdAt:new Date().toISOString(),platform:navigator.userAgent,currentPage:location.pathname,authChoice:localStorage.getItem(AUTH_CHOICE_KEY)||"not_selected",authVerified,cloudSyncReady,entriesCount:entries.length,note:"Журнал не содержит OAuth-токены, пароли или содержимое банковских данных.",entries};
  const blob=new Blob([JSON.stringify(report,null,2)],{type:"application/json;charset=utf-8"}), url=URL.createObjectURL(blob), link=document.createElement("a");
  link.href=url; link.download=`keshbekus-error-log-${new Date().toISOString().replace(/[:.]/g,"-")}.json`; document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  showToast(entries.length ? `Журнал скачан. Записей: ${entries.length}.` : "Журнал скачан. Ошибок пока не записано.");
}

async function runConnectionDiagnostic() {
  const button = $("#runConnectionDiagnostic");
  const output = $("#connectionDiagnosticResult");
  if (!button || !output) return;
  button.disabled = true;
  output.textContent = "Проверяем соединение без Authorization и OPTIONS…";
  try {
    const result = await cloudRequest("/auth/session", { body: JSON.stringify({ operation: "verify" }) });
    if (result.authenticated) {
      recordDiagnostic("cors_simple_post_authenticated", "Сессия подтверждена запросом без preflight", { endpoint: "/auth/session", origin: location.origin });
      output.textContent = "Соединение и сессия работают. Запрос выполнен без OPTIONS preflight.";
    } else {
      recordDiagnostic("cors_simple_post_unauthorized", "Сервер доступен, но сессия не подтверждена", { endpoint: "/auth/session", origin: location.origin });
      output.textContent = "Сервер доступен, но сессия не подтверждена. Войдите через Яндекс заново.";
    }
  } catch (error) {
    recordDiagnostic("cors_simple_post_failed", error?.message || "fetch_failed", { endpoint: "/auth/session", apiHost: new URL(API_BASE).host, origin: location.origin, online: navigator.onLine });
    output.textContent = "Не прошёл POST без preflight. Проверьте доступность API и активную backend-ревизию.";
  } finally {
    button.disabled = false;
  }
}

async function cloudRequest(path, options = {}) {
  const token = localStorage.getItem(AUTH_SESSION_KEY);
  let payload = {};
  if (typeof options.body === "string") {
    try { payload = JSON.parse(options.body); } catch { payload = {}; }
  } else if (options.body && typeof options.body === "object") {
    payload = options.body;
  }
  payload = { ...payload, sessionToken: token || "" };
  const endpoint = path === "/auth/me" ? "/auth/session" : path;
  try {
    const response = await fetch(API_BASE + endpoint, {
      method: "POST",
      mode: "cors",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      recordDiagnostic("api_error", data.error || "cloud_request_failed", { endpoint, status: response.status });
      throw new Error(data.error || "cloud_request_failed");
    }
    return data;
  } catch (error) {
    if (!(error instanceof Error && error.message !== "Load failed")) {
      recordDiagnostic("network_error", error?.message || "fetch_failed", { endpoint, apiHost: new URL(API_BASE).host, origin: location.origin, online: navigator.onLine });
    } else if (/load failed|failed to fetch|networkerror/i.test(String(error.message))) {
      recordDiagnostic("network_error", error.message, { endpoint, apiHost: new URL(API_BASE).host, origin: location.origin, online: navigator.onLine });
    }
    throw error;
  }
}

async function syncStateNow() {
  if (!cloudSyncReady || cloudSyncBusy) { cloudSyncPending = true; return; }
  cloudSyncBusy = true;
  cloudSyncPending = false;
  try {
    const result = await cloudRequest("/api/state", { body: JSON.stringify(state) });
    if (!result.saved) throw new Error("state_not_confirmed_saved");
    console.info("[cloud] state_saved", {
      offers: state.offers.length,
      history: state.history.length
    });
  } catch (error) {
    console.warn("[cloud] state_save_failed", error.message);
    showToast("Не удалось сохранить данные в аккаунте. Проверьте подключение.");
  } finally {
    cloudSyncBusy = false;
    if (cloudSyncPending) syncStateNow();
  }
}

function queueCloudSync() {
  if (!cloudSyncReady) return;
  cloudSyncPending = true;
  window.clearTimeout(cloudSyncTimer);
  cloudSyncTimer = window.setTimeout(syncStateNow, 500);
}

async function initializeCloudAccount() {
  if (authCheckInProgress) return;
  authCheckInProgress = true;
  authConnectionIssue = false;
  try {
    const me = await cloudRequest("/auth/session", { body: JSON.stringify({ operation: "verify" }) });
    if (!me.authenticated) { recordDiagnostic("auth_rejected", "Сервер ответил authenticated=false", {endpoint:"/auth/me",status:200}); throw new Error("not_authenticated"); }
    recordDiagnostic("auth_verified", "Сессия подтверждена сервером", {endpoint:"/auth/me"});

    const accountUser = me.user || {};
    localStorage.setItem(AUTH_CHOICE_KEY, "yandex");
    localStorage.setItem("cashbackus:profile:v1", JSON.stringify({
      name: accountUser.name || "Пользователь Яндекса",
      email: accountUser.email || ""
    }));
    authConnectionIssue = false;
    setAuthStatus(true);
    updateAccountCard();

    // Do not enable cloud writes until the initial read/migration succeeds.
    // This prevents a local edit from overwriting data while the first read is pending.
    cloudSyncReady = false;

    try {
      const remote = await cloudRequest("/api/state/read", { body: JSON.stringify({ operation: "read" }) });
      if (remote.state && typeof remote.state === "object") {
        Object.assign(state, {
          offers: Array.isArray(remote.state.offers) ? remote.state.offers : [],
          history: Array.isArray(remote.state.history) ? remote.state.history : [],
          reminderSettings: remote.state.reminderSettings || state.reminderSettings,
          bankUpdatedPeriods: remote.state.bankUpdatedPeriods || {}
        });
        if (!saveState(state)) throw new Error("cloud_state_local_cache_failed");
        recordDiagnostic("cloud_state_loaded", "Данные загружены из облака", { offers: state.offers.length, history: state.history.length });
        showToast("Данные аккаунта загружены.");
      } else {
        const hasLocalData = state.offers.length > 0 || state.history.length > 0 ||
          JSON.stringify(state.reminderSettings) !== JSON.stringify({ enabled: true, defaultDay: 25, banks: {} });
        if (hasLocalData) {
          const saved = await cloudRequest("/api/state", { body: JSON.stringify(state) });
          if (!saved.saved) throw new Error("initial_cloud_migration_not_saved");
          recordDiagnostic("cloud_state_migrated", "Локальные данные впервые сохранены в облако", { offers: state.offers.length, history: state.history.length });
          showToast("Локальные категории и настройки перенесены в аккаунт.");
        } else {
          recordDiagnostic("cloud_state_empty", "В облаке пока нет сохранённых данных");
          showToast("Аккаунт подключён. Добавьте категории — они сохранятся в облако.");
        }
      }
      cloudSyncReady = true;
      if (cloudSyncPending) syncStateNow();
      refresh();
    } catch (readError) {
      console.warn("[cloud] state_load_failed", readError.message);
      cloudSyncReady = false;
      recordDiagnostic("cloud_state_read_failed", readError.message || "state_read_failed", { endpoint: "/api/state/read" });
      showToast("Не удалось загрузить данные из облака. Локальные данные сохранены; синхронизация повторится при восстановлении связи.");
    }

    // If the initial read fails, keep cloud writes disabled. The next online
    // event or page restore retries initialization before any cloud write.
  } catch (error) {
    cloudSyncReady = false;
    const networkFailure = error instanceof TypeError || /load failed|failed to fetch|networkerror/i.test(String(error?.message || ""));
    authConnectionIssue = networkFailure;
    setAuthStatus(false);
    updateAccountCard();
    recordDiagnostic(networkFailure ? "auth_server_unreachable" : "auth_verification_failed", error.message || "session_verification_failed", {endpoint:"/auth/me",apiHost:new URL(API_BASE).host,origin:location.origin,online:navigator.onLine});
    console.warn("[auth] session_verification_failed", error.message);
    showToast(networkFailure ? "Нет связи с сервером Кэшбекуса. Сессия сохранена, попробуем проверить позже." : "Сервер не подтвердил сессию Яндекс. Войдите ещё раз.");
  } finally {
    authCheckInProgress = false;
  }
}


const AUTH_CHOICE_KEY = "cashbackus:auth-choice:v1";
function openYandexLogin() {
  window.location.href = API_BASE + "/auth/yandex/start";
}
function setAuthStatus(authorized) {
  authVerified = Boolean(authorized);
  const status = $("#authStatus");
  if (!status) return;
  status.classList.toggle("auth-status--on", authVerified);
  status.classList.toggle("auth-status--off", !authVerified);
  status.textContent = authVerified ? "● Авторизован" : (authConnectionIssue ? "● Нет связи с сервером" : "● Не авторизован");
  status.classList.toggle("auth-status--warning", !authVerified && authConnectionIssue);
}
function updateAccountCard() {
  const choice = localStorage.getItem(AUTH_CHOICE_KEY);
  const title = $("#profileAccountTitle");
  const subtitle = $("#profileAccountSubtitle");
  const avatar = $("#editProfileButton .profile-avatar");
  if (!title || !subtitle) return;
  setAuthStatus(authVerified);
  const logoutButton = $("#logoutAccountButton");
  if (logoutButton) logoutButton.hidden = choice !== "yandex";
  const hint = $("#profileLoginHint");
  if (hint) hint.hidden = choice === "yandex" && authVerified;
  if (choice === "yandex") {
    let account = {};
    try { account = JSON.parse(localStorage.getItem("cashbackus:profile:v1") || "{}"); } catch {}
    const name = account.name || "Пользователь Яндекса";
    title.textContent = name;
    subtitle.textContent = account.email || "Аккаунт Яндекс";
    if (avatar) avatar.textContent = [...name.trim()][0]?.toLocaleUpperCase("ru") || "Я";
  } else {
    title.textContent = "Войти через Яндекс";
    subtitle.textContent = "Сохраните категории и настройки на всех устройствах";
    if (avatar) avatar.textContent = "Я";
  }
}
function initOptionalAuth() {
  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const sessionFromRedirect = hashParams.get("session") || hashParams.get("auth_token");
  if (sessionFromRedirect) {
    localStorage.setItem(AUTH_SESSION_KEY, sessionFromRedirect);
    localStorage.setItem(AUTH_CHOICE_KEY, "yandex");
    const welcome = $("#authWelcome");
    if (welcome) welcome.hidden = true;
    window.history.replaceState({}, "", window.location.pathname + window.location.search);
  }
  if (params.get("auth") === "success") {
    localStorage.setItem(AUTH_CHOICE_KEY, "yandex");
    params.delete("auth");
    const clean = window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash;
    window.history.replaceState({}, "", clean);
  } else if (params.get("auth") === "failed" || params.get("auth") === "denied") {
    recordDiagnostic("oauth_callback_failed", "В адресе возврата получен auth=failed или auth=denied", {callback:params.get("auth")});
    showToast("Не удалось войти через Яндекс. Попробуйте ещё раз.");
    params.delete("auth");
    const clean = window.location.pathname + (params.toString() ? "?" + params.toString() : "") + window.location.hash;
    window.history.replaceState({}, "", clean);
  }
  $("#welcomeYandexButton").addEventListener("click", openYandexLogin);
  $("#skipAuthButton").addEventListener("click", () => {
    localStorage.setItem(AUTH_CHOICE_KEY, "guest");
    $("#authWelcome").hidden = true;
  });
  $("#logoutAccountButton")?.addEventListener("click", async () => {
    try { await cloudRequest("/auth/logout", { method: "POST", body: "{}" }); } catch (error) { console.warn("Logout request failed:", error.message); }
    localStorage.removeItem(AUTH_SESSION_KEY);
    setAuthStatus(false);
    localStorage.setItem(AUTH_CHOICE_KEY, "guest");
    cloudSyncReady = false;
    updateAccountCard();
    showToast("Вы вышли из аккаунта.");
  });
  setAuthStatus(false);
  updateAccountCard();
  if (!localStorage.getItem(AUTH_CHOICE_KEY) && params.get("auth") !== "failed" && params.get("auth") !== "denied") {
    $("#authWelcome").hidden = false;
  }
}


// Prevent Safari from restoring a mid-page scroll position on app launch.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
window.addEventListener("load", () => window.scrollTo({ top: 0, left: 0, behavior: "instant" }), { once: true });
let activeFilter = "Все";
let activeCategory = "Все";
let pendingOffers = [];
let isRecognizing = false;
let updateMode = false;
let updateTargetBank = "";
let pendingComparison = null;

function monthKey(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}`; }
function getReminderDay(bank) {
  const custom = state.reminderSettings?.banks?.[bank];
  return Number(custom?.day) >= 1 ? Number(custom.day) : Number(state.reminderSettings?.defaultDay) || 25;
}
function bankNeedsRefresh(bank, date = new Date()) {
  if (!state.reminderSettings?.enabled || state.reminderSettings?.banks?.[bank]?.enabled === false) return false;
  const lastPeriod = state.bankUpdatedPeriods?.[bank];
  const due = date.getDate() >= getReminderDay(bank);
  return due && lastPeriod !== monthKey(date);
}
function renderUpdateReminder() {
  const root = $("#refreshReminder");
  const banks = [...new Set(state.offers.map(item => item.bank).filter(Boolean))];
  const dueBanks = banks.filter(bank => bankNeedsRefresh(bank));
  if (!dueBanks.length) { root.hidden = true; root.innerHTML = ""; return; }
  root.hidden = false;
  root.innerHTML = `<div class="refresh-reminder__top"><span class="refresh-reminder__tag">ПОРА ОБНОВИТЬ</span><span class="refresh-reminder__spark">✦</span></div>
    <strong>Пора обновить кэшбэк!</strong>
    <p>Проверьте, не появились ли новые предложения банков.</p>
    <div class="refresh-reminder__banks">${dueBanks.map(bank => `<button type="button" class="refresh-bank-button" data-refresh-bank="${escapeAttribute(bank)}"><span>${escapeHtml(bank)}</span><b>Обновить <span aria-hidden="true">→</span></b></button>`).join("")}</div>`;
  root.querySelectorAll("[data-refresh-bank]").forEach(button => button.addEventListener("click", () => {
    updateMode = true;
    updateTargetBank = button.dataset.refreshBank;
    $("#addMethodDialog").hidden = false;
    document.body.classList.add("entry-open");
    window.scrollTo(0,0);
  }));
}
function escapeHtml(value) { return String(value).replace(/[&<>"\']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char])); }
function escapeAttribute(value) { return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char])); }

function refresh() {
  renderCategories(state.offers, activeCategory, category => { activeCategory = activeCategory === category ? "Все" : category; refresh(); });
  renderOffers(state.offers, activeFilter, activeCategory);
  renderFilters(BANKS, activeFilter, bank => { activeFilter = bank; refresh(); });
  renderHistory(state.history);
  renderUpdateReminder();
}

function openAddMethod() { updateMode = false; updateTargetBank = ""; $("#addMethodDialog").hidden = false; document.body.classList.add("entry-open"); window.scrollTo(0, 0); }
$("#navAddButton").addEventListener("click", openAddMethod);
$("#closeAddMethod").addEventListener("click", () => { $("#addMethodDialog").hidden = true; document.body.classList.remove("entry-open"); updateMode = false; updateTargetBank = ""; });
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
  $("#bankSelect").value = updateMode && updateTargetBank ? updateTargetBank : "Другой"; $("#otherBankName").value = ""; syncBankPicker("bankSelect");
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
    $("#bankSelect").value = detectedBanks.size === 1 ? [...detectedBanks][0] : (updateMode && updateTargetBank ? updateTargetBank : "Другой");
    if (updateMode && updateTargetBank && detectedBanks.size === 1 && [...detectedBanks][0] !== updateTargetBank) {
      $("#recognitionStatus").textContent = `На скриншоте найден ${[...detectedBanks][0]}. Для обновления выберите банк ${updateTargetBank}.`;
    }
    syncBankPicker("bankSelect");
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
  $("#quickBankSelect").value = updateMode && updateTargetBank ? updateTargetBank : "Другой"; $("#quickOtherBankName").value = ""; syncBankPicker("quickBankSelect");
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

  if (updateMode) {
    if (updateTargetBank && bank !== updateTargetBank) {
      showToast(`Выберите банк ${updateTargetBank} для обновления.`);
      return;
    }
    pendingComparison = { bank, offers: clean };
    renderComparison();
    $("#reviewDialog").hidden = true;
    $("#comparePage").hidden = false;
    return;
  }

  const nextState = {
    ...state,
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
  nextState.bankUpdatedPeriods = {...(nextState.bankUpdatedPeriods || {}), [bank]: monthKey()};
  nextState.history = nextState.history.slice(0, 30);

  if (!saveState(nextState)) {
    showToast("Не удалось сохранить данные. Освободите место в браузере и повторите.");
    return;
  }

  state.offers = nextState.offers;
  state.history = nextState.history;
  state.bankUpdatedPeriods = nextState.bankUpdatedPeriods;
  queueCloudSync();
  $("#reviewDialog").hidden = true; document.body.classList.remove("entry-open");
  activeFilter = "Все";
  activeCategory = "Все";
  refresh();
  showToast("Предложения сохранены.");
});

$("#clearHistoryButton").addEventListener("click", () => {
  const nextState = { ...state, offers: state.offers, history: [] };
  if (!saveState(nextState)) {
    showToast("Не удалось очистить историю.");
    return;
  }
  state.history = [];
  queueCloudSync();
  renderHistory(state.history);
  showToast("История очищена.");
});

$("#showAllButton").addEventListener("click", () => { activeFilter = "Все"; activeCategory = "Все"; refresh(); });
$("#resetCategoryButton").addEventListener("click", () => { activeCategory = "Все"; refresh(); });

/* beta 2.02 — personal subscription tracker */
let editingSubscriptionId = null;
const subscriptionMoney = value => new Intl.NumberFormat("ru-RU",{maximumFractionDigits:0}).format(Number(value)||0) + " ₽";
const subscriptionDate = value => { const d = new Date(value+"T12:00:00"); return Number.isNaN(d.getTime()) ? "Дата не указана" : d.toLocaleDateString("ru-RU",{day:"numeric",month:"long"}); };
function subscriptionMonthly(item) {
  const price=Number(item.price)||0;
  return item.period==="year" ? price/12 : item.period==="week" ? price*52/12 : price;
}
function renderSubscriptions() {
  const items=(state.subscriptions||[]).filter(x=>x.active!==false).slice().sort((a,b)=>a.nextDate.localeCompare(b.nextDate));
  const monthly=items.reduce((sum,item)=>sum+subscriptionMonthly(item),0);
  $("#subscriptionsCount").textContent=String(items.length);
  $("#subscriptionsMonthly").textContent=subscriptionMoney(monthly);
  const nearest=items[0];
  $("#subscriptionsNext").textContent=nearest ? new Date(nearest.nextDate+"T12:00:00").toLocaleDateString("ru-RU",{day:"numeric",month:"short"}).replace(".","") : "Нет списаний";
  $("#subscriptionsNextHint").textContent=nearest ? (daysUntil(nearest.nextDate)<0 ? "Дата уже прошла" : daysUntil(nearest.nextDate)===0 ? "Сегодня" : daysUntil(nearest.nextDate)===1 ? "Завтра" : "Через "+daysUntil(nearest.nextDate)+" дн.") : "Добавьте подписку";
  const row=item=>`<button class="subscription-row" type="button" data-subscription-id="${item.id}"><span class="subscription-row__icon">${(item.name||"•").trim().charAt(0).toUpperCase()}</span><span class="subscription-row__main"><strong>${escapeSubscriptionText(item.name)}</strong><small>${subscriptionDate(item.nextDate)} · ${item.period==="year"?"раз в год":item.period==="week"?"раз в неделю":"ежемесячно"}</small></span><span class="subscription-row__price"><strong>${subscriptionMoney(item.price)}</strong><small class="subscription-status ${daysUntil(item.nextDate)<=3?"is-soon":""}">${daysUntil(item.nextDate)<=3?"Скоро":"Активна"}</small></span><span class="subscription-row__chevron">›</span></button>`;
  $("#subscriptionsSoon").innerHTML=items.filter(x=>daysUntil(x.nextDate)<=7).slice(0,3).map(row).join("") || '<div class="subscriptions-empty">Ближайших списаний нет. Добавьте подписку, чтобы ничего не забыть.</div>';
  $("#subscriptionsList").innerHTML=items.map(row).join("") || '<div class="subscriptions-empty">Пока нет подписок — добавьте первую.</div>';
  $("#subscriptionRemindersToggle").checked=state.subscriptionReminders!==false;
  document.querySelectorAll("[data-subscription-id]").forEach(node=>node.addEventListener("click",()=>openSubscriptionForm(node.dataset.subscriptionId)));
}
function escapeSubscriptionText(value) { return String(value||"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch])); }
function daysUntil(value) { const d=new Date(value+"T00:00:00"); return Math.ceil((d-Date.now())/86400000); }
function persistSubscriptions() { if(!saveState(state)){showToast("Не удалось сохранить подписки.");return false;} queueCloudSync(); renderSubscriptions(); return true; }
function openSubscriptionForm(id=null) {
  editingSubscriptionId=id;
  const item=(state.subscriptions||[]).find(x=>x.id===id);
  $("#subscriptionFormTitle").textContent=item?"Изменить подписку":"Добавить подписку";
  $("#subscriptionName").value=item?.name||""; $("#subscriptionPrice").value=item?.price??"";
  $("#subscriptionPeriod").value=item?.period||"month"; $("#subscriptionNextDate").value=item?.nextDate||new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  $("#subscriptionNote").value=item?.note||""; $("#deleteSubscriptionButton").hidden=!item;
  setPage("subscription-form");
}
$("#addSubscriptionButton").addEventListener("click",()=>openSubscriptionForm());
$("#closeSubscriptionForm").addEventListener("click",()=>setPage("subscriptions"));
$("#saveSubscriptionButton").addEventListener("click",()=>{
  const name=$("#subscriptionName").value.trim(),price=Number($("#subscriptionPrice").value),nextDate=$("#subscriptionNextDate").value;
  if(!name||!Number.isFinite(price)||price<=0||!nextDate){showToast("Заполните название, стоимость и дату списания.");return;}
  const item={id:editingSubscriptionId||("sub-"+Date.now()),name,price,period:$("#subscriptionPeriod").value,nextDate,note:$("#subscriptionNote").value.trim(),active:true};
  state.subscriptions=state.subscriptions||[];
  const index=state.subscriptions.findIndex(x=>x.id===item.id);
  if(index>=0)state.subscriptions[index]=item;else state.subscriptions.push(item);
  if(persistSubscriptions())setPage("subscriptions");
});
$("#deleteSubscriptionButton").addEventListener("click",()=>{
  if(!editingSubscriptionId)return;
  state.subscriptions=(state.subscriptions||[]).filter(x=>x.id!==editingSubscriptionId);
  if(persistSubscriptions())setPage("subscriptions");
});
$("#subscriptionRemindersToggle").addEventListener("change",event=>{
  state.subscriptionReminders=event.target.checked;
  persistSubscriptions();
});
$("#showAllSubscriptions").addEventListener("click",()=>$("#subscriptionsList").scrollIntoView({behavior:"smooth",block:"start"}));

function setPage(page) {
  // A navigation change must close every secondary screen before showing the target.
  ["addMethodDialog","reviewDialog","quickEntryPage","reminderSettingsPage","comparePage"].forEach(id => {
    const screen = document.getElementById(id);
    if (screen) screen.hidden = true;
  });
  document.body.classList.remove("entry-open");
  const home = page === "home" || page === "offers" || page === "cashback";
  $("main").hidden = !home;
  $("#historyPage").hidden = page !== "history";
  $("#profilePage").hidden = page !== "profile";
  $("#adminPage").hidden = page !== "admin";
  $("#subscriptionsPage").hidden = page !== "subscriptions";
  $("#subscriptionFormPage").hidden = page !== "subscription-form";
  document.querySelectorAll(".nav-item[data-page]").forEach(item => item.classList.toggle("active", item.dataset.page === page));
  if (home) window.scrollTo({top:0,behavior:"instant"});
  if (page === "offers") $("#selectedCategories").scrollIntoView({ behavior: "smooth", block: "start" });
  if (page === "cashback") $("#offerList").scrollIntoView({ behavior: "smooth", block: "start" });
  if (page === "subscriptions") renderSubscriptions();
}
document.querySelectorAll(".nav-item[data-page]").forEach(item => item.addEventListener("click", () => setPage(item.dataset.page)));
$("#profileButton").addEventListener("click", () => setPage("profile"));
$("#openAdminButton")?.addEventListener("click", () => { setPage("admin"); updateAdminStatus(); updateDiagnosticJournalMeta(); });
$("#closeAdminPage")?.addEventListener("click", () => setPage("profile"));
function updateAdminStatus() {
  const auth = $("#adminAuthState"), sync = $("#adminSyncState");
  if (auth) auth.textContent = authVerified ? "Подтверждена" : (authConnectionIssue ? "Нет связи" : "Не выполнена");
  if (sync) sync.textContent = cloudSyncReady ? "Подключена" : "Ожидает подключения";
}
function updateDiagnosticJournalMeta() {
  const node = $("#diagnosticJournalMeta"); if (!node) return;
  let entries = []; try { entries = JSON.parse(localStorage.getItem(DIAG_KEY) || "[]"); } catch {}
  node.textContent = entries.length ? `${entries.length} записей · последняя: ${new Date(entries.at(-1).time).toLocaleString("ru-RU")}` : "Записей пока нет";
}
document.querySelectorAll("[data-profile-action]").forEach(item => item.addEventListener("click", () => {
  if (item.dataset.profileAction === "bank-settings") {
    openReminderSettings();
    return;
  }
  const labels = {banks:"Мои банки",categories:"Избранные категории",help:"Помощь и поддержка",privacy:"Политика конфиденциальности"};
  showToast((labels[item.dataset.profileAction] || "Раздел") + " — раздел в разработке.");
}));
$("#editProfileButton").addEventListener("click", () => {
  if (localStorage.getItem(AUTH_CHOICE_KEY) === "yandex") {
    showToast("Вы вошли через Яндекс.");
    return;
  }
  openYandexLogin();
});

function renderComparison() {
  if (!pendingComparison) return;
  const {bank, offers} = pendingComparison;
  const old = state.offers.filter(item => item.bank === bank);
  const oldByName = new Map(old.map(item => [item.category.toLowerCase(), item]));
  const newByName = new Map(offers.map(item => [item.category.toLowerCase(), item]));
  const rows = [];
  offers.forEach(item => {
    const previous = oldByName.get(item.category.toLowerCase());
    const status = !previous ? "Новая категория" : Number(previous.rate) === Number(item.rate) ? "Без изменений" : `${previous.rate}% → ${item.rate}%`;
    const kind = !previous ? "new" : Number(previous.rate) === Number(item.rate) ? "same" : "changed";
    rows.push({name:item.category, rate:`${item.rate}%`, status, kind});
  });
  old.forEach(item => {
    if (!newByName.has(item.category.toLowerCase())) rows.push({name:item.category, rate:"—", status:"Больше не предлагается", kind:"removed"});
  });
  const counts = {new:rows.filter(row=>row.kind==="new").length,changed:rows.filter(row=>row.kind==="changed").length,same:rows.filter(row=>row.kind==="same").length,removed:rows.filter(row=>row.kind==="removed").length};
  $("#compareIntro").innerHTML = `<strong>${escapeHtml(bank)} · сравнение с текущими предложениями</strong><div class="comparison-legend"><span class="legend-new">+ ${counts.new} новых</span><span class="legend-changed">↗ ${counts.changed} изменились</span><span class="legend-same">= ${counts.same} без изменений</span><span class="legend-removed">− ${counts.removed} исчезли</span></div><small>Зелёный — добавлено · фиолетовый — изменился процент · красный — больше не предлагается.</small>`;
  $("#comparisonRows").innerHTML = rows.map(row => `<div class="comparison-row ${row.kind}"><div><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.status)}</small></div><b class="comparison-rate ${row.kind}">${escapeHtml(row.rate)}</b></div>`).join("") || '<div class="empty-state">Нет категорий для сравнения.</div>';
}
$("#cancelComparison").addEventListener("click", () => {
  $("#comparePage").hidden = true;
  $("#reviewDialog").hidden = false;
});
$("#confirmComparison").addEventListener("click", () => {
  if (!pendingComparison) return;
  const now = new Date().toISOString();
  const {bank, offers} = pendingComparison;
  const nextState = {
    ...state,
    offers: [...state.offers.filter(item => item.bank !== bank), ...offers.map(item => ({...item, updatedAt:now}))],
    history: [{label:`Обновлены категории: ${bank} · ${offers.length}`,date:now,offers:state.offers.filter(item => item.bank === bank).map(item => ({...item}))}, ...state.history].slice(0,30),
    bankUpdatedPeriods: {...(state.bankUpdatedPeriods || {}), [bank]:monthKey()}
  };
  if (!saveState(nextState)) { showToast("Не удалось сохранить обновление."); return; }
  Object.assign(state,nextState);
  queueCloudSync();
  pendingComparison = null; updateMode = false; updateTargetBank = "";
  $("#comparePage").hidden = true; document.body.classList.remove("entry-open");
  activeFilter = "Все"; activeCategory = "Все"; refresh();
  showToast("Кэшбэк обновлён. Старые предложения сохранены в истории.");
});

function openReminderSettings() {
  $("main").hidden = true;
  $("#historyPage").hidden = true;
  $("#profilePage").hidden = true;
  $("#reminderSettingsPage").hidden = false;
  document.body.classList.add("entry-open");
  window.scrollTo({top:0,left:0,behavior:"instant"});
  $("#remindersEnabled").checked = state.reminderSettings?.enabled !== false;
  $("#defaultReminderDay").value = state.reminderSettings?.defaultDay || 25;
  const banks = [...new Set([...BANKS.filter(bank => bank !== "Все" && bank !== "Другой"), ...state.offers.map(item => item.bank)])];
  $("#bankReminderSettings").innerHTML = banks.map(bank => {
    const custom = state.reminderSettings?.banks?.[bank];
    const enabled = custom?.enabled !== false;
    return `<div class="bank-reminder-setting"><span class="bank-reminder-copy"><strong>${escapeHtml(bank)}</strong><small>${enabled ? "Напоминание включено" : "Напоминание отключено"}</small></span><label class="bank-reminder-switch" aria-label="Напоминать для банка ${escapeAttribute(bank)}"><input type="checkbox" data-bank-reminder-enabled="${escapeAttribute(bank)}" ${enabled ? "checked" : ""}><span></span></label><input aria-label="Дата напоминания для ${escapeAttribute(bank)}" type="number" min="1" max="28" data-bank-reminder="${escapeAttribute(bank)}" placeholder="Общая" value="${Number(custom?.day) >= 1 ? Number(custom.day) : ""}"><button type="button" class="bank-reminder-reset" data-reset-bank="${escapeAttribute(bank)}">Общая</button></div>`;
  }).join("");
  $("#bankReminderSettings").querySelectorAll("[data-reset-bank]").forEach(button => button.addEventListener("click", () => {
    const input = $("#bankReminderSettings").querySelector(`[data-bank-reminder="${CSS.escape(button.dataset.resetBank)}"]`);
    if (input) input.value = "";
  }));
}
$("#closeReminderSettings").addEventListener("click", () => {
  $("#reminderSettingsPage").hidden = true; document.body.classList.remove("entry-open"); $("#profilePage").hidden = false;
});
$("#saveReminderSettings").addEventListener("click", () => {
  const day = Math.min(28,Math.max(1,Number($("#defaultReminderDay").value)||25));
  const banks = {};
  $("#bankReminderSettings").querySelectorAll("[data-bank-reminder]").forEach(input => {
    const bank = input.dataset.bankReminder;
    const enabledInput = $("#bankReminderSettings").querySelector(`[data-bank-reminder-enabled="${CSS.escape(bank)}"]`);
    const value = Number(input.value);
    const enabled = enabledInput ? enabledInput.checked : true;
    if (!enabled || (value >= 1 && value <= 28)) {
      banks[bank] = {enabled, ...(value >= 1 && value <= 28 ? {day:value} : {})};
    }
  });
  const nextState = {...state, reminderSettings:{enabled:$("#remindersEnabled").checked,defaultDay:day,banks}};
  if (!saveState(nextState)) { showToast("Не удалось сохранить настройки."); return; }
  Object.assign(state,nextState);
  queueCloudSync();
  $("#reminderSettingsPage").hidden = true; $("#profilePage").hidden = false;
  refresh(); showToast("Настройки напоминаний сохранены.");
});

// Process the OAuth callback before rendering the main application.
initOptionalAuth();
$("#downloadDiagnosticJournal")?.addEventListener("click", downloadDiagnosticJournal);
$("#downloadDiagnosticJournal")?.addEventListener("click", updateDiagnosticJournalMeta);
$("#clearDiagnosticJournal")?.addEventListener("click", () => { clearDiagnosticJournal(); updateDiagnosticJournalMeta(); });
$("#runConnectionDiagnostic")?.addEventListener("click", runConnectionDiagnostic);
// Start session verification before any UI refresh can interrupt startup.
const authStartup = (new URLSearchParams(window.location.search).get("auth") === "success" || localStorage.getItem(AUTH_SESSION_KEY) || localStorage.getItem(AUTH_CHOICE_KEY) === "yandex")
  ? initializeCloudAccount()
  : Promise.resolve();
try { refresh(); } catch (error) { console.error("Initial render failed:", error); }
authStartup.catch(error => console.error("Auth startup failed:", error));

// Hide splash only after local data has been read and the first UI render has painted.
requestAnimationFrame(() => requestAnimationFrame(() => {
  document.body.classList.add("app-ready");
}));

// Re-render saved cashback after the page becomes visible again.
window.addEventListener("pageshow", () => { refresh(); if (localStorage.getItem(AUTH_SESSION_KEY) && (!authVerified || !cloudSyncReady)) initializeCloudAccount(); });
window.addEventListener("online", () => { if (localStorage.getItem(AUTH_SESSION_KEY) && (!authVerified || !cloudSyncReady)) initializeCloudAccount(); });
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

// beta 2.02 — shareable cashback collection card (local-only, no bank connection)
function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}
async function createShareCollection() {
  const button = $("#shareCollectionButton");
  if (!state.offers.length) { showToast("Сначала добавьте категории из своего банка."); return; }
  const offers = [...state.offers]
    .filter(item => item && item.category && Number.isFinite(Number(item.rate)))
    .sort((a,b) => Number(b.rate) - Number(a.rate))
    .slice(0,6);
  if (!offers.length) { showToast("Пока нет категорий для подборки."); return; }
  if (button) { button.disabled = true; button.textContent = "Создаём карточку…"; }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 1500;
    const ctx = canvas.getContext("2d");
    const bg = ctx.createLinearGradient(0,0,1200,1500);
    bg.addColorStop(0,"#fbf8ff"); bg.addColorStop(.55,"#f1eaff"); bg.addColorStop(1,"#fff4f8");
    ctx.fillStyle=bg; ctx.fillRect(0,0,1200,1500);
    ctx.fillStyle="#7650bd"; ctx.beginPath(); ctx.arc(1080,110,210,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=.12; ctx.fillStyle="#fff"; ctx.beginPath(); ctx.arc(120,1320,260,0,Math.PI*2); ctx.fill(); ctx.globalAlpha=1;
    ctx.fillStyle="#3b2855"; ctx.font="800 58px -apple-system, BlinkMacSystemFont, sans-serif"; ctx.fillText("Кэшбекус",76,112);
    ctx.fillStyle="#8a75a4"; ctx.font="600 25px -apple-system, BlinkMacSystemFont, sans-serif"; ctx.fillText("МОИ ВЫГОДНЫЕ КАТЕГОРИИ",78,164);
    ctx.fillStyle="#38264f"; ctx.font="800 48px -apple-system, BlinkMacSystemFont, sans-serif"; ctx.fillText("Моя подборка",76,270);
    ctx.fillStyle="#776987"; ctx.font="400 26px -apple-system, BlinkMacSystemFont, sans-serif"; ctx.fillText("Предложения моих банков",78,315);
    const startY=370, rowH=150, gap=18;
    offers.forEach((item,index)=>{
      const y=startY+index*(rowH+gap);
      ctx.shadowColor="rgba(68,43,100,.08)"; ctx.shadowBlur=18; ctx.shadowOffsetY=7;
      roundedRect(ctx,76,y,1048,rowH,26); ctx.fillStyle="rgba(255,255,255,.94)"; ctx.fill();
      ctx.shadowColor="transparent"; ctx.shadowBlur=0; ctx.shadowOffsetY=0;
      ctx.fillStyle="#3d2c52"; ctx.font="750 34px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(String(item.category).slice(0,30),110,y+62);
      ctx.fillStyle="#8b7c9a"; ctx.font="500 23px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(String(item.bank||"Мой банк").slice(0,36),110,y+105);
      ctx.textAlign="right"; ctx.fillStyle="#7951c4"; ctx.font="800 52px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(String(item.rate).replace(/\s/g,"")+"%",1075,y+91); ctx.textAlign="left";
    });
    ctx.fillStyle="#8b7c9a"; ctx.font="500 22px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Категории добавлены пользователем вручную",78,1405);
    ctx.fillStyle="#a18eaf"; ctx.font="600 19px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText("Условия и начисление кэшбэка уточняйте в своём банке",78,1442);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if (!blob) throw new Error("Не удалось создать изображение");
    const file=new File([blob],"keshbekus-podborka.png",{type:"image/png"});
    if (navigator.share && navigator.canShare?.({files:[file]})) {
      await navigator.share({title:"Моя подборка кэшбэка",text:"Мои лучшие категории в Кэшбекусе",files:[file]});
      showToast("Карточка готова к отправке.");
    } else {
      const url=URL.createObjectURL(blob), link=document.createElement("a");
      link.href=url; link.download="keshbekus-podborka.png"; document.body.append(link); link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
      showToast("Карточка сохранена. Её можно отправить друзьям.");
    }
  } catch(error) {
    if (error?.name !== "AbortError") { console.error("Share card failed:",error); showToast("Не удалось создать карточку. Попробуйте ещё раз."); }
  } finally {
    if (button) { button.disabled=false; button.innerHTML='<span aria-hidden="true">↗</span> Поделиться подборкой'; }
  }
}
$("#shareCollectionButton")?.addEventListener("click", createShareCollection);
