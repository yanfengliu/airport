// The level the view shows while the camera follows someone or something: theirs, as they go from
// one level to another, a traveller in from the curb to check-in, a bag down into the baggage halls
// and out to its aircraft (the owner, 9 December: "When I am following a person / baggage / entity
// using the follow feature, the floor should be auto changed to whatever it is on.").

import type { Inside } from '../ui/hud.ts';

/**
 * Says when the view should change level while it follows. It takes the followed one's level when
 * following starts and each time they go onto another level. In between it leaves the view as it
 * is, so a viewer who looks at another level while following keeps it until they next change level.
 */
export class LevelFollower {
  /** The followed one's level when last looked at; null when nothing was followed then. */
  private seen: Inside | null = null;

  /** Forget the level last seen: following has started, stopped or moved to someone else. */
  reset(): void {
    this.seen = null;
  }

  /**
   * The level to show now, or null to leave the view as it is: `level` is the followed one's
   * level now, null when nothing is followed, and `shown` the level the view shows.
   */
  next(level: Inside | null, shown: Inside): Inside | null {
    const seen = this.seen;
    this.seen = level;
    return level === null || level === seen || level === shown ? null : level;
  }
}
