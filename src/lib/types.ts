/** ===== THE DATA CONTRACT. scripts/ writes it, everything in src/ reads it. ===== */

/** Column order of public/data/zips.json rows. null = genuinely unknown; NEVER invent or impute. Percent values are in percent units (5.2 = 5.2%). */
export const ZIP_FIELDS = [
  'zip','city','state','county','fips','metro','lat','lng',
  // Zillow Research
  'value',      // latest ZHVI typical home value $
  'yoy',        // 1y % change in ZHVI
  'cagr5','cagr10', // annualised % growth over 5y / 10y
  'drawdown',   // worst peak-to-trough % fall since 2000 (negative)
  'vol',        // stdev of year-over-year % changes
  'forecast',   // Zillow 12-month forecast %
  'rent',       // latest ZORI $/month (null if Zillow has none)
  'rentYoy',
  // Redfin Data Center (latest month, all residential)
  'medSale','ppsf','dom','sold','inventory','saleToList','priceDrops', // saleToList % ; priceDrops % of listings
  // Census ACS 5-year 2024
  'pop','income','medAge','bachelors','ownerOcc','vacancy','poverty','unemp','medRent','taxRate','yearBuilt','commute','kids',
  // taxRate = median real estate taxes / median owner value %; kids = % households with under-18s; commute = mean minutes; medRent = median gross rent
  // EPA (1-20 national walkability index), population weighted from block groups
  'walk',
  // FBI, annual offenses per 100k residents, trailing 12 reported months. crimeLevel: 'city' | 'county' | 'state' = which geography the rate describes
  'violent','property','crimeLevel',
  // FEMA National Risk Index, 0-100 national percentile (county)
  'risk','flood','fire','hurricane','tornado','quake','heat',
  // County Health Rankings (county); math/reading = mean grade level performance (3 = at grade), pm25 = air pollution
  'math','reading','pm25',
  // Census building permits: units authorised per 1,000 existing homes, county, latest full year
  'permits',
] as const
export type ZipField = (typeof ZIP_FIELDS)[number]
type StrField = 'zip'|'city'|'state'|'county'|'fips'|'metro'|'crimeLevel'
export type Zip = { [K in ZipField]: K extends 'zip'|'city'|'state' ? string : K extends 'lat'|'lng' ? number : K extends StrField ? string|null : number|null }

/** public/data/zips.json */
export interface ZipsFile { fields: ZipField[]; rows: (string|number|null)[][] }

/** Evenly spaced quarterly series ending at `end` (YYYY-MM); null = gap */
export interface Series { end: string; v: (number|null)[] }
/** public/data/history/{first 3 digits of zip}.json  → keyed by zip */
export interface ZipHistory {
  value: Series      // ZHVI $ (rounded to 100), back to 2000 where available
  rent?: Series      // ZORI $
  sale?: Series      // Redfin median sale price $
  dom?: Series       // Redfin median days on market
  inventory?: Series // Redfin active listings
}
export type HistoryFile = Record<string, ZipHistory>

/** public/data/hoods/{STATE}.json → sorted by city */
export interface Hood { name: string; city: string; county: string|null; value: number; yoy: number|null; cagr5: number|null; hist: Series } // hist = yearly points: step 12 months
export type HoodsFile = Hood[]

/** public/data/crime.json → monthly city trend, keyed `${city}|${state}` */
export interface CrimeTrend { agency: string; ori: string; pop: number|null; years: number[]; violent: (number|null)[]; property: (number|null)[] } // annual per 100k
export type CrimeFile = Record<string, CrimeTrend>

/** public/data/meta.json */
export interface MetaFile {
  generatedAt: string
  sources: { id: string; name: string; url: string; asOf: string; coverage: string; ok: boolean; note?: string }[]
  mortgage30: { date: string; rate: number }[]   // FRED MORTGAGE30US, weekly, last 5y
  us: { value: Series; rent?: Series; medians: Partial<Record<ZipField, number>> } // medians over all zips
}

/** ===== Listings ===== */
export type PropertyType = 'Single Family'|'Condo'|'Townhouse'|'Multi-Family'|'Manufactured'|'Land'|'Apartment'
export interface Listing {
  id: string; source: 'rentcast'|'realtor'|'clip'|'manual'
  address: string; city: string; state: string; zip: string; lat: number|null; lng: number|null
  price: number|null; beds: number|null; baths: number|null; sqft: number|null; lotSqft: number|null; yearBuilt: number|null
  type: string|null; hoa: number|null; dom: number|null; listedDate: string|null; status: string|null
  photos: string[]; url: string|null; description?: string|null; text?: string // text = what the user copied from the listing page
  priceHistory?: { date: string; price: number; event: string }[]
  addedAt: number
}

/** ===== Questionnaire answers ===== */
/** The buyer's money, editable everywhere in the app. The price ceiling is DERIVED per ZIP from these + that ZIP's real tax rate + live mortgage rate. */
export interface Money {
  downMode: 'cash'|'pct'; downCash: number; downPct: number   // the active one is chosen by downMode
  monthly: number            // ideal ALL-IN monthly payment: P&I + tax + insurance + PMI + HOA + other
  hoa: number                // expected $/mo
  insuranceRate: number      // annual homeowner insurance as % of price (user-adjustable assumption, default 0.6)
  other: { label: string; amount: number }[]  // any other $/mo to include (utilities, maintenance...)
  rate: number|null          // null = live FRED 30y (15y: null uses 30y)
  taxRate: number|null       // null = the ZIP's Census effective rate
  term: 15|20|30
  maxPrice: number|null      // optional hard cap on price
  income: number|null        // annual gross, optional, for debt-to-income
}
export type Purpose = 'home'|'invest'|'both'|'househack'
export type Strategy = 'cashflow'|'appreciation'|'balanced'|'str'
export type Priority = 'safety'|'schools'|'walk'|'value'|'growth'|'cashflow'|'climate'|'quiet'|'commute'|'community'|'taxes'
export interface Brief {
  purpose: Purpose; strategy: Strategy
  where: { mode: 'anywhere'|'states'|'near'; states: string[]; place?: { label: string; lat: number; lng: number }; radius: number }
  money: Money
  types: PropertyType[]; beds: number; baths: number; minSqft: number|null; newerThan: number|null
  household: 'solo'|'couple'|'kids'|'planning'|'multigen'
  density: 'urban'|'suburban'|'rural'|'any'
  priorities: Priority[]           // ordered, most important first, max 5
  dealbreakers: ('flood'|'fire'|'hurricane'|'tornado'|'quake'|'highcrime'|'falling'|'hightax')[]
  horizon: number                  // years they plan to hold
}
export interface Scored { zip: Zip; score: number; parts: { key: string; label: string; score: number; weight: number; detail: string }[]; reasons: string[]; cautions: string[]; missing: number }

/** ===== Live lookups by point (all may fail: return null, never fake) ===== */
export interface School { name: string; level: string; lat: number; lng: number; miles: number; students: number|null; ratio: number|null }
export interface Amenity { kind: 'grocery'|'cafe'|'restaurant'|'park'|'transit'|'school'|'health'|'gym'; name: string; lat: number; lng: number; miles: number }
export interface PointFacts {
  floodZone: string|null; floodLabel: string|null; walk: number|null; transit: number|null
  tract: { risk: number|null; hazards: { name: string; score: number }[] } | null
}
export interface Settings { rentcastKey: string; rapidKey: string; googleKey: string }
