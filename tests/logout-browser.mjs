import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const baseUrl = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const executablePath = process.env.TEST_BROWSER_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const browser = await chromium.launch({
  executablePath,
  headless: true,
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
});

async function newPage(options = {}) {
  const context = await browser.newContext();
  if (options.shortenInactivityTimeout) {
    await context.addInitScript(() => {
      const nativeSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = (handler, timeout, ...args) =>
        nativeSetTimeout(handler, timeout === 4 * 60 * 60 * 1000 ? 750 : timeout, ...args);
    });
  }
  const page = await context.newPage();
  page.on("dialog", dialog => void dialog.accept());
  return { context, page };
}

async function expectPath(page, expected, timeout = 20_000) {
  const deadline = Date.now() + timeout;

  while (new URL(page.url()).pathname !== expected) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      assert.equal(new URL(page.url()).pathname, expected);
    }

    try {
      await page.waitForURL(url => url.pathname === expected, {
        timeout: remaining,
        waitUntil: "commit",
      });
    } catch (error) {
      const navigationWasReplaced = /ERR_ABORTED|frame was detached/.test(String(error));
      if (!navigationWasReplaced) throw error;
    }
  }

  assert.equal(new URL(page.url()).pathname, expected);
}

async function loginTeacher(page) {
  await page.goto(`${baseUrl}/teacher/login`);
  await page.getByRole("button", { name: /Quick Demo Login/ }).click();
  await page.getByRole("button", { name: /Demo: Adewale Okafor/ }).click();
  await expectPath(page, "/teacher/dashboard", 30_000);
}

async function loginParent(page) {
  await page.goto(`${baseUrl}/parent/login`);
  await page.getByRole("button", { name: /Quick Demo Login/ }).click();
  await page.getByRole("button", { name: /Demo: Babatunde Adebayo/ }).click();
  await expectPath(page, "/parent/dashboard", 30_000);
}

async function loginAdmin(page) {
  await page.goto(`${baseUrl}/admin/login`);
  await page.getByRole("button", { name: /Quick Demo Login/ }).click();
  await expectPath(page, "/admin/dashboard", 30_000);
}

async function clickLogout(page) {
  await page.getByRole("button", { name: "Logout", exact: true }).first().click();
  await expectPath(page, "/", 30_000);
}

async function backAndExpectPublic(page, allowedPaths) {
  try {
    await page.goBack({ waitUntil: "commit" });
  } catch (error) {
    if (!/ERR_ABORTED|frame was detached/.test(String(error))) throw error;
  }
  await page.waitForURL(url => allowedPaths.includes(url.pathname), { waitUntil: "commit" });
  assert(allowedPaths.includes(new URL(page.url()).pathname));
  await page.getByRole("heading").first().waitFor({ state: "visible" });
}

try {
  {
    const { context, page } = await newPage();
    await loginTeacher(page);
    await page.reload();
    await expectPath(page, "/teacher/dashboard");
    await page.goto(`${baseUrl}/teacher/students`);
    await page.goBack({ waitUntil: "commit" });
    await expectPath(page, "/teacher/dashboard");
    await page.goForward({ waitUntil: "commit" });
    await expectPath(page, "/teacher/students");
    await clickLogout(page);
    await backAndExpectPublic(page, ["/", "/teacher/login"]);
    await page.goto(`${baseUrl}/teacher/dashboard`);
    assert.notEqual(new URL(page.url()).pathname, "/teacher/dashboard");
    await context.close();
  }

  {
    const { context, page } = await newPage();
    await loginParent(page);
    await page.goto(`${baseUrl}/parent/dashboard?history=1`);
    await expectPath(page, "/parent/dashboard");
    await clickLogout(page);
    await backAndExpectPublic(page, ["/", "/parent/login"]);
    assert.notEqual(new URL(page.url()).pathname, "/parent/dashboard");
    await page.goto(`${baseUrl}/parent/dashboard`);
    assert.notEqual(new URL(page.url()).pathname, "/parent/dashboard");
    await context.close();
  }

  {
    const { context, page } = await newPage();
    await loginAdmin(page);
    await page.goto(`${baseUrl}/admin/settings`);
    await expectPath(page, "/admin/settings");
    await clickLogout(page);
    await backAndExpectPublic(page, ["/", "/admin/login"]);
    assert.notEqual(new URL(page.url()).pathname, "/admin/dashboard");
    await context.close();
  }

  {
    const { context, page } = await newPage();
    await loginTeacher(page);
    await page.goto(`${baseUrl}/teacher/students`);
    await page.goto(`${baseUrl}/teacher/dashboard`);
    await expectPath(page, "/teacher/dashboard");
    await page.route("**/api/auth/me", route => {
      if (route.request().headers()["cache-control"] !== "no-cache") return route.abort();
      return route.continue();
    });
    await page.reload();
    await page.getByRole("button", { name: "Force Log Out" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Force Log Out" }).click();
    await expectPath(page, "/", 30_000);
    await backAndExpectPublic(page, ["/", "/teacher/login"]);
    assert.notEqual(new URL(page.url()).pathname, "/teacher/dashboard");
    await context.close();
  }

  {
    const { context, page } = await newPage();
    await loginParent(page);
    const secondTab = await context.newPage();
    secondTab.on("dialog", dialog => void dialog.accept());
    await secondTab.goto(`${baseUrl}/parent/dashboard`);
    await expectPath(secondTab, "/parent/dashboard");
    await clickLogout(page);
    await expectPath(secondTab, "/", 30_000);
    await context.close();
  }

  {
    const { context, page } = await newPage({ shortenInactivityTimeout: true });
    await loginParent(page);
    await expectPath(page, "/", 30_000);
    await context.close();
  }

  {
    const { context, page } = await newPage();
    await loginParent(page);
    await page.goto(baseUrl);
    let guardValidationWasAborted = false;
    await page.route("**/api/auth/me", route => {
      if (route.request().headers()["cache-control"] === "no-cache") {
        guardValidationWasAborted = true;
        return route.abort();
      }
      return route.continue();
    });
    try {
      await page.goBack({ waitUntil: "commit" });
    } catch (error) {
      if (!/ERR_ABORTED|frame was detached/.test(String(error))) throw error;
    }
    await expectPath(page, "/", 30_000);
    assert.equal(guardValidationWasAborted, true);
    await context.close();
  }

  console.log("Logout browser journey passed: manual, forced, timeout, Back/Forward restoration, refresh, direct URL, multi-tab, and failed revalidation.");
} finally {
  await browser.close();
}
