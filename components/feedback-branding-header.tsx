import type { FeedbackBranding } from "@/lib/contracts";

export function FeedbackBrandingHeader({ branding, copy }: { branding?: FeedbackBranding; copy?: { title: string; logo: string } }) {
  const title = branding?.title || copy?.title || "Journey feedback";
  return (
    <div className="feedback-branding-header">
      {branding?.logo && (
        // eslint-disable-next-line @next/next/no-img-element -- Uploaded logo is already sized and encoded by the API.
        <img className="feedback-branding-logo" src={branding.logo} alt={copy?.logo ?? "Travel provider logo"} />
      )}
      <strong>{title}</strong>
    </div>
  );
}
