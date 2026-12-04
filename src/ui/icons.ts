// Lucide icons, imported one by one so only these end up in the bundle.
import {
  createElement,
  BookOpen,
  ChevronDown,
  Cable,
  Grid3x3,
  Check,
  PencilRuler,
  Copy,
  Code,
  ExternalLink,
  Link,
  Save,
  FileDown,
  Image as ImageIcon,
  FileSpreadsheet,
  StickyNote,
  FlipHorizontal2,
  Lock,
  LockOpen,
  CircuitBoard,
  FilePlus,
  Redo2,
  RotateCw,
  Trash2,
  Undo2,
  Command,
  Expand,
  FolderOpen,
  Info,
  Minus,
  Monitor,
  Moon,
  Package,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Sun,
  TriangleAlert,
  Upload,
  X,
  type IconNode,
} from 'lucide'

const ICONS = {
  book: BookOpen,
  chevron: ChevronDown,
  board: CircuitBoard,
  command: Command,
  fit: Expand,
  open: FolderOpen,
  info: Info,
  minus: Minus,
  system: Monitor,
  dark: Moon,
  part: Package,
  panelLeft: PanelLeft,
  panelRight: PanelRight,
  plus: Plus,
  search: Search,
  light: Sun,
  warning: TriangleAlert,
  upload: Upload,
  close: X,
  save: Save,
  export: FileDown,
  image: ImageIcon,
  sheet: FileSpreadsheet,
  newFile: FilePlus,
  undo: Undo2,
  redo: Redo2,
  rotate: RotateCw,
  trash: Trash2,
  cable: Cable,
  grid: Grid3x3,
  check: Check,
  design: PencilRuler,
  copy: Copy,
  code: Code,
  external: ExternalLink,
  link: Link,
  note: StickyNote,
  flip: FlipHorizontal2,
  lock: Lock,
  unlock: LockOpen,
} satisfies Record<string, IconNode>

export type IconName = keyof typeof ICONS

export function icon(name: IconName, size = 16): SVGElement {
  const el = createElement(ICONS[name], { width: size, height: size, 'stroke-width': 1.75 })
  el.setAttribute('aria-hidden', 'true')
  el.classList.add('icon')
  return el
}

/** Replace every `<i data-icon="name">` placeholder in the page with its SVG. */
export function hydrateIcons(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>('i[data-icon]')) {
    el.replaceWith(icon(el.dataset.icon as IconName, Number(el.dataset.size) || 16))
  }
}
