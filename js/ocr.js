import { OCR_LANGUAGE, MAX_IMAGE_SIZE_MB } from "./config.js";

let libraryPromise;

function loadOcrLibrary() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!libraryPromise) {
    libraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      script.async = true;
      script.onload = () => window.Tesseract
        ? resolve(window.Tesseract)
        : reject(new Error("OCR-библиотека загрузилась некорректно."));
      script.onerror = () => {
        libraryPromise = null;
        reject(new Error("Не удалось загрузить OCR-библиотеку. Проверьте интернет."));
      };
      document.head.append(script);
    });
  }
  return libraryPromise;
}

export async function recognizeImage(file, onProgress = () => {}) {
  if (!file || !file.type?.startsWith("image/")) throw new Error("Выберите изображение.");
  if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) throw new Error("Файл больше 12 МБ.");

  const Tesseract = await loadOcrLibrary();
  const result = await Tesseract.recognize(file, OCR_LANGUAGE, {
    logger: message => {
      if (message.status === "recognizing text") {
        onProgress(Math.round((message.progress || 0) * 100));
      }
    }
  });
  return result.data?.text || "";
}
