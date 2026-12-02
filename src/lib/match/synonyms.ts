// Terms an ATS search or a recruiter treats as the same skill. Keyword coverage counts a posting
// term as found when the resume has any word in its group, so "LMS" covers "learning platform".
// Lightcast's skills list (lightcast.ts) gives the key terms of a posting when it's set up; this
// list does the matching either way, so the resume never leaves the app for it.
//
// Keep groups tight: two words go in one group only when a recruiter searching for one would be
// happy to find the other. Short words that mean something else elsewhere ("pm", "cs") stay out.
export const SYNONYM_GROUPS: string[][] = [
  ["learning platform", "lms", "learning management system", "lxp", "learning experience platform"],
  ["revenue operations", "revops", "rev ops", "sales operations", "sales ops"],
  ["user experience", "ux", "user experience design", "ux design", "user research", "human centered design", "human-centered design", "design thinking"],
  ["user interface", "ui", "ui design", "interface design"],
  ["product management", "product manager", "product owner", "product lead"],
  ["workflow design", "process design", "workflow automation", "workflows"],
  ["generative ai", "genai", "gen ai", "llm", "llms", "large language model", "large language models", "chatgpt", "gpt"],
  ["artificial intelligence", "ai"],
  ["machine learning", "ml"],
  ["natural language processing", "nlp"],
  ["responsible ai", "ai governance", "ai ethics", "ai safety", "trustworthy ai"],
  ["ai coaching", "ai coach", "ai-powered coaching", "coaching bot"],
  ["sales coaching", "deal coaching", "call coaching"],
  ["sales enablement", "revenue enablement", "go-to-market enablement", "gtm enablement", "field enablement", "seller enablement"],
  ["personalized learning", "personalised learning", "adaptive learning", "tailored learning", "learning personalization"],
  ["instructional design", "learning design", "learning experience design", "curriculum design"],
  ["ramp time", "time to ramp", "time to productivity", "ramp"],
  ["win rate", "close rate", "win-rate"],
  ["quota attainment", "attainment", "quota", "percent of quota"],
  ["knowledge management", "content hub", "knowledge base", "content management", "content library"],
  ["playbooks", "playbook", "sales playbook"],
  ["experimentation", "experiments", "a/b testing", "ab testing", "split testing"],
  ["pilot", "pilots", "piloted", "pilot program"],
  ["customer relationship management", "crm", "salesforce", "hubspot"],
  ["key performance indicators", "kpis", "kpi"],
  ["stakeholder management", "stakeholders", "executive stakeholders"],
  ["executive communication", "executive audiences", "executive presentations", "executive briefings", "c-suite", "c-level"],
  ["data governance", "data stewardship"],
  ["structured query language", "sql"],
  ["javascript", "js"],
  ["amazon web services", "aws"],
  ["google cloud", "gcp", "google cloud platform"],
  ["microsoft azure", "azure"],
  ["continuous integration", "ci/cd", "ci cd", "continuous delivery", "continuous deployment"],
  ["etl", "extract transform load", "elt", "data pipelines", "data pipeline"],
  ["business intelligence", "bi", "tableau", "power bi", "looker"],
  ["account executive", "account executives", "ae", "aes"],
  ["go-to-market", "go to market", "gtm"],
  ["software as a service", "saas"],
  ["product-led growth", "product led growth", "plg"],
  ["design systems", "design system", "component library"],
  ["prototyping", "prototype", "prototypes"],
  ["onboarding", "new hire onboarding", "new-hire onboarding", "new hire training"],
  ["people management", "team leadership", "led a team", "direct reports", "built and led"],
  ["program management", "program manager"],
  ["project management", "project manager", "pmp"],
  ["agile", "scrum", "kanban"],
  ["application programming interface", "api", "apis", "rest api"],
  ["change management", "organizational change"],
];

// Lowercase words only, so "Ci/CD", "go-to-market" and "go to market" compare equal.
export function normalizeTerm(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9+#/'&]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
}

const GROUP_INDEX = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const word of group) GROUP_INDEX.set(normalizeTerm(word), group);
}

function singular(term: string): string {
  const t = term.trim();
  if (t.length > 4 && t.endsWith("ies")) return ` ${t.slice(0, -3)}y `;
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return ` ${t.slice(0, -1)} `;
  return ` ${t} `;
}

// The words that count for a term: the term, its synonyms, and each one singular or plural.
export function variantsOf(term: string): string[] {
  const key = normalizeTerm(term);
  const group = GROUP_INDEX.get(key) ?? GROUP_INDEX.get(singular(key));
  const words = group ? [term, ...group] : [term];
  const out = new Set<string>();
  for (const w of words) {
    const n = normalizeTerm(w);
    if (n.trim().length < 2) continue;
    out.add(n);
    out.add(singular(n));
    out.add(` ${n.trim()}s `);
  }
  return [...out];
}

// Whether the resume has the term or one of its synonyms. via is the word that matched when it
// wasn't the term itself.
export function findTerm(term: string, resume: string): { found: boolean; via: string } {
  const text = normalizeTerm(resume);
  const own = normalizeTerm(term);
  for (const v of variantsOf(term)) {
    if (text.includes(v)) {
      const same = v === own || v === singular(own) || v === ` ${own.trim()}s `;
      return { found: true, via: same ? "" : v.trim() };
    }
  }
  return { found: false, via: "" };
}
