export const feedbackIconPaths = {
  empty: "M3 5h18v14H3z M3 12h5l2 3h4l2-3h5",
  refresh: "M20 10a8 8 0 1 0-1 6 M20 4v6h-6",
  copy: "M8 8h13v13H8z M16 5V3H3v13h2",
  check: "M4 12l5 5L20 6",
  camera: "M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z M16 14a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  gallery: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M3 16l5-5 4 4 4-4 5 5 M15 7h1",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1Z M14 6l4 4",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2",
  vehicle: "M3 17v-6l3-6h12l3 6v6H3Z M3 11h18 M5 17v2m14-2v2 M7 14h1m8 0h1",
};

export function FeedbackIcon({ name }: { name: keyof typeof feedbackIconPaths }) {
  return (
    <svg aria-hidden="true" className="feedback-icon" viewBox="0 0 24 24" width="18" height="18"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={feedbackIconPaths[name]} />
    </svg>
  );
}
