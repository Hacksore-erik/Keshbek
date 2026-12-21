import { OCR_LANGUAGE, MAX_IMAGE_SIZE_MB } from "./config.js";

const CDN_SOURCES = [
  "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
  "https://unpkg.com/tesseract.js@5.1.1/dist/tesseract.min.js"
];

let libraryPromise;
let workerPromise;
let activeCdnRoot = "https://cdn.jsdelivr.net/npm";

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => {
      script.remove();
      reject(new Error("Тайм-аут загрузки OCR"));
    }, 15000);
    script.src = url;
    script.async = true;
    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error("Скрипт загружен, но API OCR не найден"));
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error("CDN недоступен: " + new URL(url).hostname));
    };
    document.head.append(script);
  });
}

async function loadOcrLibrary() {
  if (window.Tesseract) return window.Tesseract;
  if (!libraryPromise) {
    libraryPromise = (async () => {
      const errors = [];
      for (const url of CDN_SOURCES) {
        try {
          const library = await loadScript(url);
          activeCdnRoot = url.includes("unpkg.com") ? "https://unpkg.com" : "https://cdn.jsdelivr.net/npm";
          return library;
        } catch (error) {
          errors.push(error.message);
        }
      }
      libraryPromise = null;
      throw new Error("Не удалось загрузить OCR с двух источников. " + errors.join("; "));
    })();
  }
  return libraryPromise;
}

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const Tesseract = await loadOcrLibrary();
      return Tesseract.createWorker(OCR_LANGUAGE, 1, {
        logger: message => {
          if (message.status === "recognizing text") {
            onProgress(Math.round((message.progress || 0) * 100));
          }
        },
        workerPath: activeCdnRoot + "/tesseract.js@5.1.1/dist/worker.min.js",
        langPath: "https://tessdata.projectnaptha.com/4.0.0",
        corePath: activeCdnRoot + "/tesseract.js-core@5.0.0"
      });
    })().catch(error => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

export async function recognizeImage(file, onProgress = () => {}) {
  if (!file || !file.type?.startsWith("image/")) throw new Error("Выберите изображение.");
  if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) throw new Error("Файл больше 12 МБ.");

  try {
    const worker = await getWorker(onProgress);
    const result = await worker.recognize(file);
    return { text: result.data?.text || "", width: result.data?.width || 0, height: result.data?.height || 0, words: (result.data?.words || []).filter(word => word.text && word.bbox).map(word => ({ text: word.text, bbox: word.bbox })) };
  } catch (error) {
    console.error("OCR error:", error);
    throw new Error("Ошибка OCR: " + (error?.message || "неизвестная ошибка") +
      ". Проверьте подключение к CDN и повторите попытку.");
  }
}
