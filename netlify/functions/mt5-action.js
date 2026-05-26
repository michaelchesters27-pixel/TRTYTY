const { response, corsHeaders, supabaseRequest } = require('./shared/obFvgEngine');

function tokenOk(event) {
  const expected = process.env.BRIDGE_API_KEY || process.env.BRIDGE_API_TOKEN || 'change_this_token';
  const got = event.headers['x-bridge-token'] || event.headers['X-Bridge-Token'] || event.queryStringParameters?.token;
  return String(got || '') === String(expected || '');
}

async function getBridgeTrade(id) {
  const q = await supabaseRequest('obfvg_bridge_trade_ideas', { query: { select: '*', id: `eq.${id}`, limit: '1' } });
  return q.ok && Array.isArray(q.data) && q.data.length ? q.data[0] : null;
}

async function patchIdeaForAction(bridgeTrade, action, body) {
  if (!bridgeTrade?.source_idea_id) return;
  const now = new Date().toISOString();
  const patch = { updated_at: now };
  if (action === 'ORDER_PLACED') { patch.status = 'ORDER_PLACED'; patch.mt5_ticket = body.ticket || null; }
  if (action === 'EXECUTED') { patch.status = 'TRIGGERED'; patch.triggered_at = now; patch.mt5_ticket = body.ticket || null; patch.mt5_position_id = body.position_id || null; }
  if (action === 'REJECTED' || action === 'ERROR') { patch.status = 'REJECTED'; patch.notes = body.error_message || 'MT5 rejected/order error.'; }
  if (action === 'EXPIRED') { patch.status = 'EXPIRED'; patch.outcome = 'EXPIRED'; patch.outcome_at = now; }
  if (action === 'CANCELLED') { patch.status = 'CANCELLED'; patch.outcome = 'CANCELLED'; patch.outcome_at = now; }
  if (action === 'WIN') { patch.status = 'WON'; patch.outcome = 'WIN'; patch.outcome_at = now; patch.closed_at = now; patch.profit = body.profit ?? null; }
  if (action === 'LOSS') { patch.status = 'LOST'; patch.outcome = 'LOSS'; patch.outcome_at = now; patch.closed_at = now; patch.profit = body.profit ?? null; }
  if (Object.keys(patch).length > 1) {
    await supabaseRequest('obfvg_ideas', { method: 'PATCH', query: { id: `eq.${bridgeTrade.source_idea_id}` }, body: patch });
  }
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'Method not allowed.' });
  if (!tokenOk(event)) return response(401, { ok: false, error: 'Bad bridge token.' });

  try {
    const rawBody = event.body ? String(event.body).replace(/\u0000/g, '').trim() : '{}';
    const body = rawBody ? JSON.parse(rawBody) : {};
    const id = body.id;
    const action = String(body.action || '').toUpperCase();
    if (!id || !action) return response(400, { ok: false, error: 'Missing id/action.' });

    const now = new Date().toISOString();
    const patch = { updated_at: now };
    if (action === 'ACCEPTED') { patch.status = 'ACCEPTED'; patch.accepted_at = now; }
    if (action === 'EXECUTING') { patch.status = 'EXECUTING'; }
    if (action === 'ORDER_PLACED') { patch.status = 'ORDER_PLACED'; patch.executed_at = now; patch.ticket = body.ticket || null; patch.executed_price = body.executed_price ?? null; patch.executed_lot = body.executed_lot ?? null; }
    if (action === 'EXECUTED') { patch.status = 'EXECUTED'; patch.executed_at = now; patch.ticket = body.ticket || null; patch.position_id = body.position_id || null; patch.executed_price = body.executed_price ?? null; patch.executed_lot = body.executed_lot ?? null; }
    if (action === 'REJECTED') { patch.status = 'REJECTED'; patch.rejected_at = now; patch.error_message = body.error_message || null; }
    if (action === 'ERROR') { patch.status = 'ERROR'; patch.rejected_at = now; patch.error_message = body.error_message || 'EA execution error'; }
    if (action === 'EXPIRED') { patch.status = 'EXPIRED'; patch.expired_at = now; }
    if (action === 'CANCELLED') { patch.status = 'CANCELLED'; patch.rejected_at = now; }
    if (action === 'WIN' || action === 'LOSS') { patch.status = action; patch.closed_at = now; patch.profit = body.profit ?? null; patch.position_id = body.position_id || null; }

    const result = await supabaseRequest('obfvg_bridge_trade_ideas', { method: 'PATCH', query: { id: `eq.${id}` }, body: patch });
    const bridgeTrade = await getBridgeTrade(id);
    await patchIdeaForAction(bridgeTrade, action, body);

    const logResult = await supabaseRequest('obfvg_bridge_execution_logs', { method: 'POST', body: { bridge_trade_id: id, action, message: body.error_message || null, raw: body } });
    return response(result.ok ? 200 : 500, { ok: result.ok, action, result: result.data, error: result.error || null, log_error: logResult.ok ? null : logResult.error });
  } catch (error) {
    return response(500, { ok: false, error: error.message || String(error) });
  }
};
