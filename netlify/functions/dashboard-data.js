const { response, corsHeaders, supabaseRequest } = require('./shared/obFvgEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  try {
    const [bridge, logs] = await Promise.all([
      supabaseRequest('obfvg_bridge_trade_ideas', { query: { select: '*', order: 'created_at.desc', limit: '50' } }),
      supabaseRequest('obfvg_bridge_execution_logs', { query: { select: '*', order: 'created_at.desc', limit: '50' } })
    ]);
    return response(200, { ok: true, bridge: bridge.ok ? bridge.data : [], logs: logs.ok ? logs.data : [], errors: { bridge: bridge.ok ? null : bridge.error, logs: logs.ok ? null : logs.error } });
  } catch (error) {
    return response(500, { ok: false, error: error.message || String(error) });
  }
};
