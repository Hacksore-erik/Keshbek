import { OCR_LANGUAGE, MAX_IMAGE_SIZE_MB } from "./config.js";
export async function recognizeImage(file, onProgress = () => {}) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Выберите изображение.");
  if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) throw new Error("Файл больше 12 МБ.");
  if (!window.Tesseract) throw new Error("OCR-библиотека не загрузилась. Проверьте интернет и обновите страницу.");
  const result = await window.Tesseract.recognize(file, OCR_LANGUAGE, {
    logger: message => { if (message.status === "recognizing text") onProgress(Math.round((message.progress || 0) * 100)); }
  });
  return result.data.text || "";
}
