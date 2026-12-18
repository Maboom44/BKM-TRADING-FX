# BKM TRADING FX

A live trading-style workspace with Deriv public market candles and quotes, a searchable market picker, chart tools, alerts, and rule-based signal bots. Optional Deriv OAuth connects demo or real Options accounts for balance display, manually confirmed Rise/Fall contracts, and an explicitly authorized bot on the separate AI BOT page.

## Run on Windows / VS Code

1. Open this folder in VS Code.
2. In the terminal, install the dependencies:

   ```powershell
   npm.cmd install
   ```

3. Start the website:

   ```powershell
   npm.cmd start
   ```

4. Open `http://localhost:4000` in your browser.

The public market feed connects automatically when the page loads. Internet access is required for the market feed and chart library. To use Deriv account features, copy `.env.example` to `.env`, set `DERIV_CLIENT_ID`, and set `DERIV_REDIRECT_URI` to the exact callback registered for your Deriv OAuth application (`http://localhost:4000/api/auth/deriv/callback` for this local setup). The OAuth app must have the `trade` permission. Keep `.env` private and never commit it. The client ID previously configured for this workspace is stored in the ignored local `.env` file.

If PowerShell blocks `npm`, use `npm.cmd` as shown above.

## Tools and limits

- Search all markets returned by Deriv's public feed and filter by derived, forex, stock indices, commodities, or cryptocurrencies. The picker includes available pairs such as ETH/USD and Gold/USD, including closed markets.
- Live tick subscriptions request every forex pair returned by Deriv's public feed and keep their picker quotes current. Selecting any supported market requests its own live chart; stale or unavailable prices remain blank and the chart status reflects feed availability.
- Stocks, ETFs, CFDs, and Options link to Deriv's official product pages. The public Options feed does not include CFD-only markets such as individual stocks, ETFs, US Oil, or UK Brent Oil, so BKM does not display fabricated quotes for them.
- Choose **Log in** to authorize BKM on Deriv's official OAuth page. Deriv redirects back to the page you started from, and BKM automatically connects the demo account when available. Choose a real account from the account selector if desired; selecting it requires confirmation. **Create Deriv account** opens Deriv's signup page in a separate tab; after signup, return to BKM and log in to authorize the connection. BKM never collects your Deriv password. Login only connects your account; it does not start the bot or place orders.
- The main trading ticket includes a compact candlestick preview synced to the selected market and timeframe, and requests a live Deriv proposal for Rise/Fall only. Review the quote, then separately confirm every purchase; real-account confirmations clearly warn that real funds will be spent. Other displayed trade types do not place orders.
- The **AI BOT** page provides a rule-based EMA 9/21, RSI 14, and Bollinger 20/2 consensus on one-minute candles. In manual mode it only monitors signals; each trade still requires a fresh quote and a separate confirmation. In automatic mode it can place Rise/Fall trades after completed-candle BUY/SELL consensus, subject to the selected run limits. Even/Odd contracts are not supported by this strategy.
- Starting automatic trading always requires an additional confirmation. For a real account, you must also check the unchecked-by-default real-risk authorization. Each purchase must be confirmed by Deriv before the bot proceeds, and the bot waits for a contract to settle before considering another trade.
- The bot's daily loss guard, configured loss limit, and unresolved-contract records are stored in this browser, per Deriv account. The loss limit can be lowered during a local day, but not raised until the next day. Only this bot's realized contract P/L is tracked; activity in other apps, browsers, and devices is not included. The guard is not server-enforced or guaranteed, so monitor your account and do not rely on it as a substitute for personal risk controls. If a purchase result is uncertain, the bot locks further orders until you verify Deriv activity.
- Trade history and the current-run counter reset when the page is reloaded; the browser-local daily P/L and open-contract guard persist. Do not clear site storage while a bot contract is open.
- OAuth access tokens remain server-side in memory and are cleared when the server restarts; reconnect after a restart. Disconnect from the account card to clear the local session.
- Chart styles: candlestick, OHLC bars, line, and area. Intervals: 1m, 5m, 15m, 30m, 1h, 4h, and 1D.
- Open the live chart at **/chart.html** for the three-panel Deriv workspace: contract categories, market search, candle/bar/line/area styles, timeframe controls, EMA/SMA/Bollinger/RSI indicators, drawing tools, screenshots, reset zoom, fullscreen, demo/real account display, live quotes, and explicit Rise/Fall purchase confirmation. All active symbols are chartable, but Deriv may not offer Rise/Fall for every market, account, or duration; this page does not place spot or CFD orders. Real-account purchases spend real funds and require separate confirmation.
- The chart controls include a vertical drawing toolbar, fullscreen mode, and a separate RSI pane.
- Fit the chart to its loaded data with the chart-fit control.
- Chart drawing tools: cursor, trend line, ray, horizontal/vertical lines, arrow, rectangle, Fibonacci retracement, parallel channel, and price measurement. Drawings are saved in this browser by market; Undo and Clear affect the selected market.
- SMA 14, EMA 9/21, Bollinger Bands (20-period, 2 standard deviations), and RSI (14) can be shown or hidden. RSI is calculated from the displayed candle history and can also be viewed in its own synchronized chart pane.
- Optional tick activity bars count live quote updates received after connecting. They are not traded volume; the public feed does not provide volume bars, so no volume is fabricated.
- Price alerts notify once when the selected market reaches the chosen price. Alerts only work while the page is open and connected.
- The market switcher loads small OHLC candlestick previews from Deriv as market rows appear, and its live prices use the same public feed as the chart. The analysis panel reports EMA trend, candle momentum, RSI, the existing three-indicator consensus, and recent 20-candle support/resistance. **Send market to AI Bot** opens the bot with a supported synthetic-index or forex symbol selected.
- The main chart's three signal bots evaluate EMA trend, RSI reversal, and Bollinger breakout setups; they remain signal-only. The separate AI BOT uses their consensus for optional user-authorized order execution. Neither is a trained AI model, and neither promises profitable signals.
- Live market data comes from Deriv's public feed; it requires no Deriv account login. Trading involves risk.
