import { categoryPalette, chartRoles, DEFAULT_PALETTE_LOOK, INCOME_KEY_ORDER, incomeColourFor, PALETTE_KEY_ORDER, paletteColourFor, type PaletteLook } from './palettes';
import { isUncategorisedKey } from './uncategorised';

/**
 * How a category looks: one colour per top-level category, one icon per category.
 *
 * Icons are names, not images, so this stays plain data; the app maps each name to a drawing it ships
 * with, and any name it does not know falls back to a neutral mark. A category the owner created has
 * no entry here and borrows its parent's look.
 */

/** The one colour that is a meaning rather than a palette's pick, the same whichever palette is chosen. */
const FIXED_COLOURS: Readonly<Record<string, string>> = {
  // Exchange loss is a top-level expense (withdrawal rate §5): the transfer slate, since it is what a transfer cost.
  'expense.exchange_loss': '#475569',
};

/** Card cashback (Cashback & rewards into a credit card) is money back, drawn as Income › Cashback & rewards is. */
const CARD_CASHBACK_KEY = 'expense.cashback';

/** Investment income — dividends, interest, coupons — is passive income, so it wears the palette's passive income colour. */
export const PASSIVE_INCOME_KEY = 'income.investment';

/**
 * The default colour of each top-level category: the default palette's (iPhone colours, on a light page), with the
 * fixed ones. What a screen draws comes from `categoryVisual` with the device's chosen palette (`palettes.ts`).
 */
export const CATEGORY_COLOURS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(PALETTE_KEY_ORDER.map((key, index) => [key, categoryPalette('iphone').light[index]!])),
  ...FIXED_COLOURS,
  ...Object.fromEntries(INCOME_KEY_ORDER.map((key) => [key, incomeColourFor(key, null)])),
  [CARD_CASHBACK_KEY]: incomeColourFor('income.cashback', null),
  [PASSIVE_INCOME_KEY]: chartRoles(DEFAULT_PALETTE_LOOK).income,
};

export const CATEGORY_ICONS: Readonly<Record<string, string>> = {
  utilities: 'zap', 'utilities.electricity': 'zap', 'utilities.internet_provider': 'wifi', 'utilities.mobile_phone': 'smartphone',
  'utilities.water_sanitation': 'droplets', 'utilities.sewer_waste': 'trash-2', 'utilities.gas_energy': 'flame',
  household: 'house', 'household.groceries': 'shopping-basket', 'household.supplies': 'spray-can',
  food_beverage: 'utensils', 'food_beverage.takeaways': 'package', 'food_beverage.restaurants': 'utensils-crossed',
  'food_beverage.cafe_dessert': 'coffee', 'food_beverage.home_catering': 'chef-hat', 'food_beverage.school_catering': 'sandwich',
  transportation: 'car', 'transportation.vehicle_maintenance': 'wrench', 'transportation.fuel_cost': 'fuel',
  'transportation.parking_tolls': 'circle-parking', 'transportation.ride_hailing': 'car-taxi-front', 'transportation.public_transport': 'bus',
  'transportation.auto_care': 'car-front',
  // No longer built in (merged into Maintenance & repair), kept for a book that still holds its row.
  'transportation.auto_repair': 'hammer',
  property: 'building-2', 'property.housing_rent': 'key-round', 'property.house_maintenance': 'paint-roller', 'property.community_security': 'shield',
  'property.home_services': 'hand-helping', 'property.decor_furnishings': 'sofa', 'property.repair_improvements': 'hammer', 'property.real_estate': 'building',
  health_care: 'heart-pulse', 'health_care.supplements': 'pill', 'health_care.outpatient_care': 'stethoscope', 'health_care.pharmacy': 'pill-bottle',
  'health_care.vision_dental_care': 'eye', 'health_care.accident_emergency': 'siren', 'health_care.general_check_up': 'clipboard-plus',
  protection: 'shield-check', 'protection.health_insurance': 'shield-plus', 'protection.life_insurance': 'heart-handshake',
  'protection.critical_insurance': 'shield-alert', 'protection.auto_insurance': 'car',
  education: 'graduation-cap', 'education.administration': 'file-text', 'education.tuition_fees': 'school', 'education.parent_association': 'users',
  'education.after_school_club': 'palette', 'education.field_trip_activities': 'map', 'education.performances': 'drama', 'education.shuttle_bus': 'bus-front',
  'education.text_books_supplies': 'book-open', 'education.courses_lessons': 'presentation', 'education.pocket_money': 'wallet', 'education.early_childhood': 'baby', 'education.development_fees': 'building',
  personal_care: 'sparkles', 'personal_care.self_development': 'brain', 'personal_care.grooming_haircuts': 'scissors', 'personal_care.sports_fitness': 'dumbbell',
  'personal_care.spa_wellness': 'flower-2', 'personal_care.dry_clean_laundry': 'shirt', 'personal_care.counselling_therapy': 'message-circle-heart',
  entertainment: 'clapperboard', 'entertainment.subscriptions': 'repeat', 'entertainment.movies': 'film', 'entertainment.recreation': 'tent',
  'entertainment.games': 'gamepad-2', 'entertainment.concert_events': 'ticket', 'entertainment.craft_hobbies': 'brush',
  shopping: 'shopping-bag', 'shopping.clothing': 'shirt', 'shopping.electronics': 'laptop', 'shopping.toys': 'blocks', 'shopping.books': 'book',
  donation: 'hand-heart', 'donation.obligation': 'hand-coins', 'donation.dependant': 'users-round', 'donation.charity': 'hand-heart',
  gift_giving: 'gift', 'gift_giving.birthday': 'cake', 'gift_giving.relatives': 'users', 'gift_giving.wedding': 'gem', 'gift_giving.newborn': 'baby',
  'gift_giving.funeral': 'flower', 'gift_giving.celebration': 'party-popper',
  government_taxes: 'landmark', 'government_taxes.estimated_tax': 'receipt', 'government_taxes.land_building_tax': 'building',
  'government_taxes.motor_vehicle_tax': 'car',
  miscellaneous: 'circle-ellipsis', 'miscellaneous.postal_service': 'mail', 'miscellaneous.professional_fee': 'briefcase',
  'miscellaneous.fine_penalty': 'gavel', 'miscellaneous.documentation': 'file-check', 'miscellaneous.interest': 'percent',
  'miscellaneous.fees_charges': 'badge-percent', 'miscellaneous.membership_fee': 'id-card',
  'miscellaneous.top_ups': 'wallet-cards',
  'miscellaneous.platform_fee': 'receipt-text',
  travel: 'plane', 'travel.flights': 'plane', 'travel.hotels': 'bed', 'travel.activities': 'map-pin', 'travel.transport': 'train-front',
  'travel.souvenirs': 'shopping-bag', 'travel.meals': 'utensils', 'travel.others': 'luggage',
  business: 'briefcase',
  'income.salary': 'banknote', 'income.bonus': 'trophy', 'income.investment': 'trending-up', 'income.realized_gains': 'chart-line',
  'income.cashback': 'badge-percent', 'income.gifts': 'gift', 'income.freelance': 'laptop', 'income.affiliate': 'link',
  'income.side_business': 'store', 'income.profit_payout': 'shopping-bag', 'income.personal_sales': 'tag', 'income.other': 'circle-plus',
  'income.exchange_gain': 'arrow-left-right', 'expense.exchange_loss': 'arrow-left-right',
  'expense.cashback': 'badge-percent',
};

export const TRANSFER_VISUAL = { icon: 'arrow-left-right', colour: '#475569' } as const;
export const UNKNOWN_VISUAL = { icon: 'circle-help', colour: '#64748b' } as const;

/**
 * The look of a category from its own key and its top-level parent's key.
 *
 * Each income category takes its own money-in colour of the palette, but Investment income, which is passive income's. A category without an icon of its own takes its
 * parent's, so one the owner added under Household still reads as Household. The colour is the chosen palette's
 * (`look`, iPhone colours on a light page when not given); `root` says which top-level category it is when that one has
 * no key — one the owner made — so it still takes a palette colour of its own, and whether it is an income one.
 */
export function categoryVisual(
  key: string | null,
  rootKey: string | null,
  look: PaletteLook = DEFAULT_PALETTE_LOOK,
  root?: { id: string | null; income?: boolean },
): { icon: string; colour: string } {
  const top = rootKey ?? key;
  const icon = (key && CATEGORY_ICONS[key]) ?? (top && CATEGORY_ICONS[top]) ?? UNKNOWN_VISUAL.icon;
  return { icon, colour: topColour(top, look, root) };
}

function topColour(top: string | null, look: PaletteLook, root?: { id: string | null; income?: boolean }): string {
  // Owner, 28 Nov 2026 (Bd): one colour on the income ring, the money flow and the Passive income page alike.
  if (top === PASSIVE_INCOME_KEY) return chartRoles(look).income;
  // Owner, 29 Nov 2026 (1b): each income category its own money-in colour from the palette.
  if (top === CARD_CASHBACK_KEY) return incomeColourFor('income.cashback', null, look);
  if (root?.income || top?.startsWith('income')) return incomeColourFor(top, root?.id, look);
  if (top && FIXED_COLOURS[top]) return FIXED_COLOURS[top]!;
  if (top && isUncategorisedKey(top)) return UNKNOWN_VISUAL.colour;
  return paletteColourFor(top, top ? null : root?.id, look) ?? UNKNOWN_VISUAL.colour;
}

/**
 * The colours a top-level category may be given by hand, in the order the picker shows them. A category given none
 * keeps the colour the app works out for it. The database refuses anything not on this list, so every screen that
 * draws a chosen colour draws one of these.
 */
export const CATEGORY_PALETTE: readonly { name: string; colour: string }[] = [
  { name: 'Red', colour: '#dc2626' },
  { name: 'Orange', colour: '#ea580c' },
  { name: 'Amber', colour: '#d97706' },
  { name: 'Green', colour: '#16a34a' },
  { name: 'Teal', colour: '#0d9488' },
  { name: 'Sky', colour: '#0284c7' },
  { name: 'Blue', colour: '#2563eb' },
  { name: 'Violet', colour: '#7c3aed' },
  { name: 'Pink', colour: '#db2777' },
  { name: 'Slate', colour: '#475569' },
];

export const isPaletteColour = (colour: string): boolean => CATEGORY_PALETTE.some((entry) => entry.colour === colour);
