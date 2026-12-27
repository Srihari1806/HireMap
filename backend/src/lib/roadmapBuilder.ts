// Deterministic roadmap construction from real skill gaps. No LLM, no invented hours or resources.
export interface RoadmapTask { id: string; text: string; type: 'learn' | 'build'; done: boolean }
export interface RoadmapWeek { id: string; weekNumber: number; title: string; focus: string; tasks: RoadmapTask[]; resources: never[]; completed: boolean }

export function rankSkillsByDemand(jobSkillLists: string[][]): Array<{ skill: string; jobs: number }> {
  const counts = new Map<string, { skill: string; jobs: number }>();
  for (const list of jobSkillLists) {
    for (const s of new Set(list.map((x) => x.trim().toLowerCase()).filter(Boolean))) {
      const e = counts.get(s) ?? { skill: s, jobs: 0 };
      e.jobs += 1;
      counts.set(s, e);
    }
  }
  return [...counts.values()].sort((a, b) => b.jobs - a.jobs || a.skill.localeCompare(b.skill));
}

export function buildWeeks(missing: string[], durationWeeks: number, targetRole: string): RoadmapWeek[] {
  const weeks = Math.max(1, Math.min(durationWeeks, 26, Math.max(missing.length, 1)));
  const buckets: string[][] = Array.from({ length: weeks }, () => []);
  missing.forEach((s, i) => buckets[i % weeks]!.push(s)); // highest-demand skills land in the earliest weeks
  return buckets.map((skills, i) => ({
    id: `week-${i + 1}`,
    weekNumber: i + 1,
    title: `Week ${i + 1}: ${skills.join(', ')}`,
    focus: `Close the ${skills.join(', ')} gap for ${targetRole}`,
    tasks: skills.flatMap((s, j): RoadmapTask[] => [
      { id: `w${i + 1}-l${j}`, text: `Learn ${s}`, type: 'learn', done: false },
      { id: `w${i + 1}-b${j}`, text: `Build or extend a project that demonstrates ${s}`, type: 'build', done: false },
    ]),
    resources: [],
    completed: false,
  }));
}

export function applyTask(weeks: RoadmapWeek[], weekId: string, taskId: string, done: boolean) {
  let found = false;
  const next = weeks.map((w) => {
    if (w.id !== weekId) return w;
    const tasks = w.tasks.map((t) => (t.id === taskId ? ((found = true), { ...t, done }) : t));
    return { ...w, tasks, completed: tasks.length > 0 && tasks.every((t) => t.done) };
  });
  const all = next.flatMap((w) => w.tasks);
  const progress = all.length ? Math.round((all.filter((t) => t.done).length / all.length) * 100) : 0;
  return { found, weeks: next, progress };
}
