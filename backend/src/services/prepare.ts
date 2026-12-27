import { z } from 'zod';
import { completeStructured, TaskBudget } from './llm.js';
import type { CandidateProfile } from '../lib/candidate.js';
import type { JobFacts } from '../lib/eligibility.js';
import { corpusOf, verifyAgainstCorpus, type Bullet, type Rewriter } from '../lib/tailor.js';
import { AiAnswerSchema, UNTRUSTED_NOTE, evidencePack, fenceUntrusted, type ScreeningAnswer, verifyAiAnswers, answerFromProfile } from '../lib/screening.js';
import { AppError } from '../middleware/errorHandler.js';

const RULES = 'Use ONLY the facts provided. Never add numbers, tools, employers, achievements or qualifications that are not in the facts. ' + UNTRUSTED_NOTE;

const jobBlock = (j: JobFacts) => fenceUntrusted('job_posting', `Title: ${j.title}\nCompany: ${j.company}\nRequired skills: ${j.requiredSkills.join(', ')}\nPreferred skills: ${j.preferredSkills.join(', ')}\n\n${(j.description ?? '').slice(0, 3500)}`);

export function aiRewriter(userId: string, job: JobFacts, task: TaskBudget): Rewriter {
  return async (items: Bullet[]) => {
    const r = await completeStructured(userId, {
      purpose: 'resume-rewrite', personalData: true, task, maxTokens: 1500,
      system: `You rephrase resume bullet points so they read clearly and use the posting's wording WHERE THE ORIGINAL ALREADY STATES THE SAME THING. Keep each bullet about the same length. ${RULES}`,
      prompt: `${jobBlock(job)}\n\nBullets to rephrase (JSON):\n${JSON.stringify(items.map((b) => ({ id: b.id, text: b.text })))}\n\nReturn {"rewrites":[{"id":"<same id>","text":"<rephrased bullet>"}]}. Omit a bullet if it needs no change.`,
    }, z.object({ rewrites: z.array(z.object({ id: z.string().max(20), text: z.string().max(700) })).max(20) }));
    return r.rewrites;
  };
}

export async function aiScreening(userId: string, questions: string[], profile: CandidateProfile, job: JobFacts, task: TaskBudget): Promise<ScreeningAnswer[]> {
  const pack = evidencePack(profile);
  const out: (ScreeningAnswer | null)[] = questions.map((q) => {
    const a = answerFromProfile(q, profile);
    return a ? { question: q, answer: a.answer, source: 'PROFILE', evidence: a.evidence, needsUserInput: false, warnings: [] } : null;
  });
  const open = questions.map((question, index) => ({ index, question })).filter((x) => !out[x.index]);
  if (open.length) {
    const raw = await completeStructured(userId, {
      purpose: 'screening-answers', personalData: true, task, maxTokens: 1800,
      system: `You draft answers to job-application screening questions in the first person, 1-4 sentences each. For every answer list the ids of the candidate facts that support it. If the facts do not support an answer, set needsUserInput true and answer null. ${RULES}`,
      prompt: `${jobBlock(job)}\n\nCandidate facts:\n${pack.map((f) => `${f.id}: ${f.text}`).join('\n')}\n\n${fenceUntrusted('questions', JSON.stringify(open))}\n\nReturn {"answers":[{"index":0,"answer":"...","evidenceIds":["F1"],"needsUserInput":false}]}.`,
    }, AiAnswerSchema);
    const checked = verifyAiAnswers(open, raw, pack);
    open.forEach((o, i) => { out[o.index] = checked[i]!; });
  }
  return out as ScreeningAnswer[];
}

export async function aiCoverLetter(userId: string, profile: CandidateProfile, who: string, job: JobFacts, task: TaskBudget): Promise<{ text: string; warnings: string[] }> {
  const pack = evidencePack(profile);
  const corpus = corpusOf(profile);
  let violations: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await completeStructured(userId, {
      purpose: 'cover-letter', personalData: true, task, maxTokens: 900, noCache: attempt > 0,
      system: `You write a concise, honest cover letter (under 250 words) addressed to "Hiring team". Mention only skills and experience from the candidate facts. If the posting asks for something the candidate lacks, do not claim it. ${RULES}`,
      prompt: `${jobBlock(job)}\n\nCandidate: ${who}\nCandidate facts:\n${pack.map((f) => `${f.id}: ${f.text}`).join('\n')}${violations.length ? `\n\nYour previous draft was rejected because it contained: ${violations.join('; ')}. Remove them.` : ''}\n\nReturn {"coverLetter":"..."}.`,
    }, z.object({ coverLetter: z.string().min(40).max(3000) }));
    // The posting's own company and title are allowed names; skills must come from the candidate's facts.
    const v = verifyAgainstCorpus(r.coverLetter, corpus);
    if (v.ok) return { text: r.coverLetter.trim(), warnings: [] };
    violations = v.violations;
  }
  throw new AppError(`The AI wrote claims your profile does not support (${violations.join('; ')}). No cover letter was saved. Try again or write it yourself.`, 422);
}
