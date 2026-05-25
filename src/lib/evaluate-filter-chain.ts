export type FilterLogic = "AND" | "OR";

export type FilterConditionBase = {
  logic: FilterLogic;
};

/** AND binds tighter than OR: A OR B AND C → A OR (B AND C). */
export function evaluateFilterChain<T extends FilterConditionBase>(
  conditions: T[],
  matchOne: (condition: T) => boolean,
): boolean {
  if (conditions.length === 0) return true;
  const groups: T[][] = [[conditions[0]]];
  for (let i = 1; i < conditions.length; i++) {
    const f = conditions[i];
    if (f.logic === "OR") groups.push([f]);
    else groups[groups.length - 1].push(f);
  }
  return groups.some((group) => group.every((f) => matchOne(f)));
}
