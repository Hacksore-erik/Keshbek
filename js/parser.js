const BANK_PATTERNS = [
  ["Т-Банк", /т-?банк|тинькофф/i],
  ["Альфа-Банк", /альфа|alfa\\s*only/i],
  ["Сбербанк", /сбер|спасибо/i],
  ["ВТБ", /\\bвтб\\b/i]
];

const NON_CATEGORY = [
  /^выбранные категории$/i, /^на покупки$/i, /^от\\s+\\d/i, /^до\\s+\\d/i,
  /^зарплатным( клиентам)?$/i, /^клиентам$/i, /^награда( за игру)?$/i,
  /^за игру$/i, /^только с\\b/i, /^alfa only$/i,
  /^главный$|^платежи$|^выгода$|^история$|^чаты$/i,
  /^открыть$|^подробнее$/i
];

const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\\s+/g, " ").trim();
const rateRegex = /(\\d{1,2}(?:[.,]\\d{1,2})?)\\s*%/;

function validCategory(value) {
  const text = clean(value).replace(/^[|:—–-]+|[|:—–-]+$/g, "");
  if (!text || text.length < 2 || text.length > 55) return "";
  if (NON_CATEGORY.some(pattern => pattern.test(text))) return "";
  if (/^(от|до)\\s*\\d|^(зарплатным|награда|только с)\\b/i.test(text)) return "";
  if (rateRegex.test(text)) return "";
  return text;
}

function detectBank(text) {
  return BANK_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] || "Другой";
}

function lineGeometry(line) {
  const box = line?.bbox;
  if (!box || !Number.isFinite(box.x0) || !Number.isFinite(box.y0)) return null;
  return { left: box.x0, top: box.y0, right: box.x1, bottom: box.y1, centerY: (box.y0 + box.y1) / 2 };
}

function groupColumns(lines) {
  const sorted = lines.slice().sort((a, b) => lineGeometry(a).left - lineGeometry(b).left);
  const columns = [];
  for (const line of sorted) {
    const x = lineGeometry(line).left;
    let column = columns.find(item => Math.abs(item.anchor - x) < 150);
    if (!column) {
      column = { anchor: x, lines: [] };
      columns.push(column);
    }
    column.lines.push(line);
  }
  return columns;
}

/*
 * Prefer Tesseract's bounding boxes. In two-column bank layouts OCR's
 * plain text is often emitted row-wise (left rate, right rate, left title,
 * right title), which destroys the rate/category relationship.
 */
function parseSpatial(lines) {
  const usable = lines.filter(line => lineGeometry(line));
  if (!usable.length) return [];
  const found = [];
  for (const column of groupColumns(usable)) {
    const ordered = column.lines.slice().sort((a, b) => lineGeometry(a).top - lineGeometry(b).top);
    for (let i = 0; i < ordered.length; i++) {
      const rateMatch = clean(ordered[i].text).match(rateRegex);
      if (!rateMatch) continue;
      const rate = Number(rateMatch[1].replace(",", "."));
      if (!(rate > 0 && rate <= 100)) continue;

      const rateBox = lineGeometry(ordered[i]);
      const next = ordered.slice(i + 1).find(line => {
        const box = lineGeometry(line);
        return box.top > rateBox.top && box.top - rateBox.top < 150 &&
          !rateRegex.test(clean(line.text));
      });
      if (!next) continue;
      const category = validCategory(next.text);
      if (category) found.push({ category, rate, period: "", limit: "" });
    }
  }
  return found;
}

export function parseOffers(input) {
  const text = typeof input === "string" ? input : input?.text || "";
  const spatialLines = typeof input === "object" && Array.isArray(input?.lines) ? input.lines : [];
  let offers = parseSpatial(spatialLines);

  // Text-only fallback for scans without usable word/line coordinates.
  if (!offers.length) {
    const lines = text.split(/\\r?\\n+/).map(clean).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(rateRegex);
      if (!match) continue;
      const rate = Number(match[1].replace(",", "."));
      if (!(rate > 0 && rate <= 100)) continue;
      const inline = validCategory(lines[i].replace(match[0], ""));
      let category = inline;
      if (!category) {
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          if (rateRegex.test(lines[j])) break;
          category = validCategory(lines[j]);
          if (category) break;
        }
      }
      if (category) offers.push({ category, rate, period: "", limit: "" });
    }
  }

  const unique = offers.filter((item, index, array) =>
    array.findIndex(other => other.category.toLowerCase() === item.category.toLowerCase() && other.rate === item.rate) === index
  );
  return { bank: detectBank(text), offers: unique };
}
