// Each case is held by the part of that name, or, where its handle is not a part of its own, by its
// highest point (`y`) or its furthest along its length (`x`), nearest the middle: a handle on top
// or at one end.
export const luggageGrips = {
  'softside-rolling-suitcase': 'TelescopingHandle',
  'checked-trunk-suitcase': 'TelescopingHandle',
  'rolling-laptop-tote': 'TelescopingHandle',
  'pilot-flight-case': 'TelescopingHandle',
  'wheeled-travel-duffel': 'EndPullHandle',
  'vintage-leather-valise': 'TopHandle',
  'hard-equipment-case': 'CarryHandle',
  // Odd-size items (work unit 8 M3): a golf bag by the handle on its top, skis by the one at the end without wheels.
  'golf-travel-cover-bag': { axis: 'y' },
  'ski-snowboard-bag': { axis: 'x' },
};
export const retail = [
  'airport-book-magazine-rack', 'grab-and-go-cooler', 'sunglasses-display-tower',
  'chocolate-confection-gondola', 'airport-electronics-kiosk', 'duty-free-perfume-display',
  'souvenir-gift-carousel','airport-coffee-condiment-bar','airport-pastry-vitrine',
];
export const gardenPatio = [
  'cedar-adirondack-chair', 'teak-poolside-chaise-lounger', 'stone-garden-fire-pit',
  'picnic-table-umbrella-set', 'curved-arc-hammock-stand', 'cantilever-patio-parasol',
  'slatted-teak-garden-bench', 'wrought-iron-bistro-table', 'folding-teak-bistro-chair',
];
export const gardenStructures = ['garden-pergola-archway', 'garden-potting-shed'];
export const gardenFlora = ['cedar-raised-garden-bed', 'terracotta-tiered-planter'];
export const gardenTools = ['vintage-garden-wheelbarrow', 'push-reel-lawn-mower'];
export const sportsPlay = ['street-basketball-hoop'];
export const streetCivic = ['three-bin-recycling-bank'];
export const peninsulaYardPlay = [
  'backyard-trampoline', 'wooden-swing-set', 'inflatable-kiddie-pool', 'pool-float-ring-set',
  'backyard-bbq-grill-station', 'kids-wooden-sandbox', 'backyard-doghouse',
  'backyard-soccer-goal', 'kids-ride-on-toy-car',
];
export const peninsulaTrees = [
  'california-coast-live-oak', 'peninsula-broadleaf-tree', 'italian-cypress-tree',
  'ornamental-flowering-tree', 'california-garden-shrub',
];
export const peninsulaHouses = [
  'peninsula-california-ranch', 'peninsula-craftsman-bungalow', 'peninsula-spanish-mission',
  'peninsula-midcentury-eichler', 'peninsula-two-story-bay',
];
