import { useCallback, useSyncExternalStore } from 'react'

// CSS のメディアクエリが今当てはまるかを返し、画面幅が変わったら描き直す。
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}
