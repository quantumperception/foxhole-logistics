// Tiny localStorage-backed store usable with useSyncExternalStore. All user data in this
// app lives in the browser; every store goes through this so cross-tab sync, corrupt data
// and quota errors are handled in one place.

export interface LocalStore<T> {
  get: () => T
  set: (next: T) => void
  update: (fn: (prev: T) => T) => void
  subscribe: (listener: () => void) => () => void
}

export function createLocalStore<T>(
  key: string,
  fallback: T,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window ===
  'undefined'
    ? null
    : window.localStorage,
): LocalStore<T> {
  const listeners = new Set<() => void>()
  let cached: T = fallback
  let loaded = false

  const read = (): T => {
    if (!storage) return fallback
    try {
      const raw = storage.getItem(key)
      return raw === null ? fallback : (JSON.parse(raw) as T)
    } catch {
      // Corrupt JSON must never break the app; start from the fallback.
      return fallback
    }
  }

  const emit = () => listeners.forEach((l) => l())

  if (typeof window !== 'undefined' && storage === window.localStorage) {
    window.addEventListener('storage', (e) => {
      if (e.key !== key) return
      cached = read()
      loaded = true
      emit()
    })
  }

  const store: LocalStore<T> = {
    get() {
      if (!loaded) {
        cached = read()
        loaded = true
      }
      return cached
    },
    set(next) {
      cached = next
      loaded = true
      // Throws QuotaExceededError when storage is full; callers surface that.
      storage?.setItem(key, JSON.stringify(next))
      emit()
    },
    update(fn) {
      store.set(fn(store.get()))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return store
}
