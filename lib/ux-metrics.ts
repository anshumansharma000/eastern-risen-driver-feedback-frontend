import { useEffect, useRef } from "react";

type FeedbackEvent = "feedback_opened" | "feedback_questions" | "feedback_review" |
  "feedback_photo" | "feedback_submitted" | "feedback_saved";
type UxEvent = FeedbackEvent | "share_opened" | "link_copied" | "booking_opened";

export function durationBucket(milliseconds: number) {
  if (milliseconds < 10_000) return "under_10s";
  if (milliseconds < 30_000) return "10_29s";
  if (milliseconds < 60_000) return "30_59s";
  if (milliseconds < 180_000) return "1_2m";
  if (milliseconds < 360_000) return "3_5m";
  return "over_5m";
}

// These requests must never contain an access token, a referrer or a session cookie.
export function recordUxEvent(event: UxEvent, elapsedMs?: number) {
  if (process.env.NEXT_PUBLIC_UX_METRICS_ENABLED !== "true") return;
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8080").replace(/\/$/, "");
  const body = JSON.stringify({
    event,
    durationBucket: elapsedMs === undefined ? undefined : durationBucket(elapsedMs),
  });
  void fetch(base + "/api/v1/ux-metrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    keepalive: true,
    body,
  }).catch(() => {});
}

export function useFeedbackMetrics(stage: string, photo: string, saved: boolean) {
  const started = useRef<number | null>(null);
  const observed = useRef(new Set<FeedbackEvent>());
  useEffect(() => {
    if (stage === "loading") {
      started.current = null;
      observed.current.clear();
      return;
    }
    if (stage === "details" && started.current === null) started.current = performance.now();
    if (started.current === null) return;
    function observe(event: FeedbackEvent) {
      if (observed.current.has(event)) return;
      observed.current.add(event);
      recordUxEvent(event, performance.now() - started.current!);
    }
    if (stage === "details") observe("feedback_opened");
    if (stage === "questions") observe("feedback_questions");
    if (stage === "review") observe("feedback_review");
    if (photo !== "empty") observe("feedback_photo");
    if (stage === "complete") observe(saved ? "feedback_saved" : "feedback_submitted");
  }, [stage, photo, saved]);
}
