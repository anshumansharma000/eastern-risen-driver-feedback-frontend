"use client";

import Link from "next/link";
import { FeedbackIcon } from "./feedback-icon";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, getData } from "@/lib/api";
import { accountPaths } from "@/lib/account-api";
import { E164_PATTERN } from "@/lib/phone";
import { buildDriverTripMessage, buildWhatsAppShareUrl } from "@/lib/whatsapp-feedback";
import { useBookingDelivery, useDriverInvitations } from "./whatsapp-messaging";
import { deliveryLabel, type DriverInvitation } from "@/lib/direct-whatsapp";
import { WhatsAppLogo } from "./share-feedback-link";
import { adminTimeline } from "@/lib/timeline-api";
import type { AdminDriver, BookingDetail } from "@/lib/contracts";
import type { IssuedDriverLink, OperationalStatus, TripOverviewRow } from "@/lib/timeline-types";
import { historyLabels, progressLabels, timelineError, validateExpiry } from "@/lib/timeline-rules";
import { formatDateTime, formatTripRange } from "@/lib/timeline-time";
import { invalidateTripMutationData, DATA_INVALIDATED_EVENT } from "@/lib/data-invalidation";
import { TimelineFeed, useVisibleRefresh } from "./timeline-feed";
import { Modal } from "./modal";
import { AlertDialog } from "./alert-dialog";
import { StatusBadge } from "./ui";

function ProgressBadge({status}:{status:OperationalStatus}) {
  return <StatusBadge label={progressLabels[status]} tone={status === "COMPLETED" ? "success" : status === "IN_PROGRESS" ? "warning" : "neutral"}/>;
}

export function AdminOperationalOverview({bookingId,active=true,compact=false,enabled=true}:{bookingId?:string;active?:boolean;compact?:boolean;enabled?:boolean}) {
  const [rows,setRows]=useState<TripOverviewRow[]>([]);
  const [page,setPage]=useState(1);
  const [total,setTotal]=useState(0);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(true);
  const [updated,setUpdated]=useState("");
  const [override,setOverride]=useState<TripOverviewRow|null>(null);
  const [message,setMessage]=useState("");
  const requestVersion=useRef(0);
  const pageSize=compact?5:25;
  const load=useCallback(async()=>{
    const version=++requestVersion.current;
    setBusy(true);
    try {
      const result=await adminTimeline.trips(page,bookingId,pageSize,compact);
      if(version!==requestVersion.current)return;
      setRows(result.data);setTotal(result.pagination.total);setError("");setUpdated(new Date().toISOString());
    } catch(error) {
      if(version!==requestVersion.current)return;
      setError(timelineError(error));
      if(error instanceof ApiError&&(error.status===401||error.status===403)){setRows([]);setTotal(0)}
    } finally {if(version===requestVersion.current)setBusy(false)}
  },[bookingId,page,pageSize,compact]);
  const invalidatePendingRequests=useCallback(()=>{requestVersion.current++},[]);
  useEffect(()=>{
    if(!enabled)return;
    queueMicrotask(()=>void load());
    window.addEventListener(DATA_INVALIDATED_EVENT,load);
    return()=>{invalidatePendingRequests();window.removeEventListener(DATA_INVALIDATED_EVENT,load)};
  },[load,enabled,invalidatePendingRequests]);
  useVisibleRefresh(load,30000,enabled);
  const timelineHref=(id:string)=>`/admin/bookings/detail?bookingId=${encodeURIComponent(id)}#booking-timeline`;
  return <section className={`timeline-section ${compact?"progress-snapshot":""}`} aria-label={compact?"Booking progress summary":"Booking trip progress"}>
    <div className="section-heading">
      <div><p className="eyebrow">Booking operations</p><h2 className="section-title">{compact?"Booking progress":"Trip progress"}</h2></div>
      <button className="button button-secondary" disabled={busy} onClick={()=>void load()}><FeedbackIcon name="refresh"/>{busy&&updated?"Refreshing…":"Refresh progress"}</button>
    </div>
    <p className="timeline-meta">{compact?"Open a booking to review its timeline and manage driver access.":"Review progress for each trip. Booking closure remains a separate action."}</p>
    {message&&<p className="alert timeline-success" role="status">{message}</p>}
    {error&&<p className="alert" role="alert">{error}{rows.length>0&&" Previously loaded progress is shown below."}</p>}
    {busy&&!updated&&<p role="status">Loading trip progress…</p>}
    {!busy&&!error&&!rows.length&&<div className="card card-pad"><p>No trips to show.</p>{compact&&<Link className="text-link" href="/admin/bookings">Open bookings →</Link>}</div>}
    {compact?<div className="card progress-rows" aria-busy={busy}>
      {rows.map(row=><article className="progress-row" key={row.tripId}>
        <div><Link className="text-link" href={timelineHref(row.bookingId)}>{row.bookingReference}</Link><strong>{row.pickupLocation} → {row.destination}</strong><small>{row.driverName} · {formatDateTime(row.scheduledAt)}</small></div>
        <div className="progress-row-state"><ProgressBadge status={row.operationalStatus}/>{row.readyToClose&&<small>Ready to close</small>}</div>
        <div className="progress-row-update">{row.latestUpdate?<><span>{historyLabels[row.latestUpdate.type]}</span><small>Received {formatDateTime(row.latestUpdate.receivedAt)}</small></>:<span>No updates received</span>}</div>
        <Link className="text-link progress-row-open" href={timelineHref(row.bookingId)} aria-label={`Open timeline for ${row.bookingReference}: ${row.pickupLocation} to ${row.destination}`}>Timeline →</Link>
      </article>)}
    </div>:<div className="trip-list" aria-busy={busy}>
      {rows.map(row=><article className="card card-pad progress-trip" key={row.tripId}>
        <header><div><h3>{row.pickupLocation} → {row.destination}</h3><p>{row.driverName}</p></div><ProgressBadge status={row.operationalStatus}/></header>
        <p className="timeline-meta">Scheduled · {formatTripRange(row.scheduledAt,row.scheduledEndAt)}</p>
        <dl className="progress-times"><div><dt>Actual start</dt><dd>{row.startedAt?formatDateTime(row.startedAt):"Not recorded"}</dd></div><div><dt>Actual completion</dt><dd>{row.completedAt?formatDateTime(row.completedAt):"Not recorded"}</dd></div></dl>
        <p className="progress-latest">{row.latestUpdate?<><strong>Latest received · {historyLabels[row.latestUpdate.type]}</strong><span>{row.latestUpdate.driverName} · occurred {formatDateTime(row.latestUpdate.occurredAt)}</span><small>Received {formatDateTime(row.latestUpdate.receivedAt)}</small></>:"No updates received."}</p>
        {row.readyToClose&&<p className="status status-success">All active trips completed/cancelled—ready to close</p>}
        {active&&row.bookingStatus==="ACTIVE"&&<div className="timeline-actions"><button className="button button-secondary" onClick={()=>setOverride(row)}>Correct / reopen progress</button></div>}
      </article>)}
    </div>}
    <footer className="progress-footer"><small className="timeline-meta">{updated?`Updated ${formatDateTime(updated)}`:""}{total>0&&` · Showing ${(page-1)*pageSize+1}–${(page-1)*pageSize+rows.length} of ${total} trips`}</small>
      {total>pageSize&&<div className="pagination-actions"><button className="button button-secondary" disabled={page===1||busy} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button className="button button-secondary" disabled={page*pageSize>=total||busy} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </footer>
    {override&&<ProgressOverride row={override} onClose={()=>setOverride(null)} onSaved={()=>{setOverride(null);setMessage("Progress updated. Refresh the driver’s booking link so they receive current trip access.");void load()}}/>}
  </section>;
}

export function AdminBookingTimeline({booking,enabled=true}:{booking:BookingDetail;enabled?:boolean}) {
  const { direct } = useBookingDelivery();
  const [refreshKey,setRefreshKey]=useState(0);
  const events=useCallback((page:number)=>adminTimeline.events(booking.id,page),[booking.id]);
  useEffect(()=>{const refresh=()=>setRefreshKey(k=>k+1);window.addEventListener(DATA_INVALIDATED_EVENT,refresh);return()=>window.removeEventListener(DATA_INVALIDATED_EVENT,refresh)},[]);
  const drivers=[...new Map(booking.engagements.filter(e=>!e.archivedAt&&e.trips.some(t=>!t.archivedAt&&t.status!=="ARCHIVED")).map(e=>[e.driver.id,e.driver])).values()];
  const routes=Object.fromEntries(booking.engagements.flatMap(e=>e.trips.map(t=>[t.id,`${t.pickupLocation} → ${t.destination}`])));
  const history = useDriverInvitations(booking.id, enabled && direct && drivers.length > 0);
  return <section className="booking-updates">
    <AdminOperationalOverview bookingId={booking.id} active={booking.status==="ACTIVE"} enabled={enabled}/>
    <div className="booking-updates-grid">
      <TimelineFeed key={booking.id} load={events} photo={adminTimeline.photo} refreshKey={refreshKey} routes={routes} active={enabled}/>
      <aside className="driver-access-section" aria-label="Driver booking access"><p className="eyebrow">Driver access</p><h2 className="section-title">Driver booking links</h2><p className="timeline-meta">Share access to this booking’s assigned trips. Refresh links after an assignment changes or a trip is reopened. If a driver’s number changes, regenerate the link before sharing.</p>
        {!drivers.length&&<p>No currently assigned drivers.</p>}
        {direct && drivers.length > 0 && <p className="timeline-meta">
          {history.unavailable && "Delivery history unavailable. "}
          <button type="button" className="text-link" onClick={history.refresh}>Refresh WhatsApp status</button>
        </p>}
        {drivers.map(driver=><DriverLinkControls key={`${booking.id}:${driver.id}`} bookingId={booking.id} driverId={driver.id} name={driver.displayName} passengerName={booking.passengerName} endsAt={booking.endsAt} active={booking.status==="ACTIVE"||booking.status==="COMPLETED"} invitation={history.invitations.find(row => row.driverId === driver.id)} refreshHistory={history.refresh}/>)}
      </aside>
    </div>
  </section>;
}

function DriverLinkControls({bookingId,driverId,name,passengerName,endsAt,active,invitation,refreshHistory}:{bookingId:string;driverId:string;name:string;passengerName:string;endsAt:string;active:boolean;invitation?:DriverInvitation;refreshHistory:()=>void}) {
  const [link,setLink]=useState<IssuedDriverLink|null>(null);
  const [expiry,setExpiry]=useState("");
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [operation, setOperation] = useState<"access" | "share" | "send" | null>(null);
  const busy = operation !== null;
  const [advanced,setAdvanced]=useState(false);
  const [confirmation,setConfirmation]=useState<"regenerate"|"revoke"|null>(null);
  const delivery = useBookingDelivery();
  const [recipient, setRecipient] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const sending = useRef(false);
  const pendingShare = useRef<AbortController | null>(null);
  useEffect(() => () => pendingShare.current?.abort(), [active]);

  function accessOptions(extend = false) {
    const date = expiry ? new Date(expiry) : null;
    if (date && Number.isNaN(date.getTime())) {
      setAdvanced(true);
      throw new Error("Choose a valid expiry date.");
    }
    const expiresAt = date?.toISOString();
    if ((extend || Date.parse(endsAt) + 86400000 <= Date.now()) && !expiresAt) {
      setAdvanced(true);
      throw new Error("Choose a future expiry below before creating or extending access.");
    }
    if (expiresAt && !validateExpiry(expiresAt, endsAt)) {
      setAdvanced(true);
      throw new Error("Choose a future expiry within 30 days after the later of booking end or now.");
    }
    return expiresAt ? { expiresAt } : {};
  }

  async function issue(regenerate = false, extend = false) {
    if (busy || !active) return;
    setOperation("access"); setError(""); setMessage("");
    try {
      const options = accessOptions(extend);
      setLink(await adminTimeline.link(bookingId, driverId, { ...options, ...(regenerate ? { regenerate: true } : {}) }));
      setMessage("Access is ready. Share with WhatsApp or copy the link.");
    } catch (error) {
      setError(timelineError(error));
    } finally {
      setConfirmation(null); setOperation(null);
    }
  }

  async function share() {
    if (!active || busy || delivery.loading || pendingShare.current) return;
    setError(""); setMessage("");
    const controller = new AbortController();
    pendingShare.current = controller;
    setOperation("share");
    let popup: Window | null = null;
    try {
      const options = accessOptions();
      if (delivery.direct && !delivery.driverConfigured) {
        setError("The Twilio driver template is not configured. Check WhatsApp settings or choose manual sharing.");
        return;
      }
      // Open within the click event so browsers allow the new tab.
      if (!delivery.direct) {
        popup = window.open("", "_blank");
        if (popup) popup.opener = null;
      }
      const driver = await getData<AdminDriver>(accountPaths.driverDetail(driverId), {
        cache: "no-store", signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (driver.id !== driverId || !driver.phone || !E164_PATTERN.test(driver.phone)) {
        setError("Add a valid WhatsApp number to this driver’s profile before sharing.");
        return;
      }
      if (delivery.direct) {
        setConsent(false);
        setRecipient(driver.phone);
        return;
      }
      const issued = await adminTimeline.link(bookingId, driverId, options);
      if (controller.signal.aborted) return;
      if (issued.bookingId !== bookingId || issued.driverId !== driverId || !issued.link) {
        setError("Could not verify the driver link. Refresh the booking and try again.");
        return;
      }
      setLink(issued);
      const text = buildDriverTripMessage(driver.displayName, passengerName, issued.link);
      const url = buildWhatsAppShareUrl(driver.phone, text);
      if (!popup) window.location.assign(url);
      else if (popup.closed) return;
      else popup.location.href = url;
      popup = null;
      setMessage("WhatsApp opened. Review the message, then press Send in WhatsApp.");
    } catch (error) {
      if (!controller.signal.aborted) setError(timelineError(error));
    } finally {
      popup?.close();
      pendingShare.current = null;
      setOperation(null);
    }
  }

  async function send() {
    if (!active || busy || !recipient || !consent || sending.current || !delivery.direct || !delivery.driverConfigured) return;
    sending.current = true;
    setOperation("send");
    try {
      const options = accessOptions();
      // Issuing on the server can replace a stale link or change its expiry.
      setLink(null);
      const result = await adminTimeline.sendWhatsApp(bookingId, driverId, {
        requestId: crypto.randomUUID(), phone: recipient, consent: true, ...options,
      });
      if (result.status === "failed" || result.status === "undelivered") {
        setError("WhatsApp could not deliver the link. Check the driver’s number before retrying.");
      } else if (result.status === "unknown" || result.status === "pending") {
        setError("Delivery is not confirmed. Check Twilio before trying again.");
      } else {
        setMessage(`${result.duplicate ? "Already requested" : "Initial WhatsApp status"} · ${deliveryLabel(result.status)}`);
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "WHATSAPP_UNAVAILABLE") {
        setError("Check WhatsApp settings and the driver’s number, then refresh the booking.");
      } else if (error instanceof ApiError && (!error.isBackendRejection || error.status >= 500)) {
        setError("Could not confirm delivery. Check Twilio before trying again.");
      } else {
        setError(timelineError(error));
      }
    } finally {
      refreshHistory();
      setRecipient(null); setOperation(null); sending.current = false;
    }
  }

  async function revoke() {
    if(busy)return;
    setOperation("access");setError("");setMessage("");
    try {await adminTimeline.revoke(bookingId,driverId);setLink(null);setMessage("Booking link access revoked.")}
    catch(error){setError(timelineError(error))}
    finally{setOperation(null);setConfirmation(null)}
  }
  return <article className="card card-pad driver-link-card">
    <h3>{name}</h3>
    {delivery.direct && invitation && <p className="timeline-meta" role="status">
      Last WhatsApp request · •••• {invitation.suffix} · {formatDateTime(invitation.createdAt)} · {deliveryLabel(invitation.status)}
    </p>}
    {link&&<p className="timeline-meta">Expires {formatDateTime(link.expiresAt)}</p>}
    <div className="timeline-actions">
      <button type="button" className="button button-secondary whatsapp-button" disabled={busy || !active || delivery.loading}
        onClick={() => void share()}>
        <WhatsAppLogo /> {operation === "share" ? "Preparing…" : "Share with WhatsApp"}
      </button>
      <button className={link?"button button-secondary":"button"} disabled={busy||!active} onClick={()=>void issue()}>{operation === "access" ? "Working…" : "Issue / refresh access"}</button>
      {link&&<button className="button" disabled={busy || !active} onClick={async()=>{try{await navigator.clipboard.writeText(link.link);setMessage("Driver booking link copied.")}catch{setError("Clipboard is unavailable. Open the link below to copy it.")}}}><FeedbackIcon name="copy"/>Copy driver booking link</button>}
    </div>
    {link&&<details className="access-options"><summary>Show link for manual copying</summary><input className="input" readOnly aria-label={`${name} driver booking link`} value={link.link} onFocus={event=>event.target.select()}/></details>}
    <details className="access-options" open={advanced} onToggle={event=>setAdvanced(event.currentTarget.open)}><summary>Access options</summary>
      <div className="field"><label htmlFor={`expiry-${driverId}`}>Link expiry (optional, your device timezone)</label><input className="input" id={`expiry-${driverId}`} type="datetime-local" disabled={busy} value={expiry} onChange={event=>setExpiry(event.target.value)}/></div>
      <div className="timeline-actions"><button className="button button-secondary" disabled={busy||!active} onClick={()=>void issue(false,true)}>Extend expiry</button><button className="button button-secondary" disabled={busy||!active} onClick={()=>setConfirmation("regenerate")}>Regenerate</button><button className="button button-danger" disabled={busy} onClick={()=>setConfirmation("revoke")}>Revoke</button></div>
    </details>
    {message&&<p className="share-link-status" role="status">{message}</p>}{error&&<p className="alert" role="alert">{error}</p>}
    {delivery.direct && !delivery.driverConfigured && <Link href="/admin/settings" className="text-link">Open WhatsApp settings</Link>}
    {recipient && active && delivery.direct && <Modal onDismiss={() => !sending.current && setRecipient(null)}>
      <section role="dialog" aria-modal="true" aria-label="Send driver trip link" className="dialog wa-dialog">
        <h2>Send driver trip link</h2>
        <p>Send a private trip update link via Twilio to <strong>{name} · {recipient}</strong>?</p>
        {delivery.sender && <small>From {delivery.sender}</small>}
        <label className="check-row">
          <input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} />
          I confirm this driver agreed to receive WhatsApp messages at this number.
        </label>
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRecipient(null)}>Cancel</button>
          <button type="button" className="button" disabled={busy || !consent} onClick={() => void send()}>
            {busy ? "Sending…" : "Send link"}
          </button>
        </div>
      </section>
    </Modal>}
    {confirmation&&<AlertDialog title={confirmation==="regenerate"?`Regenerate ${name}’s booking link?`:`Revoke ${name}’s booking link?`} confirmLabel={confirmation==="regenerate"?"Regenerate link":"Revoke link"} destructive busy={busy} onCancel={()=>setConfirmation(null)} onConfirm={()=>confirmation==="regenerate"?void issue(true):void revoke()}>
      <p>{confirmation==="regenerate"?"Previous links will stop working. Copy and share the replacement link after regenerating.":"Link access will stop. The driver can still use login access for trips assigned to them."}</p>
    </AlertDialog>}
  </article>;
}
function ProgressOverride({ row, onClose, onSaved }: {
    row: TripOverviewRow;
    onClose: () => void;
    onSaved: () => void;
}) {
    const [status, setStatus] = useState<Exclude<OperationalStatus, 'UNKNOWN'>>('SCHEDULED'), [reason, setReason] = useState(''), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
    async function submit(e: FormEvent) { e.preventDefault(); if (busy || !reason.trim() || !confirmed)
        return; setBusy(true); try {
        await adminTimeline.progress(row.tripId, status, reason.trim());
        invalidateTripMutationData([row.bookingId]);
        onSaved();
    }
    catch (e) {
        setError(timelineError(e));
    }
    finally {
        setBusy(false);
    } }
    return <Modal onDismiss={() => !busy && onClose()}><form className="dialog" role="dialog" aria-modal="true" aria-labelledby="override-title" onSubmit={submit}><h2 id="override-title">Correct / reopen trip progress</h2><p>{row.bookingReference} · {row.pickupLocation} → {row.destination}</p><p>Current progress: {progressLabels[row.operationalStatus]}</p><div className="field"><label htmlFor="requested-progress">Requested progress</label><select className="select" id="requested-progress" value={status} onChange={e => setStatus(e.target.value as typeof status)}>{(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const).map(s => <option key={s} value={s}>{progressLabels[s]}</option>)}</select></div><div className="field"><label htmlFor="progress-reason">Required reason</label><textarea className="textarea" id="progress-reason" maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)}/></div><label className="check-row"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/><span>I understand this starts a new operational cycle, resets actual timing and invalidates old queued assignments and link grants. Recorded history is preserved.</span></label><p>Refresh the driver’s booking link after saving. The reason is stored in backend audit history.</p>{error && <p className="alert" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="button" disabled={busy || !reason.trim() || !confirmed}>{busy ? 'Updating…' : 'Confirm progress change'}</button></div></form></Modal>;
}
