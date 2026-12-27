import type { FillPlan } from '../lib/formfill.js';

// Playwright adapter for the CONTROLLED test form only. Playwright is an optional dependency: it is loaded on demand, and the
// caller gets a clear error when it (or its browser) is not installed. It never submits unless `submit` is true.
// shortcut: no field extraction from third-party pages and no human-handoff session yet; real sites need a local runner the user can watch.

export type SubmitOutcome = 'NOT_SUBMITTED' | 'CONFIRMED' | 'UNCERTAIN';
export interface FillResult { filled: string[]; failed: { fieldId: string; error: string }[]; submit: SubmitOutcome }

export const browserEnabled = () => process.env['ENABLE_BROWSER_AUTOMATION'] === 'true';

export async function runTestForm(url: string, plan: FillPlan, resumePdf: Buffer, submit: boolean): Promise<FillResult> {
  const mod = 'playwright';
  const pw = await import(mod).catch(() => null) as { chromium: { launch: (o: object) => Promise<any> } } | null;
  if (!pw) throw new Error('Playwright is not installed on this server. Run `npm i playwright && npx playwright install chromium` to enable it.');
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(url, { timeout: 15_000 });
    const out: FillResult = { filled: [], failed: [], submit: 'NOT_SUBMITTED' };
    for (const a of plan.actions) {
      try {
        if (a.action === 'fill') await page.fill(a.selector, a.value, { timeout: 5_000 });
        else if (a.action === 'select') await page.selectOption(a.selector, { label: a.value }, { timeout: 5_000 });
        else if (a.action === 'check') await page.check(a.selector, { timeout: 5_000 });
        else await page.setInputFiles(a.selector, { name: 'resume.pdf', mimeType: 'application/pdf', buffer: resumePdf }, { timeout: 5_000 });
        out.filled.push(a.fieldId);
      } catch (e) { out.failed.push({ fieldId: a.fieldId, error: (e as Error).message.slice(0, 160) }); }
    }
    if (submit && out.failed.length === 0 && plan.canReviewAndSubmit) {
      try {
        await Promise.all([page.waitForLoadState('load', { timeout: 10_000 }), page.click('button[type=submit]', { timeout: 5_000 })]);
        // Success is recorded only when the confirmation text is actually on the page.
        out.submit = /Application received/i.test(await page.content()) ? 'CONFIRMED' : 'UNCERTAIN';
      } catch { out.submit = 'UNCERTAIN'; }
    }
    return out;
  } finally { await browser.close().catch(() => undefined); }
}
