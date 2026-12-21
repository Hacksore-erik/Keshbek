const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;
const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\s+/g, " ").trim();

const AD_MARKERS = /(?:кэшбэк\s*до|ж\s*\/\s*д|билет|путешеств|условия\s*программ|программ\s*лояльности|перейти|закрыть)/i;
const UI_ONLY = /^(?:\?|перейти|закрыть|условия|условия программ лояльности|т-?банк|t-?bank)$/i;
const HEADER = /повышенный\s+кэшбэк|в\s+декабре/i;

function buildLines(words) {
  const tokens = (words || []).filter(w => w?.bbox &&
    [w.bbox.x0,w.bbox.y0,w.bbox.x1,w.bbox.y1].every(Number.isFinite) &&
    clean(w.text)
  ).map(w => ({
    text: clean(w.text),
    x0: w.bbox.x0, x1: w.bbox.x1,
    y0: w.bbox.y0, y1: w.bbox.y1,
    cy: (w.bbox.y0 + w.bbox.y1) / 2,
    h: Math.max(1, w.bbox.y1 - w.bbox.y0)
  })).sort((a,b) => a.cy-b.cy || a.x0-b.x0);

  if (!tokens.length) return [];
  const medianHeight = [...tokens].map(t => t.h).sort((a,b)=>a-b)[Math.floor(tokens.length/2)] || 18;
  const tolerance = Math.max(9, Math.min(22, medianHeight * 0.8));
  const groups = [];

  for (const token of tokens) {
    let best = null, bestDistance = Infinity;
    for (const group of groups) {
      const distance = Math.abs(group.cy-token.cy);
      const verticalOverlap = Math.min(group.y1,token.y1)-Math.max(group.y0,token.y0);
      if ((distance <= tolerance || verticalOverlap > 0) && distance < bestDistance) {
        best = group; bestDistance = distance;
      }
    }
    if (!best) {
      best = {tokens:[], cy:token.cy, y0:token.y0, y1:token.y1};
      groups.push(best);
    }
    best.tokens.push(token);
    best.cy = best.tokens.reduce((s,t)=>s+t.cy,0)/best.tokens.length;
    best.y0 = Math.min(best.y0,token.y0);
    best.y1 = Math.max(best.y1,token.y1);
  }

  return groups.map(g => {
    const ordered = g.tokens.sort((a,b)=>a.x0-b.x0);
    return {
      text: clean(ordered.map(t=>t.text).join(" ")),
      top: g.y0, bottom: g.y1, centerY: g.cy,
      tokens: ordered
    };
  }).sort((a,b)=>a.centerY-b.centerY);
}

function normalizeCategory(value) {
  return clean(value)
    .replace(/^[\s|:—–-]+|[\s|:—–-]+$/g, "")
    .replace(/^[✓✔☑]+\s*/, "")
    .replace(/\s+[?？]$/, "");
}

function parseLine(line) {
  if (AD_MARKERS.test(line.text) || UI_ONLY.test(line.text)) return null;
  const match = line.text.match(RATE);
  if (!match) return null;
  const rate = Number(match[1].replace(",", "."));
  if (!(rate > 0 && rate <= 100)) return null;

  let category = normalizeCategory(line.text.replace(match[0], " "));
  if (!category || category.length < 2 || category.length > 55) return null;
  if (AD_MARKERS.test(category) || UI_ONLY.test(category)) return null;
  if (/^(?:от|до)\s*\d+$/i.test(category)) return null;

  return { category, rate, condition:"", period:"", limit:"" };
}

export function parseTBankOffers(input) {
  const lines = buildLines(input?.words || []);
  if (!lines.length) return [];

  // Find the advertisement boundary by its copy, not by a fixed screen percentage.
  const adLine = lines.find(line => AD_MARKERS.test(line.text));
  const height = Number(input?.height) || Math.max(...lines.map(line=>line.bottom), 1);
  const normalizedBoundary = height * 0.52;
  const boundary = adLine ? Math.min(adLine.top, normalizedBoundary) : normalizedBoundary;

  const candidates = lines
    .filter(line => line.centerY <= boundary)
    .map(parseLine)
    .filter(Boolean);

  const unique = candidates.filter((offer,index,all) =>
    all.findIndex(other => other.category.toLocaleLowerCase("ru") === offer.category.toLocaleLowerCase("ru") && other.rate === offer.rate) === index
  );

  // Only accept plausible cashback-list entries. A promotional 5% railway banner
  // is below the list boundary and its copy is explicitly excluded above.
  return unique;
}

export function looksLikeTBankScreen(input) {
  const text = typeof input === "string" ? input : input?.text || "";
  const lower = text.toLocaleLowerCase("ru");
  return /повышенный/.test(lower) ||
    (/декабр/.test(lower) && /кэшбэк/.test(lower)) ||
    (/добавьте путешествие/.test(lower) && /билет/.test(lower)) ||
    (/кэшбэк/.test(lower) && /условия программ лояльности/.test(lower));
}
