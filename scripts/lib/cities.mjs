/** Match Zillow (city, state, county) names to FBI agencies. Exact normalised names only; ambiguous names are left unmatched. */
export const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[.'’]/g, '').replace(/[-/]/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\bsainte\b/g, 'ste').replace(/\bfort\b/g, 'ft').replace(/\bmount\b/g, 'mt')
  .replace(/^(village|town|city) of /, '').replace(/\bo (?=[a-z]{4})/g, 'o').replace(/\s+/g, ' ').trim()
export const normCounty = s => norm(s).replace(/ (county|parish|borough|census area|municipality|city and borough|planning region)$/, '').replace(/ /g, '')

const SUFFIX = / (metropolitan police department|metro police department|police department|department of police|police division|division of police|police bureau|police|department of public safety|public safety department|department of public safety police)$/
const TOWNISH = / (city|town|township|village|borough|charter township|metro|metropolitan)$/

// Consolidated or oddly named departments, checked against the live agency list (skipped if the name is absent).
const ALIAS = {
  'New York|NY': 'New York City Police Department', 'Washington|DC': 'Metropolitan Police Department',
  'Las Vegas|NV': 'Las Vegas Metropolitan Police Department', 'Nashville|TN': 'Metropolitan Nashville Police Department',
  'Charlotte|NC': 'Charlotte-Mecklenburg Police Department', 'Louisville|KY': 'Louisville Metro Police Department',
  'Jacksonville|FL': "Jacksonville Sheriff's Office", 'Indianapolis|IN': 'Indianapolis Police Department',
  'Lexington|KY': 'Lexington Police Department', 'Athens|GA': 'Athens-Clarke County Police Department',
  'Augusta|GA': "Augusta-Richmond County Sheriff's Office", 'Macon|GA': "Bibb County Sheriff's Office",
  'Honolulu|HI': 'Honolulu Police Department', 'Boise|ID': 'Boise Police Department', 'Camden|NJ': 'Camden County Police Department',
}

/** 'Robinson Township Police Department, Allegheny County' -> 'robinson township' */
export const bareName = name => norm(name.replace(/, [^,]* County$/, '')).replace(SUFFIX, '')

export function indexAgencies(agencies) {
  const by = new Map()
  for (const a of agencies) {
    if (a.type !== 'City') continue
    const full = bareName(a.name)
    const bare = full.replace(TOWNISH, '')
    for (const [k, exact] of new Map([[bare, false], [full, true]])) {
      const key = `${k}|${a.state}`
      if (!by.has(key)) by.set(key, [])
      by.get(key).push({ a, exact })
    }
  }
  return by
}

/** @returns agency or null. counties = Set of normCounty names in which the city has ZIPs. */
export function matchAgency(city, state, counties, idx, agencies) {
  const alias = ALIAS[`${city}|${state}`]
  if (alias) {
    const hit = agencies.filter(a => a.state === state && a.name === alias)
    if (hit.length === 1) return hit[0]
  }
  let c = idx.get(`${norm(city)}|${state}`) ?? idx.get(`${norm(city).replace(/ city$/, '')}|${state}`) ?? []
  // Connecticut agencies are filed under planning regions and Virginia's independent cities under themselves, so the county test cannot apply there.
  if (state !== 'CT' && state !== 'VA') c = c.filter(({ a }) => a.counties.some(x => counties.has(x)) || a.counties.includes('notspecified'))
  if (c.length > 1 && c.some(x => x.exact)) c = c.filter(x => x.exact)
  const uniq = [...new Map(c.map(x => [x.a.ori, x.a])).values()]
  return uniq.length === 1 ? uniq[0] : null
}
