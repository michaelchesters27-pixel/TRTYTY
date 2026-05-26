const { response, corsHeaders, getSettings, updateSettings } = require('./shared/obFvgEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  try {
    if (event.httpMethod === 'GET') {
      const settings = await getSettings();
      return response(200, { ok: true, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', settings });
    }
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'Method not allowed.' });
    const body = event.body ? JSON.parse(String(event.body).replace(/\u0000/g, '').trim()) : {};
    const result = await updateSettings(body);
    return response(result.ok ? 200 : 500, { ok: result.ok, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', settings: result.data || null, error: result.error || null });
  } catch (error) {
    return response(500, { ok: false, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', error: error.message || String(error) });
  }
};
