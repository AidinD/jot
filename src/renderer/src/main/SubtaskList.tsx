import { jotApi } from '../jotApiClient'
import { deleteTask } from './undoOffer'
import { useState } from 'react'
import type { Todo, TodoStatus } from '@shared/types'
import { CardMenu, useCardMenu } from '@shared/CardMenu'
import { todoReference } from '@shared/reference'
import {
  loadSubtaskSort,
  saveSubtaskSort,
  sortSubtasks,
  SUBTASK_SORT_OPTIONS,
  type SubtaskSort
} from '@shared/subtaskSort'
import { SortMenu } from './SortMenu'

const STATUS_CYCLE: TodoStatus[] = ['open', 'in-progress', 'review', 'done']

interface SubtaskListProps {
  parentId: string
  subtasks: Todo[]
  onSelect: (id: string) => void
}

/**
 * A lightweight checklist for a task's subtasks. Subtasks are full Todos with
 * the same 4-state status as any task — the checkbox cycles through it
 * (click forward, right-click back), colored the same way as the main list's
 * status-checkbox. Open the subtask itself (click its text) to edit its
 * priority/tags/deadline/description/images.
 */
export function SubtaskList({ parentId, subtasks, onSelect }: SubtaskListProps): JSX.Element {
  const [draft, setDraft] = useState('')
  const cardMenu = useCardMenu()
  const [sortMode, setSortMode] = useState<SubtaskSort>(() => loadSubtaskSort(parentId))

  function changeSort(mode: SubtaskSort): void {
    setSortMode(mode)
    saveSubtaskSort(parentId, mode)
  }

  function commitAdd(): void {
    const text = draft.trim()
    if (text.length === 0) {
      return
    }
    void jotApi().addSubtask(parentId, text)
    setDraft('')
  }

  function cycleStatus(subtask: Todo, reverse: boolean): void {
    const currentIndex = STATUS_CYCLE.indexOf(subtask.status)
    let nextIndex = currentIndex + (reverse ? -1 : 1)
    if (nextIndex < 0) {
      nextIndex = STATUS_CYCLE.length - 1
    }
    jotApi().setStatus(subtask.id, STATUS_CYCLE[nextIndex % STATUS_CYCLE.length])
  }

  const doneCount = subtasks.filter((s) => s.status === 'done').length

  return (
    <div className="subtask-list">
      {subtasks.length > 0 ? (
        <div className="subtask-header">
          <span className="subtask-progress">
            {doneCount}/{subtasks.length} done
          </span>
          {subtasks.length > 1 ? (
            <div className="sort-control subtask-sort" title="Sort subtasks (view only)">
              <SortMenu value={sortMode} options={SUBTASK_SORT_OPTIONS} onChange={changeSort} />
            </div>
          ) : null}
        </div>
      ) : null}
      <ul className="subtask-rows">
        {sortSubtasks(subtasks, sortMode).map((subtask) => {
          const done = subtask.status === 'done'
          return (
            <li
              key={subtask.id}
              className="subtask-row"
              onClick={() => onSelect(subtask.id)}
              onContextMenu={(e) => cardMenu.open(e, { id: subtask.id, text: subtask.text })}
            >
              <button
                className={`status-checkbox subtask-checkbox ${subtask.status}`}
                title={`Status: ${subtask.status} (click to cycle)`}
                onClick={(e) => {
                  e.stopPropagation()
                  cycleStatus(subtask, false)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  cycleStatus(subtask, true)
                }}
              />
              <span className={`subtask-text${done ? ' done' : ''}`}>{subtask.text}</span>
              <button
                className="subtask-archive"
                title="Archive subtask — off the board, kept in the archive"
                onClick={(e) => {
                  e.stopPropagation()
                  void jotApi().archiveTodo(subtask.id)
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect
                    x="3"
                    y="4"
                    width="18"
                    height="4"
                    rx="1"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <path
                    d="M5 8v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <path
                    d="M10 12h4"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <button
                className="subtask-remove"
                title="Delete subtask"
                onClick={(e) => {
                  e.stopPropagation()
                  void deleteTask(subtask.id)
                }}
              >
                ×
              </button>
            </li>
          )
        })}
      </ul>
      <input
        className="subtask-add-input"
        placeholder="+ Add subtask"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitAdd()
          }
        }}
        onBlur={commitAdd}
      />
      {cardMenu.menu !== null ? (
        <CardMenu
          at={cardMenu.menu.at}
          todoId={cardMenu.menu.target.id}
          reference={todoReference(cardMenu.menu.target.id, cardMenu.menu.target.text)}
          onClose={cardMenu.close}
        />
      ) : null}
    </div>
  )
}
