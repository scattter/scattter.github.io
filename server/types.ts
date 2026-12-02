export type Statement = {
  bind(...values: (string | number | null)[]): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}

export type Database = {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<unknown[]>
}

export type Env = {
  DB?: Database
  SITE_URL?: string
  VITE_MOMENTS_ENABLED?: string
  VITE_ANALYTICS_ENABLED?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GITHUB_OWNER_ID?: string
}

export type Context = {
  request: Request
  env: Env
  params: Record<string, string | string[]>
}
