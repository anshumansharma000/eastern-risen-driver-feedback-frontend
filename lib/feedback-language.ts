import type { FeedbackLanguage, FeedbackTranslations, PassengerContext } from "./contracts.ts";

export const feedbackLanguages: Record<FeedbackLanguage, string> = {
  en: "English",
  hi: "हिन्दी",
  mr: "मराठी",
  gu: "ગુજરાતી",
};

const sectionTitles = {
  ARRIVAL_EXPERIENCE: { hi: "आगमन और बुकिंग का अनुभव", mr: "आगमन आणि बुकिंगचा अनुभव", gu: "આગમન અને બુકિંગનો અનુભવ" },
  DRIVER_FEEDBACK: { hi: "ड्राइवर के बारे में प्रतिक्रिया", mr: "चालकाबद्दल अभिप्राय", gu: "ડ્રાઇવર વિશે પ્રતિસાદ" },
  TOUR_EXPERIENCE: { hi: "दौरे का समन्वय और अनुभव", mr: "सहलीचे नियोजन आणि अनुभव", gu: "પ્રવાસનું સંકલન અને અનુભવ" },
};

export function localizedFeedback(context: PassengerContext, language: FeedbackLanguage) {
  if (language === "en") return { sections: context.questionnaire.sections, notice: context.consent.content, fallback: false };

  const translations = new Map(context.questionTranslations?.map(item => [item.questionId, item]));
  const locale = language;
  let fallback = false;
  function translate(source: string, values?: FeedbackTranslations) {
    const translated = values?.[locale];
    if (!translated) fallback = true;
    return translated || source;
  }

  const sections = context.questionnaire.sections.map(section => ({
    ...section,
    title: sectionTitles[section.purpose][language],
    questions: section.questions.map(question => {
      const localized = translations.get(question.id);
      const labels = new Map(localized?.options.map(option => [option.valueKey, option.translations]));
      return {
        ...question,
        prompt: translate(question.prompt, localized?.translations),
        options: question.options.map(option => ({
          ...option,
          label: translate(option.label, labels.get(option.valueKey)),
        })),
      };
    }),
  }));
  const notice = translate(context.consent.content, context.consent.translations);
  return { sections, notice, fallback };
}
