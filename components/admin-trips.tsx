"use client";

import { progressLabels } from "@/lib/timeline-rules";
import { useVisibleRefresh } from "./timeline-feed";
import { detailWithList } from "@/lib/admin-list-navigation";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import type { AdminDriver, Booking, DriverEngagement, EngagementStatus, QuestionnairePurpose, Trip, TripCreationSource, VehicleSummary } from "@/lib/contracts";
import { ApiError, apiRequest, errorMessage, errorPresentation, getData, getPaginated, resolveFormFieldErrors, type ApiErrorPresentation, type NormalizedFieldError } from "@/lib/api";
import { formatTripRange, tripSource, tripStatus } from "@/lib/status";
import { assignmentErrorFields, changedTripFields, validateTripSchedule, type TripFieldName, type TripScheduleInput, type TripValidationErrors } from "@/lib/trip-scheduling";
import { listQuery, pageAfterRemovingLastItem, totalPages } from "@/lib/pagination";
import { EmptyState, ErrorAlert, FormErrorSummary, LoadingCards, StatusBadge } from "./ui";
import { Modal } from "./modal";
import { FilterSummary, PaginationControl, useListSearchParams, usePaginatedList } from "./pagination";
import { Combobox, type ComboboxOption } from "./combobox";
import { AlertDialog } from "./alert-dialog";
import { questionnairePurposeCopy } from "@/lib/feedback-sections";
import { invalidateTripMutationData } from "@/lib/data-invalidation";

type TripDialog = { mode: "create" } | { mode: "edit"; trip: Trip };
type TripFormValues = TripScheduleInput & { driverId: string };

function toDateTimeLocal(isoDate: string) {
  const date = new Date(isoDate);
  const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localTime.toISOString().slice(0, 16);
}

function localValueToIso(value: FormDataEntryValue | null) {
  if (!value) return "";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function focusTripField(form: HTMLFormElement, field: TripFieldName) {
  (form.querySelector<HTMLElement>(`#${field}`) || form.elements.namedItem(field) as HTMLElement | null)?.focus();
}

export function tripValuesFromForm(form: HTMLFormElement): TripFormValues {
  const data = new FormData(form);
  return {
    bookingId: String(data.get("bookingId") || ""),
    pickupLocation: String(data.get("pickupLocation") || "").trim(),
    destination: String(data.get("destination") || "").trim(),
    scheduledAt: localValueToIso(data.get("scheduledAt")),
    scheduledEndAt: localValueToIso(data.get("scheduledEndAt")),
    vehicleId: String(data.get("vehicleId") || ""),
    driverId: String(data.get("driverId") || ""),
  };
}

export function changedTripValues(trip: Trip, values: TripFormValues) {
  return changedTripFields(trip, values);
}

export function AdminTrips() {
  const search = useListSearchParams();
  const [drivers, setDrivers] = useState<AdminDriver[]>([]);
  const [vehicles, setVehicles] = useState<VehicleSummary[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const sourceValues: TripCreationSource[] = ["ADMIN_ASSIGNED", "DRIVER_ENTERED"];
  const sourceParam = search.parameters.get("creationSource") as TripCreationSource | null;
  const creationSource = sourceParam && sourceValues.includes(sourceParam) ? sourceParam : null;
  const driverId = search.parameters.get("driverId");
  const bookingId = search.parameters.get("bookingId");
  const path = search.ready ? `/api/v1/admin/trips?${listQuery({ driverId, bookingId, creationSource, page: search.page, pageSize: search.pageSize })}` : null;
  const list = usePaginatedList<Trip>(path);
  const [engagementStatuses,setEngagementStatuses]=useState<Record<string,EngagementStatus>>({});
  const [dialog, setDialog] = useState<TripDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorPresentation | null>(null);
  const [dialogError, setDialogError] = useState<ApiErrorPresentation | null>(null);
  const [fieldErrors, setFieldErrors] = useState<TripValidationErrors>({});
  const [backendSummary,setBackendSummary]=useState<NormalizedFieldError[]>([]);
  const [pendingArchive, setPendingArchive] = useState<Trip | null>(null);

  useVisibleRefresh(list.refetch, 30000, !dialog && !pendingArchive && !busy);
  const loadOptions = useCallback(async () => {
    setError(null);
    try {
      const [driverList, vehicleList, bookingList] = await Promise.all([
        getPaginated<AdminDriver>("/api/v1/admin/drivers?status=ACTIVE&page=1&pageSize=100"),
        getPaginated<VehicleSummary>("/api/v1/admin/vehicles?status=ACTIVE&page=1&pageSize=100"),
        getPaginated<Booking>("/api/v1/admin/bookings?status=ACTIVE&page=1&pageSize=100"),
      ]);
      setDrivers(driverList.data); setVehicles(vehicleList.data); setBookings(bookingList.data);
    } catch (cause) {
      setError(errorPresentation(cause));
    }
  }, []);

  useEffect(() => { queueMicrotask(() => void loadOptions()); }, [loadOptions]);
  useEffect(()=>{
    const ids=[...new Set((list.items??[]).filter(trip=>trip.engagementStatus===undefined).map(trip=>trip.engagementId).filter((id):id is string=>Boolean(id)))];
    let active=true;
    queueMicrotask(()=>{if(active)setEngagementStatuses({})});
    if(!ids.length)return()=>{active=false};
    void Promise.all(ids.map(async id=>{try{return await getData<DriverEngagement>(`/api/v1/admin/engagements/${encodeURIComponent(id)}`)}catch{return null}})).then(engagements=>{
      if(active)setEngagementStatuses(Object.fromEntries(engagements.filter((item):item is DriverEngagement=>Boolean(item)).map(item=>[item.id,item.status])));
    });
    return()=>{active=false};
  },[list.items]);
  useEffect(() => {
    if (!list.pagination) return;
    const lastPage = Math.max(1, totalPages(list.pagination.total, list.pagination.pageSize));
    if (search.page > lastPage) search.setPage(lastPage, lastPage);
  }, [list.pagination, search.page]); // eslint-disable-line react-hooks/exhaustive-deps

  function openDialog(next: TripDialog) {
    setDialogError(null); setFieldErrors({}); setBackendSummary([]); setDialog(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || busy) return;
    const form = event.currentTarget;
    const values = tripValuesFromForm(form);
    const validation = validateTripSchedule(values);
    setFieldErrors(validation);
    const firstInvalid = Object.keys(validation)[0] as TripFieldName | undefined;
    if (firstInvalid) {
      focusTripField(form, firstInvalid);
      setDialogError({ message: Object.values(validation)[0] || "Review the highlighted fields." });
      return;
    }
    setBusy(true); setDialogError(null);
    try {
      if (dialog.mode === "create") {
        await apiRequest("/api/v1/admin/trips", { method: "POST", body: JSON.stringify(values) });
        invalidateTripMutationData([values.bookingId]);
      } else {
        const patch = changedTripValues(dialog.trip, values);
        if (Object.keys(patch).length === 0) { setDialog(null); return; }
        await apiRequest(`/api/v1/admin/trips/${dialog.trip.id}`, { method: "PATCH", body: JSON.stringify(patch) });
        invalidateTripMutationData([dialog.trip.booking.id,values.bookingId]);
      }
      setDialog(null); await list.refetch();
    } catch (cause) {
      const message = errorMessage(cause);
      setDialogError(errorPresentation(cause));
      if (cause instanceof ApiError) {
        const resolved=resolveFormFieldErrors(cause,["bookingId","pickupLocation","destination","scheduledAt","scheduledEndAt","vehicleId","driverId"]);
        const structured=Object.fromEntries(Object.entries(resolved.byField).filter(([field])=>["bookingId","pickupLocation","destination","scheduledAt","scheduledEndAt","vehicleId","driverId"].includes(field)));
        const fields = assignmentErrorFields[cause.code] || [];
        setFieldErrors({...Object.fromEntries(fields.map((field) => [field, message])),...structured});
        setBackendSummary(resolved.summary);
        const first=(resolved.firstField||fields[0]) as TripFieldName|undefined;
        if (first) focusTripField(form,first);
      }
    } finally { setBusy(false); }
  }

  async function archive(id: string) {
    setBusy(true);
    try {
      await apiRequest(`/api/v1/admin/trips/${id}/archive`, { method: "POST" });
      invalidateTripMutationData(pendingArchive?[pendingArchive.booking.id]:[]);
      setPendingArchive(null);
      const nextPage = pageAfterRemovingLastItem(search.page, list.items?.length ?? 0);
      if (nextPage !== search.page) search.setPage(nextPage);
      else await list.refetch();
    }
    catch (cause) { setError(errorPresentation(cause)); }
    finally { setBusy(false); }
  }

  return <>
    <div className="page-header"><div><p className="eyebrow">Journey operations</p><h1>Trips</h1><p>Create and assign trips using active drivers and vehicles. Times are shown in India Standard Time.</p></div><button className="button" onClick={() => openDialog({ mode: "create" })}>Create assigned trip</button></div>
    <div className="toolbar"><div className="filters"><select className="select" value={bookingId || ""} onChange={(event) => search.update({ bookingId: event.target.value || null }, true)} aria-label="Filter by booking"><option value="">All active bookings</option>{bookings.map((booking) => <option key={booking.id} value={booking.id}>{booking.bookingReference} · {booking.passengerName}</option>)}</select><select className="select" value={driverId || ""} onChange={(event) => search.update({ driverId: event.target.value || null }, true)} aria-label="Filter by driver"><option value="">All drivers</option>{drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.displayName}</option>)}</select><select className="select" value={creationSource || ""} onChange={(event) => search.update({ creationSource: event.target.value || null }, true)} aria-label="Filter by creation source"><option value="">All creation sources</option><option value="ADMIN_ASSIGNED">Admin assigned</option><option value="DRIVER_ENTERED">Driver entered</option></select></div><button className="button button-secondary" disabled={list.loading} onClick={() => void list.refetch()}>Refresh</button></div>
    <FilterSummary count={[bookingId,driverId,creationSource].filter(Boolean).length} onClear={() => search.update({bookingId:null,driverId:null,creationSource:null},true)} />
    {(error || list.error) && <ErrorAlert message={(error || list.error)!.message} requestId={(error || list.error)!.requestId} />}
    {list.items === null && !list.error && <LoadingCards />}
    {list.items?.length === 0 && !error && !list.error && <EmptyState title="No trips match this view">Create a journey or adjust the operational filters.</EmptyState>}
    {list.items && list.items.length > 0 && <section className="trip-list" aria-busy={list.loading}>{list.items.map((trip) => {
      const engagementStatus=trip.engagementStatus ?? (trip.engagementId?engagementStatuses[trip.engagementId]:undefined);
      const state=trip.status==="ARCHIVED"?tripStatus.ARCHIVED:engagementStatus?tripStatus[engagementStatus]:{label:trip.engagementId?"Checking feedback…":"No journey group",tone:"neutral"};
      return <article className="card trip-card" key={trip.id}><div className="trip-card-head"><div><span className="eyebrow">{tripSource[trip.creationSource]}</span><h3><Link className="text-link" href={detailWithList(`/admin/bookings/detail?bookingId=${encodeURIComponent(trip.booking.id)}`, "trips", search.parameters)}>{trip.booking.bookingReference}</Link></h3><span className="trip-meta">{trip.booking.passengerName} · {formatTripRange(trip.scheduledAt, trip.scheduledEndAt)} · {trip.driver.displayName} · {trip.vehicle.displayName}</span>{trip.engagementId&&<small className="field-help">Manage feedback for this journey group in the booking</small>}</div><div>{trip.operationalStatus && <StatusBadge label={progressLabels[trip.operationalStatus]} tone="neutral" />}<StatusBadge label={state.label} tone={state.tone} /></div></div><div className="route"><div className="route-line"><i className="route-dot" /><i className="route-dot" /></div><div className="route-points"><span><small>Pickup</small>{trip.pickupLocation}</span><span><small>Destination</small>{trip.destination}</span></div></div>{trip.status !== "ARCHIVED" && <div className="trip-actions">{trip.engagementId&&<Link className="button button-secondary" href={detailWithList(`/admin/bookings/detail?bookingId=${encodeURIComponent(trip.booking.id)}`, "trips", search.parameters)}>View booking</Link>}{engagementStatus === "READY" && <button className="button button-secondary" disabled={busy} onClick={() => openDialog({ mode: "edit", trip })}>Edit trip</button>}<button className="button button-secondary" disabled={busy} onClick={() => setPendingArchive(trip)}>Archive trip</button></div>}</article>;
    })}</section>}
    {list.pagination && <PaginationControl {...list.pagination} page={search.page} loading={list.loading} onPageChange={(page) => search.setPage(page, totalPages(list.pagination!.total, list.pagination!.pageSize))} onPageSizeChange={search.setPageSize} />}
    {dialog && <Modal onDismiss={() => !busy && setDialog(null)}><TripForm mode={dialog.mode} trip={dialog.mode === "edit" ? dialog.trip : undefined} bookings={bookings} drivers={drivers} vehicles={vehicles} busy={busy} error={dialogError} fieldErrors={fieldErrors} backendSummary={backendSummary} onCancel={() => setDialog(null)} onSubmit={submit} /></Modal>}
    {pendingArchive && <AlertDialog title={`Archive trip ${pendingArchive.booking.bookingReference}?`} confirmLabel="Archive trip" destructive busy={busy} onCancel={() => setPendingArchive(null)} onConfirm={() => void archive(pendingArchive.id)}><p>The trip will leave active views but remain available in historical records.</p></AlertDialog>}
  </>;
}

function TripForm({ mode, trip, bookings, drivers, vehicles, busy, error, fieldErrors, backendSummary, onCancel, onSubmit }: {
  mode: "create" | "edit"; trip?: Trip; bookings:Booking[]; drivers: AdminDriver[]; vehicles: VehicleSummary[]; busy: boolean;
  error: ApiErrorPresentation | null; fieldErrors: TripValidationErrors; backendSummary:NormalizedFieldError[];
  onCancel: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const driverAvailable = !trip || drivers.some((driver) => driver.id === trip.driver.id);
  const vehicleAvailable = !trip || vehicles.some((vehicle) => vehicle.id === trip.vehicle.id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  const driverOptions: ComboboxOption[] = drivers.map((driver) => ({
    value: driver.id,
    label: driver.displayName,
    description: `${driver.driverCode} · ${driver.sourceType === "OUTSOURCED" ? driver.vendorName || "Outsourced" : "Agency driver"}${!driver.assignmentEnabled ? " · unavailable for assignment" : ""}`,
    keywords: `${driver.driverCode} ${driver.vendorName || ""}`,
    disabled: !driver.assignmentEnabled && driver.id !== trip?.driver.id,
  }));
  if (trip && !driverAvailable) {
    driverOptions.unshift({ value: trip.driver.id, label: trip.driver.displayName, description: `${trip.driver.driverCode} · current assignment` });
  }
  const bookingOptions: ComboboxOption[] = bookings.map((booking) => ({
    value: booking.id,
    label: booking.bookingReference,
    description: booking.passengerName,
    keywords: booking.passengerName,
  }));
  if (trip && !bookings.some((booking) => booking.id === trip.booking.id)) {
    bookingOptions.unshift({ value: trip.booking.id, label: trip.booking.bookingReference, description: `${trip.booking.passengerName} · current booking` });
  }
  const vehicleOptions: ComboboxOption[] = vehicles.map((vehicle) => ({
    value: vehicle.id,
    label: vehicle.displayName,
    description: vehicle.registrationNumber,
    keywords: vehicle.registrationNumber,
  }));
  if (trip && !vehicleAvailable) {
    vehicleOptions.unshift({ value: trip.vehicle.id, label: trip.vehicle.displayName, description: `${trip.vehicle.registrationNumber} · current vehicle` });
  }
  return <form className="dialog" onSubmit={onSubmit} role="dialog" aria-modal="true">
    <span className="eyebrow">{mode === "edit" ? "Ready trip" : "Admin-assigned"}</span><h2 ref={headingRef} tabIndex={-1}>{mode === "edit" ? "Edit trip" : "Create a trip"}</h2>
    <p className="trip-meta">Enter times in this device’s timezone ({deviceTimeZone()}). Trip lists are displayed in India Standard Time.</p>
    {error && <ErrorAlert {...error} />}
    <FormErrorSummary errors={backendSummary}/>
    <Combobox id="bookingId" name="bookingId" label="Booking" options={bookingOptions} defaultValue={trip?.booking.id} placeholder="Search by booking reference or passenger" emptyMessage="No active bookings match that search" error={fieldErrors.bookingId} hint="Searches active bookings currently loaded." required />
    <TripField name="pickupLocation" label="Pickup location" maxLength={500} defaultValue={trip?.pickupLocation} error={fieldErrors.pickupLocation} />
    <TripField name="destination" label="Destination" maxLength={500} defaultValue={trip?.destination} error={fieldErrors.destination} />
    <ScheduleFields trip={trip} fieldErrors={fieldErrors} />
    <Combobox id="driverId" name="driverId" label="Active driver" options={driverOptions} defaultValue={trip?.driver.id} placeholder="Search by driver name or code" emptyMessage="No drivers match that search" error={fieldErrors.driverId} hint="Searches the active drivers currently loaded." required />
    <Combobox id="vehicleId" name="vehicleId" label="Active vehicle" options={vehicleOptions} defaultValue={trip?.vehicle.id} placeholder="Search by vehicle name or registration" emptyMessage="No vehicles match that search" error={fieldErrors.vehicleId} hint="Searches the active vehicles currently loaded." required />
    <div className="dialog-actions"><button type="button" className="button button-secondary" disabled={busy} onClick={onCancel}>Cancel</button><button className="button" disabled={busy}>{busy ? "Saving…" : mode === "edit" ? "Save changes" : "Create trip"}</button></div>
  </form>;
}

export function FeedbackPurposeBadges({ purposes }:{purposes:readonly QuestionnairePurpose[]}) {
  return <div className="feedback-purpose-badges">{purposes.map((purpose)=><span key={purpose}>{questionnairePurposeCopy[purpose].label}</span>)}</div>;
}

function defaultStartValue() {
  const date = new Date();
  date.setSeconds(0, 0);
  const minutes = date.getMinutes();
  date.setMinutes(minutes < 30 ? 30 : 60);
  return toDateTimeLocal(date.toISOString());
}

function addMinutesToLocal(value: string, minutes: number) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  date.setMinutes(date.getMinutes() + minutes);
  return toDateTimeLocal(date.toISOString());
}

function deviceTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "device local time";
}

function ScheduleFields({ trip, fieldErrors }: { trip?: Trip; fieldErrors: TripValidationErrors }) {
  const initialStart = trip ? toDateTimeLocal(trip.scheduledAt) : defaultStartValue();
  const [startsAt, setStartsAt] = useState(initialStart);
  const [endsAt, setEndsAt] = useState(trip ? toDateTimeLocal(trip.scheduledEndAt) : addMinutesToLocal(initialStart, 120));

  function changeStart(next: string) {
    const previousSuggestedEnd = addMinutesToLocal(startsAt, 120);
    setStartsAt(next);
    if (!endsAt || endsAt === previousSuggestedEnd) setEndsAt(addMinutesToLocal(next, 120));
  }

  return <>
    <div className="grid-2">
      <ControlledTripField name="scheduledAt" label="Trip starts" type="datetime-local" value={startsAt} onChange={changeStart} error={fieldErrors.scheduledAt} />
      <ControlledTripField name="scheduledEndAt" label="Trip ends" type="datetime-local" value={endsAt} onChange={setEndsAt} error={fieldErrors.scheduledEndAt} />
    </div>
    <div className="duration-shortcuts" aria-label="Set trip duration">
      <span>Set duration:</span>
      {[60, 120, 240].map((minutes) => <button key={minutes} className="button button-secondary" type="button" onClick={() => setEndsAt(addMinutesToLocal(startsAt, minutes))}>+{minutes / 60}h</button>)}
    </div>
  </>;
}

function ControlledTripField({ name, label, type, value, onChange, error }: { name: TripFieldName; label: string; type: string; value: string; onChange: (value: string) => void; error?: string }) {
  return <div className="field"><label htmlFor={name}>{label}</label><input className="input" id={name} name={name} type={type} value={value} onChange={(event) => onChange(event.target.value)} required aria-invalid={!!error} aria-describedby={error ? `${name}-error` : undefined} />{error && <small className="field-error" id={`${name}-error`}>{error}</small>}</div>;
}

function TripField({ name, label, type = "text", maxLength, defaultValue, error }: { name: TripFieldName; label: string; type?: string; maxLength?: number; defaultValue?: string; error?: string }) {
  return <div className="field"><label htmlFor={name}>{label}</label><input className="input" id={name} name={name} type={type} maxLength={maxLength} defaultValue={defaultValue} required aria-invalid={!!error} aria-describedby={error ? `${name}-error` : undefined} />{error && <small className="field-error" id={`${name}-error`}>{error}</small>}</div>;
}
