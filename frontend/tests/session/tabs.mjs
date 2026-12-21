import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext();
  const base = process.argv[2] || "http://127.0.0.1:4178";
  let tokens = [];
  await context.addInitScript(() => {
    if (!localStorage.getItem("tradeflow_refresh_token"))
      localStorage.setItem("tradeflow_refresh_token", "test1");
  });
  await context.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (
      url.origin === base &&
      (url.pathname === "/" || url.pathname.startsWith("/assets/"))
    )
      return r.continue();
    const ok = (json) => r.fulfill({ json });
    if (url.pathname.endsWith("/health/db"))
      return ok({ database: "connected" });
    if (url.pathname.endsWith("/auth/refresh")) {
      tokens.push(r.request().postDataJSON().refreshToken);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return ok({
        accessToken: "mock",
        refreshToken: "test" + (tokens.length + 1),
        user: { id: "u", username: "test" },
      });
    }
    if (url.pathname.endsWith("/companies/mine"))
      return ok({
        companies: [
          { role: "OWNER", id: "1", name: "Test Pharmacy" },
          { role: "OWNER", id: "2", name: "Second Pharmacy" },
        ],
      });
    return ok({});
  });
  await Promise.all(
    [1, 2].map(async () => {
      const p = await context.newPage();
      p.on("pageerror", (e) => console.log(e.message));
      await p.goto(base);
      await p
        .getByText("Test Pharmacy", { exact: true })
        .first()
        .waitFor({ timeout: 5000 });
    }),
  );
  assert.deepEqual(tokens, ["test1", "test2"]);
  console.log("PASS simultaneous tabs");
} finally {
  await browser.close();
}
