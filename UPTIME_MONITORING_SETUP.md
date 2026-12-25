# Uptime monitoring

Configuration proposal only. No monitors, cron jobs or hosting settings were changed.

[Render Free](https://render.com/docs/free) sleeps after 15 idle minutes. Wake-up can take about a minute. The workspace shares 750 free hours per month. A continuously active service could consume 744 hours in a 31-day month. Check all other Free services before budgeting. Render discourages production reliance on Free.

The [Render acceptable use policy](https://render.com/acceptable-use) prohibits bypassing usage restrictions. It does not give specific permission to prevent sleep with five-minute pings. Do not deploy a sleep-prevention job. Ask Render to confirm any continuous five-minute use for this Free service. Pending confirmation, use native /health checks while running and controlled diagnostics after real incidents. For independent availability checks, use a provider-approved interval longer than the idle window, allow for wake latency, and account for traffic caused by probes.

## External monitor template

After separate approval, inspect existing external jobs first. Avoid duplicates and retire obsolete DB heartbeats only with authorization. [UptimeRobot Free](https://help.uptimerobot.com/en/articles/11604710-who-should-use-uptimerobot-s-free-plan) supports business monitoring at five-minute intervals.

| Setting | Value |
|---|---|
| Name | TradeFlow Production Backend |
| Type | HTTP/HTTPS |
| Public URL | https://tradeflow-v2-1.onrender.com/health |
| Expected | HTTP 200. Confirm status ok manually if the monitor accepts other 2xx responses. |
| Interval | Five minutes only if Render confirms this use. Otherwise leave disabled or use an approved sleep-compatible interval. |
| Alerts | Verified operations email, both down and recovery notifications |

Create one external monitor in UptimeRobot, select the verified email recipient and test notifications without stopping production. Confirm the monitor runs with the laptop closed. Use no authentication, cookies or secret query strings. Never schedule /ready, /health/db or /health/heartbeat. The last route writes to PostgreSQL even on GET.

For a failure, record UTC time and HTTP status. Check Render deploys, service events and resource limits. If /health works, call /ready once. A 503 points to initialization or database availability. Check Neon status and quotas before restarting. If both return 200, compare direct and gateway requests and capture X-Request-Id. Redact headers and customer data from incident notes.
