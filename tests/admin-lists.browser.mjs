// Local browser coverage. Every API response uses synthetic records.
import assert from "node:assert/strict";
const { chromium } = await import(process.env.FEEDBACK_PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({
  headless: true,
  ...(process.env.FEEDBACK_BROWSER_EXECUTABLE ? { executablePath: process.env.FEEDBACK_BROWSER_EXECUTABLE } : {}),
});
const base = process.env.FEEDBACK_PREVIEW_URL || "http://localhost:3000";
const booking = {
  id: "fixture", bookingReference: "BOOK-2", passengerName: "Test traveller", status: "COMPLETED",
  startsAt: "2026-01-01T00:00:00Z", endsAt: "2026-01-03T00:00:00Z", tripCount: 0, engagements: [],
};
const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/api/v1/**", route => {
  const url = new URL(route.request().url());
  const data = value => route.fulfill({ json: { data: value } });
  if (url.pathname.endsWith("/auth/me")) return data({ user: { accountId: "test", role: "ADMIN", displayName: "Admin" } });
  if (url.pathname.endsWith("/messaging/settings")) return data({ enabled: false });
  if (url.pathname.endsWith("/bookings/fixture")) return data(booking);
  if (url.pathname.endsWith("/bookings")) {
    const status = url.searchParams.get("status");
    const page = Number(url.searchParams.get("page"));
    const pageSize = Number(url.searchParams.get("pageSize"));
    return route.fulfill({ json: { data: [{ ...booking, status }], pagination: { page, pageSize, total: 40 } } });
  }
  if (url.pathname.endsWith("/feedback")) {
    const page = Number(url.searchParams.get("page"));
    const pageSize = Number(url.searchParams.get("pageSize"));
    const row = { id: "review", bookingReference: "BOOK-2", submittedAt: booking.endsAt, submissionMode: "ONLINE", reviewState: "FLAGGED", overallScore: 3 };
    return route.fulfill({ json: { data: [row], pagination: { page, pageSize, total: 40 }, meta: { timezone: "Asia/Kolkata" } } });
  }
  if (url.pathname.endsWith("/feedback/review")) return route.fulfill({ status: 404, json: { error: { code: "FEEDBACK_NOT_FOUND", message: "Record unavailable" } } });
  if (url.pathname.endsWith("/settings")) return data({ timezone: "Asia/Kolkata" });
  throw new Error("Unexpected fixture route " + url.pathname);
});
try {
  await page.goto(base + "/admin/bookings?status=COMPLETED&page=2&pageSize=10");
  const clear = page.getByRole("button", { name: "Clear filters" });
  await clear.waitFor();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  const nav = page.getByRole("navigation", { name: "admin mobile navigation" });
  assert.deepEqual(await nav.getByRole("heading").allTextContents(), ["Operations", "Feedback", "Account"]);
  assert.equal(await nav.getByRole("link", { name: "Bookings", exact: true }).getAttribute("aria-current"), "page");
  await page.keyboard.press("Tab");
  assert.equal(await nav.getByRole("link", { name: "Overview" }).evaluate(link => document.activeElement === link), true);
  await page.keyboard.press("Escape");
  assert.equal(await menu.evaluate(button => document.activeElement === button), true);
  assert.equal(await nav.count(), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("link", { name: "View", exact: true }).click();
  await page.getByRole("link", { name: "Edit booking" }).click();
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await page.getByRole("link", { name: "Back to bookings" }).click();
  await page.getByText("Page 2", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Filter booking status").inputValue(), "COMPLETED");
  await clear.focus();
  await page.keyboard.press("Enter");
  await page.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Filter booking status").inputValue(), "ACTIVE");
  assert.equal(await page.getByLabel("Results per page").inputValue(), "10");
  assert.equal(await clear.count(), 0);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + "/admin/feedback?view=COMPANY&reviewState=FLAGGED&month=2026-01&page=2&pageSize=10");
    await page.getByText("2 active filters").waitFor();
    await page.getByText("BOOK-2", { exact: true }).filter({ visible: true }).click();
    await page.getByRole("button", { name: "Back to feedback" }).click();
    await page.getByText("Page 2", { exact: true }).waitFor();
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get("month"), "2026-01");
    assert.equal(params.get("reviewState"), "FLAGGED");
    assert.equal(params.get("view"), "COMPANY");
    await clear.click();
    await page.getByText("Page 1", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "COMPANY");
    assert.equal(await page.getByLabel("Results per page").inputValue(), "10");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  console.log("Admin list filters, reset, keyboard access and detail navigation passed.");
} finally {
  await browser.close();
}
