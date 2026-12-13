export type PlanningProgress = {
  asOf: string;
  total: number;
  tasks: Record<string, { planned: number; elapsed: number } | undefined>;
};

export function completionFromPlanning(elapsed: number | undefined, estimate: number | null) {
  if (elapsed === undefined || !estimate || estimate < 0) return null;
  return Math.min(100, Math.max(0, Math.floor((elapsed * 100) / estimate)));
}
