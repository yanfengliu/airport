// The roofs of the multi-storey car parks as car parks (src/shared/parking.ts lays out the ones on
// the ground). Re-exported from src/shared/garage-decks.ts so static parked cars and dynamic garage
// parking share the exact same deck geometry and open-stall assignment.

export { KIT_DECK, KIT_GARAGE_BOX, KIT_OUT_MOST, ROOF_FULL, garageRoofs, kitRow } from '../../shared/garage-decks.ts';
