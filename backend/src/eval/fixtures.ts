// Reproducible evaluation fixtures. Jobs and resumes here are synthetic test data, not real postings or people.
import { CandidateProfile, emptyProfile } from '../lib/candidate.js';
import type { JobFacts } from '../lib/eligibility.js';

export const RESUME_DATA = `Asha Verma
asha@example.com | github.com/ashav | linkedin.com/in/ashav

EDUCATION
B.Tech in Computer Science, Example Institute of Technology
CGPA: 8.7/10    2022 - 2026

EXPERIENCE
Data Analyst Intern | Acme Analytics   Jun 2025 - Aug 2025
- Built SQL dashboards in Tableau for weekly sales reporting
- Cleaned datasets with Pandas and automated reports in Python

PROJECTS
Cricket Match Analytics
- Analysed ball-by-ball IPL data with Python, Pandas and Statistics to model win probability
- Published Tableau dashboard of player performance

SKILLS
Python, SQL, Pandas, Tableau, Excel, Statistics

CERTIFICATIONS
Google Data Analytics Certificate
`;

export const RESUME_WEB = `Ravi Kumar
ravi@example.com
github.com/ravik

Education
B.E. Information Technology, Sample College of Engineering
CGPA 7.9
2021-2025

Work Experience
Software Engineer at Beta Labs   Jul 2025 - Present
• Built REST APIs with Node.js and PostgreSQL
• Created React and TypeScript dashboards

Projects
Realtime Chat
Chat app using React, Node.js and Docker with deployment on AWS

Technical Skills
JavaScript, TypeScript, React, Node.js, PostgreSQL, Docker, Git
`;

// Different layout: heading-less skills mention, tokens on one line, no CGPA, no dates on project.
export const RESUME_MESSY = `PRIYA S
priya@example.com
Education
M.Tech Data Science - Demo University - 2024
Experience
ML Intern, Gamma AI (Jan 2024 - Jun 2024)
- Trained PyTorch models for text classification, NLP pipeline in Python
Skills
Python | PyTorch | NLP | Git
`;

export function profile(over: {
  gradYear?: number | null; degree?: string | null; months?: number | null; kind?: 'INTERNSHIP' | 'JOB';
  skills?: string[]; inferred?: string[]; projects?: { name: string; description: string; skills: string[] }[];
  prefs?: Partial<CandidateProfile['preferences']>; noEducation?: boolean; confirmedYear?: number;
} = {}): CandidateProfile {
  const p = emptyProfile();
  if (!over.noEducation) p.education.push({ institution: 'Example Institute', degree: over.degree === undefined ? 'B.Tech' : over.degree, field: 'Computer Science', graduationYear: over.gradYear === undefined ? 2026 : over.gradYear, cgpa: 8, source: 'RESUME', evidence: 'B.Tech Example Institute 2026' });
  if (over.confirmedYear) p.education.push({ institution: 'Example Institute', degree: 'B.Tech', field: null, graduationYear: over.confirmedYear, cgpa: null, source: 'CONFIRMED', evidence: null });
  if (over.months !== undefined) p.experience.push({ title: 'Software Engineer', company: 'Test Co', kind: over.kind ?? 'JOB', start: null, end: null, months: over.months, bullets: [], source: 'RESUME', evidence: 'Software Engineer Test Co' });
  for (const s of over.skills ?? []) p.skills.push({ name: s, source: 'RESUME', evidence: `Skills: ${s}` });
  for (const s of over.inferred ?? []) p.skills.push({ name: s, source: 'INFERRED', evidence: null });
  for (const pr of over.projects ?? []) p.projects.push({ ...pr, link: null, source: 'RESUME', evidence: pr.name });
  p.preferences = { ...p.preferences, ...over.prefs };
  return p;
}

export function job(over: Partial<JobFacts> = {}): JobFacts {
  return {
    title: 'Software Engineer', company: 'Example Corp', description: 'A role.', location: 'Bengaluru, India', workMode: null, employmentType: 'FULL_TIME',
    roleFamily: 'Software Engineering', seniority: null, experienceMinYears: null, graduationYears: [], degreeRequirement: null,
    requiredSkills: ['Python', 'SQL'], preferredSkills: [], ...over,
  };
}
