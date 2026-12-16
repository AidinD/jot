export type TodoStatus = 'open' | 'in-progress' | 'review' | 'done'

export interface Todo {
  id: string
  text: string
  status: TodoStatus
  description: string
  images: string[]
  categoryId: string | null
  tags: string[]
  priority: number
  deadline: number | null
  // Pinned todos are mirrored onto the always-on-top desktop panel — the
  // "this is what I want to get done today" shortlist. Independent of status,
  // priority and category: it is a manual, transient pick, not a ranking.
  pinned: boolean
  // A todo with parentId set is a subtask. Nesting is one level deep — a
  // subtask cannot itself have subtasks.
  parentId: string | null
  createdAt: number
  // Last time the todo's own content/state changed (status, priority, deadline,
  // text/description, category, tags, images). NOT touched by reordering. Defaults
  // to createdAt for todos written before this field existed.
  updatedAt: number
  completedAt: number | null
}

/**
 * A todo that has left the active board for archive.json. Same shape plus when
 * it left, so the archive can be listed newest-first without re-sorting on
 * fields that mean something else (completedAt is when it was finished, which
 * is often months before it was archived).
 */
export interface ArchivedTodo extends Todo {
  archivedAt: number
}

export interface Category {
  id: string
  name: string
  color: string
  createdAt: number
  // Optional absolute path to the repo/folder this list belongs to. When set,
  // external consumers (e.g. Maestro) can map a session's working directory to
  // this list deterministically, instead of fuzzy-matching on the list name.
  // Undefined/empty means "no associated folder".
  repoPath?: string
  // Optional work/private classification for this list. When set, external
  // consumers (e.g. Maestro's Focus mode) can read the list's domain directly
  // instead of guessing it from the list name. Undefined means "no domain".
  domain?: 'work' | 'private'
}

/**
 * How strongly a tag marks the todos that carry it.
 *
 * `null` is the normal case: a coloured chip and nothing more. `'stripe'` draws
 * a bar down the edge of the whole row or card in the tag's colour, so it reads
 * at a glance across a full board rather than only when you look at the chips.
 *
 * This is a property of the TAG, deliberately - not a hardcoded list of special
 * tag names. Jot has no opinion about which tags matter; the person (or the tool
 * writing to the board) says so by setting this, and every future tag gets the
 * same treatment with no code change.
 */
export type TagEmphasis = 'stripe'

/**
 * A reusable label that can be applied to many todos. `description` is the
 * hover text shown on the tag chip.
 */
export interface Tag {
  id: string
  name: string
  color: string
  description: string
  /** See TagEmphasis. `null` means a plain chip. */
  emphasis: TagEmphasis | null
}

/**
 * The full persisted/broadcast application state. Order within `todos` is the
 * display order; reordering mutates this array.
 */
export interface JotState {
  todos: Todo[]
  categories: Category[]
  tags: Tag[]
}

/**
 * What a delete hands back so the window can offer to take it back: the line to
 * show ("Deleted ...") and the token to give to `restoreDeleted`. Null when
 * there was nothing to delete.
 */
export interface DeleteReceipt {
  token: string
  label: string
}

export type ViewMode = 'list' | 'board'

/**
 * IPC surface exposed to the main window via the preload bridge. Mutations
 * return void — the canonical state always arrives through `onChanged`, so the
 * renderer has a single source of truth. `getState` is only for the initial
 * load, and `addCategory` returns the new id so the UI can drop straight into
 * rename mode.
 */
export interface JotApi {
  getState: () => Promise<JotState>
  addTodo: (
    text: string,
    categoryId: string | null,
    priority?: number,
    deadline?: number | null
  ) => Promise<void>
  setStatus: (id: string, status: TodoStatus, toTop?: boolean) => Promise<void>
  setTodoPriority: (id: string, priority: number) => Promise<void>
  setTodoDeadline: (id: string, deadline: number | null) => Promise<void>
  /**
   * Optional: pin a todo onto the desktop panel. Optional because a host that
   * mounts this UI (Helm's embedded board) supplies its own bridge and has no
   * desktop panel to pin to - the UI hides the pin control when it's absent,
   * the same way it hides the standalone-only update toast.
   */
  setTodoPinned?: (id: string, pinned: boolean) => Promise<void>
  /**
   * Optional: put text on the system clipboard through the host process.
   *
   * Optional for the same reason as `setTodoPinned` - a host that mounts this UI
   * supplies its own bridge and may not offer one. The caller falls back to
   * `navigator.clipboard`, which is what a browser-shaped host has anyway.
   *
   * Worth routing through the host at all because `navigator.clipboard.writeText`
   * rejects with "Document is not focused" and does it QUIETLY: nothing throws
   * where the copy was asked for, so the UI happily says it copied while the
   * clipboard still holds whatever it held before. Observed, not feared - the
   * card menu's own test run caught exactly that.
   */
  copyText?: (text: string) => Promise<void>
  addSubtask: (parentId: string, text: string) => Promise<string>
  updateTodo: (id: string, patch: { text?: string; description?: string }) => Promise<void>
  /**
   * Every delete resolves to a receipt (or null when nothing was there). A host
   * whose bridge predates undo resolves to nothing at all, and the UI then offers
   * no undo - which is why the type admits `void` and `restoreDeleted` is optional.
   */
  removeTodo: (id: string) => Promise<DeleteReceipt | null | void>
  setTodoCategory: (id: string, categoryId: string | null) => Promise<void>
  reorderTodos: (orderedVisibleIds: string[]) => Promise<void>
  clearCompleted: () => Promise<DeleteReceipt | null | void>
  archiveCompleted: () => Promise<number>
  /** Everything that has left the board, newest first. */
  readArchive: () => Promise<ArchivedTodo[]>
  /** Archive one todo and its subtasks. Returns how many were archived. */
  archiveTodo: (id: string) => Promise<number>
  /** Bring one archived todo, and anything archived under it, back onto the board. */
  restoreFromArchive: (id: string) => Promise<number>
  addCategory: (name: string) => Promise<string>
  renameCategory: (id: string, name: string) => Promise<void>
  setCategoryRepoPath: (id: string, repoPath: string) => Promise<void>
  setCategoryDomain: (id: string, domain: 'work' | 'private' | null) => Promise<void>
  pickFolder: (defaultPath?: string) => Promise<string | null>
  removeCategory: (id: string) => Promise<DeleteReceipt | null | void>
  reorderCategories: (orderedIds: string[]) => Promise<void>
  addTag: (
    name: string,
    color: string,
    description: string,
    emphasis?: TagEmphasis | null
  ) => Promise<string>
  updateTag: (
    id: string,
    patch: { name?: string; color?: string; description?: string; emphasis?: TagEmphasis | null }
  ) => Promise<void>
  removeTag: (id: string) => Promise<DeleteReceipt | null | void>
  setTodoTags: (todoId: string, tagIds: string[]) => Promise<void>
  addImage: (todoId: string) => Promise<void>
  addImageData: (todoId: string, bytes: Uint8Array, ext: string) => Promise<void>
  removeImage: (todoId: string, imagePath: string) => Promise<DeleteReceipt | null | void>
  /** Take a delete back, by the token its receipt gave. False when it can no longer be. */
  restoreDeleted?: (token: string) => Promise<boolean>
  /** Say a delete will not be taken back, so the host may drop what it holds for it. */
  forgetDeleted?: (token: string) => Promise<void>
  getImagePath: (relativePath: string) => Promise<string>
  onChanged: (callback: (state: JotState) => void) => () => void
}

/**
 * Capture-window commands. The popover only submits a line and dismisses.
 */
export interface CaptureApi {
  submit: (
    text: string,
    categoryId: string | null,
    priority?: number,
    deadline?: number | null
  ) => Promise<void>
  close: () => void
}
