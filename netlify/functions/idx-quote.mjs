const reply = (body, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});
const wibDate = (d) => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Jakarta", year:"numeric", month:"2-digit", day:"2-digit"}).format(d);
const dateOnly = (value) => /^\d{4}-\d{2}-\d{2}(?:$|T| )/.test(String(value)) ? String(value).slice(0,10) : null;
export default async function handler(req) {
  if (req.method !== "POST") return reply({error:"POST required"},405);
  const key = req.headers.get("x-api-co-id")?.trim();
  if (!key || key.length > 512) return reply({error:"Enter your API.co.id key."},401);
  let body;
  try { body = await req.json(); } catch { return reply({error:"Invalid request"},400); }
  const {symbol, mode, anchor} = body || {};
  const historical = mode === "historical";
  const day = 86400000;
  const anchorMs = typeof anchor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? Date.parse(anchor) : NaN;
  if (historical && (!Number.isFinite(anchorMs) || anchor > wibDate(new Date()) || anchorMs < Date.now()-370*day)) return reply({error:"Use a recent current quote date first."},400);
  if (typeof symbol !== "string" || !/^[A-Z0-9]{2,8}$/.test(symbol) || !["daily","intraday","historical"].includes(mode)) return reply({error:"Invalid ticker or mode"},400);
  const url = new URL("https://use.api.co.id/idx/v2/chart/" + (mode === "intraday" ? "quote/" : "daily/") + symbol);
  if (historical) {
    url.search = new URLSearchParams({timeframe:"1d", order:"desc", from:wibDate(new Date(anchorMs-375*day)), to:wibDate(new Date(anchorMs-355*day))});
  } else if (mode === "daily") {
    url.search = new URLSearchParams({timeframe:"1d", order:"desc", from:wibDate(new Date(Date.now()-21*86400000)), to:wibDate(new Date())});
  }
  try {
    const r = await fetch(url, {headers:{"x-api-co-id":key,Accept:"application/json"},signal:AbortSignal.timeout(10000),redirect:"error"});
    if (r.status === 401 || r.status === 403) return reply({error:"API key rejected or your plan does not support this mode."},r.status);
    if (r.status === 429) return reply({error:"Provider quota or rate limit reached. Try later."},429);
    if (!r.ok) return reply({error:"Provider unavailable or ticker not found."},502);
    const j = await r.json();
    const envelope = j?.data;
    if (j?.is_success === false) return reply({error:"Provider rejected the request. Check your API key and plan."},422);
    let item = envelope?.data;
    if (historical) {
      item = Array.isArray(item) ? item.filter(x=>dateOnly(x.date)&&Number(x.close)>0&&Math.abs((anchorMs-Date.parse(dateOnly(x.date)))/day-365)<=10).sort((a,b)=>Math.abs(anchorMs-Date.parse(dateOnly(a.date))-365*day)-Math.abs(anchorMs-Date.parse(dateOnly(b.date))-365*day)||dateOnly(a.date).localeCompare(dateOnly(b.date)))[0] : null;
    } else if (mode === "daily") {
      item = Array.isArray(item) ? item.filter(x=>dateOnly(x.date)&&Number(x.close)>0).sort((a,b)=>dateOnly(b.date).localeCompare(dateOnly(a.date)))[0] : null;
    } else if (item?.symbol !== symbol) {
      return reply({error:"No matching quote for this ticker."},404);
    }
    const price = Number(mode === "intraday" ? item?.last : item?.close), date = dateOnly(item?.date);
    if (!Number.isFinite(price) || price <= 0 || !date || date > wibDate(new Date())) return reply({error:"No valid price received."},502);
    const asOf = envelope?.meta?.as_of;
    // Only parse a provider timestamp with explicit timezone; never substitute our fetch time.
    const quoteTime = typeof asOf === "string" && /(?:Z|[+-]\d\d:\d\d)$/i.test(asOf) && Number.isFinite(Date.parse(asOf)) ? new Date(asOf).toISOString() : null;
    return reply({symbol, price, date, quoteTime, mode});
  } catch { return reply({error:"Market data provider could not be reached."},502); }
}
