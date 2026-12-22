// Every lane of the two-tier early store shares its transfer table with
// all the lanes farther down the same cross-conveyor.
import { EARLY_STORE } from '../../shared/baggage-network.ts';

export interface RackTable {
  previous: number;
  height: number;
  owner?: number;
}

export interface RackTransfer {
  start: number;
  end: number;
  entry: RackTable[];
  exit: RackTable[];
}

/** All the tables move on the same simulation clock as the cases. */
export function rackTransfer(now: number): RackTransfer {
  const tables = () => Array.from({ length: EARLY_STORE.lanes }, () => ({ previous: 0, height: 0 }));
  return { start: now, end: now, entry: tables(), exit: tables() };
}
