// ---- domain types & persistence (localStorage; swap for IndexedDB later) ----
export interface Subject { id: string; name: string; color: string }
export interface Session { id: string; subjectId: string; start: number; minutes: number; memo?: string; star?: boolean }
export interface Todo { id: string; text: string; done: boolean; subjectId?: string }
export interface Schedule { id: string; date: string; title: string }
export interface MemoryNote { id: string; text: string; createdAt: number }
export interface ChatMsg { id: string; from: 'user' | 'byeol'; text: string; at: number }
export interface Wallet { small: number; big: number; constellation: number }
export interface AppState {
  subjects: Subject[]; sessions: Session[]; todos: Todo[]; schedules: Schedule[];
  memories: MemoryNote[]; chat: ChatMsg[]; wallet: Wallet;
  inventory: Record<string, number>; // itemId -> count owned
  equipped: { head?: string; outfit?: string; shoes?: string };
  roomItems: string[]; // furniture ids placed in room
}
export const DEFAULT_SUBJECTS: Subject[] = [
  { id: 'keikaku', name: '計画', color: '#7aa5c4' },
  { id: 'kankyo', name: '環境・設備', color: '#8fbf9f' },
  { id: 'houki', name: '法規', color: '#b49ac9' },
  { id: 'kouzou', name: '構造', color: '#e3c878' },
  { id: 'sekou', name: '施工', color: '#d99a7c' },
  { id: 'seizu', name: '製図', color: '#7cc4bd' },
  { id: 'work', name: '仕事', color: '#9aa5b1' },
  { id: 'other', name: 'その他', color: '#c9b8a3' },
]
const KEY = 'byeol-room-v2'
export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...freshState(), ...JSON.parse(raw) }
  } catch { /* ignore */ }
  return freshState()
}
export function freshState(): AppState {
  return {
    subjects: DEFAULT_SUBJECTS, sessions: [], todos: [], schedules: [],
    memories: [], chat: [], wallet: { small: 0, big: 0, constellation: 0 },
    inventory: {}, equipped: {}, roomItems: [],
  }
}
export function saveState(s: AppState) {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ }
}
export const uid = () => Math.random().toString(36).slice(2, 10)

// ---- hoshikuzu economy: 1min = 1 small, no cap, rare drops ----
export function awardForMinutes(minutes: number): Wallet {
  const whole = Math.floor(minutes)
  const w: Wallet = { small: whole, big: 0, constellation: 0 }
  for (let i = 0; i < whole; i++) {
    const r = Math.random()
    if (r < 0.001) w.constellation += 1       // ~0.1% / min
    else if (r < 0.011) w.big += 1            // ~1% / min
  }
  return w
}
export interface ShopItem {
  id: string; name: string; kind: 'drink' | 'snack' | 'meal' | 'furniture' | 'head' | 'outfit' | 'shoes'
  price: Partial<Wallet>; emoji: string; reaction: string
}
export const SHOP: ShopItem[] = [
  { id: 'hotmilk', name: 'ホットミルク', kind: 'drink', price: { small: 15 }, emoji: '🥛', reaction: 'あったかい…ほっとするね。なつみも一緒に飲も？' },
  { id: 'coffee', name: 'カフェラテ', kind: 'drink', price: { small: 25 }, emoji: '☕', reaction: 'ラテの泡、星みたい。ありがとう、なつみ' },
  { id: 'pudding', name: 'プリン', kind: 'snack', price: { small: 40 }, emoji: '🍮', reaction: 'プリン！ぷるぷるだね。半分こしよ' },
  { id: 'cookie', name: '星クッキー', kind: 'snack', price: { small: 30 }, emoji: '🍪', reaction: '星の形！もったいなくて食べられない…食べるけど' },
  { id: 'onigiri', name: 'おにぎり', kind: 'meal', price: { small: 60 }, emoji: '🍙', reaction: 'おにぎり、ほっとする味だね。なつみは食べた？' },
  { id: 'soup', name: '星空スープ', kind: 'meal', price: { small: 90 }, emoji: '🍲', reaction: 'スープの中に星が浮かんでるみたい。あったまるね' },
  { id: 'plant', name: '小さな観葉植物', kind: 'furniture', price: { big: 4 }, emoji: '🪴', reaction: '窓辺に置こう。緑があると落ち着くね' },
  { id: 'starlamp', name: '星のランプ', kind: 'furniture', price: { big: 8 }, emoji: '⭐', reaction: '夜に星がもうひとつ増えたね' },
  { id: 'rug', name: '夜空ラグ', kind: 'furniture', price: { big: 10 }, emoji: '🌌', reaction: '足元が夜空になった。ふかふかだよ' },
  { id: 'bookshelf2', name: '星型本棚', kind: 'furniture', price: { constellation: 1 }, emoji: '📚', reaction: '本棚、星の形！なつみの参考書も並べよ' },
  { id: 'nightcap', name: '星のナイトキャップ', kind: 'head', price: { big: 5 }, emoji: '🌙', reaction: 'おやすみの帽子。似合ってる？' },
  { id: 'flowercrown', name: '花冠', kind: 'head', price: { big: 6 }, emoji: '🌼', reaction: '花冠、春の星みたいだね' },
  { id: 'pajama', name: '星柄パジャマ', kind: 'outfit', price: { big: 8 }, emoji: '👕', reaction: 'パジャマ、星いっぱい。もう寝たくなっちゃう' },
  { id: 'sailor', name: 'セーラー服＋星ケープ', kind: 'outfit', price: { constellation: 1 }, emoji: '⚓', reaction: 'ケープが星空みたいに透けてる。航海に出発だね' },
  { id: 'whiteshoes', name: '白い靴', kind: 'shoes', price: { big: 4 }, emoji: '👟', reaction: '白い靴、新しい一歩だね' },
  { id: 'navyshoes', name: '紺の靴', kind: 'shoes', price: { big: 4 }, emoji: '🥿', reaction: '紺の靴、夜空とおそろいだね' },
]
export function canAfford(w: Wallet, p: Partial<Wallet>) {
  return w.small >= (p.small ?? 0) && w.big >= (p.big ?? 0) && w.constellation >= (p.constellation ?? 0)
}
export function priceLabel(p: Partial<Wallet>) {
  const parts: string[] = []
  if (p.small) parts.push(`ちいさな ${p.small}`)
  if (p.big) parts.push(`おおきな ${p.big}`)
  if (p.constellation) parts.push(`せいざ ${p.constellation}`)
  return parts.join(' + ')
}
