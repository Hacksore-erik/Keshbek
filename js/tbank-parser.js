const clean = value => String(value || "").replace(/[•·]/g, " ").replace(/\s+/g, " ").trim();
const TITLE = /повышенный\s+кэшбэк/i;
const FOOTER = /условия\s+программ\s+лояльности/i;
const AD_MARKER = /(?:кэшбэк\s*до|ж\s*\/\s*д|билет|путешеств|добавьте|в\s+свои\s+планы)/i;
const UI_ONLY = /^(?:перейти|закрыть|условия|программ|лояльности|[?？]+|т-?банк)$/i;

function tokensFrom(input) {
  return (input?.words || []).filter(w => w?.bbox &&
    [w.bbox.x0,w.bbox.y0,w.bbox.x1,w.bbox.y1].every(Number.isFinite) &&
    clean(w.text)
  ).map(w => ({
    text: clean(w.text),
    x0: w.bbox.x0, x1: w.bbox.x1,
    y0: w.bbox.y0, y1: w.bbox.y1,
    cy: (w.bbox.y0+w.bbox.y1)/2,
    h: Math.max(1,w.bbox.y1-w.bbox.y0)
  })).sort((a,b)=>a.cy-b.cy || a.x0-b.x0);
}

function clusterRows(tokens) {
  if (!tokens.length) return [];
  const heights = tokens.map(t=>t.h).sort((a,b)=>a-b);
  const median = heights[Math.floor(heights.length/2)] || 16;
  const tolerance = Math.max(10,Math.min(26,median*0.9));
  const rows = [];
  for (const token of tokens) {
    let row = rows.find(r=>Math.abs(r.cy-token.cy)<=tolerance);
    if (!row) {
      row={tokens:[],cy:token.cy,y0:token.y0,y1:token.y1};
      rows.push(row);
    }
    row.tokens.push(token);
    row.cy=row.tokens.reduce((s,t)=>s+t.cy,0)/row.tokens.length;
    row.y0=Math.min(row.y0,token.y0);
    row.y1=Math.max(row.y1,token.y1);
  }
  return rows.sort((a,b)=>a.cy-b.cy).map(row=>{
    row.tokens.sort((a,b)=>a.x0-b.x0);
    row.text=clean(row.tokens.map(t=>t.text).join(" "));
    return row;
  });
}

function extractRate(tokens) {
  for (let i=0;i<tokens.length;i++) {
    const token=tokens[i];
    let match=token.text.match(/^(\d{1,2}(?:[.,]\d{1,2})?)\s*%$/);
    if (match) return {rate:Number(match[1].replace(",",".")),last:i,token};
    if (/^\d{1,2}(?:[.,]\d{1,2})?$/.test(token.text) && /^%$/.test(tokens[i+1]?.text || "")) {
      return {rate:Number(token.text.replace(",",".")),last:i+1,token};
    }
    match=token.text.match(/^(\d{1,2}(?:[.,]\d{1,2})?)%(.+)$/);
    if (match) return {rate:Number(match[1].replace(",",".")),last:i,token,tail:match[2]};
  }
  return null;
}

function categoryFromRow(row, rate, width) {
  const rightLimit=width*0.84;
  const parts=[];
  if (rate.tail) parts.push(rate.tail);
  for (const token of row.tokens.slice(rate.last+1)) {
    if (token.x0>rightLimit || UI_ONLY.test(token.text)) continue;
    // Ignore right-side action buttons and question-mark help controls.
    if (/^(?:перейти|[?？]+)$/i.test(token.text)) continue;
    parts.push(token.text);
  }
  return clean(parts.join(" "))
    .replace(/^[|:—–-]+|[|:—–-]+$/g,"")
    .replace(/[?？]+$/,"")
    .trim();
}

function normalizeCategory(value) {
  return clean(value)
    .replace(/^(?:все покупки|шопинг в городе|супермаркеты в городе|супермаркеты|спорттовары|перекр[её]сток доставка|яндекс лавка)$/i, m=>m)
    .replace(/[?？]+$/,"")
    .trim();
}

export function parseTBankOffers(input) {
  const width=Number(input?.width)||0;
  const height=Number(input?.height)||0;
  if (!width || !height) return [];

  const rows=clusterRows(tokensFrom(input));
  if (!rows.length) return [];

  const title=rows.find(r=>TITLE.test(r.text));
  const footer=rows.find(r=>FOOTER.test(r.text));
  if (!title) return [];

  // The offer list begins below the heading. If an ad banner is present,
  // its first OCR marker closes the list before its percentage can be parsed.
  const listTop=title.y1+Math.max(8,height*0.018);
  const footerTop=footer?.y0 ?? height*0.72;
  const adRows=rows.filter(r=>r.cy>listTop && r.cy<footerTop && AD_MARKER.test(r.text));
  const adTop=adRows.length ? Math.min(...adRows.map(r=>r.y0)) : footerTop;
  const listBottom=Math.min(footerTop,adTop);

  const offers=[];
  for (const row of rows) {
    if (row.cy<listTop || row.cy>=listBottom) continue;
    const rate=extractRate(row.tokens);
    if (!rate || !(rate.rate>0 && rate.rate<=100)) continue;
    // Real offer percentages sit in the left content column; banner percentages
    // are excluded by the ad boundary above.
    if (rate.token.x0>width*0.34) continue;

    let category=normalizeCategory(categoryFromRow(row,rate,width));
    if (!category || category.length<2 || category.length>65) continue;
    if (AD_MARKER.test(category) || UI_ONLY.test(category)) continue;

    // Join a wrapped category continuation (e.g. "Супермаркеты" + "в Городе").
    const next=rows.find(r=>r.cy>row.cy && r.cy-row.cy<=Math.max(46,height*0.045));
    if (next && !extractRate(next.tokens) && next.cy<listBottom &&
        next.tokens[0]?.x0 < width*0.36 && !AD_MARKER.test(next.text) &&
        !FOOTER.test(next.text)) {
      const continuation=clean(next.tokens
        .filter(t=>t.x0<width*0.84 && !UI_ONLY.test(t.text))
        .map(t=>t.text).join(" "));
      if (continuation && !/^(?:перейти|закрыть)$/i.test(continuation)) {
        category=normalizeCategory(category+" "+continuation);
      }
    }

    offers.push({category,rate:rate.rate,condition:"",period:"",limit:""});
  }

  return offers.filter((offer,index,all)=>
    all.findIndex(other=>other.category.toLocaleLowerCase("ru")===offer.category.toLocaleLowerCase("ru") && other.rate===offer.rate)===index
  );
}

export function looksLikeTBankScreen(input) {
  const text=(typeof input==="string"?input:input?.text||"").toLocaleLowerCase("ru");
  return TITLE.test(text) ||
    (/декабр/.test(text) && /кэшбэк/.test(text)) ||
    (/добавьте путешествие/.test(text) && /билет/.test(text)) ||
    (/кэшбэк/.test(text) && /условия программ лояльности/.test(text));
}
