import { useId, type ChangeEvent } from "react";
import type { FeedbackTranslations } from "@/lib/contracts";

const languages = { hi: "Hindi", mr: "Marathi", gu: "Gujarati" } as const;
const codes = Object.keys(languages) as (keyof typeof languages)[];

export function cleanTranslations(values?: FeedbackTranslations) {
  if (!values) return undefined;
  const cleaned: FeedbackTranslations = {};
  for (const code of codes) {
    const value = values[code]?.trim();
    if (value) cleaned[code] = value;
  }
  return cleaned;
}

export function FeedbackTranslationFields({
  label, values, onChange, maxLength, multiline = false, readOnly = false,
}: {
  label: string;
  values?: FeedbackTranslations;
  onChange?: (values: FeedbackTranslations) => void;
  maxLength: number;
  multiline?: boolean;
  readOnly?: boolean;
}) {
  const id = useId();
  return <div className={multiline ? undefined : "grid-3"}>
    {codes.map(code => {
      const props = {
        id: `${id}-${code}`,
        lang: code,
        value: values?.[code] ?? "",
        maxLength,
        readOnly,
        onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
          onChange?.({ ...values, [code]: event.target.value }),
      };
      return <div className="field" key={code}>
        <label htmlFor={props.id}>{label} in {languages[code]}</label>
        {multiline ? <textarea className="textarea" {...props} /> : <input className="input" {...props} />}
      </div>;
    })}
  </div>;
}
