// Every state a small piece of the simulation can reach, each one checked.
//
// A test of a seeded run sees only the runs it happens to make. This starts the real code at its
// beginning and does every action possible in every state, breadth first, until no action leads
// anywhere new. A state is known by its key: two states with the same key must behave alike from
// there on, so each is gone on from only once, and the search ends when the system, kept small,
// has no state left unseen. A broken rule throws, and the error tells the story of the actions that
// led to it; breadth first, that story is as short as any that breaks the rule.
//
// Each state is reached again by building the code fresh and replaying the actions that led to it,
// rather than by copying it, so the code needs nothing added to be explored; it only has to be
// deterministic, as the simulation is.

export interface System<W, A> {
  /** The system at its start, built fresh; when `telling`, it keeps a story of what happens to it. */
  start(telling: boolean): W;
  /** Everything that may be done in this state. */
  actions(world: W): readonly A[];
  /** Do one action, throwing if a rule breaks while it is done or once it has been. */
  apply(world: W, action: A): void;
  /** What decides everything the system can do from here on, and nothing else. */
  key(world: W): string;
  /** Checks of a state when it is first reached, such as that it can still finish; may change the world. */
  check?(world: W): void;
  /** What happened to a world started telling, one line to each thing. */
  story(world: W): readonly string[];
}

export interface Explored {
  /** Distinct states reached, the start among them. */
  states: number;
  /** Actions done from them. */
  transitions: number;
  /** The most actions any state needs to be reached. */
  depth: number;
}

/** A broken rule, and as short a story as any that breaks it. */
export class Counterexample extends Error {
  readonly story: readonly string[];

  constructor(rule: string, story: readonly string[]) {
    super(`${rule}\n${story.map((line, i) => `  ${String(i + 1).padStart(2)}. ${line}`).join('\n')}`);
    this.name = 'Counterexample';
    this.story = story;
  }
}

export function explore<W, A>(system: System<W, A>, limit = 100_000): Explored {
  const reach = (path: readonly A[], telling = false): W => {
    const world = system.start(telling);
    for (const action of path) system.apply(world, action);
    return world;
  };
  // The rule broke on the last of these actions, or in the check of the state they reach: do them
  // again, telling, to say what happened on the way.
  const fail = (path: readonly A[], checking: boolean, error: unknown): never => {
    const world = system.start(true);
    try {
      for (const action of path) system.apply(world, action);
      if (checking) system.check?.(world);
    } catch {
      // The same rule, broken again: the story stops where it broke.
    }
    throw new Counterexample(error instanceof Error ? error.message : String(error), system.story(world));
  };
  const seen = new Set<string>();
  let frontier: A[][] = [];
  const visit = (path: A[], world: W, next: A[][]): void => {
    const key = system.key(world);
    if (seen.has(key)) return;
    if (seen.size >= limit) throw new Error(`more than ${limit} states: explore a smaller system`);
    seen.add(key);
    next.push(path);
    try {
      system.check?.(world);
    } catch (error) {
      fail(path, true, error);
    }
  };
  visit([], reach([]), frontier);
  let transitions = 0;
  let depth = 0;
  while (frontier.length) {
    const next: A[][] = [];
    for (const path of frontier) {
      for (const action of system.actions(reach(path))) {
        const world = reach(path);
        const onward = [...path, action];
        try {
          system.apply(world, action);
        } catch (error) {
          fail(onward, false, error);
        }
        transitions += 1;
        visit(onward, world, next);
      }
    }
    if (next.length) depth += 1;
    frontier = next;
  }
  return { states: seen.size, transitions, depth };
}
