// Canonical skill names so "NodeJS", "node.js" and "Node" compare equal. Matching is on exact canonical names only.
const ALIASES: Record<string, string> = {
  js: 'javascript', ecmascript: 'javascript', ts: 'typescript', golang: 'go', nodejs: 'node.js', node: 'node.js', 'node js': 'node.js',
  reactjs: 'react', 'react.js': 'react', vuejs: 'vue', 'vue.js': 'vue', nextjs: 'next.js', expressjs: 'express', 'express.js': 'express',
  postgres: 'postgresql', psql: 'postgresql', mongo: 'mongodb', k8s: 'kubernetes', 'amazon web services': 'aws', 'google cloud': 'gcp',
  'google cloud platform': 'gcp', ml: 'machine learning', 'deep-learning': 'deep learning', sklearn: 'scikit-learn', 'scikit learn': 'scikit-learn',
  'powerbi': 'power bi', 'ms excel': 'excel', 'microsoft excel': 'excel', 'c sharp': 'c#', dotnet: '.net', 'ci cd': 'ci/cd', cicd: 'ci/cd',
  'rest api': 'rest', 'restful': 'rest', 'restful api': 'rest', 'ab testing': 'a/b testing', 'a b testing': 'a/b testing', 'dsa': 'data structures',
  'natural language processing': 'nlp', 'large language models': 'llm', 'llms': 'llm', 'spring': 'spring boot', 'tailwind css': 'tailwind',
};
export function canon(s: string): string {
  const k = s.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALIASES[k] ?? k;
}
export const sameSkill = (a: string, b: string) => canon(a) === canon(b);
