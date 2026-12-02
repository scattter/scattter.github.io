export type Moment = {
  id: string
  content: string
  created_at: string
  is_public: boolean
}

export type MomentUser = {
  id: string
  login: string
  isOwner: boolean
}

export const contentLimit = 2000
