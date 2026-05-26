const { response, corsHeaders, getRecentIdeas, getRecentScans, buildAdvisor } = require('./shared/obFvgEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  try {
    const limit = Math.max(10, Math.min(500, Number(event.queryStringParameters?.limit || 100)));
    const [ideas, scans, advisor] = await Promise.all([getRecentIdeas(limit), getRecentScans(limit), buildAdvisor()]);
    return response(200, { ok: true, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', advisor, recent_ideas: ideas, recent_scans: scans });
  } catch (error) {
    return response(500, { ok: false, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', error: error.message || String(error) });
  }
};
