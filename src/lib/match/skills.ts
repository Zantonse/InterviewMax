// A skill as Lightcast names it, and reading its skills-extract reply. Plain code, so tests and
// the eval script can use it without the server-only Lightcast client.
export type Skill = { id: string; name: string };

export function parseExtract(body: unknown): Skill[] {
  const data =
    typeof body === "object" && body !== null && Array.isArray((body as { data?: unknown }).data)
      ? ((body as { data: unknown[] }).data)
      : [];
  const out: (Skill & { confidence: number })[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const { skill, confidence } = item as { skill?: { id?: unknown; name?: unknown }; confidence?: unknown };
    if (typeof skill?.id !== "string" || typeof skill?.name !== "string") continue;
    if (out.some((s) => s.id === skill.id)) continue;
    out.push({
      id: skill.id,
      name: skill.name,
      confidence: typeof confidence === "number" ? confidence : 1,
    });
  }
  return out
    .sort((a, b) => b.confidence - a.confidence)
    .map(({ id, name }) => ({ id, name }));
}
