/** Weekly: refresh only the mortgage rate in public/data/meta.json. On any failure it exits non-zero and leaves the file as it was. */
import { join } from 'node:path'
import { DATA, log, readJson, writeAtomic } from './lib/util.mjs'
import { mortgage } from './lib/places.mjs'

const file = join(DATA, 'meta.json'), meta = readJson(file)
if (!meta?.mortgage30?.length) throw new Error('meta.json is missing or has no mortgage series; run the full refresh')
const series = await mortgage(), before = meta.mortgage30.at(-1), latest = series?.at(-1)
if (!latest || !(latest.rate > 1 && latest.rate < 20)) throw new Error(`Implausible rate from FRED: ${JSON.stringify(latest)}`)
if (latest.date < before.date) throw new Error(`FRED returned an older week (${latest.date}) than we have (${before.date})`)
if (JSON.stringify(series) === JSON.stringify(meta.mortgage30)) log(`no change: ${latest.rate}% for ${latest.date}`)
else {
  meta.mortgage30 = series
  const s = meta.sources.find(x => x.id === 'fred')
  if (s) { s.asOf = latest.date; s.ok = true; delete s.note }
  writeAtomic(file, JSON.stringify(meta))
  log(`rate ${before.rate}% (${before.date}) -> ${latest.rate}% (${latest.date})`)
}
