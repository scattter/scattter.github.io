import type { Moment } from '../docs/types/moments'

export const columns = 'id, content, created_at, is_public'
export type MomentRow = Omit<Moment, 'is_public'> & { is_public: number }

export function toMoment(row: MomentRow): Moment {
  return { ...row, is_public: row.is_public === 1 }
}
