import { getData } from "./api.ts";
import { E164_PATTERN } from "./phone.ts";

export type WhatsAppSettings = {
  configured: boolean;
  driverConfigured?: boolean;
  enabled: boolean;
  mode: "manual" | "direct";
  sender: string | null;
};
export const settingsPath = "/api/v1/admin/messaging/settings";

export type DriverInvitation = {
  driverId: string;
  suffix: string;
  status: string;
  createdAt: string;
};

export function deliveryLabel(status: string) {
  switch (status) {
    case "pending": return "Pending · check before retrying";
    case "queued": return "Queued by Twilio";
    case "sending": return "Sending";
    case "sent": return "Sent · awaiting delivery";
    case "delivered": return "Delivered";
    case "read": return "Read";
    case "failed": return "Send failed";
    case "undelivered": return "Undelivered";
    default: return "Delivery unconfirmed · check before retrying";
  }
}

export function recipientsFor(
  passenger: string,
  extra: string,
  group: boolean,
) {
  const numbers = group
    ? extra
        .split(/[,;\n]/)
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
  const unique = [...new Set([passenger, ...numbers])];
  return unique.every((number) => E164_PATTERN.test(number)) ? unique : [];
}

export async function sendInvitations(
  engagement: string,
  passengerPhone: string,
  extra: string,
  group: boolean,
  report: (phone: string, status: string) => void,
) {
  for (const phone of recipientsFor(passengerPhone, extra, group)) {
    try {
      const result = await getData<{ status: string; duplicate: boolean }>(
        `/api/v1/admin/engagements/${encodeURIComponent(engagement)}/send-whatsapp`,
        {
          method: "POST",
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            phone,
            passengerPhone,
            group,
            consent: true,
          }),
        },
      );
      const label = deliveryLabel(result.status);
      report(phone, result.duplicate ? `Already requested · ${label}` : label);
    } catch {
      report(
        phone,
        "Could not confirm. Check history before retrying. Remaining recipients skipped.",
      );
      break;
    }
  }
}
