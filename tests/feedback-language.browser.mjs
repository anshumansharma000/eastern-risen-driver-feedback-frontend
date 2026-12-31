import assert from "node:assert/strict";
import { feedbackCopy } from "../lib/feedback-copy.ts";

const { chromium } = await import(process.env.FEEDBACK_PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ headless: true, executablePath: process.env.FEEDBACK_BROWSER_EXECUTABLE });
const base = process.env.FEEDBACK_PREVIEW_URL || "http://127.0.0.1:3000";
const prompt = "Would you recommend this driver?";
const translations = { hi: "क्या आप इसकी सिफ़ारिश करेंगे?", mr: "तुम्ही शिफारस कराल का?", gu: "શું તમે ભલામણ કરશો?" };
const options = [{ valueKey: "yes", label: "Yes" }, { valueKey: "no", label: "No" }];
const questionnaire = { schemaVersion: 2, sections: [{
  purpose: "DRIVER_FEEDBACK", title: "Driver feedback", questionnaireId: "q", questionnaireVersionId: "v",
  versionNumber: 1, questions: [{ id: "recommend", prompt, questionType: "YES_NO", isRequired: true, options }],
}] };
const context = {
  allowMultipleSubmissions: true, questionnaire,
  questionTranslations: [{ questionId: "recommend", translations, options: options.map(option => ({
    valueKey: option.valueKey,
    translations: Object.fromEntries(["hi", "mr", "gu"].map(code => [code, feedbackCopy[code][option.valueKey]])),
  })) }],
  engagement: { id: "e", sequenceNumber: 1, bookingReference: "BOOK", driver: { displayName: "Driver" }, trips: [] },
  consent: { content: "Consent", translations: { hi: "सहमति", mr: "संमती", gu: "સંમતિ" } },
  completion: { timezone: "Asia/Kolkata" },
};
const now = new Date().toISOString();
try {
  for (const [language, width] of [["hi", 390], ["mr", 850], ["gu", 1440]]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(10000);
    const copy = feedbackCopy[language];
    let submitted;
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const respond = data => route.fulfill({ json: { data } });
      if (path.endsWith("/context")) return respond(context);
      if (path.endsWith("/start")) return respond({ status: "FEEDBACK_STARTED" });
      if (path.endsWith("/submissions")) {
        submitted = request.postDataJSON();
        return respond({ id: "receipt" });
      }
      if (path.endsWith("/auth/me")) return respond({ user: { accountId: "admin", displayName: "Admin", role: "ADMIN" } });
      if (path.endsWith("/settings")) return respond({ timezone: "Asia/Kolkata" });
      if (path.endsWith("/feedback/receipt")) return respond({
        id: "receipt", language, respondent: { name: "Traveller" }, driver: { displayName: "Driver", sourceType: "AGENCY" },
        engagement: context.engagement, trips: [], bookingReference: "BOOK", submittedAt: now, receivedAt: now,
        consentedAt: now, reviewState: "NORMAL", submissionMode: "ONLINE", overallScore: 5, reviewHistory: [],
        questionnaireSections: [], answers: [{
          id: "answer", prompt: translations[language], englishPrompt: prompt, englishLabels: ["Yes"],
          purpose: "DRIVER_FEEDBACK", category: "CUSTOM", numericScore: 5, questionType: "YES_NO",
          value: { optionKey: "yes", label: copy.yes, value: true },
        }],
      });
      return route.abort();
    });
    const button = name => page.getByRole("button", { name, exact: true });
    const picker = page.locator(".feedback-language");
    const checkLayout = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(base + "/feedback?token=group-token");
    await button(feedbackCopy.en.continue).waitFor();
    assert.equal(await picker.inputValue(), "en");
    await picker.selectOption(language);
    await button(copy.continue).click();
    await page.getByText(copy.phoneMissing, { exact: true }).waitFor();
    await page.getByText(context.consent.translations[language], { exact: true }).waitFor();
    await checkLayout();
    await page.getByLabel(copy.phone, { exact: true }).fill("9876543210");
    await page.getByRole("checkbox").check();
    await button(copy.continue).click();
    await page.getByText(translations[language]).waitFor();
    await page.getByRole("radio", { name: copy.yes }).check();
    await picker.selectOption("en");
    assert.ok(await page.getByRole("radio", { name: "Yes" }).isChecked());
    await picker.selectOption(language);
    await button(copy.reviewNext).click();
    await page.getByText(copy.yes, { exact: true }).waitFor();
    await checkLayout();
    await button(copy.submit).click();
    await page.getByText(copy.thankYou).waitFor();
    assert.equal(submitted.language, language);
    assert.deepEqual(submitted.questionnaireSnapshot, questionnaire);
    assert.deepEqual(submitted.answers, [{ questionId: "recommend", value: true }]);
    await button(copy.another).click();
    await button(feedbackCopy.en.continue).waitFor();
    assert.equal(await picker.inputValue(), "en");
    await page.goto(base + "/admin/feedback/detail/?feedbackId=receipt&view=DRIVER");
    const answers = page.locator(".feedback-answers");
    await answers.getByText(translations[language]).waitFor();
    assert.equal(await answers.getByText(prompt).count(), 0);
    await button("Show English translations").click();
    await answers.getByText(prompt).waitFor();
    await answers.getByText("Yes", { exact: true }).waitFor();
    await answers.getByText(copy.yes, { exact: true }).waitFor();
    await button("Hide English translations").click();
    assert.equal(await answers.getByText(prompt).count(), 0);
    await page.close();
    console.log(language, width, "passed");
  }
} finally {
  await browser.close();
}
