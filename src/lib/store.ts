import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Brief, Listing, Money, Settings } from './types'

export const defaultMoney: Money = { downMode: 'cash', downCash: 80000, downPct: 20, monthly: 3000, hoa: 0, insuranceRate: 0.6, other: [], rate: null, taxRate: null, term: 30, maxPrice: null, income: null }
export const defaultBrief: Brief = { purpose: 'home', strategy: 'balanced', where: { mode: 'anywhere', states: [], radius: 40 }, money: defaultMoney, types: ['Single Family'], beds: 3, baths: 2, minSqft: null, newerThan: null, household: 'couple', density: 'any', priorities: [], dealbreakers: [], horizon: 7 }
interface S {
  brief: Brief; done: boolean; theme: 'dark'|'light'; settings: Settings; savedZips: string[]; savedHomes: Listing[]; compare: string[]; notes: Record<string,string>; checks: Record<string, string[]>; wants: Record<string, 'must'|'nice'>; answers: Record<string, Record<string, boolean>>
  set: (p: Partial<Brief>) => void; setMoney: (p: Partial<Money>) => void; finish: () => void; reset: () => void; setTheme: (t: 'dark'|'light') => void; setSettings: (s: Partial<Settings>) => void
  toggleZip: (z: string) => void; toggleHome: (l: Listing) => void; toggleCompare: (z: string) => void; note: (id: string, t: string) => void; check: (id: string, item: string) => void; want: (k: string, v: 'must'|'nice'|null) => void; answer: (id: string, k: string, v: boolean|null) => void; updateHome: (l: Listing) => void
}
const flip = <T,>(a: T[], x: T) => a.includes(x) ? a.filter(y => y !== x) : [...a, x]
export const useStore = create<S>()(persist((set) => ({
  brief: defaultBrief, done: false, theme: 'dark', settings: { rentcastKey: '', rapidKey: '', googleKey: '' }, savedZips: [], savedHomes: [], compare: [], notes: {}, checks: {}, wants: {}, answers: {},
  set: p => set(s => ({ brief: { ...s.brief, ...p } })),
  setMoney: p => set(s => ({ brief: { ...s.brief, money: { ...s.brief.money, ...p } } })),
  finish: () => set({ done: true }),
  reset: () => set(s => ({ brief: { ...defaultBrief, money: s.brief.money } })),
  setTheme: theme => set({ theme }),
  setSettings: p => set(s => ({ settings: { ...s.settings, ...p } })),
  toggleZip: z => set(s => ({ savedZips: flip(s.savedZips, z) })),
  toggleHome: l => set(s => ({ savedHomes: s.savedHomes.some(h => h.id === l.id) ? s.savedHomes.filter(h => h.id !== l.id) : [l, ...s.savedHomes] })),
  toggleCompare: z => set(s => ({ compare: s.compare.includes(z) ? s.compare.filter(x => x !== z) : [...s.compare, z].slice(-4) })),
  note: (id, t) => set(s => ({ notes: { ...s.notes, [id]: t } })),
  check: (id, item) => set(s => ({ checks: { ...s.checks, [id]: flip(s.checks[id] ?? [], item) } })),
  want: (k, v) => set(s => { const { [k]: _, ...rest } = s.wants; return { wants: v ? { ...s.wants, [k]: v } : rest } }),
  answer: (id, k, v) => set(s => { const { [k]: _, ...rest } = s.answers[id] ?? {}; return { answers: { ...s.answers, [id]: v == null ? rest : { ...rest, [k]: v } } } }),
  updateHome: l => { stash([l]); set(s => ({ savedHomes: s.savedHomes.map(h => h.id === l.id ? l : h) })) },
}), { name: 'homescout', version: 1 }))
/** Listings seen this session, so a property page can open instantly and survive reload. */
const KEY = 'hs-listings'
export const stash = (ls: Listing[]) => { try { const o = JSON.parse(sessionStorage.getItem(KEY) || '{}'); ls.forEach(l => { o[l.id] = l }); sessionStorage.setItem(KEY, JSON.stringify(o)) } catch { /* storage full: page still works from saved homes */ } }
export const unstash = (id: string): Listing|null => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}')[id] ?? null } catch { return null } }
