import { STORAGE_KEY } from "./config.js";
export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : { offers: [], history: [] };
  } catch (error) {
    console.warn("Не удалось прочитать локальные данные", error);
    return { offers: [], history: [] };
  }
}
export function saveState(state) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; }
  catch (error) { console.error("Не удалось сохранить данные", error); return false; }
}
