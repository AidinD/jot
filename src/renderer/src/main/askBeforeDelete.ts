import { useSyncExternalStore } from 'react'
import type { JotState } from '@shared/types'

/*
 * The question asked before anything is deleted, and the words of it.
 *
 * This exists because Aidin lost subtasks to an × sitting beside the archive
 * button in an epic's card: the × deleted at once, a misclick on the neighbour
 * was enough, and 1.5.53's answer - delete at once and offer Undo - was not the
 * one he wanted. A delete asks first, every delete, and the question names what
 * goes so that it is read rather than clicked through.
 *
 * One question at a time, held in a module like undoOffer.ts and drawn once, by
 * DeleteQuestion, because the buttons that delete sit in five components. A
 * second question replaces the first: the second click is the one meant.
 *
 * Built by hand with the app's own dialog (ConfirmModal), never window.confirm:
 * the native one cannot be themed, cannot name the thing in the app's voice, and
 * in Electron it blocks the renderer. Cancel is focused in the dialog, so a stray
 * Enter or Space cancels; Esc cancels; Delete is the second, explicit act.
 *
 * The words are built from the board as it is when the question is asked, by pure
 * functions here, so what the question says goes and nothing else does.
 */

export interface Question {
  title: string
  message: string
  confirmLabel: string
  /** What happens on yes. */
  run: () => Promise<void> | void
}

let current: Question | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

/** Ask. Replaces a question still open. */
export function ask(question: Question): void {
  current = question
  emit()
}

export function dismissQuestion(): void {
  current = null
  emit()
}

/** The yes: close the question, then do it. */
export function confirmQuestion(): void {
  const question = current
  current = null
  emit()
  if (question !== null) {
    void question.run()
  }
}

export function useQuestion(): Question | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current
  )
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function quoted(text: string): string {
  const trimmed = text.trim()
  return `"${trimmed.length > 0 ? trimmed : 'Untitled'}"`
}

/** A task, or a subtask: what it is called, and how many subtasks go with it. Null if it is not on the board. */
export function taskQuestion(state: JotState, id: string): Omit<Question, 'run'> | null {
  const todo = state.todos.find((candidate) => candidate.id === id)
  if (todo === undefined) {
    return null
  }
  const subtasks = state.todos.filter((candidate) => candidate.parentId === id).length
  const images = todo.images.length
  const goes = [
    subtasks > 0 ? `its ${plural(subtasks, 'subtask', 'subtasks')}` : null,
    images > 0 ? `its ${plural(images, 'image', 'images')}` : null
  ].filter((part): part is string => part !== null)
  return {
    title: todo.parentId === null ? 'Delete task' : 'Delete subtask',
    message: `Delete ${quoted(todo.text)}${goes.length > 0 ? ` and ${goes.join(' and ')}` : ''}?`,
    confirmLabel: 'Delete'
  }
}

/** A list: how many tasks, subtasks included, go with it. */
export function listQuestion(state: JotState, id: string): Omit<Question, 'run'> | null {
  const category = state.categories.find((candidate) => candidate.id === id)
  if (category === undefined) {
    return null
  }
  const filed = new Set(state.todos.filter((todo) => todo.categoryId === id).map((todo) => todo.id))
  const going = state.todos.filter((todo) => filed.has(todo.id) || (todo.parentId !== null && filed.has(todo.parentId))).length
  return {
    title: 'Delete list',
    message: `Delete ${quoted(category.name)}${going > 0 ? ` and its ${plural(going, 'task', 'tasks')}` : ''}?`,
    confirmLabel: 'Delete'
  }
}

/** A tag: how many tasks lose it. The tasks themselves stay. */
export function tagQuestion(state: JotState, id: string): Omit<Question, 'run'> | null {
  const tag = state.tags.find((candidate) => candidate.id === id)
  if (tag === undefined) {
    return null
  }
  const carriers = state.todos.filter((todo) => todo.tags.includes(id)).length
  return {
    title: 'Delete tag',
    message: `Delete the tag ${quoted(tag.name)}?${carriers > 0 ? ` It comes off ${plural(carriers, 'task', 'tasks')}.` : ''}`,
    confirmLabel: 'Delete'
  }
}

/** Every finished task, and the subtasks that go with a finished parent. Null when nothing is finished. */
export function clearQuestion(state: JotState): Omit<Question, 'run'> | null {
  const done = new Set(state.todos.filter((todo) => todo.status === 'done').map((todo) => todo.id))
  const going = state.todos.filter((todo) => done.has(todo.id) || (todo.parentId !== null && done.has(todo.parentId))).length
  if (going === 0) {
    return null
  }
  return {
    title: 'Clear completed',
    message: `Delete ${going === 1 ? 'the completed task' : `all ${going} completed tasks, subtasks included`}?`,
    confirmLabel: 'Delete'
  }
}

export function imageQuestion(state: JotState, todoId: string): Omit<Question, 'run'> | null {
  const todo = state.todos.find((candidate) => candidate.id === todoId)
  if (todo === undefined) {
    return null
  }
  return { title: 'Remove image', message: `Remove this image from ${quoted(todo.text)}?`, confirmLabel: 'Remove' }
}
