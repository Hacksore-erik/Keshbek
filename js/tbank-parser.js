const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;
const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\s+/g, " ").trim();

const IGNORED = /(?:кэшбэк до|ж\s*\/\s*д|билет|добавьте путешествие|условия программ лояльности|перейти|закрыть|повышенный кэшбэк|в декабре)/i;

function makeLines(words) {
  const valid = words.filter(word => word?.bbox &&
    Number.isFinite(word.bbox.x0) && Number.isFinite(word.bbox.x1) &&
    Number.isFinite(word.bbox.y0) && Number.isFinite(word.bbox.y1)
  ).map(word => ({
    text: clean(word.text),
    x: word.bbox.x0,
    centerY: (word.bbox.y0 + word.bbox.y1) / 2,
    height: Math.max(1, word.bbox.y1 - word.bbox.y0)
  })).filter(word => word.text);

  if (!valid.length) return [];
  const heights = valid.map(word => word.height).sort((a,b) => a-b);
  const tolerance = Math.max(10, Math.min(24, heights[Math.floor(heights.length / 2)] * 0.7));
  const lines = [];

  for (const word of valid.sort((a,b) => a.centerY-b.centerY || a.x-b.x)) {
    let line = lines.find(item => Math.abs(item.centerY - word.centerY) <= tolerance);
    if (!line) {
      line = { words: [], centerY: word.centerY };
      lines.push(line);
    }
    line.words.push(word);
    line.centerY = line.words.reduce((sum, item) => sum + item.centerY, 0) / line.words.length;
  }

  return lines.map(line => ({
    text: clean(line.words.sort((a,b) => a.x-b.x).map(word => word.text).join(" ")),
    top: Math.min(...line.words.map(word => word.centerY)),
    bottom: Math.max(...line.words.map(word => word.centerY))
  }));
}

export function parseTBankOffers(input) {
  const lines = makeLines(input?.words || []);
  const offers = [];

  const maxOfferY = (Number(input?.height) || 0) * 0.53;
  for (const item of lines) {
    const line = item.text;
    // Promotional cards and footer links are below the cashback list on this T-Bank screen.
    if (maxOfferY && item.top > maxOfferY) continue;
    if (IGNORED.test(line)) continue;
    const match = line.match(RATE);
    if (!match) continue;

    const rate = Number(match[1].replace(",", "."));
    if (!(rate > 0 && rate <= 100)) continue;

    const category = clean(line.replace(match[0], " ")
      .replace(/^[\s|:—–-]+|[\s|:—–-]+$/g, ""));
    if (!category || category.length < 2 || category.length > 55) continue;
    if (/^(?:т-?банк|t-?bank|\?|\d+)$/i.test(category)) continue;

    offers.push({ category, rate, condition: "", period: "", limit: "" });
  }

  return offers.filter((offer, index, all) =>
    all.findIndex(other => other.category.toLowerCase() === offer.category.toLowerCase() && other.rate === offer.rate) === index
  );
}
