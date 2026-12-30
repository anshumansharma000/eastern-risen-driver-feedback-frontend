"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import "./driver-feedback.css";
import type { DriverEngagement } from "@/lib/contracts";
import { boundedPage, listQuery } from "@/lib/pagination";
import { EmptyState, ErrorAlert, LoadingCards } from "./ui";
import { EngagementCard } from "./trip-card";
import { PaginationControl, usePaginatedList } from "./pagination";

export function DriverHome(){
  const [readyPage, setReadyPage] = useState(1);
  const [startedPage, setStartedPage] = useState(1);
  const pageSize = 25;
  const ready = usePaginatedList<DriverEngagement>(`/api/v1/driver/engagements?${listQuery({status:"READY",page:readyPage,pageSize})}`);
  const started = usePaginatedList<DriverEngagement>(`/api/v1/driver/engagements?${listQuery({status:"FEEDBACK_STARTED",page:startedPage,pageSize})}`);
  const refreshReady = ready.refetch;
  const refreshStarted = started.refetch;
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible") {
        void refreshReady();
        void refreshStarted();
      }
    }
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [refreshReady, refreshStarted]);

  const readyTotal = ready.pagination?.total ?? 0;
  const startedTotal = started.pagination?.total ?? 0;
  const lastReadyPage = boundedPage(readyPage, readyTotal, pageSize);
  const lastStartedPage = boundedPage(startedPage, startedTotal, pageSize);
  if (ready.pagination && lastReadyPage !== readyPage) setReadyPage(lastReadyPage);
  if (started.pagination && lastStartedPage !== startedPage) setStartedPage(lastStartedPage);
  const engagements=ready.items&&started.items?Array.from(new Map([...ready.items,...started.items].map(item => [item.id, item])).values()).sort((a,b)=>(a.trips[0]?.scheduledAt??"").localeCompare(b.trips[0]?.scheduledAt??"")||a.sequenceNumber-b.sequenceNumber):null;
  const error=ready.error||started.error;const loading=ready.loading||started.loading;const retry=()=>Promise.all([ready.refetch(),started.refetch()]);
  return <div className="driver-feedback-home">
    <div className="page-header">
      <h1>Passenger feedback</h1>
      <Link className="button button-secondary" href="/driver/bookings">Record trip updates</Link>
    </div>
    <div className="grid-2 driver-feedback-summary" aria-label="Feedback summary">
      <div className="card stat"><span>Ready for feedback</span><strong>{ready.pagination?.total ?? "—"}</strong></div>
      <div className="card stat"><span>Awaiting response</span><strong>{started.pagination?.total ?? "—"}</strong></div>
    </div>
    {error && <>
      <ErrorAlert message={error.message} requestId={error.requestId}/>
      <button className="button button-secondary" onClick={() => void retry()}>Try again</button>
    </>}
    {engagements === null && !error && <LoadingCards/>}
    {engagements?.length === 0 && !error && <EmptyState title="No journeys awaiting feedback">
      Journeys ready for feedback and those awaiting a passenger response will appear here.
    </EmptyState>}
    {engagements && engagements.length > 0 && <div className="trip-list" aria-busy={loading}>
      {engagements.map(item => <EngagementCard key={item.id} engagement={item} compact/>)}
    </div>}
    {readyTotal > pageSize && <section aria-label="Ready for feedback pages">
      <strong>Ready for feedback</strong>
      <PaginationControl page={readyPage} pageSize={pageSize} total={readyTotal} loading={ready.loading} onPageChange={setReadyPage}/>
    </section>}
    {startedTotal > pageSize && <section aria-label="Awaiting response pages">
      <strong>Awaiting response</strong>
      <PaginationControl page={startedPage} pageSize={pageSize} total={startedTotal} loading={started.loading} onPageChange={setStartedPage}/>
    </section>}
  </div>
}
