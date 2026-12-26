import type { ColorValue, StyleProp, ViewStyle } from 'react-native'

import { SymbolView, type SymbolViewProps } from 'expo-symbols'

type SfName = Extract<SymbolViewProps['name'], string>
type MaterialName = NonNullable<Extract<SymbolViewProps['name'], object>['android']>

const ICONS = {
  search: ['magnifyingglass', 'search'],
  drawer: ['sidebar.left', 'menu'],
  inbox: ['tray', 'inbox'],
  threads: ['bubble.left.and.text.bubble.right', 'forum'],
  automation: ['clock.arrow.circlepath', 'schedule'],
  settings: ['gearshape', 'settings'],
  compose: ['square.and.pencil', 'edit_square'],
  chevronDown: ['chevron.down', 'keyboard_arrow_down'],
  chevronUp: ['chevron.up', 'keyboard_arrow_up'],
  chevronRight: ['chevron.right', 'chevron_right'],
  chevronLeft: ['chevron.left', 'chevron_left'],
  chevronUpDown: ['chevron.up.chevron.down', 'unfold_more'],
  close: ['xmark', 'close'],
  plus: ['plus', 'add'],
  terminal: ['apple.terminal', 'terminal'],
  folder: ['folder', 'folder'],
  folderFill: ['folder.fill', 'folder'],
  doc: ['doc', 'description'],
  docText: ['doc.text', 'article'],
  copy: ['doc.on.doc', 'content_copy'],
  check: ['checkmark', 'check'],
  checkCircle: ['checkmark.circle', 'check_circle'],
  arrowUp: ['arrow.up', 'arrow_upward'],
  arrowDown: ['arrow.down', 'arrow_downward'],
  arrowLeft: ['arrow.left', 'arrow_back'],
  arrowRight: ['arrow.right', 'arrow_forward'],
  stop: ['stop.fill', 'stop'],
  working: ['circle.dashed', 'progress_activity'],
  approval: ['exclamationmark.circle.fill', 'error'],
  limit: ['hourglass', 'hourglass_top'],
  snooze: ['moon.zzz', 'snooze'],
  clock: ['clock', 'schedule'],
  restore: ['arrow.uturn.backward', 'undo'],
  markRead: ['envelope.open', 'drafts'],
  markUnread: ['envelope.badge', 'mark_email_unread'],
  pin: ['pin.fill', 'push_pin'],
  unpin: ['pin.slash', 'keep_off'],
  desktop: ['desktopcomputer', 'computer'],
  phone: ['iphone', 'smartphone'],
  paintbrush: ['paintbrush', 'palette'],
  info: ['info.circle', 'info'],
  qr: ['qrcode.viewfinder', 'qr_code_scanner'],
  link: ['link', 'link'],
  shield: ['lock.shield', 'shield_lock'],
  bubble: ['text.bubble', 'chat_bubble'],
  subagent: ['person.2', 'group'],
  branch: ['arrow.triangle.branch', 'call_split'],
  pullRequest: ['arrow.triangle.pull', 'merge'],
  tool: ['wrench.and.screwdriver', 'build'],
  pencil: ['pencil', 'edit'],
  globe: ['globe', 'language'],
  memory: ['brain', 'psychology'],
  warning: ['exclamationmark.triangle', 'warning'],
  ellipsis: ['ellipsis', 'more_horiz'],
  trash: ['trash', 'delete'],
  wifi: ['wifi', 'wifi'],
  wifiOff: ['wifi.slash', 'wifi_off'],
  refresh: ['arrow.clockwise', 'refresh'],
  keyboardDown: ['keyboard.chevron.compact.down', 'keyboard_hide'],
  photo: ['photo', 'image'],
  play: ['play', 'play_arrow'],
  license: ['doc.plaintext', 'license'],
  hand: ['hand.raised', 'front_hand'],
  xCircle: ['xmark.circle', 'cancel'],
  xCircleFill: ['xmark.circle.fill', 'cancel'],
  asterisk: ['asterisk', 'emergency'],
  docFill: ['doc.fill', 'description'],
  code: ['chevron.left.forwardslash.chevron.right', 'code'],
  braces: ['curlybraces', 'data_object'],
  diamond: ['diamond.fill', 'change_history'],
  terminalCircle: ['apple.terminal.circle', 'terminal'],
  lock: ['lock', 'lock'],
  keyboard: ['keyboard', 'keyboard'],
  sun: ['sun.max', 'light_mode'],
  moon: ['moon', 'dark_mode'],
  halfCircle: ['circle.lefthalf.filled', 'contrast'],
  mic: ['mic', 'mic'],
  micFill: ['mic.fill', 'mic'],
  laptop: ['laptopcomputer', 'laptop'],
  bell: ['bell', 'notifications'],
  archive: ['archivebox', 'archive'],
  unarchive: ['arrow.up.bin', 'unarchive'],
  stack: ['square.stack', 'view_agenda'],
  palette: ['paintpalette', 'palette'],
  textSize: ['textformat.size', 'format_size'],
  network: ['network', 'lan'],
  returnKey: ['return', 'keyboard_return'],
  person: ['person.crop.circle', 'account_circle'],
  signOut: ['rectangle.portrait.and.arrow.right', 'logout'],
  server: ['server.rack', 'dns'],
  chart: ['chart.bar', 'bar_chart'],
  wrench: ['wrench.and.screwdriver', 'build'],
  newThread: ['plus.bubble', 'add_comment'],
  agentBehavior: ['gearshape.2', 'settings_suggest'],
  resume: ['arrow.uturn.forward', 'redo'],
  filter: ['line.3.horizontal.decrease', 'filter_list'],
  merge: ['arrow.triangle.merge', 'merge'],
  checkCircleFill: ['checkmark.circle.fill', 'check_circle'],
  minusCircle: ['minus.circle', 'do_not_disturb_on'],
  eye: ['eye', 'visibility'],
  safari: ['safari', 'open_in_browser'],
  circle: ['circle', 'radio_button_unchecked'],
  sparkles: ['sparkles', 'auto_awesome'],
  plug: ['powerplug', 'power'],
  checklist: ['checklist', 'checklist'],
  thought: ['brain', 'psychology'],
  skill: ['book.closed', 'menu_book'],
  suggestion: ['lightbulb', 'lightbulb'],
  bellOff: ['bell.slash', 'notifications_off'],
  changes: ['plus.forwardslash.minus', 'difference'],
  jobs: ['rectangle.split.3x1', 'view_kanban'],
  share: ['square.and.arrow.up', 'ios_share'],
  issue: ['smallcircle.filled.circle', 'adjust'],
  minus: ['minus', 'remove'],
  overlap: ['square.on.square', 'filter_none'],
  report: ['doc.text.magnifyingglass', 'summarize'],
  database: ['cylinder.split.1x2', 'database'],
  bot: ['cpu', 'smart_toy'],
  package: ['shippingbox', 'package_2'],
  rocket: ['paperplane', 'rocket_launch'],
  game: ['gamecontroller', 'sports_esports'],
  shop: ['cart', 'shopping_cart'],
  lab: ['flask', 'science'],
  eyeOff: ['eye.slash', 'visibility_off'],
  history: ['clock.arrow.trianglehead.counterclockwise.rotate.90', 'history'],
  worktree: ['arrow.triangle.branch', 'account_tree'],
  calendar: ['calendar', 'event'],
  simulator: ['iphone.gen3', 'phone_iphone'],
  tablet: ['ipad', 'tablet_android'],
  watch: ['applewatch', 'watch'],
  tv: ['tv', 'tv'],
  headset: ['visionpro', 'head_mounted_device'],
  home: ['circle.square', 'home'],
  power: ['power', 'power_settings_new'],
  size: ['arrow.up.left.and.arrow.down.right', 'open_in_full'],
  swipe: ['hand.draw', 'swipe'],
  rows: ['list.bullet.rectangle', 'view_list'],
  fallback: ['arrow.triangle.swap', 'swap_calls'],
  star: ['star.fill', 'star'],
  coffee: ['cup.and.saucer', 'coffee']
} as const satisfies Record<string, readonly [SfName, MaterialName]>

export type IconName = keyof typeof ICONS

type Props = {
  name: IconName
  size?: number
  color: ColorValue
  weight?: 'light' | 'regular' | 'medium' | 'semibold' | 'bold'
  style?: StyleProp<ViewStyle>
}

export function Icon({ name, size = 20, color, weight = 'regular', style }: Props) {
  const [ios, android] = ICONS[name]
  return (
    <SymbolView
      name={{ ios, android, web: android }}
      size={size}
      tintColor={color}
      weight={weight}
      resizeMode='scaleAspectFit'
      style={[{ width: size, height: size }, style]}
    />
  )
}
