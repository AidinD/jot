import type { Category, JotState, Tag, Todo } from './types'

/*
 * What a delete took out of the board, and putting it back exactly where it was
 * - for the Undo the app offers after every delete.
 *
 * This exists so that a delete clicked by mistake costs one click to reverse,
 * not the task. A confirmation before every delete was the alternative; it gets
 * answered by habit, so an accident goes through it as easily as an intention.
 * Undo is there after the fact, which is when the mistake is noticed. Nib did the
 * same in 0.25.5 and this follows its shape: `take*` reads what is about to go,
 * with its position, and `putBack` restores it into the board as it is NOW.
 *
 * Whatever changed in the seconds between - a task another window added, one an
 * agent wrote into todos.json - is kept; only what the delete removed comes
 * back. Position is "after the task that was before it", falling back to the old
 * index, because an agent adding a task at the top shifts every index by one and
 * "the same index" would then be one place off.
 *
 * These functions are pure. The files a delete removes (a task's images) are the
 * store's half: see `TodoStore.removeTodo`.
 */

/** Where an item sat: the ids of its neighbours, and its index at the time. */
interface Place {
  /** The item before it in the list, or null when it was first. */
  after: string | null
  /** The item after it, or null when it was last. */
  before: string | null
  at: number
}

export interface TakenTodos {
  kind: 'todos'
  label: string
  /** In their original order, so putting them back in order rebuilds the list. */
  items: Array<{ todo: Todo; place: Place }>
  /** Set when the whole list went with them. */
  category: { category: Category; place: Place } | null
}

export interface TakenTag {
  kind: 'tag'
  label: string
  tag: Tag
  place: Place
  /** Every task that carried it, and where in its own tag list it sat. */
  carriers: Array<{ todoId: string; at: number }>
}

export interface TakenImage {
  kind: 'image'
  label: string
  todoId: string
  path: string
  at: number
}

export type Taken = TakenTodos | TakenTag | TakenImage

function placeOf(list: ReadonlyArray<{ id: string }>, at: number): Place {
  return { after: at > 0 ? list[at - 1].id : null, before: at < list.length - 1 ? list[at + 1].id : null, at }
}

/**
 * The places of the items that are going, read from the list as it is now. An
 * item's `after` is its immediate predecessor - which may itself be leaving, and
 * is then restored first because items go back in order.
 */
function placesOf<T extends { id: string }>(list: readonly T[], leaving: ReadonlySet<string>): Array<{ item: T; place: Place }> {
  const out: Array<{ item: T; place: Place }> = []
  list.forEach((item, at) => {
    if (leaving.has(item.id)) {
      out.push({ item, place: placeOf(list, at) })
    }
  })
  return out
}

/** Ids of `ids` and of every subtask under any of them. */
export function withSubtasks(todos: readonly Todo[], ids: ReadonlySet<string>): Set<string> {
  const all = new Set(ids)
  for (const todo of todos) {
    if (todo.parentId !== null && ids.has(todo.parentId)) {
      all.add(todo.id)
    }
  }
  return all
}

function quoted(text: string): string {
  const trimmed = text.trim()
  return `"${trimmed.length > 0 ? trimmed : 'Untitled'}"`
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Tasks leaving the board, with their subtasks. Null when none of `ids` exists. */
export function takeTodos(state: JotState, ids: ReadonlySet<string>, label: (items: Todo[]) => string): TakenTodos | null {
  const going = withSubtasks(state.todos, ids)
  const items = placesOf(state.todos, going).map(({ item, place }) => ({ todo: item, place }))
  if (items.length === 0) {
    return null
  }
  return { kind: 'todos', label: label(items.map((entry) => entry.todo)), items, category: null }
}

/** One task, with its subtasks if it has any. */
export function takeTask(state: JotState, id: string): TakenTodos | null {
  return takeTodos(state, new Set([id]), (todos) => {
    const root = todos.find((todo) => todo.id === id)
    const subs = todos.length - 1
    return `Deleted ${quoted(root?.text ?? '')}${subs > 0 ? ` and ${plural(subs, 'subtask', 'subtasks')}` : ''}`
  })
}

/** Every finished task, with the subtasks that go with a finished parent. */
export function takeCompleted(state: JotState): TakenTodos | null {
  const done = new Set(state.todos.filter((todo) => todo.status === 'done').map((todo) => todo.id))
  return takeTodos(state, done, (todos) => `Cleared ${plural(todos.length, 'completed task', 'completed tasks')}`)
}

/** A whole list, and every task filed under it. A list with no tasks is still a take. */
export function takeCategory(state: JotState, categoryId: string): TakenTodos | null {
  const at = state.categories.findIndex((category) => category.id === categoryId)
  if (at < 0) {
    return null
  }
  const category = state.categories[at]
  const filed = new Set(state.todos.filter((todo) => todo.categoryId === categoryId).map((todo) => todo.id))
  const going = withSubtasks(state.todos, filed)
  const items = placesOf(state.todos, going).map(({ item, place }) => ({ todo: item, place }))
  const count = items.length
  return {
    kind: 'todos',
    label: `Deleted ${quoted(category.name)}${count > 0 ? ` and ${plural(count, 'task', 'tasks')}` : ''}`,
    items,
    category: { category, place: placeOf(state.categories, at) }
  }
}

export function takeTag(state: JotState, tagId: string): TakenTag | null {
  const at = state.tags.findIndex((tag) => tag.id === tagId)
  if (at < 0) {
    return null
  }
  const tag = state.tags[at]
  const carriers = state.todos
    .filter((todo) => todo.tags.includes(tagId))
    .map((todo) => ({ todoId: todo.id, at: todo.tags.indexOf(tagId) }))
  return { kind: 'tag', label: `Deleted the tag ${quoted(tag.name)}`, tag, place: placeOf(state.tags, at), carriers }
}

export function takeImage(state: JotState, todoId: string, path: string): TakenImage | null {
  const todo = state.todos.find((candidate) => candidate.id === todoId)
  const at = todo?.images.indexOf(path) ?? -1
  if (todo === undefined || at < 0) {
    return null
  }
  return { kind: 'image', label: `Removed an image from ${quoted(todo.text)}`, todoId, path, at }
}

/**
 * `item` into `list` after the one that was before it; failing that, before the
 * one that was after it; failing that, at the old index. Each step is for the
 * neighbour having gone too.
 */
function insertPlaced<T extends { id: string }>(list: readonly T[], item: T, place: Place): T[] {
  const after = place.after === null ? -1 : list.findIndex((candidate) => candidate.id === place.after)
  const before = place.before === null ? -1 : list.findIndex((candidate) => candidate.id === place.before)
  const where =
    place.after === null ? 0 : after >= 0 ? after + 1 : before >= 0 ? before : Math.min(Math.max(0, place.at), list.length)
  return [...list.slice(0, where), item, ...list.slice(where)]
}

function insertAt<T>(list: readonly T[], item: T, at: number): T[] {
  const where = Math.min(Math.max(0, at), list.length)
  return [...list.slice(0, where), item, ...list.slice(where)]
}

/**
 * Put back what a delete took. `restored` is false when there was nothing left
 * to put back - it is already there, or the task it belonged to is gone - so the
 * caller can say the undo did not happen instead of pretending it did.
 *
 * What a restored task points at is checked against the board as it is now:
 * its list, its parent and its tags may all have been deleted in the meantime,
 * and a task filed under nothing is invisible.
 *   - a list that is gone: the task is uncategorised;
 *   - a parent that is gone: the task is top-level, as when it comes back from
 *     the archive;
 *   - a tag that is gone: dropped from the task.
 */
export function putBack(state: JotState, taken: Taken): { state: JotState; restored: boolean } {
  if (taken.kind === 'image') {
    const todo = state.todos.find((candidate) => candidate.id === taken.todoId)
    if (todo === undefined || todo.images.includes(taken.path)) {
      return { state, restored: false }
    }
    return {
      state: {
        ...state,
        todos: state.todos.map((candidate) =>
          candidate.id === taken.todoId ? { ...candidate, images: insertAt(candidate.images, taken.path, taken.at) } : candidate
        )
      },
      restored: true
    }
  }

  if (taken.kind === 'tag') {
    if (state.tags.some((tag) => tag.id === taken.tag.id)) {
      return { state, restored: false }
    }
    const carriers = new Map(taken.carriers.map((carrier) => [carrier.todoId, carrier.at]))
    return {
      state: {
        ...state,
        tags: insertPlaced(state.tags, taken.tag, taken.place),
        todos: state.todos.map((todo) => {
          const at = carriers.get(todo.id)
          return at === undefined || todo.tags.includes(taken.tag.id) ? todo : { ...todo, tags: insertAt(todo.tags, taken.tag.id, at) }
        })
      },
      restored: true
    }
  }

  let categories = state.categories
  let restored = false
  const returningCategory = taken.category
  if (returningCategory !== null && !categories.some((category) => category.id === returningCategory.category.id)) {
    categories = insertPlaced(categories, returningCategory.category, returningCategory.place)
    restored = true
  }
  const live = new Set(state.todos.map((todo) => todo.id))
  const returning = taken.items.filter((entry) => !live.has(entry.todo.id))
  const arriving = new Set(returning.map((entry) => entry.todo.id))
  const knownCategories = new Set(categories.map((category) => category.id))
  const knownTags = new Set(state.tags.map((tag) => tag.id))
  let todos = state.todos
  for (const { todo, place } of returning) {
    const home = todo.categoryId !== null && !knownCategories.has(todo.categoryId) ? null : todo.categoryId
    const parent = todo.parentId !== null && !live.has(todo.parentId) && !arriving.has(todo.parentId) ? null : todo.parentId
    todos = insertPlaced(todos, { ...todo, categoryId: home, parentId: parent, tags: todo.tags.filter((id) => knownTags.has(id)) }, place)
    restored = true
  }
  return { state: restored ? { ...state, categories, todos } : state, restored }
}

/** The files a delete took with it, held by the store until the undo expires. */
export interface HeldFile {
  /** Relative to the data directory. */
  path: string
  bytes: Uint8Array
}
