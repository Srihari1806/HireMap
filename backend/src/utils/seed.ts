// EXPLICIT demo fixtures. Never runs on server start. Usage: npm run seed:demo
// Rows are tagged source = "DEMO" and are hidden from the API unless ALLOW_DEMO_DATA=true.
import { prisma } from './database.js';

const FIXTURES = [
  { title: 'Frontend Developer Intern (DEMO)', company: 'Demo Co A', type: 'INTERNSHIP', domain: ['Frontend'], location: 'Bangalore', remote: false, requiredSkills: ['React', 'TypeScript', 'CSS'] },
  { title: 'Backend Engineer (DEMO)', company: 'Demo Co B', type: 'FULL_TIME', domain: ['Backend'], location: 'Remote', remote: true, requiredSkills: ['Node.js', 'PostgreSQL', 'Docker'] },
];

export async function seedDemo() {
  for (const f of FIXTURES) {
    const sourceUrl = `https://demo.invalid/${f.title.replace(/\W+/g, '-').toLowerCase()}`;
    await prisma.job.upsert({
      where: { sourceUrl }, update: {},
      create: { ...f, sourceUrl, source: 'DEMO', verified: false, description: 'Demonstration fixture. Not a real vacancy.' },
    });
  }
  console.log(`Seeded ${FIXTURES.length} DEMO fixtures`);
}

if (process.argv[1] && /seed\.(ts|js)$/.test(process.argv[1])) {
  seedDemo().finally(() => prisma.$disconnect());
}
