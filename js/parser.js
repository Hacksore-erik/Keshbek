const BANK_PATTERNS = [
  ["Т-Банк", /т-?банк|тинькофф/i], ["Альфа-Банк", /альфа/i],
  ["Сбербанк", /сбер|спасибо/i], ["ВТБ", /\bвтб\b/i]
];
const CATEGORY_MAP = [
  ["Такси", /такси|транспорт|поездк/i], ["Рестораны", /ресторан|кафе|фастфуд/i],
  ["Продукты", /продукт|супермаркет|магазин у дома/i], ["Развлечения", /развлеч|кино|театр|концерт/i],
  ["АЗС", /азс|заправ/i], ["Аптеки", /аптек|здоров/i], ["Путешествия", /путешеств|отел|авиа/i]
];
export function detectBank(text) {
  return BANK_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] || "Другой";
}
export function parseOffers(text) {
  const lines = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rateMatch = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
    if (!rateMatch) continue;
    const context = [lines[i - 1] || "", line.replace(rateMatch[0], ""), lines[i + 1] || ""].join(" ");
    const category = CATEGORY_MAP.find(([, pattern]) => pattern.test(context))?.[0];
    if (!category) continue;
    const rate = Number(rateMatch[1].replace(",", "."));
    if (rate > 0 && rate <= 100 && !found.some(item => item.category === category && item.rate === rate)) {
      found.push({ category, rate, period: "", limit: "" });
    }
  }
  return { bank: detectBank(text), offers: found };
}
