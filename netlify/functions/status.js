const { response, corsHeaders, getSettings, getLocalParts, getRecentIdeas, getRecentScans, buildAdvisor, DEFAULT_TZ } = require('./shared/obFvgEngine');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  try {
    const timeZone = process.env.APP_TIMEZONE || DEFAULT_TZ;
    const localParts = getLocalParts(new Date(), timeZone);
    const [settings, ideas, scans, advisor] = await Promise.all([
      getSettings(),
      getRecentIdeas(30),
      getRecentScans(30),
      buildAdvisor()
    ]);
    return response(200, {
      ok: true,
      app_name: 'XAUUSD OB/FVG Sweep Auto Engine',
      app_timezone: timeZone,
      local_date: localParts.localDate,
      local_time: localParts.localTime,
      settings,
      latest_idea: ideas[0] || null,
      latest_scan: scans[0] || null,
      recent_ideas: ideas,
      recent_scans: scans,
      advisor
    });
  } catch (error) {
    return response(500, { ok: false, app_name: 'XAUUSD OB/FVG Sweep Auto Engine', error: error.message || String(error) });
  }
};
