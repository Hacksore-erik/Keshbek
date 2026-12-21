import { STORAGE_KEY } from "./config.js";

const EMPTY_STATE = () => ({ offers: [], history: [] });

function normalizeState(value) {
  if (!value || typeof value !== "object") return EMPTY_STATE();
  return {
    offers: Array.isArray(value.offers) ? value.offers.filter(item =>
      item && typeof item === "object" &&
      typeof item.bank === "string" &&
      typeof item.category === "string" &&
      Number.isFinite(Number(item.rate))
    ) : [],
    history: Array.isArray(value.history) ? value.history.filter(item =>
      item && typeof item === "object" && typeof item.label === "string"
    ).slice(0, 100) : []
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : EMPTY_STATE();
  } catch (error) {
    console.warn("Не удалось прочитать локальные данные", error);
    return EMPTY_STATE();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state)));
    return true;
  } catch (error) {
    console.error("Не удалось сохранить данные", error);
    return false;
  }
}
