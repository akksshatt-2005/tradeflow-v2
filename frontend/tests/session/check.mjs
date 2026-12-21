import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const base = process.argv[2] || "http://127.0.0.1:4178";
  await Promise.all(
    ["cold", "expired", "failover", "lost", "login"].map(async (mode) => {
      const page = await browser.newPage();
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
              "access-control-allow-headers": "*",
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
        if (p === "/companies/mine")
          return ok({
            companies: [
              { id: "1", name: "Test Pharmacy", role: "OWNER" },
              { id: "2", name: "Other Pharmacy", role: "OWNER" },
            ],
          });
        return ok({});
      });
      await page.goto(base);
      if (mode === "login") await page.getByText("Sign in instead").click();
      const target = ["expired", "login"].includes(mode)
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
      assert.equal(posts, mode === "lost" ? 2 : 1);
      if (mode === "cold") assert.equal(probes, 4);
      console.log("PASS", mode, probes, posts);
      await page.close();
    }),
  );
} finally {
  await browser.close();
}
