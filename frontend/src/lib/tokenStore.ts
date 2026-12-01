/** Customer's tokens on this device. Only the token id and secret are stored. */
export interface StoredToken {
  id: string
  secret: string
  slug: string
  code: string
  savedAt: number
}

const KEY = 'ql_tokens'
const MAX_AGE = 1000 * 60 * 60 * 18

function read(): StoredToken[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as StoredToken[]
    return list.filter((t) => Date.now() - t.savedAt < MAX_AGE)
  } catch {
    return []
  }
}

function write(list: StoredToken[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-10)))
  } catch {
    /* storage full or disabled: the URL fragment still works */
  }
}

export const tokenStore = {
  save(t: Omit<StoredToken, 'savedAt'>) {
    write([...read().filter((x) => x.id !== t.id), { ...t, savedAt: Date.now() }])
  },
  byId(id: string) {
    return read().find((t) => t.id === id) ?? null
  },
  bySlug(slug: string) {
    return [...read()].reverse().find((t) => t.slug === slug) ?? null
  },
  remove(id: string) {
    write(read().filter((t) => t.id !== id))
  },
}

/** Idempotency key for a join attempt, kept until the join succeeds so retries reuse it. */
export const joinKey = {
  get(slug: string, make: () => string) {
    const k = `ql_join_${slug}`
    let v = sessionStorage.getItem(k)
    if (!v) {
      v = make()
      sessionStorage.setItem(k, v)
    }
    return v
  },
  clear(slug: string) {
    sessionStorage.removeItem(`ql_join_${slug}`)
  },
}
