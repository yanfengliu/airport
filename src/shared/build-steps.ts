export type Built<Steps> = Steps extends Generator<void, infer T> ? T : never;

/** Close-up views and offline tools need the same result without frame breaks. */
export function finishBuild<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
