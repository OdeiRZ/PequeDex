import type { Feed, FeedSide, FeedType, MilkType, TimelineEntry } from '@/stores/babies'

// Con qué arranca el formulario de "+ Toma", según lo último registrado: en una toma
// de pecho lo habitual es alternar de lado, y en un biberón repetir la cantidad. Todo
// se puede cambiar antes de guardar.

/** Cuántas tomas seguidas de otro tipo hacen falta para proponerlo de entrada. Con
 * menos (un biberón suelto en lactancia materna) se sigue proponiendo el pecho. */
const SAME_TYPE_STREAK = 3
const DEFAULT_AMOUNT_ML = 10

export interface FeedDefaults {
  type: FeedType
  side: FeedSide
  /** Lado de la última toma de pecho; null si no hay ninguna reciente. */
  lastSide: FeedSide | null
  milkType: MilkType
  amountMl: number
}

const OPPOSITE: Record<FeedSide, FeedSide> = {
  izquierdo: 'derecho',
  derecho: 'izquierdo',
  ambos: 'izquierdo',
}

/** `timeline` llega de más reciente a más antigua. */
export function feedDefaults(timeline: TimelineEntry[]): FeedDefaults {
  const feeds = timeline.flatMap((entry): Feed[] => (entry.type === 'feed' ? [entry.data] : []))
  const recent = feeds.slice(0, SAME_TYPE_STREAK).map((feed) => feed.type)
  const streak = recent.length === SAME_TYPE_STREAK && new Set(recent).size === 1
  const lastBreast = feeds.find((feed) => feed.type === 'pecho')
  const lastBottle = feeds.find((feed) => feed.type === 'biberon' && feed.amount_ml)

  return {
    type: streak ? recent[0]! : 'pecho',
    side: lastBreast?.side ? OPPOSITE[lastBreast.side] : 'izquierdo',
    lastSide: lastBreast?.side ?? null,
    milkType: lastBreast?.milk_type ?? 'leche',
    amountMl: lastBottle?.amount_ml ?? DEFAULT_AMOUNT_ML,
  }
}
