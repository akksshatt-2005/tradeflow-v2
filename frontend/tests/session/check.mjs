import { chromium, devices } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const base = process.argv[2] || "http://127.0.0.1:4178";
  await Promise.all(
    ["cold", "expired", "failover", "lost", "login", "stall", "offline", "denied", "manual",
      "mobile-stall", "mobile-offline", "mobile-denied", "mobile-manual", "resume", "mobile-resume", "outage"].map(async (scenario) => {
      const mode = scenario.replace("mobile-", "");
      const page = await browser.newPage(scenario.startsWith("mobile-")
        ? devices["Pixel 7"] : { viewport: { width: 1440, height: 900 } });
      let lookups = 0;
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      let probes = 0,
        posts = 0;
      page.on("pageerror", (e) => console.log(mode, e.message));
      await page.addInitScript(() =>
        localStorage.setItem("tradeflow_refresh_token", "fake-session"),
      );
      await page.route("**/*", async (route) => {
        let r = route.request(),
          url = new URL(r.url()),
          p = url.pathname.replace(/^\/trade-api/, "");
        if (url.origin === base && (p === "/" || p.startsWith("/assets/")))
          return route.continue();
        const ok = (json) =>
          route.fulfill({
            json,
            headers: { "access-control-allow-origin": "*" },
          });
        if (r.method() === "OPTIONS")
          return route.fulfill({
            headers: {
              "access-control-allow-origin": "*",
              "access-control-allow-headers": "authorization, content-type",
              "access-control-allow-methods": "GET,POST",
            },
          });
        if (p === "/health/db") {
          probes++;
          if (mode === "cold" && probes < 4)
            return new Promise((resolve) =>
              setTimeout(() => {
                route.abort().catch(() => {});
                resolve();
              }, 10000),
            );
          if (mode === "failover" && probes === 1)
            return route.fulfill({ status: 503 });
          return ok({ database: "connected" });
        }
        if (p === "/auth/refresh") {
          posts++;
          if (mode === "expired")
            return route.fulfill({ status: 401, json: { error: "Expired" } });
          if ((mode === "lost" || mode === "login") && posts === 1)
            return route.fulfill({ status: 503 });
          return ok({
            user: { id: "1", username: "test" },
            accessToken: "test",
            refreshToken: "new",
          });
        }
        if (p === "/companies/mine") {
          lookups++;
          if (mode === "outage") return route.abort();
          if (mode === "resume" && lookups === 1) return;
          if (mode === "denied") return route.fulfill({ status: 403, json: {} });
          if (mode === "offline" && lookups <= 3) return route.abort();
          if ((mode === "stall" || mode === "manual") && lookups === 1) return;
          if (mode === "stall" && lookups === 2) return route.fulfill({ status: 503 });

          return ok({
            companies: [
              { id: "1", name: "Test Pharmacy", role: "OWNER" },
              { id: "2", name: "Other Pharmacy", role: "OWNER" },
            ],
          });
        }
        return ok({});
      });
      if (mode === "resume") await page.clock.install();
      await page.goto(base);
      if (mode === "resume") {
        await page.getByText("Loading your companies…").waitFor();
        await page.clock.setSystemTime(new Date(Date.now() + 60000));
        await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
        await page.getByText("Couldn’t connect to TradeFlow").waitFor({timeout: 3000});
        await page.getByText("Retry connection").click();
      }
      if (mode === "outage") {
        await page.getByText(/Try again when/).waitFor({timeout: 45000});
        assert.equal(posts, 3);
        assert.equal(lookups, 9);
        await page.getByText("Sign in instead").click();
        await page.locator("input[type=password]").waitFor();
        assert.deepEqual(errors, []);
        console.log("PASS bounded outage");
        await page.close();
        return;
      }
      if (mode === "login") await page.getByText("Sign in instead").click();
      if (mode === "manual") await page.getByText("Retry connection").click();
      const target = ["expired", "login", "denied"].includes(mode)
        ? page.locator("input[type=password]")
        : page.getByText("Test Pharmacy", { exact: true }).first();
      try {
        await target.waitFor({ timeout: 45000 });
      } catch (e) {
        console.log(
          mode,
          (await page.locator("body").innerText()).slice(0, 180),
        );
        throw e;
      }
      assert.deepEqual(errors, []);
      assert.equal(posts, ["lost", "offline", "manual", "resume"].includes(mode) ? 2 : 1);
      if (mode === "stall") assert.equal(lookups, 3);
      if (mode === "denied") assert.equal(lookups, 1);
      if (mode === "offline") assert.equal(lookups, 4);
      if (mode === "cold") assert.equal(probes, 4);
      console.log("PASS", scenario, probes, posts);
      await page.close();
    }),
  );
} finally {
  await browser.close();
}
