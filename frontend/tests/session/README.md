# Session recovery checks

Use an installed Chrome browser. Run `npm run build` and then `npm run preview -- --host 127.0.0.1 --port 4178` from frontend.
In this directory run `npm install --workspaces=false`, `node check.mjs` and `node tabs.mjs`.
The tests intercept API requests in isolated browser contexts with synthetic accounts. They exercise a slow server wake, unavailable gateway, session rejection, temporary refresh failure, manual sign-in and concurrent tabs.
