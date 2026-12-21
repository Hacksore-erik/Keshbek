const BANK_PATTERNS = [
  ["Т-Банк", /т-?банк|тинькофф/i],
  ["Альфа-Банк", /альфа|alfa\s*only/i],
  ["Сбербанк", /сбер|спасибо/i],
  ["ВТБ", /\\bвтб\\b/i]
];

const CATEGORY_MAP = [
  ["Такси", /такси|транспорт|поездк/i],
  ["Рестораны", /ресторан|кафе/i],
  ["Фастфуд", /фастфуд|быстрое питание/i],
  ["Продукты", /продукт|супермаркет|магазин у дома|пят[её]рочка/i],
  ["Развлечения", /развлеч|кино|театр|концерт/i],
  ["Книги", /книг|литератур/i],
  ["Цветы", /цвет/i],
  ["Ювелирные изделия", /ювелир|драгоцен/i],
  ["АЗС", /азс|заправ/i],
  ["Аптеки", /аптек|здоров/i],
  ["Путешествия", /путешеств|отел|авиа/i]
];

const NON_CATEGORY = [
  /^выбранные категории$/i,
  /^на покупки$/i,
  /^от\\s+\\d/i,
  /^до\\s+\\d/i,
  /^зарплатным( клиентам)?$/i,
  /^клиентам$/i,
  /^награда( за игру)?$/i,
  /^за игру$/i,
  /^только с\\b/i,
  /^alfa only$/i,
  /^главный$|^платежи$|^выгода$|^история$|^чаты$/i,
  /^открыть$|^подробнее$/i
];

function cleanLine(line) {
  return String(line || "").replace(/[•·]/g, " ").replace(/\\s+/g, " ").trim();
}

function isMetaLine(line) {
  return !line || NON_CATEGORY.some(pattern => pattern.test(line)) ||
    /^(от|до)\\s*\\d/i.test(line) ||
    /^(зарплатным|награда|только с)\\b/i.test(line);
}

function canonicalCategory(candidate) {
  const cleaned = cleanLine(candidate).replace(/^[|:—–-]+|[|:—–-]+$/g, "").trim();
  if (!cleaned || isMetaLine(cleaned) || cleaned.length < 2 || cleaned.length > 55) return "";
  const known = CATEGORY_MAP.find(([, pattern]) => pattern.test(cleaned));
  return known ? known[0] : cleaned;
}

export function detectBank(text) {
  return BANK_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] || "Другой";
}

/*
 * Bank screens often render each cashback card as a separate block:
 * percentage -> category -> optional conditions. OCR may flatten the
 * two-column grid into a single sequence, so associate each rate with
 * the first plausible category line before the next rate.
 */
export function parseOffers(text) {
  const lines = String(text || "").split(/\\r?\\n+/).map(cleanLine).filter(Boolean);
  const found = [];
  const ratePattern = /(\\d{1,2}(?:[.,]\\d{1,2})?)\\s*%/;

  for (let i = 0; i < lines.length; i++) {
    const rateMatch = lines[i].match(ratePattern);
    if (!rateMatch) continue;

    const rate = Number(rateMatch[1].replace(",", "."));
    if (!(rate > 0 && rate <= 100)) continue;

    const sameLineRemainder = cleanLine(lines[i].replace(rateMatch[0], " "));
    const candidates = [];
    if (sameLineRemainder) candidates.push(sameLineRemainder);

    for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
      if (ratePattern.test(lines[j])) break;
      candidates.push(lines[j]);
    }

    let category = "";
    for (const candidate of candidates) {
      category = canonicalCategory(candidate);
      if (category) break;
    }
    if (!category) continue;

    const duplicate = found.some(item =>
      item.category.toLowerCase() === category.toLowerCase() && item.rate === rate
    );
    if (!duplicate) found.push({ category, rate, period: "", limit: "" });
  }

  return { bank: detectBank(text), offers: found };
}
