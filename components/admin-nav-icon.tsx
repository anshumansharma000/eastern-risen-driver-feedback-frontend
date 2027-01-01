import { feedbackIconPaths } from "./feedback-icon";

const icons: Record<string, string> = {
  "/admin": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "/admin/bookings": "M3 5h18v16H3z M7 3v4m10-4v4M3 10h18 M8 15h3",
  "/admin/trips": "M8 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9",
  "/admin/drivers": "M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M3 21v-2a7 5 0 0 1 14 0v2 M17 4a4 4 0 0 1 0 7m2 4q3 1 3 6",
  "/admin/vehicles": feedbackIconPaths.vehicle,
  "/admin/vendors": "M3 9l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 M5 12v9h14v-9 M10 21v-6h4v6",
  "/admin/feedback": "M3 4h18v13H9l-6 4z M7 9h10m-10 4h6",
  "/admin/questionnaires": "M5 3h14v18H5z M8 8h1m3 0h4M8 12h1m3 0h4M8 16h1m3 0h4",
  "/admin/consent": "M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12l3 3 5-6",
  "/admin/settings": "M3 6h5m4 0h9M3 12h10m4 0h4M3 18h5m4 0h9 M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  "/admin/profile": "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-2a8 5 0 0 1 16 0v2",
};

export function AdminNavIcon({ href }: { href: string }) {
  if (!icons[href]) return null;
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[href]} />
    </svg>
  );
}
