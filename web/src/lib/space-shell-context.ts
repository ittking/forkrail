import { createContext, useContext } from 'react'
import type { SpaceView } from './spaces'
import type { navigation } from './space-navigation'

type State = { view?: SpaceView; refresh: () => Promise<void>; failed: boolean; route: ReturnType<typeof navigation>; lang: 0 | 1; path: string }
export const Context = createContext<State | null>(null)
export function useSpaceShell() {
  return useContext(Context)!
}
