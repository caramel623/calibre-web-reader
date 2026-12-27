export type NavScreen = 'reader' | 'shelf' | 'settings'
export type BackAction = 'close-reader' | 'pop-feed' | 'to-shelf' | 'exit'

export function resolveBack(
  screen: NavScreen,
  opts: { hasServer: boolean; feedDepth: number },
): BackAction {
  switch (screen) {
    case 'reader':
      return 'close-reader'
    case 'shelf':
      return opts.feedDepth > 0 ? 'pop-feed' : 'exit'
    case 'settings':
      return opts.hasServer ? 'to-shelf' : 'exit'
  }
}
