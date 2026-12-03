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
