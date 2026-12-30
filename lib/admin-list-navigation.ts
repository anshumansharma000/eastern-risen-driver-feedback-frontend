import { positiveInteger } from "./pagination.ts";

const listFilters = {
  bookings: ["status"],
  drivers: ["status"],
  trips: ["bookingId", "driverId", "creationSource"],
  questionnaires: [],
  feedback: ["month", "driverId", "driverSource", "vendorId", "reviewState", "submissionMode", "category", "minimumScore", "maximumScore", "negativeOnly"],
} as const;

type List = keyof typeof listFilters;
type Params = Pick<URLSearchParams, "get">;

// Carry only supported filters. The destination is always a fixed admin route.
function listState(list: List, params: Params) {
  const result = new URLSearchParams();
  for (const key of listFilters[list]) {
    const value = params.get(key);
    if (value && /^[a-zA-Z0-9_.-]{1,80}$/.test(value)) result.set(key, value);
  }
  const page = positiveInteger(params.get("page"), 1);
  const size = positiveInteger(params.get("pageSize"), 25, 100);
  if (page > 1) result.set("page", String(page));
  if (params.get("pageSize")) result.set("pageSize", String(size));
  return result;
}

export function detailWithList(href: string, list: List, params: Params) {
  const query = listState(list, params).toString();
  const context = new URLSearchParams();
  if (list === "trips") context.set("from", "trips");
  if (query) context.set("list", query);
  if (!context.size) return href;
  return `${href}${href.includes("?") ? "&" : "?"}${context}`;
}

export function returnToList(list: List, params: Params) {
  const state = listState(list, new URLSearchParams(params.get("list") ?? ""));
  if (list === "feedback") state.set("view", params.get("view") === "COMPANY" ? "COMPANY" : "DRIVER");
  return `/admin/${list}${state.size ? "?" + state : ""}`;
}

export function bookingListOrigin(params: Params) {
  return params.get("from") === "trips" ? "trips" : "bookings";
}

export function bookingDetailLink(href: string, params: Params) {
  return detailWithList(href, bookingListOrigin(params), new URLSearchParams(params.get("list") ?? ""));
}
