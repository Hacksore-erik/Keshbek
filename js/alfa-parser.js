const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;
const clean = value => String(value || "")
  .replace(/[•·]/g, " ")
  .replace(/[✓✔☑]/g, " ")
  .replace(/\s+/g, " ")
  .trim();

const isCondition = value =>
  /^(?:на покупки|от\s*\d|до\s*\d|при покупке|при оплате|включая|кроме|только|для карт|по карте|за покупки)\b/i.test(value);

const isInterfaceText = value =>
  /^(?:действует для карт|подробнее о категориях|выбранные категории|главный|платежи|выгода|история|чаты|профиль)$/i.test(value);

// Alfa's selected-category screen uses two vertical card columns.
// Each rate is paired only with text in the same column and before the next rate.
export function parseAlfaOffers(input) {
  const words = input?.words || [];
  const width = Number(input?.width) || 0;
  if (!words.length || !width) return [];

  const columns = [[], []];
  for (const word of words) {
    const box = word.bbox;
    if (!box || !Number.isFinite(box.x0) || !Number.isFinite(box.y0) ||
        !Number.isFinite(box.x1) || !Number.isFinite(box.y1)) continue;
    const centerX = (box.x0 + box.x1) / 2;
    const centerY = (box.y0 + box.y1) / 2;
    columns[centerX < width / 2 ? 0 : 1].push({
      text: clean(word.text), left: box.x0, top: box.y0, bottom: box.y1, centerY
    });
  }

  const offers = [];
  for (const column of columns) {
    column.sort((a, b) => a.centerY - b.centerY);
    const heights = column.map(word => Math.max(1, word.bottom - word.top)).sort((a, b) => a - b);
    const lineTolerance = Math.max(12, Math.min(28, (heights[Math.floor(heights.length / 2)] || 18) * 0.75));
    const groups = [];
    for (const word of column) {
      let group = groups.find(item => Math.abs(item.centerY - word.centerY) <= lineTolerance);
      if (!group) {
        group = { words: [], centerY: word.centerY };
        groups.push(group);
      }
      group.words.push(word);
      group.centerY = group.words.reduce((sum, item) => sum + item.centerY, 0) / group.words.length;
    }
    const lines = groups.map(group => ({
      text: clean(group.words.sort((a, b) => a.left - b.left).map(word => word.text).join(" ")),
      top: Math.min(...group.words.map(word => word.top)),
      bottom: Math.max(...group.words.map(word => word.bottom))
    })).sort((a, b) => a.top - b.top);

    for (let i = 0; i < lines.length; i++) {
      const rateMatch = lines[i].text.match(RATE);
      if (!rateMatch) continue;
      const rate = Number(rateMatch[1].replace(",", "."));
      if (!(rate > 0 && rate <= 100)) continue;

      let category = "";
      const conditions = [];
      let previousBottom = lines[i].bottom;
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j];
        if (RATE.test(line.text)) break;
        if (line.top - previousBottom > 170) break;
        const value = clean(line.text.replace(/^[|:—–-]+|[|:—–-]+$/g, ""));
        previousBottom = line.bottom;
        if (!value || value.length < 2 || isInterfaceText(value)) continue;
        if (isCondition(value)) {
          conditions.push(value);
          continue;
        }
        if (!category && value.length <= 55) category = value;
        else if (category && value.length <= 100) conditions.push(value);
      }
      if (category) {
        const condition = conditions.join(" ").replace(/\s+/g, " ").trim();
        offers.push({
          category,
          rate,
          condition,
          limit: (condition.match(/(?:от|до)\s*\d[\d\s]*(?:₽|руб)?/i) || [""])[0],
          period: ""
        });
      }
    }
  }

  return offers.filter((offer, index, all) =>
    all.findIndex(other => other.category.toLowerCase() === offer.category.toLowerCase() && other.rate === offer.rate) === index
  );
}
