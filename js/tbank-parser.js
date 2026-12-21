const RATE_TOKEN = /^(\d{1,2}(?:[.,]\d{1,2})?)\s*%$/;
const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\s+/g, " ").trim();

const EXCLUDED = /^(?:перейти|закрыть|условия|программ|лояльности|[?？]+)$/i;
const AD_COPY = /(?:кэшбэк\s*до|ж\s*\/\s*д|билет|путешеств|добавьте|в\s+свои\s+планы)/i;
const FOOTER = /условия\s+программ\s+лояльности/i;
const TITLE = /повышенный\s+кэшбэк/i;

function readTokens(input) {
  return (input?.words || []).filter(w => w?.bbox &&
    [w.bbox.x0,w.bbox.y0,w.bbox.x1,w.bbox.y1].every(Number.isFinite) &&
    clean(w.text)
  ).map(w => ({
    text: clean(w.text),
    x0: w.bbox.x0, x1: w.bbox.x1,
    y0: w.bbox.y0, y1: w.bbox.y1,
    cy: (w.bbox.y0 + w.bbox.y1) / 2
  })).sort((a,b) => a.cy-b.cy || a.x0-b.x0);
}

function groupRows(tokens) {
  const rows = [];
  for (const token of tokens) {
    let row = rows.find(r => Math.abs(r.cy-token.cy) <= 12);
    if (!row) {
      row = { tokens: [], cy: token.cy, y0: token.y0, y1: token.y1 };
      rows.push(row);
    }
    row.tokens.push(token);
    row.cy = row.tokens.reduce((sum,t) => sum+t.cy, 0) / row.tokens.length;
    row.y0 = Math.min(row.y0,token.y0);
    row.y1 = Math.max(row.y1,token.y1);
  }
  return rows.sort((a,b)=>a.cy-b.cy).map(row => ({
    ...row,
    tokens: row.tokens.sort((a,b)=>a.x0-b.x0),
    text: clean(row.tokens.map(t=>t.text).join(" "))
  }));
}

function findRate(tokens) {
  for (let i=0;i<tokens.length;i++) {
    const direct = tokens[i].text.match(RATE_TOKEN);
    if (direct) return { token:tokens[i], rate:Number(direct[1].replace(",",".")), index:i };
    if (/^\d{1,2}(?:[.,]\d{1,2})?$/.test(tokens[i].text) && tokens[i+1]?.text === "%") {
      return { token:tokens[i], rate:Number(tokens[i].text.replace(",",".")), index:i, lastIndex:i+1 };
    }
  }
  return null;
}

function categoryText(row, rate, width) {
  const after = row.tokens.slice((rate.lastIndex ?? rate.index)+1)
    .filter(t => t.x0 >= rate.token.x1-2 && t.x0 < width*0.76)
    .map(t=>t.text)
    .filter(t => !EXCLUDED.test(t));
  return clean(after.join(" "));
}

function normalizeCategory(value) {
  return clean(value)
    .replace(/^[|:—–-]+|[|:—–-]+$/g,"")
    .replace(/[?？]+$/,"")
    .trim();
}

export function parseTBankOffers(input) {
  const width = Number(input?.width) || 0;
  const height = Number(input?.height) || 0;
  if (!width || !height) return [];

  const rows = groupRows(readTokens(input));
  if (!rows.length) return [];

  const titleRow = rows.find(row => TITLE.test(row.text));
  const footerRow = rows.find(row => FOOTER.test(row.text));
  const listStart = titleRow ? titleRow.y1 + height*0.035 : height*0.22;
  const listEnd = footerRow ? footerRow.y0 : height*0.62;

  const found = [];
  for (let i=0;i<rows.length;i++) {
    const row = rows[i];
    if (row.cy < listStart || row.cy >= listEnd) continue;
    const rate = findRate(row.tokens);
    if (!rate || rate.token.x0 > width*0.29 || !(rate.rate>0 && rate.rate<=100)) continue;

    // The percentage is positioned in the left text column on T-Bank offer rows.
    // The ad banner's "5%" is farther right and therefore cannot become an offer.
    let category = categoryText(row,rate,width);

    // T-Bank can wrap long category names onto the next line (e.g. "Супермаркеты / в Городе").
    if (i+1<rows.length) {
      const next = rows[i+1];
      const gap = next.y0-row.y1;
      const nextStartsAtCategoryColumn = next.tokens[0]?.x0 <= rate.token.x0+22;
      const nextHasNoRate = !findRate(next.tokens);
      if (!category || (gap>=0 && gap<=42 && nextStartsAtCategoryColumn && nextHasNoRate)) {
        if (gap>=0 && gap<=42 && nextStartsAtCategoryColumn && nextHasNoRate &&
            !AD_COPY.test(next.text) && next.cy<listEnd) {
          const continuation = clean(next.tokens
            .filter(t=>t.x0<width*0.76 && !EXCLUDED.test(t.text))
            .map(t=>t.text).join(" "));
          category = clean(category+" "+continuation);
        }
      }
    }

    category = normalizeCategory(category);
    if (!category || category.length<2 || category.length>65 || AD_COPY.test(category)) continue;
    if (/^(?:от|до)\s*\d+$/i.test(category)) continue;

    found.push({category,rate:rate.rate,condition:"",period:"",limit:""});
  }

  return found.filter((offer,index,all)=>
    all.findIndex(other=>other.category.toLocaleLowerCase("ru")===offer.category.toLocaleLowerCase("ru") && other.rate===offer.rate)===index
  );
}

export function looksLikeTBankScreen(input) {
  const text = typeof input === "string" ? input : input?.text || "";
  const lower = text.toLocaleLowerCase("ru");
  return TITLE.test(lower) ||
    (/декабр/.test(lower) && /кэшбэк/.test(lower)) ||
    (/добавьте путешествие/.test(lower) && /билет/.test(lower)) ||
    (/кэшбэк/.test(lower) && /условия программ лояльности/.test(lower));
}
