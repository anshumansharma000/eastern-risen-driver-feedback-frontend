import assert from "node:assert/strict";
import test from "node:test";
import { bookingDetailLink, bookingListOrigin, detailWithList, returnToList } from "../lib/admin-list-navigation.ts";

const query = href => new URL(href, "https://example.test").searchParams;

test("a trip list retains its filters through booking detail and edit links", () => {
  const filters = new URLSearchParams("bookingId=other&driverId=d1&creationSource=ADMIN_ASSIGNED&page=3&pageSize=10");
  const detail = detailWithList("/admin/bookings/detail?bookingId=b1", "trips", filters);
  const edit = bookingDetailLink("/admin/bookings/edit?bookingId=b1", query(detail));
  assert.equal(query(edit).get("bookingId"), "b1");
  const origin = bookingListOrigin(query(edit));
  assert.equal(origin, "trips");
  assert.equal(returnToList(origin, query(edit)), "/admin/trips?" + filters);
});

test("list context excludes unknown keys and cannot redirect outside the app", () => {
  const url = detailWithList("/admin/drivers/detail?driverId=d1", "drivers",
    new URLSearchParams("page=2&status=DEACTIVATED&token=abc&email=person@example.test"));
  assert.equal(returnToList("drivers", query(url)), "/admin/drivers?status=DEACTIVATED&page=2");
  const malicious = new URLSearchParams({ from: "//external.test", list: "status=//external.test&next=evil" });
  assert.equal(returnToList(bookingListOrigin(malicious), malicious), "/admin/bookings");
  assert.equal(returnToList("feedback", new URLSearchParams("view=COMPANY")), "/admin/feedback?view=COMPANY");
});
