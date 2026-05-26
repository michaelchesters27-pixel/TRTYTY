const { response, corsHeaders, runScan } = require('./shared/obFvgEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  try {
    const result = await runScan();
    return response(result.ok ? 200 : 500, result);
  } catch (error) {
    return response(500, { ok: false, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', error: error.message || String(error) });
  }
};

// Netlify Scheduled Function: runs every 5 minutes when scheduled functions are enabled.
exports.config = { schedule: '*/5 * * * *' };
