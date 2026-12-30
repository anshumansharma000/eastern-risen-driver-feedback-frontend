"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { getData } from "@/lib/api";
import {
  settingsPath,
  deliveryLabel,
  type DriverInvitation,
  recipientsFor,
  sendInvitations,
  type WhatsAppSettings,
} from "@/lib/direct-whatsapp";
import { Modal } from "./modal";

// Undefined while loading, null when only manual sharing is available.
const BookingMessagingSettings = createContext<WhatsAppSettings | null | undefined>(null);
export const FeedbackGroup = createContext(false);

export function useBookingDelivery() {
  const settings = useContext(BookingMessagingSettings);
  return {
    loading: settings === undefined,
    direct: Boolean(settings?.configured && settings.enabled && settings.mode === "direct"),
    driverConfigured: settings?.driverConfigured === true,
    sender: settings?.sender ?? null,
  };
}

export function useDriverInvitations(bookingId: string, enabled: boolean) {
  const [invitations, setInvitations] = useState<DriverInvitation[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    getData<DriverInvitation[]>(
      `/api/v1/admin/timeline/bookings/${encodeURIComponent(bookingId)}/driver-whatsapp-status`,
      { signal: controller.signal, cache: "no-store" },
    ).then(rows => {
      if (controller.signal.aborted) return;
      setInvitations(rows);
      setUnavailable(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setInvitations([]);
      setUnavailable(true);
    });
    return () => controller.abort();
  }, [bookingId, enabled, revision]);
  return { invitations, unavailable, refresh: () => setRevision(value => value + 1) };
}

function useSettings() {
  const [settings, setSettings] = useState<WhatsAppSettings | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    getData<WhatsAppSettings>(settingsPath, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(setSettings)
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => controller.abort();
  }, []);
  return { settings, setSettings, unavailable };
}

export function BookingMessaging({ children }: { children: ReactNode }) {
  const { settings, unavailable } = useSettings();
  return (
    <BookingMessagingSettings.Provider value={unavailable ? null : settings ?? undefined}>
      {children}
    </BookingMessagingSettings.Provider>
  );
}

export function WhatsAppPreferences() {
  const { settings, setSettings, unavailable } = useSettings();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  async function change(enabled: boolean, mode: string) {
    setSaving(true);
    setNotice("");
    try {
      setSettings(
        await getData<WhatsAppSettings>(settingsPath, {
          method: "PATCH",
          body: JSON.stringify({ enabled, mode }),
        }),
      );
      setNotice("WhatsApp settings saved.");
    } catch {
      setNotice(
        "Could not save. Check the sender configuration and try again.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="card card-pad settings-form wa-settings">
      <h2>WhatsApp sharing</h2>
      <p>This setting applies to passenger feedback and driver trip updates.</p>
      <p>
        {unavailable
          ? "Messaging settings unavailable. You can still share through WhatsApp."
          : !settings
            ? "Checking sender…"
            : settings.configured
              ? `Twilio sender · ${settings.sender}`
              : "Manual sharing is available. Configure the Twilio sender and feedback templates on the server to enable direct sending."}
      </p>
      {settings?.configured && (
        <>
          <label className="check-row">
            <input
              type="checkbox"
              disabled={saving}
              checked={settings.enabled}
              onChange={(e) => void change(e.target.checked, "manual")}
            />
            Enable direct sending for admins
          </label>
          {settings.enabled && settings.mode === "direct" && !settings.driverConfigured && (
            <small>Direct driver messages need a driver trip template on the server.</small>
          )}
          {settings.enabled && (
            <label>
              Sending method
              <select
                disabled={saving}
                value={settings.mode}
                onChange={(e) => void change(true, e.target.value)}
              >
                <option value="manual">Open WhatsApp</option>
                <option value="direct">Send directly via Twilio</option>
              </select>
            </label>
          )}
        </>
      )}
      <small role="status">{saving ? "Saving…" : notice}</small>
    </section>
  );
}

type Log = {
  id: string;
  suffix: string;
  createdAt: string;
  status: string;
  error: string | null;
};

export function DeliveryDialog({
  engagement,
  phone,
  sender,
  close,
}: {
  engagement: string;
  phone: string;
  sender: string | null;
  close: () => void;
}) {
  const group = useContext(FeedbackGroup);
  const [extra, setExtra] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [results, setResults] = useState<Record<string, string>>({});
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [revision, refresh] = useState(0);
  const numbers = recipientsFor(phone, extra, group);
  useEffect(() => {
    const controller = new AbortController();
    getData<Log[]>(
      "/api/v1/admin/messaging/logs?id=" + encodeURIComponent(engagement),
      { signal: controller.signal, cache: "no-store" },
    )
      .then(setLogs)
      .catch(() => {
        if (!controller.signal.aborted) setLogs(null);
      });
    return () => controller.abort();
  }, [engagement, revision]);
  async function send() {
    if (!consent || !numbers.length || sending.current) return;
    sending.current = true;
    setBusy(true);
    setResults({});
    try {
      await sendInvitations(engagement, phone, extra, group, (to, status) =>
        setResults((prev) => ({ ...prev, [to]: status })),
      );
    } finally {
      setBusy(false);
      sending.current = false;
      setConsent(false);
      refresh((x) => x + 1);
    }
  }
  return (
    <Modal
      onDismiss={() => {
        if (!sending.current) close();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Send WhatsApp invitations"
        className="dialog wa-dialog"
      >
        <h2>Send WhatsApp invitations</h2>
        <p>
          From {sender} via Twilio ·{" "}
          {group ? "Group feedback" : "Individual feedback"}
        </p>
        <strong>Passenger · {phone}</strong>
        {group && (
          <label>
            Additional travellers
            <textarea
              disabled={busy}
              rows={3}
              value={extra}
              onChange={(e) => {
                setExtra(e.target.value);
                setConsent(false);
              }}
              placeholder="One number per line, including + and country code"
            />
          </label>
        )}
        {!numbers.length && (
          <small role="alert">
            Check every number, including the country code.
          </small>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={consent}
            disabled={busy}
            onChange={(e) => setConsent(e.target.checked)}
          />
          I confirm all recipients opted in to WhatsApp messages and have not
          opted out.
        </label>
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={close}
            disabled={busy}
          >
            Close
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void send()}
            disabled={busy || !consent || !numbers.length}
          >
            {busy ? "Sending…" : `Send to ${numbers.length}`}
          </button>
        </div>
        <div role="status">
          {Object.entries(results).map(([to, status]) => (
            <p key={to}>
              {to} · {status}
            </p>
          ))}
        </div>
        <small>
          Check delivery history before retrying a pending or unknown send.
        </small>
        <div>
          <strong>Recent sends</strong>{" "}
          <button
            className="text-link"
            type="button"
            onClick={() => refresh((x) => x + 1)}
          >
            Refresh
          </button>
        </div>
        <div className="wa-history">
          {!logs
            ? "History unavailable"
            : !logs.length
              ? "No direct sends yet."
              : logs.map((log) => (
                  <p key={log.id}>
                    •••• {log.suffix} · {deliveryLabel(log.status)}{" "}
                    {log.error && `(Twilio ${log.error})`} ·{" "}
                    {new Date(log.createdAt).toLocaleString()}
                  </p>
                ))}
        </div>
      </section>
    </Modal>
  );
}
