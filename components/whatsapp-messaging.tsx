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
  recipientsFor,
  sendInvitations,
  type WhatsAppSettings,
} from "@/lib/direct-whatsapp";
import { Modal } from "./modal";

const Settings = createContext<WhatsAppSettings | null>(null);
export const FeedbackGroup = createContext(false);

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
  const { settings } = useSettings();
  return <Settings.Provider value={settings}>{children}</Settings.Provider>;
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
      <h2>WhatsApp feedback invitations</h2>
      <p>
        {unavailable
          ? "Messaging settings unavailable. You can still share through WhatsApp."
          : !settings
            ? "Checking sender…"
            : settings.configured
              ? `Twilio sender · ${settings.sender}`
              : "Manual sharing is available. Configure the Twilio sender and both templates on the server to enable direct sending."}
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
          {settings.enabled && (
            <label>
              Default sending method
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
      <small role="status">{notice}</small>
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

export function DeliveryOptions({
  engagement,
  phone,
  manual,
}: {
  engagement: string;
  phone: string | null | undefined;
  manual: ReactNode;
}) {
  const settings = useContext(Settings);
  const [open, setOpen] = useState(false);
  if (!settings?.enabled || !phone) return manual;
  const direct = (
    <button
      type="button"
      className={
        settings.mode === "direct" ? "button" : "button button-secondary"
      }
      onClick={() => setOpen(true)}
    >
      Send via Twilio
    </button>
  );
  return (
    <>
      {settings.mode === "direct" ? direct : manual}
      {settings.mode === "direct" ? manual : direct}
      {open && (
        <DeliveryDialog
          engagement={engagement}
          phone={phone}
          sender={settings.sender}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function DeliveryDialog({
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
          Check pending or unknown sends before using manual sharing. Close this
          window to open WhatsApp.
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
                    •••• {log.suffix} · {log.status}{" "}
                    {log.error && `(Twilio ${log.error})`} ·{" "}
                    {new Date(log.createdAt).toLocaleString()}
                  </p>
                ))}
        </div>
      </section>
    </Modal>
  );
}
