"use client";

import { bookingDetailLink, bookingListOrigin, detailWithList, returnToList } from "@/lib/admin-list-navigation";

import { BookingMessaging } from "./whatsapp-messaging";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AdminDriver, Booking, BookingDetail, BookingStatus, CreateBookingRequest, DriverEngagement, QuestionnairePurpose, UpdateBookingRequest, VehicleSummary } from "@/lib/contracts";
import { ApiError, apiRequest, errorPresentation, focusFirstInvalidField, getData, getPaginated, resolveFormFieldErrors, type ApiErrorPresentation, type NormalizedFieldError } from "@/lib/api";
import { canonicalPassengerPhone, E164_ERROR, passengerPhoneError } from "@/lib/booking-phone";
import { bookingMetadataErrors, bookingMetadataFromForm, FILE_NUMBER_MAX_LENGTH, TOUR_NAME_MAX_LENGTH, type BookingMetadata } from "@/lib/booking-metadata";
import { formatTripRange, tripStatus } from "@/lib/status";
import { listQuery, totalPages } from "@/lib/pagination";
import { FilterSummary, useListSearchParams, usePaginatedList, PaginationControl } from "./pagination";
import { EmptyState, ErrorAlert, FormErrorSummary, LoadingCards, StatusBadge } from "./ui";
import { AlertDialog } from "./alert-dialog";
import { Modal } from "./modal";
import { Combobox, type ComboboxOption } from "./combobox";
import { FeedbackCollectionControls, ShareFeedbackLinkAction, ShareFeedbackOnWhatsAppAction } from "./share-feedback-link";
import { BookingSections } from "./booking-sections";
import { BookingFeedbackBranding } from "./booking-feedback-branding";
import { useVisibleRefresh } from "./timeline-feed";
import { AdminBookingTimeline } from "./admin-timeline";
import { PhoneInput } from "./phone-input";
import { FeedbackPurposeBadges } from "./admin-trips";
import { invalidateEngagementFeedbackData, invalidateTripMutationData, DATA_INVALIDATED_EVENT } from "@/lib/data-invalidation";
import { questionnairePurposeCopy, questionnairePurposes } from "@/lib/feedback-sections";

type Notice = ApiErrorPresentation | null;
const bookingChanges = {
  AUTO: "Follow schedule", ACTIVE: "Active", SCHEDULED: "Scheduled", IN_PROGRESS: "In progress",
  COMPLETED: "Completed", CANCELLED: "Cancelled",
};
type BookingChange = keyof typeof bookingChanges;

function bookingBadge(booking: Booking) {
  const state = bookingStates[booking.status];
  const progress = booking.operationalStatus;
  const label = progress === "SCHEDULED" || progress === "IN_PROGRESS" ? bookingChanges[progress] : state.label;
  return { ...state, label: booking.manualStatus && booking.status !== "ARCHIVED" ? label + " · Manual" : label };
}

const bookingStates:Record<BookingStatus,{label:string;tone:string}> = {
  ACTIVE:{label:"Active",tone:"success"}, COMPLETED:{label:"Completed",tone:"neutral"},
  CANCELLED:{label:"Cancelled",tone:"danger"}, ARCHIVED:{label:"Archived",tone:"neutral"},
};
const notice = (cause:unknown) => errorPresentation(cause);
const localDateTime = (iso:string) => { const date=new Date(iso); return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16); };
const iso = (value:FormDataEntryValue|null) => { const date=new Date(String(value||"")); return Number.isNaN(date.getTime()) ? "" : date.toISOString(); };

export function AdminBookings() {
  const search=useListSearchParams();
  const allowed:BookingStatus[]=["ACTIVE","COMPLETED","CANCELLED","ARCHIVED"];
  const requested=search.parameters.get("status") as BookingStatus|null;
  const status=requested&&allowed.includes(requested)?requested:"ACTIVE";
  const list=usePaginatedList<Booking>(search.ready?`/api/v1/admin/bookings?${listQuery({status,page:search.page,pageSize:search.pageSize})}`:null);
  useVisibleRefresh(list.refetch);
  useEffect(()=>{if(!list.pagination)return;const last=Math.max(1,totalPages(list.pagination.total,list.pagination.pageSize));if(search.page>last)search.setPage(last,last)},[list.pagination,search.page]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <div className="page-header"><div><p className="eyebrow">Passenger travel</p><h1>Bookings</h1><p>Manage bookings, assign drivers to trips and collect passenger feedback.</p></div><Link className="button" href={detailWithList("/admin/bookings/new", "bookings", search.parameters)}>Create booking</Link></div>
    <div className="toolbar"><select className="select" style={{width:"auto"}} value={status} onChange={(event)=>search.update({status:event.target.value},true)} aria-label="Filter booking status"><option value="ACTIVE">Active</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option><option value="ARCHIVED">Archived</option></select><button className="button button-secondary" disabled={list.loading} onClick={()=>void list.refetch()}>Refresh</button></div>
    <FilterSummary count={status === "ACTIVE" ? 0 : 1} onClear={() => search.update({status:null},true)} />
    {list.error&&<ErrorAlert {...list.error}/>} {list.items===null&&!list.error&&<LoadingCards/>}
    {list.items?.length===0&&!list.error&&<EmptyState title={`No ${status.toLowerCase()} bookings`}>Create a booking or choose another status.</EmptyState>}
    {list.items&&list.items.length>0&&<section className="card data-list" aria-busy={list.loading}><div className="data-row booking-row data-head"><span>Reference / passenger</span><span>Booking period</span><span>Status / trips</span><span>Actions</span></div>{list.items.map((booking)=>{const state=bookingBadge(booking);return <div className="data-row booking-row" key={booking.id}><span><Link className="text-link" href={detailWithList(`/admin/bookings/detail?bookingId=${encodeURIComponent(booking.id)}`, "bookings", search.parameters)}><strong>{booking.bookingReference}</strong></Link><small>{booking.passengerName}</small>{booking.tourName&&<small>Tour: {booking.tourName}</small>}</span><span>{formatTripRange(booking.startsAt,booking.endsAt)}</span><span><StatusBadge {...state}/><small>{booking.tripCount} trip{booking.tripCount===1?"":"s"}</small></span><span className="trip-actions"><Link className="button button-secondary" href={detailWithList(`/admin/bookings/detail?bookingId=${encodeURIComponent(booking.id)}`, "bookings", search.parameters)}>View</Link>{booking.status!=="ARCHIVED"&&<Link className="button button-secondary" href={detailWithList(`/admin/bookings/edit?bookingId=${encodeURIComponent(booking.id)}`, "bookings", search.parameters)}>Edit</Link>}</span></div>})}</section>}
    {list.pagination&&<PaginationControl {...list.pagination} page={search.page} loading={list.loading} onPageChange={(page)=>search.setPage(page,totalPages(list.pagination!.total,list.pagination!.pageSize))} onPageSizeChange={search.setPageSize}/>} 
  </>;
}

export function BookingCreate() { return <BookingForm mode="create"/>; }
export function BookingEditRoute() {
  const id=useSearchParams().get("bookingId")?.trim();
  const [booking,setBooking]=useState<Booking|null>(null); const [error,setError]=useState<Notice>(null);
  useEffect(()=>{if(!id)return;void getData<BookingDetail>(`/api/v1/admin/bookings/${encodeURIComponent(id)}`).then(setBooking).catch((cause)=>setError(notice(cause)))},[id]);
  if(!id)return <EmptyState title="Choose a booking">Open a booking from the list before editing it.</EmptyState>;
  if(error)return <ErrorAlert {...error}/>; if(!booking)return <LoadingCards/>;
  return <BookingForm mode="edit" booking={booking}/>;
}

function BookingForm({mode,booking}:{mode:"create"|"edit";booking?:Booking}) {
  const params=useListSearchParams().parameters;
  const router=useRouter(); const [busy,setBusy]=useState(false); const [error,setError]=useState<Notice>(null); const [periodError,setPeriodError]=useState(""); const [phoneError,setPhoneError]=useState(""); const [metadataError,setMetadataError]=useState<Partial<Record<keyof BookingMetadata,string>>>({}); const [backendFields,setBackendFields]=useState<Record<string,string>>({}); const [backendSummary,setBackendSummary]=useState<NormalizedFieldError[]>([]);
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(busy)return;const form=event.currentTarget;const data=new FormData(form);const passengerPhone=canonicalPassengerPhone(data.get("passengerPhone"));const invalidPhone=passengerPhoneError(passengerPhone);const startsAt=iso(data.get("startsAt"));const endsAt=iso(data.get("endsAt"));const invalidPeriod=!startsAt||!endsAt||Date.parse(endsAt)<=Date.parse(startsAt);const metadata=bookingMetadataFromForm(data);const invalidMetadata=bookingMetadataErrors(metadata);setPhoneError(invalidPhone||"");setPeriodError(invalidPeriod?"Booking end must be after its start.":"");setMetadataError(invalidMetadata);setBackendFields({});setBackendSummary([]);const firstError=invalidMetadata.tourName?"#tourName":invalidMetadata.fileNumber?"#fileNumber":invalidPhone?"#passengerPhone-national":invalidPeriod?"#endsAt":null;if(firstError){form.querySelector<HTMLElement>(firstError)?.focus();return}setBusy(true);setError(null);const body:CreateBookingRequest|UpdateBookingRequest={bookingReference:String(data.get("bookingReference")||"").trim(),...metadata,passengerName:String(data.get("passengerName")||"").trim(),passengerPhone,startsAt,endsAt,notes:String(data.get("notes")||"").trim()||null};try{const saved=await getData<Booking>(mode==="create"?"/api/v1/admin/bookings":`/api/v1/admin/bookings/${booking!.id}`,{method:mode==="create"?"POST":"PATCH",body:JSON.stringify(body)});router.push(bookingDetailLink(`/admin/bookings/detail?bookingId=${encodeURIComponent(saved.id)}`, params))}catch(cause){if(cause instanceof ApiError){const resolved=resolveFormFieldErrors(cause,["bookingReference","passengerName","tourName","fileNumber","passengerPhone","startsAt","endsAt","notes"]);setBackendFields(resolved.byField);setBackendSummary(resolved.summary);if(resolved.byField.passengerPhone){setPhoneError(resolved.byField.passengerPhone);queueMicrotask(()=>form.querySelector<HTMLElement>("#passengerPhone-national")?.focus())}else queueMicrotask(()=>focusFirstInvalidField(form,resolved));if(!resolved.byField.passengerPhone&&cause.code.includes("PHONE")){setPhoneError(E164_ERROR);queueMicrotask(()=>form.querySelector<HTMLElement>("#passengerPhone-national")?.focus())}}setError(notice(cause))}finally{setBusy(false)}}
  return <><Link className="text-link feedback-back" href={booking?bookingDetailLink(`/admin/bookings/detail?bookingId=${encodeURIComponent(booking.id)}`, params):returnToList("bookings", params)}>← {booking?"Back to booking":"Back to bookings"}</Link><div className="page-header"><div><p className="eyebrow">{mode==="create"?"New booking":"Booking management"}</p><h1>{mode==="create"?"Create booking":`Edit ${booking!.bookingReference}`}</h1><p>Set the booking dates. All trips must fall within this period.</p></div></div><form className="card card-pad booking-form" onSubmit={submit} noValidate>{error&&<ErrorAlert {...error}/>}<FormErrorSummary errors={backendSummary}/><div className="grid-2"><Field name="bookingReference" label="Booking reference" maxLength={100} defaultValue={booking?.bookingReference} error={backendFields.bookingReference}/><Field name="passengerName" label="Passenger name" maxLength={200} defaultValue={booking?.passengerName} error={backendFields.passengerName}/></div><div className="grid-2"><Field name="tourName" label="Tour name" required={false} maxLength={TOUR_NAME_MAX_LENGTH} defaultValue={booking?.tourName??""} error={metadataError.tourName||backendFields.tourName}/><Field name="fileNumber" label="File number" required={false} maxLength={FILE_NUMBER_MAX_LENGTH} defaultValue={booking?.fileNumber??""} error={metadataError.fileNumber||backendFields.fileNumber}/></div><PhoneInput name="passengerPhone" label="WhatsApp number" defaultValue={booking?.passengerPhone||""} error={phoneError}/><div className="grid-2"><Field name="startsAt" label="Booking starts" type="datetime-local" defaultValue={booking?localDateTime(booking.startsAt):undefined} error={backendFields.startsAt}/><Field name="endsAt" label="Booking ends" type="datetime-local" defaultValue={booking?localDateTime(booking.endsAt):undefined} error={periodError||backendFields.endsAt}/></div><div className="field"><label htmlFor="notes">Notes (optional)</label><textarea className="textarea" id="notes" name="notes" maxLength={2000} defaultValue={booking?.notes||""} aria-invalid={Boolean(backendFields.notes)} aria-describedby={backendFields.notes?"notes-error":undefined}/>{backendFields.notes&&<small className="field-error" id="notes-error">{backendFields.notes}</small>}</div><div className="dialog-actions"><Link className="button button-secondary" href={booking?bookingDetailLink(`/admin/bookings/detail?bookingId=${encodeURIComponent(booking.id)}`, params):returnToList("bookings", params)}>Cancel</Link><button className="button" disabled={busy}>{busy?"Saving…":mode==="create"?"Create booking":"Save changes"}</button></div></form></>;
}

export function BookingDetailRoute() { return <BookingMessaging><BookingDetails/></BookingMessaging>; }
function BookingDetails() {
  const id=useSearchParams().get("bookingId")?.trim();
  return id?<BookingDetailView key={id} bookingId={id}/>:<EmptyState title="Choose a booking">Open a booking from the list to view it.</EmptyState>;
}

function BookingDetailView({bookingId}:{bookingId:string}) {
  const params=useSearchParams();
  const [booking,setBooking]=useState<BookingDetail|null>(null); const [error,setError]=useState<Notice>(null); const [busy,setBusy]=useState(false); const [archiveOpen,setArchiveOpen]=useState(false); const [adding,setAdding]=useState(false); const [pendingStatus,setPendingStatus]=useState<BookingChange|null>(null);
  const load=useCallback(async()=>{setError(null);try{setBooking(await getData<BookingDetail>(`/api/v1/admin/bookings/${encodeURIComponent(bookingId)}`))}catch(cause){setError(notice(cause))}},[bookingId]);
  useVisibleRefresh(load, 30000, !busy && !adding && !pendingStatus && !archiveOpen);
  useEffect(()=>{queueMicrotask(()=>void load())},[load]);
  useEffect(()=>{const refresh=()=>void load();window.addEventListener(DATA_INVALIDATED_EVENT,refresh);window.addEventListener("api-stale-state",refresh);return()=>{window.removeEventListener(DATA_INVALIDATED_EVENT,refresh);window.removeEventListener("api-stale-state",refresh)}},[load]);
  async function update(status:BookingChange){setBusy(true);try{await apiRequest(`/api/v1/admin/bookings/${bookingId}`,{method:"PATCH",body:JSON.stringify({status})});setPendingStatus(null);await load()}catch(cause){setError(notice(cause))}finally{setBusy(false)}}
  async function archive(){setBusy(true);try{await apiRequest(`/api/v1/admin/bookings/${bookingId}/archive`,{method:"POST"});setArchiveOpen(false);await load()}catch(cause){setError(notice(cause))}finally{setBusy(false)}}
  if(error&&!booking)return <><ErrorAlert {...error}/><button className="button button-secondary" onClick={()=>void load()}>Try again</button></>;if(!booking)return <LoadingCards/>;const state=bookingBadge(booking);
  const origin=bookingListOrigin(params);
  const editHref=bookingDetailLink(`/admin/bookings/edit?bookingId=${encodeURIComponent(booking.id)}`, params);
  return <><Link className="text-link feedback-back" href={returnToList(origin, params)}>← Back to {origin}</Link><div className="page-header booking-header"><div><p className="eyebrow">Passenger booking</p><h1>{booking.bookingReference}</h1><p>{booking.passengerName} · {formatTripRange(booking.startsAt,booking.endsAt)}</p></div><StatusBadge {...state}/></div>{error&&<ErrorAlert {...error}/>}<div className="toolbar detail-actions">{booking.status==="ACTIVE"&&<button className="button" disabled={busy} onClick={()=>setAdding(true)}>Add trip</button>}{booking.status!=="ARCHIVED"&&<Link className="button button-secondary" href={editHref}>Edit booking</Link>}<BookingActionMenu>{booking.status!=="ARCHIVED"&&<><label className="field">Change booking status<select aria-label="Change booking status" className="select" value="" disabled={busy} onChange={event=>setPendingStatus(event.target.value as BookingChange)}><option value="" disabled>Choose status</option>{(Object.keys(bookingChanges) as BookingChange[]).map(value=><option key={value} value={value}>{bookingChanges[value]}</option>)}</select></label></>}{booking.status!=="ARCHIVED"&&<button className="button button-danger" disabled={busy} onClick={()=>setArchiveOpen(true)}>Archive</button>}</BookingActionMenu></div><BookingSections sections={[{id:"booking-overview",label:"Overview",render:()=>(<div className="grid-3 booking-summary"><section className="card stat"><span>Passenger</span><strong>{booking.passengerName}</strong><small>Booking contact</small></section><section className="card stat"><span>WhatsApp number</span><strong>{booking.passengerPhone||"Missing"}</strong>{booking.passengerPhone?<small>Passenger contact</small>:<small className="field-error">Legacy booking · <Link className="text-link" href={editHref}>Add phone number</Link></small>}</section><section className="card stat" data-missing={!booking.tourName}><span>Tour name</span><strong>{booking.tourName||"—"}</strong><small>{booking.tourName?"Booking metadata":"Not supplied"}</small></section><section className="card stat" data-missing={!booking.fileNumber}><span>File number</span><strong>{booking.fileNumber||"—"}</strong><small>{booking.fileNumber?"Booking metadata":"Not supplied"}</small></section><section className="card stat"><span>Trips</span><strong>{booking.tripCount}</strong><small>Across {booking.engagements.length} journey group{booking.engagements.length===1?"":"s"}</small></section><section className="card stat" data-missing={!booking.notes}><span>Notes</span><strong className="booking-note">{booking.notes||"—"}</strong><small>{booking.notes?"Internal booking notes":"No notes supplied"}</small></section></div>)},{id:"booking-timeline",label:"Trip updates",render:(active)=><AdminBookingTimeline booking={booking} enabled={active}/>},{id:"booking-feedback",label:"Passenger feedback",render:()=>(<section className="booking-trips"><div className="section-heading"><div><p className="eyebrow">Feedback by driver</p><h2 className="section-title">Passenger feedback</h2><p>Manage each driver’s feedback sections and share passenger links.</p></div></div><BookingFeedbackBranding key={booking.id} booking={booking} onSaved={feedbackBranding=>setBooking(current=>current?.id===booking.id?{...current,feedbackBranding}:current)}/>{booking.engagements.length===0?<EmptyState title="No trips yet">{booking.status==="ACTIVE"?"Add the first trip to this booking.":"No trips were added to this booking."}</EmptyState>:<div className="trip-list">{[...booking.engagements].sort((a,b)=>a.sequenceNumber-b.sequenceNumber).map(item=><BookingEngagement key={item.id} engagement={item} passengerPhone={booking.passengerPhone} editHref={editHref}/>)}</div>}</section>)}]} />{adding&&<Modal onDismiss={()=>!busy&&setAdding(false)}><AddTrip booking={booking} onSaved={async()=>{setAdding(false);await load()}} onCancel={()=>setAdding(false)}/></Modal>}{pendingStatus&&<AlertDialog title={`Set ${booking.bookingReference} to ${bookingChanges[pendingStatus]}?`} confirmLabel="Change status" destructive={pendingStatus==="CANCELLED"} busy={busy} onCancel={()=>setPendingStatus(null)} onConfirm={()=>void update(pendingStatus)}><p>{pendingStatus==="AUTO"?"The booking will follow its trips again.":pendingStatus==="CANCELLED"?"This revokes driver links and cancels unfinished trips.":"This status stays in effect until you change it or choose Follow schedule."}</p>{error&&<ErrorAlert {...error}/>}</AlertDialog>}{archiveOpen&&<AlertDialog title={`Archive ${booking.bookingReference}?`} confirmLabel="Archive booking" destructive busy={busy} onCancel={()=>setArchiveOpen(false)} onConfirm={()=>void archive()}><p>The booking and its history will remain available in archived views.</p></AlertDialog>}</>;
}

function BookingActionMenu({children}:{children:ReactNode}) {
  const root=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{if(root.current&&!root.current.contains(event.target as Node))root.current.open=false};
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"&&root.current?.open){root.current.open=false;root.current.querySelector("summary")?.focus()}};
    document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape)};
  },[]);
  return <details ref={root} className="booking-more-actions" onClick={event=>{if(event.target instanceof Element&&event.target.closest("button"))event.currentTarget.open=false}}><summary className="button button-secondary">More actions</summary><div className="booking-action-menu">{children}</div></details>;
}

function BookingEngagement({engagement,passengerPhone,editHref}:{engagement:DriverEngagement;passengerPhone:string|null;editHref:string}){
  const state=tripStatus[engagement.status];
  const shareable=engagement.status==="READY"||engagement.status==="FEEDBACK_STARTED";
  const driverType=engagement.driver.vendorName|| (engagement.driver.sourceType==="AGENCY"?"Agency driver":"Outsourced driver");
  const [editingSections,setEditingSections]=useState(false);
  const [selectedSections,setSelectedSections]=useState<QuestionnairePurpose[]>([]);
  const [savedSections,setSavedSections]=useState<QuestionnairePurpose[]|null>(null);
  const [sectionError,setSectionError]=useState<Notice>(null);
  const [savingSections,setSavingSections]=useState(false);
  useEffect(()=>{const closeIfRebuilt=(event:Event)=>{const resources=(event as CustomEvent<{resources?:string[]}>).detail?.resources;if(resources?.includes("trips")){setEditingSections(false);setSectionError(null);setSavedSections(null)}};window.addEventListener(DATA_INVALIDATED_EVENT,closeIfRebuilt);return()=>window.removeEventListener(DATA_INVALIDATED_EVENT,closeIfRebuilt)},[]);
  const displayedSections=savedSections??engagement.feedbackPurposes;
  function openSectionEditor(){setSelectedSections([...displayedSections]);setSectionError(null);setEditingSections(true)}
  function toggleSection(purpose:QuestionnairePurpose,checked:boolean){setSelectedSections(current=>checked?[...new Set([...current,purpose])]:current.filter(item=>item!==purpose));setSectionError(null)}
  async function saveSections(){
    if(selectedSections.length<1||selectedSections.length>3){setSectionError({message:"Choose between one and three feedback sections."});return}
    setSavingSections(true);setSectionError(null);
    try{
      const response=await apiRequest<{data:DriverEngagement}>(`/api/v1/admin/engagements/${encodeURIComponent(engagement.id)}/feedback-sections`,{method:"PATCH",body:JSON.stringify({feedbackPurposes:selectedSections})});
      setSavedSections([...response.data.feedbackPurposes]);
      setEditingSections(false);
      invalidateEngagementFeedbackData([engagement.booking.id]);
    }catch(cause){
      if(cause instanceof ApiError&&cause.code==="ENGAGEMENT_FEEDBACK_SECTIONS_NOT_EDITABLE"){setEditingSections(false);invalidateEngagementFeedbackData([engagement.booking.id]);return}
      if(cause instanceof ApiError&&cause.code==="BOOKING_FEEDBACK_PURPOSE_ALREADY_ASSIGNED"){setSectionError(notice(cause));return}
      setSectionError(notice(cause));
    }finally{setSavingSections(false)}
  }
  return <article className="card booking-engagement-card">
    <header className="booking-engagement-header">
      <div className="booking-engagement-identity"><span className="eyebrow">Journey group {engagement.sequenceNumber}</span><h3>{engagement.driver.displayName}</h3><p>{engagement.driver.driverCode} · {driverType}</p></div>
      <StatusBadge {...state}/>
    </header>
    <section className="booking-engagement-sections" aria-label="Feedback sections"><div><span>Feedback sections</span><FeedbackPurposeBadges purposes={displayedSections}/></div>{engagement.status==="READY"&&<button type="button" className="button button-secondary" onClick={openSectionEditor}>Edit feedback sections</button>}</section>
    <section className="booking-engagement-trips" aria-label="Covered trips"><div className="booking-engagement-section-title"><span>Covered trips</span><strong>{engagement.trips.length}</strong></div><ol>{[...engagement.trips].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)).map((trip,index)=><li key={trip.id}><span className="booking-engagement-trip-number">{index+1}</span><div><strong>{trip.pickupLocation} → {trip.destination}</strong><small>{formatTripRange(trip.scheduledAt,trip.scheduledEndAt)}</small><small>{trip.vehicle.displayName} · {trip.vehicle.registrationNumber}</small></div></li>)}</ol></section>
    {shareable&&<footer className="booking-engagement-actions"><FeedbackCollectionControls engagementId={engagement.id} audience="admin" status={engagement.status}><ShareFeedbackOnWhatsAppAction engagementId={engagement.id} passengerPhone={passengerPhone} editHref={editHref}/><ShareFeedbackLinkAction engagementId={engagement.id} audience="admin" status={engagement.status}/></FeedbackCollectionControls></footer>}
    {editingSections&&<Modal onDismiss={()=>!savingSections&&setEditingSections(false)}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby={`edit-feedback-sections-${engagement.id}`}><p className="eyebrow">Journey group {engagement.sequenceNumber}</p><h2 id={`edit-feedback-sections-${engagement.id}`}>Edit feedback sections</h2><p>Choose the sections this passenger will receive. Saving revokes any previously shared feedback link.</p>{sectionError&&<ErrorAlert {...sectionError}/>}<fieldset className="feedback-section-fieldset"><legend>Feedback sections</legend><div className="feedback-section-options">{questionnairePurposes.map(purpose=><label className="check-row" key={purpose}><input type="checkbox" checked={selectedSections.includes(purpose)} onChange={event=>toggleSection(purpose,event.target.checked)}/><span>{questionnairePurposeCopy[purpose].label}<small>{questionnairePurposeCopy[purpose].help}</small></span></label>)}</div><small className="field-help">Select at least one section. Assign each arrival or tour experience section to just one journey group per booking.</small></fieldset><div className="dialog-actions"><button type="button" className="button button-secondary" disabled={savingSections} onClick={()=>setEditingSections(false)}>Cancel</button><button type="button" className="button" disabled={savingSections||selectedSections.length===0} onClick={()=>void saveSections()}>{savingSections?"Saving…":"Save sections"}</button></div></section></Modal>}
  </article>
}

function AddTrip({booking,onSaved,onCancel}:{booking:BookingDetail;onSaved:()=>void;onCancel:()=>void}) {
  const [drivers,setDrivers]=useState<AdminDriver[]>([]);const [vehicles,setVehicles]=useState<VehicleSummary[]>([]);const [busy,setBusy]=useState(false);const [error,setError]=useState<Notice>(null);const [periodError,setPeriodError]=useState("");
  useEffect(()=>{void Promise.all([getPaginated<AdminDriver>("/api/v1/admin/drivers?status=ACTIVE&page=1&pageSize=100"),getPaginated<VehicleSummary>("/api/v1/admin/vehicles?status=ACTIVE&page=1&pageSize=100")]).then(([d,v])=>{setDrivers(d.data);setVehicles(v.data)}).catch((cause)=>setError(notice(cause)))},[]);
  const driverOptions:ComboboxOption[]=drivers.map((driver)=>({value:driver.id,label:driver.displayName,description:`${driver.driverCode} · ${driver.sourceType==="AGENCY"?"Agency":driver.vendorName||"Outsourced"}`,disabled:!driver.assignmentEnabled}));
  const vehicleOptions:ComboboxOption[]=vehicles.map((vehicle)=>({value:vehicle.id,label:vehicle.displayName,description:vehicle.registrationNumber,keywords:vehicle.registrationNumber}));
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);const scheduledAt=iso(data.get("scheduledAt"));const scheduledEndAt=iso(data.get("scheduledEndAt"));if(!scheduledAt||!scheduledEndAt||Date.parse(scheduledEndAt)<=Date.parse(scheduledAt)||Date.parse(scheduledAt)<Date.parse(booking.startsAt)||Date.parse(scheduledEndAt)>Date.parse(booking.endsAt)){setPeriodError("Trip start and end must be ordered and fall within the booking period.");return}setBusy(true);setError(null);try{await apiRequest("/api/v1/admin/trips",{method:"POST",body:JSON.stringify({bookingId:booking.id,pickupLocation:String(data.get("pickupLocation")||"").trim(),destination:String(data.get("destination")||"").trim(),scheduledAt,scheduledEndAt,driverId:String(data.get("driverId")||""),vehicleId:String(data.get("vehicleId")||"")})});invalidateTripMutationData([booking.id]);await onSaved()}catch(cause){setError(notice(cause))}finally{setBusy(false)}}
  return <form className="dialog dialog-wide" role="dialog" aria-modal="true" onSubmit={submit}><p className="eyebrow">{booking.bookingReference}</p><h2>Add a trip</h2><p className="trip-meta">{booking.passengerName} · booking window {formatTripRange(booking.startsAt,booking.endsAt)}</p>{error&&<ErrorAlert {...error}/>}<div className="field"><label>Booking</label><input className="input input-readonly" value={`${booking.bookingReference} · ${booking.passengerName}`} readOnly/></div><div className="grid-2"><Field name="pickupLocation" label="Pickup location" maxLength={500}/><Field name="destination" label="Destination" maxLength={500}/></div><div className="grid-2"><Field name="scheduledAt" label="Trip starts" type="datetime-local" min={localDateTime(booking.startsAt)} max={localDateTime(booking.endsAt)}/><Field name="scheduledEndAt" label="Trip ends" type="datetime-local" min={localDateTime(booking.startsAt)} max={localDateTime(booking.endsAt)} error={periodError}/></div><Combobox id="driverId" name="driverId" label="Active driver" options={driverOptions} placeholder="Search drivers" emptyMessage="No drivers match" required/><Combobox id="vehicleId" name="vehicleId" label="Active vehicle" options={vehicleOptions} placeholder="Search vehicles" emptyMessage="No vehicles match" required/><p className="field-help">Feedback sections are assigned automatically based on the order of journey groups in the booking.</p><div className="dialog-actions"><button type="button" className="button button-secondary" disabled={busy} onClick={onCancel}>Cancel</button><button className="button" disabled={busy}>{busy?"Creating…":"Create trip"}</button></div></form>;
}

function Field({name,label,type="text",required=true,error,hint,...rest}:{name:string;label:string;type?:string;required?:boolean;error?:string;hint?:string;[key:string]:unknown}) { const describedBy=[hint&&`${name}-help`,error&&`${name}-error`].filter(Boolean).join(" ")||undefined;return <div className="field"><label htmlFor={name}>{label}</label><input className="input" id={name} name={name} type={type} required={required} aria-invalid={!!error} aria-describedby={describedBy} {...rest}/>{hint&&<small id={`${name}-help`}>{hint}</small>}{error&&<small className="field-error" id={`${name}-error`} role="alert">{error}</small>}</div> }
