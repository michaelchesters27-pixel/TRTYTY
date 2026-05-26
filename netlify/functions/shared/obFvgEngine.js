const DEFAULT_TZ = 'Europe/London';
const DEFAULT_SYMBOL = 'XAU/USD';
const DEFAULT_MT5_SYMBOL = 'XAUUSD';
const APP_NAME = 'XAUUSD OB/FVG Sweep Auto Engine';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Bridge-Token',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json'
  };
}

function response(statusCode, body) {
  return { statusCode, headers: corsHeaders(), body: JSON.stringify(body, null, 2) };
}

function round(value, decimals = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function getDecimals(symbol = '') {
  const s = String(symbol).toUpperCase();
  if (s.includes('JPY')) return 3;
  if (s.includes('XAU') || s.includes('GOLD')) return 2;
  if (s.includes('NAS') || s.includes('US100') || s.includes('US30')) return 2;
  return 5;
}

function getLocalParts(date = new Date(), timeZone = DEFAULT_TZ) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
    second: parts.second,
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localTime: `${hour}:${parts.minute}:${parts.second}`,
    hourNumber: Number(hour),
    minuteNumber: Number(parts.minute),
    secondNumber: Number(parts.second),
    hourBucket: `${hour}:00-${String((Number(hour) + 1) % 24).padStart(2, '0')}:00`
  };
}

function parseHm(value, fallback = '00:00') {
  const text = String(value || fallback).trim();
  const m = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return parseHm(fallback, '00:00');
  const h = Math.max(0, Math.min(23, Number(m[1])));
  const mi = Math.max(0, Math.min(59, Number(m[2])));
  return { text: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, minutes: h * 60 + mi };
}

function isWithinWindow(localParts, settings) {
  if (!settings.enforce_trading_window) return true;
  const start = parseHm(settings.scan_start_time, '08:00');
  const end = parseHm(settings.scan_end_time, '17:00');
  const now = localParts.hourNumber * 60 + localParts.minuteNumber;
  if (start.minutes === end.minutes) return true;
  if (start.minutes < end.minutes) return now >= start.minutes && now <= end.minutes;
  return now >= start.minutes || now <= end.minutes;
}

function supabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  return { url: url.replace(/\/$/, ''), key };
}

async function supabaseRequest(table, options = {}) {
  const { url, key } = supabaseConfig();
  const method = options.method || 'GET';
  const query = new URLSearchParams(options.query || {});
  const fullUrl = `${url}/rest/v1/${table}${query.toString() ? `?${query.toString()}` : ''}`;
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: options.prefer || 'return=representation'
  };
  const res = await fetch(fullUrl, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) return { ok: false, status: res.status, error: data?.message || text || res.statusText, data };
  return { ok: true, status: res.status, data };
}

function normaliseSettings(row = {}) {
  const fixed = clamp(row.fixed_lot_size, 0.01, 100, 0.01);
  const cap = clamp(row.max_lot_cap, 0.01, 100, Math.max(0.01, fixed));
  const safeLot = Math.min(fixed, cap);
  return {
    id: row.id,
    symbol: row.symbol || process.env.DEFAULT_SYMBOL || DEFAULT_SYMBOL,
    mt5_symbol: row.mt5_symbol || process.env.DEFAULT_MT5_SYMBOL || DEFAULT_MT5_SYMBOL,
    bot_enabled: row.bot_enabled !== false,
    auto_trading_enabled: row.auto_trading_enabled !== false,
    test_mode: row.test_mode !== false,
    fixed_lot_size: round(fixed, 2),
    max_lot_cap: round(cap, 2),
    effective_lot_size: round(safeLot, 2),
    max_trades_per_day: Math.round(clamp(row.max_trades_per_day, 0, 50, 1)),
    pending_expiry_minutes: Math.round(clamp(row.pending_expiry_minutes, 5, 1440, 120)),
    rr: round(clamp(row.rr, 0.3, 5, 0.8), 2),
    one_active_trade_only: row.one_active_trade_only !== false,
    cooldown_after_trade_minutes: Math.round(clamp(row.cooldown_after_trade_minutes, 0, 1440, 30)),
    scan_start_time: parseHm(row.scan_start_time, '08:00').text,
    scan_end_time: parseHm(row.scan_end_time, '17:00').text,
    enforce_trading_window: row.enforce_trading_window === true,
    sweep_mode: ['AGGRESSIVE', 'NORMAL', 'STRICT'].includes(String(row.sweep_mode || '').toUpperCase()) ? String(row.sweep_mode).toUpperCase() : 'NORMAL',
    sweep_previous_day: row.sweep_previous_day !== false,
    sweep_asian: row.sweep_asian !== false,
    sweep_london: row.sweep_london !== false,
    sweep_recent_swing: row.sweep_recent_swing !== false,
    sl_buffer_mode: ['OFF', 'NORMAL', 'WIDE'].includes(String(row.sl_buffer_mode || '').toUpperCase()) ? String(row.sl_buffer_mode).toUpperCase() : 'NORMAL',
    magic_number: Number(row.magic_number || 270528),
    updated_at: row.updated_at
  };
}

async function getSettings() {
  const res = await supabaseRequest('obfvg_settings', { query: { select: '*', singleton_key: 'eq.default', limit: '1' } });
  if (!res.ok) throw new Error(res.error || 'Could not load settings.');
  if (Array.isArray(res.data) && res.data.length) return normaliseSettings(res.data[0]);
  const inserted = await supabaseRequest('obfvg_settings', { method: 'POST', body: { singleton_key: 'default' } });
  if (!inserted.ok) throw new Error(inserted.error || 'Could not create settings.');
  return normaliseSettings(Array.isArray(inserted.data) ? inserted.data[0] : inserted.data);
}

async function updateSettings(input = {}) {
  const allowed = [
    'symbol', 'mt5_symbol', 'bot_enabled', 'auto_trading_enabled', 'test_mode', 'fixed_lot_size',
    'max_lot_cap', 'max_trades_per_day', 'pending_expiry_minutes', 'rr', 'one_active_trade_only',
    'cooldown_after_trade_minutes', 'scan_start_time', 'scan_end_time', 'enforce_trading_window',
    'sweep_mode', 'sweep_previous_day', 'sweep_asian', 'sweep_london', 'sweep_recent_swing',
    'sl_buffer_mode', 'magic_number'
  ];
  const patch = { updated_at: new Date().toISOString() };
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(input, key)) patch[key] = input[key];
  }
  if (patch.sweep_mode) patch.sweep_mode = String(patch.sweep_mode).toUpperCase();
  if (patch.sl_buffer_mode) patch.sl_buffer_mode = String(patch.sl_buffer_mode).toUpperCase();
  if (patch.fixed_lot_size !== undefined) patch.fixed_lot_size = round(clamp(patch.fixed_lot_size, 0.01, 100, 0.01), 2);
  if (patch.max_lot_cap !== undefined) patch.max_lot_cap = round(clamp(patch.max_lot_cap, 0.01, 100, 0.01), 2);
  if (patch.max_trades_per_day !== undefined) patch.max_trades_per_day = Math.round(clamp(patch.max_trades_per_day, 0, 50, 1));
  if (patch.pending_expiry_minutes !== undefined) patch.pending_expiry_minutes = Math.round(clamp(patch.pending_expiry_minutes, 5, 1440, 120));
  if (patch.rr !== undefined) patch.rr = round(clamp(patch.rr, 0.3, 5, 0.8), 2);
  if (patch.cooldown_after_trade_minutes !== undefined) patch.cooldown_after_trade_minutes = Math.round(clamp(patch.cooldown_after_trade_minutes, 0, 1440, 30));
  if (patch.magic_number !== undefined) patch.magic_number = Math.round(clamp(patch.magic_number, 1, 999999999, 270528));

  const res = await supabaseRequest('obfvg_settings', {
    method: 'PATCH',
    query: { singleton_key: 'eq.default' },
    body: patch
  });
  if (!res.ok) return res;
  return { ok: true, data: normaliseSettings(Array.isArray(res.data) ? res.data[0] : res.data) };
}

function normaliseCandle(row) {
  return {
    datetime: row.datetime,
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close)
  };
}

async function fetchTwelveDataCandles({ symbol, interval, outputsize, apiKey, timeZone }) {
  const url = new URL('https://api.twelvedata.com/time_series');
  url.searchParams.set('symbol', symbol);
  url.searchParams.set('interval', interval);
  url.searchParams.set('outputsize', String(outputsize));
  url.searchParams.set('apikey', apiKey);
  url.searchParams.set('timezone', timeZone || DEFAULT_TZ);
  url.searchParams.set('format', 'JSON');
  const res = await fetch(url);
  const json = await res.json();
  if (json?.status === 'error') throw new Error(json.message || 'Twelve Data error.');
  if (!json || !Array.isArray(json.values)) throw new Error('Twelve Data returned no candle values.');
  return json.values.map(normaliseCandle).filter((c) => Number.isFinite(c.close)).sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
}

function candleBody(c) { return Math.abs(Number(c.close) - Number(c.open)); }
function candleRange(c) { return Math.max(0, Number(c.high) - Number(c.low)); }
function average(values) {
  const clean = values.map(Number).filter(Number.isFinite);
  return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : 0;
}

function ema(values, period) {
  const clean = values.map(Number).filter(Number.isFinite);
  if (clean.length < period) return null;
  const k = 2 / (period + 1);
  let out = average(clean.slice(0, period));
  for (let i = period; i < clean.length; i += 1) out = (clean[i] * k) + (out * (1 - k));
  return out;
}

function determineBias(candles, label) {
  const clean = (candles || []).filter((c) => Number.isFinite(c.close));
  if (clean.length < 30) return { timeframe: label, bias: 'NEUTRAL', score: 0, reason: `${label} not enough candles.` };
  const closes = clean.map((c) => c.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, Math.min(50, clean.length - 1));
  const last = clean.at(-1);
  const prev = clean.at(-6) || clean.at(-2) || clean[0];
  const recentHigh = Math.max(...clean.slice(-12, -1).map((c) => c.high));
  const recentLow = Math.min(...clean.slice(-12, -1).map((c) => c.low));
  let bull = 0; let bear = 0; const reasons = [];
  if (ema20 !== null && last.close > ema20) bull += 1;
  if (ema20 !== null && last.close < ema20) bear += 1;
  if (ema50 !== null && last.close > ema50) bull += 1;
  if (ema50 !== null && last.close < ema50) bear += 1;
  if (ema20 !== null && ema50 !== null && ema20 > ema50) bull += 1;
  if (ema20 !== null && ema50 !== null && ema20 < ema50) bear += 1;
  if (last.close > prev.close) bull += 1;
  if (last.close < prev.close) bear += 1;
  if (last.close > recentHigh) { bull += 1; reasons.push('recent high broken'); }
  if (last.close < recentLow) { bear += 1; reasons.push('recent low broken'); }
  if (bull >= bear + 2) return { timeframe: label, bias: 'BULLISH', score: bull - bear, reason: `${label} bullish.` };
  if (bear >= bull + 2) return { timeframe: label, bias: 'BEARISH', score: bear - bull, reason: `${label} bearish.` };
  return { timeframe: label, bias: 'NEUTRAL', score: 0, reason: `${label} mixed.` };
}

function directionFromBias(h1, h4) {
  if (h1.bias === 'BULLISH' && h4.bias === 'BULLISH') return 'BUY';
  if (h1.bias === 'BEARISH' && h4.bias === 'BEARISH') return 'SELL';
  return null;
}

function timeParts(datetime) {
  const m = String(datetime || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return { date: m[1], hour: Number(m[2]), minute: Number(m[3]), minutes: Number(m[2]) * 60 + Number(m[3]) };
}

function previousDateString(localDate) {
  const d = new Date(`${localDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function candlesForDate(candles, dateText) {
  return candles.filter((c) => String(c.datetime).startsWith(dateText));
}

function rangeFor(candles) {
  const clean = candles.filter((c) => Number.isFinite(c.high) && Number.isFinite(c.low));
  if (!clean.length) return null;
  return { high: Math.max(...clean.map((c) => c.high)), low: Math.min(...clean.map((c) => c.low)) };
}

function buildSweepLevels(m5, settings, localDate) {
  const levels = [];
  const prevDate = previousDateString(localDate);
  if (settings.sweep_previous_day) {
    const r = rangeFor(candlesForDate(m5, prevDate));
    if (r) {
      levels.push({ source: 'Previous Day High', side: 'HIGH', price: r.high });
      levels.push({ source: 'Previous Day Low', side: 'LOW', price: r.low });
    }
  }
  if (settings.sweep_asian) {
    const asian = candlesForDate(m5, localDate).filter((c) => {
      const t = timeParts(c.datetime); return t && t.minutes >= 0 && t.minutes < 8 * 60;
    });
    const r = rangeFor(asian);
    if (r) {
      levels.push({ source: 'Asian High', side: 'HIGH', price: r.high });
      levels.push({ source: 'Asian Low', side: 'LOW', price: r.low });
    }
  }
  if (settings.sweep_london) {
    const london = candlesForDate(m5, localDate).filter((c) => {
      const t = timeParts(c.datetime); return t && t.minutes >= 8 * 60 && t.minutes < 12 * 60;
    });
    const r = rangeFor(london);
    if (r) {
      levels.push({ source: 'London High', side: 'HIGH', price: r.high });
      levels.push({ source: 'London Low', side: 'LOW', price: r.low });
    }
  }
  if (settings.sweep_recent_swing && m5.length > 60) {
    const base = m5.slice(-84, -12);
    const r = rangeFor(base);
    if (r) {
      levels.push({ source: 'Recent Swing High', side: 'HIGH', price: r.high });
      levels.push({ source: 'Recent Swing Low', side: 'LOW', price: r.low });
    }
  }
  const dedup = [];
  for (const l of levels) {
    if (!dedup.some((x) => Math.abs(x.price - l.price) < 0.05 && x.source === l.source)) dedup.push(l);
  }
  return dedup;
}

function sweepThreshold(settings) {
  if (settings.sweep_mode === 'AGGRESSIVE') return 0.25;
  if (settings.sweep_mode === 'STRICT') return 1.2;
  return 0.6;
}

function slBufferAmount(settings) {
  if (settings.sl_buffer_mode === 'OFF') return 0;
  if (settings.sl_buffer_mode === 'WIDE') return 1.2;
  return 0.6;
}

function findFvg(candles, start, end, direction) {
  const safeStart = Math.max(2, start);
  const safeEnd = Math.min(candles.length - 1, end);
  let best = null;
  for (let i = safeStart; i <= safeEnd; i += 1) {
    const a = candles[i - 2];
    const c = candles[i];
    if (direction === 'BUY' && a.high < c.low) {
      best = { low: a.high, high: c.low, start_index: i - 2, end_index: i, start_time: a.datetime, end_time: c.datetime };
    }
    if (direction === 'SELL' && a.low > c.high) {
      best = { low: c.high, high: a.low, start_index: i - 2, end_index: i, start_time: a.datetime, end_time: c.datetime };
    }
  }
  return best;
}

function findOrderBlock(candles, fromIndex, toIndex, direction) {
  for (let i = Math.min(toIndex, candles.length - 1); i >= Math.max(0, fromIndex); i -= 1) {
    const c = candles[i];
    if (direction === 'BUY' && c.close < c.open) return { low: c.low, high: c.high, time: c.datetime, index: i };
    if (direction === 'SELL' && c.close > c.open) return { low: c.low, high: c.high, time: c.datetime, index: i };
  }
  return null;
}

function zonesOverlap(aLow, aHigh, bLow, bHigh) {
  return Math.max(aLow, bLow) <= Math.min(aHigh, bHigh);
}

function findBestSetup({ m5, settings, localDate, direction, h1Bias, h4Bias }) {
  const decimals = getDecimals(settings.mt5_symbol || settings.symbol);
  const levels = buildSweepLevels(m5, settings, localDate);
  const threshold = sweepThreshold(settings);
  const avgRange = average(m5.slice(-60).map(candleRange)) || 1;
  const buffer = slBufferAmount(settings);
  const latest = m5.at(-1);
  const previous = m5.at(-2) || latest;
  const candidates = [];
  const lookbackStart = Math.max(10, m5.length - 96);
  const desiredLevelSide = direction === 'BUY' ? 'LOW' : 'HIGH';

  for (const level of levels.filter((l) => l.side === desiredLevelSide)) {
    for (let i = lookbackStart; i < m5.length - 3; i += 1) {
      const sweep = m5[i];
      let swept = false;
      let distance = 0;
      if (direction === 'BUY') {
        distance = level.price - sweep.low;
        swept = sweep.low < level.price - threshold && sweep.close > level.price;
      } else {
        distance = sweep.high - level.price;
        swept = sweep.high > level.price + threshold && sweep.close < level.price;
      }
      if (!swept) continue;

      let displacementIndex = -1;
      for (let j = i + 1; j <= Math.min(i + 7, m5.length - 2); j += 1) {
        const d = m5[j];
        const body = candleBody(d);
        const range = candleRange(d);
        const bullish = d.close > d.open && d.close > sweep.high;
        const bearish = d.close < d.open && d.close < sweep.low;
        const strong = body >= avgRange * 0.45 || range >= avgRange * 0.9;
        if (direction === 'BUY' && bullish && strong) { displacementIndex = j; break; }
        if (direction === 'SELL' && bearish && strong) { displacementIndex = j; break; }
      }
      if (displacementIndex < 0) continue;

      const fvg = findFvg(m5, i + 2, Math.min(displacementIndex + 3, m5.length - 2), direction);
      if (!fvg) continue;
      const ob = findOrderBlock(m5, Math.max(0, i - 5), displacementIndex, direction);
      if (!ob) continue;

      const confluence = zonesOverlap(fvg.low, fvg.high, ob.low, ob.high);
      const zoneLow = Math.min(fvg.low, ob.low);
      const zoneHigh = Math.max(fvg.high, ob.high);

      let pullbackIndex = -1;
      for (let p = Math.max(fvg.end_index + 1, displacementIndex + 1); p < m5.length - 1; p += 1) {
        const c = m5[p];
        const touches = c.low <= zoneHigh && c.high >= zoneLow;
        if (touches) { pullbackIndex = p; }
      }
      if (pullbackIndex < 0) continue;

      const reaction = m5[pullbackIndex + 1] || latest;
      const buyReaction = direction === 'BUY' && reaction.close > reaction.open && reaction.close > (m5[pullbackIndex].close || reaction.open);
      const sellReaction = direction === 'SELL' && reaction.close < reaction.open && reaction.close < (m5[pullbackIndex].close || reaction.open);
      if (!buyReaction && !sellReaction) continue;

      const entryPad = Math.max(0.1, avgRange * 0.05);
      const entry = direction === 'BUY' ? reaction.high + entryPad : reaction.low - entryPad;
      const anchor = direction === 'BUY'
        ? Math.min(sweep.low, ob.low, fvg.low)
        : Math.max(sweep.high, ob.high, fvg.high);
      const stop = direction === 'BUY' ? anchor - buffer : anchor + buffer;
      const risk = Math.abs(entry - stop);
      if (risk <= 0.1) continue;
      const tp = direction === 'BUY' ? entry + (risk * settings.rr) : entry - (risk * settings.rr);

      // Avoid chasing if price has already passed the pending stop entry.
      if (direction === 'BUY' && latest.close >= entry) continue;
      if (direction === 'SELL' && latest.close <= entry) continue;

      const stopTooWide = risk > 30;
      if (stopTooWide) continue;

      let quality = 60;
      if (confluence) quality += 12;
      if (settings.sweep_mode === 'STRICT') quality += 4;
      if (Math.abs(distance) >= threshold * 1.5) quality += 6;
      if (candleBody(m5[displacementIndex]) >= avgRange * 0.7) quality += 6;
      if (reaction.datetime === previous.datetime || reaction.datetime === latest.datetime) quality += 4;
      quality = Math.min(100, quality);

      candidates.push({
        direction,
        order_type: direction === 'BUY' ? 'BUY_STOP' : 'SELL_STOP',
        entry: round(entry, decimals),
        stop_loss: round(stop, decimals),
        take_profit: round(tp, decimals),
        stop_distance: round(risk, decimals),
        setup_quality: quality,
        h1_bias: h1Bias.bias,
        h4_bias: h4Bias.bias,
        sweep_mode: settings.sweep_mode,
        sweep_source: level.source,
        sweep_direction: direction === 'BUY' ? 'Low swept' : 'High swept',
        swept_level_price: round(level.price, decimals),
        sweep_time: sweep.datetime,
        sweep_distance: round(Math.abs(distance), decimals),
        displacement_followed: true,
        fvg_created: true,
        ob_found: true,
        fvg_low: round(fvg.low, decimals),
        fvg_high: round(fvg.high, decimals),
        ob_low: round(ob.low, decimals),
        ob_high: round(ob.high, decimals),
        zone_low: round(zoneLow, decimals),
        zone_high: round(zoneHigh, decimals),
        reaction_time: reaction.datetime,
        sl_anchor_type: direction === 'BUY' ? 'Swept Low / OB-FVG Structure' : 'Swept High / OB-FVG Structure',
        sl_anchor_price: round(anchor, decimals),
        sl_buffer_mode: settings.sl_buffer_mode,
        sl_buffer_amount: round(buffer, decimals),
        raw: { level, sweep, displacement: m5[displacementIndex], fvg, ob, reaction, confluence, avgRange: round(avgRange, decimals) }
      });
    }
  }

  candidates.sort((a, b) => (b.setup_quality - a.setup_quality) || String(b.sweep_time).localeCompare(String(a.sweep_time)));
  return { setup: candidates[0] || null, levels, candidates: candidates.slice(0, 5) };
}

async function getRecentIdeas(limit = 50) {
  const res = await supabaseRequest('obfvg_ideas', { query: { select: '*', order: 'created_at.desc', limit: String(limit) } });
  return res.ok ? res.data || [] : [];
}

async function getRecentScans(limit = 50) {
  const res = await supabaseRequest('obfvg_scans', { query: { select: '*', order: 'created_at.desc', limit: String(limit) } });
  return res.ok ? res.data || [] : [];
}

async function activeTradeExists() {
  const activeIdea = await supabaseRequest('obfvg_ideas', {
    query: { select: 'id,status,created_at,direction,entry,stop_loss,take_profit', status: 'in.(PENDING,SENT_TO_MT5,ORDER_PLACED,TRIGGERED)', limit: '1' }
  });
  if (activeIdea.ok && Array.isArray(activeIdea.data) && activeIdea.data.length) return { active: true, source: 'idea', item: activeIdea.data[0] };
  const activeBridge = await supabaseRequest('obfvg_bridge_trade_ideas', {
    query: { select: '*', status: 'in.(PENDING,SEEN,ACCEPTED,EXECUTING,ORDER_PLACED,EXECUTED)', limit: '1' }
  });
  if (activeBridge.ok && Array.isArray(activeBridge.data) && activeBridge.data.length) return { active: true, source: 'bridge', item: activeBridge.data[0] };
  return { active: false };
}

async function countTradesToday(localDate) {
  const res = await supabaseRequest('obfvg_ideas', { query: { select: 'id', local_date: `eq.${localDate}` } });
  if (!res.ok || !Array.isArray(res.data)) return 0;
  return res.data.length;
}

async function isCooling(settings) {
  if (!settings.cooldown_after_trade_minutes) return { active: false };
  const res = await supabaseRequest('obfvg_ideas', {
    query: { select: 'id,created_at,closed_at,outcome,status', order: 'created_at.desc', limit: '1' }
  });
  const latest = res.ok && Array.isArray(res.data) ? res.data[0] : null;
  if (!latest) return { active: false };
  const baseTime = latest.closed_at || latest.created_at;
  const elapsed = (Date.now() - new Date(baseTime).getTime()) / 60000;
  const remaining = Math.ceil(settings.cooldown_after_trade_minutes - elapsed);
  return { active: remaining > 0, remaining_minutes: Math.max(0, remaining), latest };
}

function expiryIso(minutes) {
  return new Date(Date.now() + (Number(minutes || 120) * 60000)).toISOString();
}

async function createIdeaAndMaybeBridge(setup, settings, localParts) {
  const lot = round(Math.min(settings.fixed_lot_size, settings.max_lot_cap), 2);
  const expiresAt = expiryIso(settings.pending_expiry_minutes);
  const ideaBody = {
    app_timezone: process.env.APP_TIMEZONE || DEFAULT_TZ,
    local_date: localParts.localDate,
    local_time: localParts.localTime,
    local_hour: localParts.hourNumber,
    local_minute: localParts.minuteNumber,
    symbol: settings.symbol,
    mt5_symbol: settings.mt5_symbol,
    direction: setup.direction,
    order_type: setup.order_type,
    setup_quality: setup.setup_quality,
    status: settings.test_mode ? 'TEST_LOGGED' : (!settings.auto_trading_enabled ? 'CREATED' : 'PENDING'),
    h1_bias: setup.h1_bias,
    h4_bias: setup.h4_bias,
    sweep_mode: setup.sweep_mode,
    sweep_source: setup.sweep_source,
    sweep_direction: setup.sweep_direction,
    swept_level_price: setup.swept_level_price,
    sweep_time: setup.sweep_time,
    sweep_distance: setup.sweep_distance,
    displacement_followed: setup.displacement_followed,
    fvg_created: setup.fvg_created,
    ob_found: setup.ob_found,
    fvg_low: setup.fvg_low,
    fvg_high: setup.fvg_high,
    ob_low: setup.ob_low,
    ob_high: setup.ob_high,
    zone_low: setup.zone_low,
    zone_high: setup.zone_high,
    reaction_time: setup.reaction_time,
    sl_anchor_type: setup.sl_anchor_type,
    sl_anchor_price: setup.sl_anchor_price,
    sl_buffer_mode: setup.sl_buffer_mode,
    sl_buffer_amount: setup.sl_buffer_amount,
    entry: setup.entry,
    stop_loss: setup.stop_loss,
    take_profit: setup.take_profit,
    stop_distance: setup.stop_distance,
    rr: settings.rr,
    lot_size: lot,
    max_lot_cap: settings.max_lot_cap,
    expires_at: expiresAt,
    raw: setup.raw
  };
  const created = await supabaseRequest('obfvg_ideas', { method: 'POST', body: ideaBody });
  if (!created.ok) throw new Error(created.error || 'Could not create idea.');
  const idea = Array.isArray(created.data) ? created.data[0] : created.data;

  if (settings.test_mode) {
    return { idea, bridge: { skipped: true, reason: 'Test Mode ON. Idea logged only.' } };
  }
  if (!settings.auto_trading_enabled) {
    return { idea, bridge: { skipped: true, reason: 'Auto Trading OFF. Idea logged only.' } };
  }

  const bridgeBody = {
    source_idea_id: idea.id,
    symbol: settings.mt5_symbol,
    side: setup.direction,
    order_type: setup.order_type,
    entry: setup.entry,
    stop_loss: setup.stop_loss,
    take_profit: setup.take_profit,
    rr: settings.rr,
    lot_size: lot,
    expiry_minutes: settings.pending_expiry_minutes,
    expires_at: expiresAt,
    magic_number: settings.magic_number,
    status: 'PENDING',
    raw: { idea_id: idea.id, setup }
  };
  const bridge = await supabaseRequest('obfvg_bridge_trade_ideas', { method: 'POST', body: bridgeBody });
  if (!bridge.ok) throw new Error(bridge.error || 'Could not create bridge trade.');
  const bridgeTrade = Array.isArray(bridge.data) ? bridge.data[0] : bridge.data;
  await supabaseRequest('obfvg_ideas', {
    method: 'PATCH',
    query: { id: `eq.${idea.id}` },
    body: { bridge_trade_id: bridgeTrade.id, status: 'SENT_TO_MT5', updated_at: new Date().toISOString() }
  });
  return { idea: { ...idea, bridge_trade_id: bridgeTrade.id, status: 'SENT_TO_MT5' }, bridge: bridgeTrade };
}

async function logScan(body) {
  const res = await supabaseRequest('obfvg_scans', { method: 'POST', body });
  return res.ok ? (Array.isArray(res.data) ? res.data[0] : res.data) : null;
}

async function runScan() {
  const timeZone = process.env.APP_TIMEZONE || DEFAULT_TZ;
  const apiKey = process.env.TWELVEDATA_API_KEY;
  const settings = await getSettings();
  const localParts = getLocalParts(new Date(), timeZone);
  const baseScan = {
    app_timezone: timeZone,
    local_date: localParts.localDate,
    local_time: localParts.localTime,
    local_hour: localParts.hourNumber,
    local_minute: localParts.minuteNumber,
    symbol: settings.symbol,
    mt5_symbol: settings.mt5_symbol
  };

  if (!settings.bot_enabled) {
    await logScan({ ...baseScan, state: 'BOT_OFF', reason: 'Bot switch is OFF.' });
    return { ok: true, app_name: APP_NAME, state: 'BOT_OFF', reason: 'Bot switch is OFF.', settings };
  }
  if (!isWithinWindow(localParts, settings)) {
    await logScan({ ...baseScan, state: 'OUTSIDE_WINDOW', reason: 'Outside selected trading window.' });
    return { ok: true, app_name: APP_NAME, state: 'OUTSIDE_WINDOW', reason: 'Outside selected trading window.', settings };
  }
  if (!apiKey) {
    await logScan({ ...baseScan, state: 'NO_API_KEY', reason: 'Missing TWELVEDATA_API_KEY.' });
    return { ok: false, app_name: APP_NAME, state: 'NO_API_KEY', reason: 'Missing TWELVEDATA_API_KEY.', settings };
  }
  if (settings.max_trades_per_day <= 0) {
    await logScan({ ...baseScan, state: 'MAX_TRADES_ZERO', reason: 'Max trades per day is 0.' });
    return { ok: true, app_name: APP_NAME, state: 'MAX_TRADES_ZERO', reason: 'Max trades per day is 0.', settings };
  }
  const dayCount = await countTradesToday(localParts.localDate);
  if (dayCount >= settings.max_trades_per_day) {
    await logScan({ ...baseScan, state: 'MAX_TRADES_REACHED', reason: `Max trades per day reached: ${dayCount}/${settings.max_trades_per_day}.` });
    return { ok: true, app_name: APP_NAME, state: 'MAX_TRADES_REACHED', reason: `Max trades per day reached: ${dayCount}/${settings.max_trades_per_day}.`, settings, trades_today: dayCount };
  }
  if (settings.one_active_trade_only) {
    const active = await activeTradeExists();
    if (active.active) {
      await logScan({ ...baseScan, state: 'ACTIVE_TRADE_EXISTS', reason: 'One active trade only is ON and a setup/order is already active.', raw: active });
      return { ok: true, app_name: APP_NAME, state: 'ACTIVE_TRADE_EXISTS', reason: 'One active trade only is ON and a setup/order is already active.', active, settings };
    }
  }
  const cooling = await isCooling(settings);
  if (cooling.active) {
    await logScan({ ...baseScan, state: 'COOLDOWN', reason: `Cooldown active. ${cooling.remaining_minutes} minutes remaining.`, raw: cooling });
    return { ok: true, app_name: APP_NAME, state: 'COOLDOWN', reason: `Cooldown active. ${cooling.remaining_minutes} minutes remaining.`, cooling, settings };
  }

  const [m5, h1] = await Promise.all([
    fetchTwelveDataCandles({ symbol: settings.symbol, interval: '5min', outputsize: 500, apiKey, timeZone }),
    fetchTwelveDataCandles({ symbol: settings.symbol, interval: '1h', outputsize: 220, apiKey, timeZone })
  ]);
  const h4 = buildH4FromH1(h1);
  const h1Bias = determineBias(h1.slice(0, -1), 'H1');
  const h4Bias = determineBias(h4.slice(0, -1), 'H4');
  const direction = directionFromBias(h1Bias, h4Bias);
  const currentPrice = m5.at(-1)?.close || null;

  if (!direction) {
    await logScan({ ...baseScan, state: 'BIAS_NOT_ALIGNED', reason: `H1=${h1Bias.bias}, H4=${h4Bias.bias}. No trade.`, h1_bias: h1Bias.bias, h4_bias: h4Bias.bias, current_price: currentPrice, raw: { h1Bias, h4Bias } });
    return { ok: true, app_name: APP_NAME, state: 'BIAS_NOT_ALIGNED', reason: `H1=${h1Bias.bias}, H4=${h4Bias.bias}. No trade.`, h1Bias, h4Bias, settings };
  }

  const setupResult = findBestSetup({ m5, settings, localDate: localParts.localDate, direction, h1Bias, h4Bias });
  if (!setupResult.setup) {
    await logScan({ ...baseScan, state: 'NO_SETUP', reason: 'No full OB/FVG sweep setup found.', h1_bias: h1Bias.bias, h4_bias: h4Bias.bias, selected_direction: direction, current_price: currentPrice, raw: { levels: setupResult.levels, candidates: setupResult.candidates, h1Bias, h4Bias } });
    return { ok: true, app_name: APP_NAME, state: 'NO_SETUP', reason: 'No full OB/FVG sweep setup found.', h1Bias, h4Bias, direction, levels: setupResult.levels, candidates: setupResult.candidates, settings };
  }

  await logScan({ ...baseScan, state: 'SETUP_FOUND', reason: 'Valid OB/FVG sweep setup found.', h1_bias: h1Bias.bias, h4_bias: h4Bias.bias, selected_direction: direction, setup_quality: setupResult.setup.setup_quality, current_price: currentPrice, raw: { setup: setupResult.setup, levels: setupResult.levels } });
  const created = await createIdeaAndMaybeBridge(setupResult.setup, settings, localParts);
  return { ok: true, app_name: APP_NAME, state: 'SETUP_FOUND', trade_idea: { created: true, setup: setupResult.setup, ...created }, settings };
}

function buildH4FromH1(h1) {
  const groups = new Map();
  for (const c of h1 || []) {
    const t = timeParts(c.datetime);
    if (!t) continue;
    const bucketHour = Math.floor(t.hour / 4) * 4;
    const key = `${t.date} ${String(bucketHour).padStart(2, '0')}:00:00`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return Array.from(groups.entries()).map(([datetime, candles]) => {
    const sorted = candles.slice().sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
    return {
      datetime,
      open: sorted[0].open,
      high: Math.max(...sorted.map((c) => c.high)),
      low: Math.min(...sorted.map((c) => c.low)),
      close: sorted.at(-1).close
    };
  }).sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
}

async function buildAdvisor() {
  const ideas = await getRecentIdeas(200);
  const closed = ideas.filter((i) => ['WIN', 'LOSS', 'EXPIRED', 'NOT_TRIGGERED', 'EXPIRED / NOT_TRIGGERED'].includes(String(i.outcome || i.status || '').toUpperCase()) || ['WON', 'LOST'].includes(String(i.status || '').toUpperCase()));
  const wins = ideas.filter((i) => String(i.outcome || i.status).toUpperCase() === 'WIN' || String(i.status).toUpperCase() === 'WON').length;
  const losses = ideas.filter((i) => String(i.outcome || i.status).toUpperCase() === 'LOSS' || String(i.status).toUpperCase() === 'LOST').length;
  const expired = ideas.filter((i) => String(i.outcome || i.status).toUpperCase().includes('EXPIRED')).length;
  const triggered = wins + losses;
  const recommendations = [];
  if (ideas.length < 30) recommendations.push('Not enough sample yet. Keep collecting data before changing strategy settings.');
  if (triggered >= 10) recommendations.push(`Triggered win rate: ${Math.round((wins / triggered) * 100)}% from ${triggered} closed triggered trades.`);
  const bySweep = groupStats(ideas, 'sweep_source');
  const bestSweep = bySweep.find((x) => x.triggered >= 3);
  if (bestSweep) recommendations.push(`${bestSweep.key} is currently the best sweep source: ${bestSweep.wins}/${bestSweep.triggered} wins.`);
  const bufferSaved = ideas.filter((i) => i.no_buffer_sl_would_hit === true && String(i.outcome).toUpperCase() === 'WIN').length;
  if (bufferSaved > 0) recommendations.push(`SL buffer appears useful: ${bufferSaved} winning trade(s) would have been stopped without buffer.`);
  return { sample: ideas.length, closed: closed.length, wins, losses, expired, triggered, win_rate: triggered ? Math.round((wins / triggered) * 100) : null, recommendations, by_sweep_source: bySweep };
}

function groupStats(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = r[key] || 'Unknown';
    if (!map.has(k)) map.set(k, { key: k, wins: 0, losses: 0, expired: 0, triggered: 0, total: 0 });
    const g = map.get(k); g.total += 1;
    const status = String(r.outcome || r.status || '').toUpperCase();
    if (status === 'WIN' || status === 'WON') { g.wins += 1; g.triggered += 1; }
    if (status === 'LOSS' || status === 'LOST') { g.losses += 1; g.triggered += 1; }
    if (status.includes('EXPIRED')) g.expired += 1;
  }
  return Array.from(map.values()).sort((a, b) => (b.triggered ? b.wins / b.triggered : 0) - (a.triggered ? a.wins / a.triggered : 0));
}

module.exports = {
  APP_NAME,
  DEFAULT_TZ,
  corsHeaders,
  response,
  supabaseRequest,
  getSettings,
  updateSettings,
  getLocalParts,
  getRecentIdeas,
  getRecentScans,
  runScan,
  buildAdvisor,
  round
};
