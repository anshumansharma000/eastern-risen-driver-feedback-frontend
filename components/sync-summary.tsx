"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { queueSummary, syncQueue, type QueueSummary } from "@/lib/offline-queue";
import { pendingTripUpdates, timelineQueueChanged } from "@/lib/timeline-queue";

export function useDriverSync(driverId: string | null) {
  const [feedback, setFeedback] = useState<QueueSummary>();
  const [updates, setUpdates] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState(false);

  const retry = useCallback(async (manual = false) => {
    setBusy(true);
    try {
      setFeedback(await syncQueue(manual));
      setFailed(false);
    } catch {
      setFailed(true);
      setFeedback(await queueSummary().catch(() => undefined));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!driverId || offline || busy || failed || !feedback?.nextAttemptAt) return;
    const delay = Date.parse(feedback.nextAttemptAt) - Date.now();
    if (!Number.isFinite(delay)) return;
    const timer = window.setTimeout(() => void retry(), Math.min(2_147_483_647, Math.max(0, delay)));
    return () => window.clearTimeout(timer);
  }, [driverId, offline, busy, failed, feedback, retry]);

  useEffect(() => {
    if (!driverId) return;
    const id = driverId;
    let active = true;
    let revision = 0;
    async function refreshUpdates() {
      const current = ++revision;
      const count = await pendingTripUpdates(id).catch(() => undefined);
      if (active && current === revision) setUpdates(count);
    }
    function reconnect() {
      setOffline(!navigator.onLine);
      void retry();
      void refreshUpdates();
    }
    function disconnect() { setOffline(true); }
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("focus", refreshUpdates);
    window.addEventListener(timelineQueueChanged, refreshUpdates);
    queueMicrotask(() => { if (active) reconnect(); });
    return () => {
      active = false;
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("focus", refreshUpdates);
      window.removeEventListener(timelineQueueChanged, refreshUpdates);
    };
  }, [driverId, retry]);

  return { feedback, updates, busy, offline, failed, retry, count: (feedback?.count ?? 0) + (updates ?? 0) };
}

export const DriverSyncContext = createContext<ReturnType<typeof useDriverSync> | null>(null);

export function SyncSummary() {
  const sync = useContext(DriverSyncContext);
  if (!sync) return null;
  const { feedback, updates, busy, offline, failed, retry } = sync;
  return <>
    {offline && <p role="status">You’re offline. Saved feedback will retry when you reconnect.</p>}
    {!busy && (failed || !feedback || updates === undefined) &&
      <p className="alert" role="alert">Some saved items could not be synced or checked. Check browser storage and reload this page.</p>}
    <div className="grid-3">
      <div className="card stat">
        <span>Feedback waiting to sync</span>
        <strong>{feedback?.count ?? "—"}</strong>
        <small>{feedback?.needsAttention ?? "—"} need attention</small>
        {feedback?.oldestAt && <small>Oldest item {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(feedback.oldestAt))}</small>}
        <button className="button" onClick={() => void retry(true)} disabled={busy || offline || !feedback?.count}>
          {busy ? "Checking…" : "Retry feedback"}
        </button>
      </div>
      <div className="card stat">
        <span>Trip updates waiting to sync</span>
        <strong>{updates ?? "—"}</strong>
        <small>Open the relevant booking to review or retry saved updates.</small>
        <Link className="text-link" href="/driver/bookings">View trip updates</Link>
      </div>
    </div>
  </>;
}
