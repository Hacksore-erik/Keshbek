const BANK_PATTERNS = [
  ["Т-Банк", /т-?банк|тинькофф/i],
  ["Альфа-Банк", /альфа|alfa\\s*only/i],
  ["Сбербанк", /сбер|спасибо/i],
  ["ВТБ", /\\bвтб\\b/i]
];

const META = /^(выбранные категории|на покупки|от\\s+\\d|до\\s+\\d|зарплатным( клиентам)?|клиентам|награда( за игру)?|за игру|только с|alfa only|главный|платежи|выгода|история|чаты|открыть|подробнее)$/i;
const RATE = /(\\d{1,2}(?:[.,]\\d{1,2})?)\\s*%/;
const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\\s+/g, " ").trim();

function isMeta(value) {
  const text = clean(value);
  return !text || META.test(text) || /^(от|до)\\s*\\d|^(зарплатным|награда|только с)\\b/i.test(text);
}

function detectBank(text) {
  return BANK_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] || "Другой";
}

function makeVisualLines(words, imageWidth) {
  if (!words.length || !imageWidth) return [];
  const midpoint = imageWidth / 2;
  const columns = [[], []];
  for (const word of words) {
    const box = word.bbox;
    if (!box || !Number.isFinite(box.x0) || !Number.isFinite(box.y0)) continue;
    const centerX = (box.x0 + box.x1) / 2;
    const centerY = (box.y0 + box.y1) / 2;
    columns[centerX < midpoint ? 0 : 1].push({
      text: clean(word.text), top: box.y0, bottom: box.y1, centerY
    });
  }

  const lines = [];
  for (const column of columns) {
    column.sort((a, b) => a.centerY - b.centerY || a.top - b.top);
    const groups = [];
    for (const word of column) {
      let group = groups.find(item => Math.abs(item.centerY - word.centerY) <= 24);
      if (!group) {
        group = { words: [], centerY: word.centerY };
        groups.push(group);
      }
      group.words.push(word);
      group.centerY = group.words.reduce((sum, item) => sum + item.centerY, 0) / group.words.length;
    }
    for (const group of groups) {
      group.words.sort((a, b) => a.top - b.top || a.centerY - b.centerY);
      lines.push({
        text: clean(group.words.map(item => item.text).join(" ")),
        top: Math.min(...group.words.map(item => item.top)),
        bottom: Math.max(...group.words.map(item => item.bottom)),
        column: columns.indexOf(column)
      });
    }
  }
  return lines.sort((a, b) => a.column - b.column || a.top - b.top);
}

function parseByColumns(input) {
  const lines = makeVisualLines(input.words || [], input.width || 0);
  const offers = [];
  for (const column of [0, 1]) {
    const items = lines.filter(line => line.column === column).sort((a, b) => a.top - b.top);
    for (let i = 0; i < items.length; i++) {
      const match = items[i].text.match(RATE);
      if (!match) continue;
      const rate = Number(match[1].replace(",", "."));
      if (!(rate > 0 && rate <= 100)) continue;

      // Pick the first real title below this rate, before the next offer rate.
      // Smaller vertical gaps avoid attaching conditions from the next card.
      let category = "";
      for (let j = i + 1; j < items.length; j++) {
        const candidate = items[j];
        const gap = candidate.top - items[i].bottom;
        if (RATE.test(candidate.text)) break;
        if (gap > 145) break;
        if (isMeta(candidate.text)) continue;
        category = candidate.text.replace(/^[|:—–-]+|[|:—–-]+$/g, "").trim();
        if (category.length >= 2 && category.length <= 55) break;
        category = "";
      }
      if (category) offers.push({ category, rate, period: "", limit: "" });
    }
  }
  return offers;
}

function parseTextFallback(text) {
  const lines = String(text || "").split(/\\r?\\n+/).map(clean).filter(Boolean);
  const offers = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(RATE);
    if (!match) continue;
    const rate = Number(match[1].replace(",", "."));
    if (!(rate > 0 && rate <= 100)) continue;
    let category = clean(lines[i].replace(match[0], ""));
    if (isMeta(category)) category = "";
    if (!category) {
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        if (RATE.test(lines[j])) break;
        if (!isMeta(lines[j])) { category = lines[j]; break; }
      }
    }
    if (category && category.length <= 55) offers.push({ category, rate, period: "", limit: "" });
  }
  return offers;
}

export function parseOffers(input) {
  const text = typeof input === "string" ? input : input?.text || "";
  const spatial = input && typeof input === "object" ? parseByColumns(input) : [];
  const offers = spatial.length ? spatial : parseTextFallback(text);
  const unique = offers.filter((item, index, array) =>
    array.findIndex(other => other.category.toLowerCase() === item.category.toLowerCase() && other.rate === item.rate) === index
  );
  return { bank: detectBank(text), offers: unique };
}
