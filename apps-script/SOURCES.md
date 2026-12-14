# Amazon dashboard (Apps Script) — source spreadsheets

Script Properties the Apps Script reads. Spreadsheet IDs only; no webhook or keys.
Verified 2026-12-03 by opening each sheet and listing its tabs.

| Script Property | Sheet | Tab(s) the script reads | Link |
|---|---|---|---|
| `SPREADSHEET_ID` | MTD Performance | `TrueStart Coffee UK`, `TS Coffee UK VC`, `TS Coffee Combined` | https://docs.google.com/spreadsheets/d/1XJkMGwrCv3aL67NC9ovx8dWL0dhSOoKDPnFYkH1-eyc/edit |
| `FORECAST_SPREADSHEET_ID` | TS 2026 Account Level Forecast | `STATIC \| 20% TACoS View` (col E, rows 3–14) | https://docs.google.com/spreadsheets/d/1KYj9jvf6sznIpHBocLVolvsudi4W77--Mi-wuK64WLs/edit |
| `SUMMARY_SPREADSHEET_ID` | TrueStart Coffee MoM & Quarterly KPIs | `Summary` (rows `STV Spend`, `STV PPC Sales`; header row 27) | https://docs.google.com/spreadsheets/d/1mymqna9KXEMri6N4zLIXg5KQmja9v5NM_lsUKnHb-AE/edit |
| `PL_SPREADSHEET_ID` | Truestart Coffee \| UK \| Finance Sheet | `P&L - Breakdown` | https://docs.google.com/spreadsheets/d/1L5ZKoIXODdYA5YgAPR-P8uoePml80CK-XB81wVFtxE4/edit |
| `PROFIT_SPREADSHEET_ID` | TrueStart daily sales | `Daily Sales`, `SKU Database`, `From P&L` | https://docs.google.com/spreadsheets/d/1H1i2NRUsWWz-9Z-pCeHelfLkUeX-_R7-i6Fqmksag10/edit |

Notes
- `PROFIT_SPREADSHEET_ID` is not referenced anywhere in `Code.gs`. It matches the legacy
  "Daily Sales" profit reader that `clearViewCache()` still cleans up (`ts-profit-rows-v1`).
  Not needed for the integration unless the boss wants it back.
- `SLACK_WEBHOOK_URL` is intentionally not recorded. Keep it in Script Properties / env only.
- `Dashboard.html` is supplied and reused for the native Vercel Amazon report.
