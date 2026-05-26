# XAUUSD OB/FVG Sweep Auto Engine V1

Separate MT5 auto-trading bot for XAUUSD using:

- H4/H1 bias
- Liquidity sweep first
- Displacement after sweep
- Fresh FVG created by displacement
- Supporting order block aligned with/inside/near the FVG
- Pullback into OB/FVG zone
- Reaction candle confirmation
- Pending BUY STOP / SELL STOP only
- Structural SL with adjustable buffer
- TP by selected RR
- Adjustable fixed lot size
- Adjustable max trades per day
- Adjustable pending expiry
- Test Mode switch
- Full sweep/SL/bridge/result logging

## V1 rules

V1 stays simple:

- XAUUSD first
- Auto Trading is the main mode
- Test Mode is available
- No market entries
- No live runner in V1
- No news filter
- No spread filter by default
- No automatic self-changing strategy
- Learning panel gives recommendations only

## Files

```text
public/index.html                 Dashboard/admin panel
netlify/functions/scan.js          Manual/scheduled scanner endpoint
netlify/functions/status.js        Dashboard status endpoint
netlify/functions/settings.js      Settings GET/POST endpoint
netlify/functions/history.js       Ideas/scans/history endpoint
netlify/functions/dashboard-data.js Bridge queue endpoint
netlify/functions/mt5-poll.js      MT5 EA polling endpoint
netlify/functions/mt5-action.js    MT5 EA status reporting endpoint
netlify/functions/shared/obFvgEngine.js Core strategy/backend logic
supabase/schema.sql                Fresh Supabase schema
mt5/OBFVGBridgeEA.mq5              MT5 Expert Advisor bridge
```

## Supabase setup

1. Create a new Supabase project.
2. Open SQL Editor.
3. Run the full contents of:

```text
supabase/schema.sql
```

4. Copy your Project URL and service role key.

## Netlify environment variables

Add these to the new Netlify project:

```text
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
TWELVEDATA_API_KEY=your_twelve_data_api_key
APP_TIMEZONE=Europe/London
DEFAULT_SYMBOL=XAU/USD
DEFAULT_MT5_SYMBOL=XAUUSD
BRIDGE_API_KEY=choose_a_private_token
```

`BRIDGE_API_KEY` must match the `BridgeApiToken` input in the MT5 EA.

## Dashboard controls

The dashboard lets you adjust:

- Bot ON/OFF
- Auto Trading ON/OFF
- Test Mode ON/OFF
- Lot size
- Max lot cap
- Max trades per day
- Pending expiry minutes
- RR
- Sweep mode: AGGRESSIVE / NORMAL / STRICT
- Sweep sources: previous day, Asian, London, recent swing
- SL buffer: OFF / NORMAL / WIDE
- One active trade only
- Cooldown after trade
- Optional trading window
- Magic Number

## Recommended first test settings

```text
Test Mode: ON
Auto Trading: ON available, but Test Mode blocks placement
Lot Size: 0.01
Max Lot Cap: 0.01
Max Trades Per Day: 1
Pending Expiry: 120 minutes
RR: 0.8
Sweep Mode: NORMAL
SL Buffer: NORMAL
One Active Trade Only: ON
```

After the dashboard proves it creates sensible ideas, turn Test Mode OFF while using a demo account.

## MT5 setup

1. Open MT5 desktop.
2. File > Open Data Folder.
3. Open `MQL5/Experts`.
4. Copy in:

```text
mt5/OBFVGBridgeEA.mq5
```

5. Restart MT5 or refresh Expert Advisors in Navigator.
6. Open XAUUSD/GOLD chart.
7. Drag `OBFVGBridgeEA` onto the chart.
8. Set:

```text
BridgeBaseUrl = your Netlify site URL
BridgeApiToken = same value as BRIDGE_API_KEY
SymbolOverride = your broker's gold symbol if needed, e.g. XAUUSD / GOLD / XAUUSD.r
AutoExecute = true
FixedLot = 0.01
MagicNumber = same as dashboard, default 270528
```

9. Tools > Options > Expert Advisors.
10. Tick `Allow WebRequest for listed URL`.
11. Add your Netlify site URL.
12. Turn MT5 AutoTrading ON.

## Important

Netlify/Supabase can scan in the background, but MT5 must be open and connected for automatic trade placement. If the laptop is closed, use a VPS.

## Endpoints

```text
/api/status
/api/scan
/api/settings
/api/history
/api/dashboard-data
/api/mt5-poll
/api/mt5-action
```

Manual test after deploy:

```text
https://your-site.netlify.app/api/status
https://your-site.netlify.app/api/scan
```
