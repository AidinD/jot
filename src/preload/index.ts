import { contextBridge, ipcRenderer } from 'electron'
import { windowControlsBridge } from 'keel/window'
import type { ArchivedTodo, DeleteReceipt, JotState, TagEmphasis, TodoStatus } from '../core/types'

const jotApi = {
  getState: (): Promise<JotState> => {
    return ipcRenderer.invoke('state:get')
  },
  addTodo: (
    text: string,
    categoryId: string | null,
    priority?: number,
    deadline?: number | null
  ): Promise<void> => {
    return ipcRenderer.invoke('todos:add', text, categoryId, priority, deadline)
  },
  setStatus: (id: string, status: TodoStatus, toTop?: boolean): Promise<void> => {
    return ipcRenderer.invoke('todos:setStatus', id, status, toTop)
  },
  setTodoPriority: (id: string, priority: number): Promise<void> => {
    return ipcRenderer.invoke('todos:setPriority', id, priority)
  },
  setTodoDeadline: (id: string, deadline: number | null): Promise<void> => {
    return ipcRenderer.invoke('todos:setDeadline', id, deadline)
  },
  setTodoPinned: (id: string, pinned: boolean): Promise<void> => {
    return ipcRenderer.invoke('todos:setPinned', id, pinned)
  },
  copyText: (text: string): Promise<void> => {
    return ipcRenderer.invoke('clipboard:write', text)
  },
  addSubtask: (parentId: string, text: string): Promise<string> => {
    return ipcRenderer.invoke('todos:addSubtask', parentId, text)
  },
  updateTodo: (id: string, patch: { text?: string; description?: string }): Promise<void> => {
    return ipcRenderer.invoke('todos:update', id, patch)
  },
  addImage: (todoId: string): Promise<void> => {
    return ipcRenderer.invoke('todos:addImage', todoId)
  },
  addImageData: (todoId: string, bytes: Uint8Array, ext: string): Promise<void> => {
    return ipcRenderer.invoke('todos:addImageData', todoId, bytes, ext)
  },
  removeImage: (todoId: string, imagePath: string): Promise<DeleteReceipt | null> => {
    return ipcRenderer.invoke('todos:removeImage', todoId, imagePath)
  },
  getImagePath: (relativePath: string): Promise<string> => {
    return ipcRenderer.invoke('images:resolve', relativePath)
  },
  removeTodo: (id: string): Promise<DeleteReceipt | null> => {
    return ipcRenderer.invoke('todos:remove', id)
  },
  setTodoCategory: (id: string, categoryId: string | null): Promise<void> => {
    return ipcRenderer.invoke('todos:setCategory', id, categoryId)
  },
  reorderTodos: (orderedVisibleIds: string[]): Promise<void> => {
    return ipcRenderer.invoke('todos:reorder', orderedVisibleIds)
  },
  clearCompleted: (): Promise<DeleteReceipt | null> => {
    return ipcRenderer.invoke('todos:clearCompleted')
  },
  archiveCompleted: (): Promise<number> => {
    return ipcRenderer.invoke('todos:archiveCompleted')
  },
  readArchive: (): Promise<ArchivedTodo[]> => {
    return ipcRenderer.invoke('todos:readArchive')
  },
  archiveTodo: (id: string): Promise<number> => {
    return ipcRenderer.invoke('todos:archiveTodo', id)
  },
  restoreFromArchive: (id: string): Promise<number> => {
    return ipcRenderer.invoke('todos:restoreFromArchive', id)
  },
  addCategory: (name: string): Promise<string> => {
    return ipcRenderer.invoke('categories:add', name)
  },
  renameCategory: (id: string, name: string): Promise<void> => {
    return ipcRenderer.invoke('categories:rename', id, name)
  },
  setCategoryRepoPath: (id: string, repoPath: string): Promise<void> => {
    return ipcRenderer.invoke('categories:setRepoPath', id, repoPath)
  },
  setCategoryDomain: (id: string, domain: 'work' | 'private' | null): Promise<void> => {
    return ipcRenderer.invoke('categories:setDomain', id, domain)
  },
  pickFolder: (defaultPath?: string): Promise<string | null> => {
    return ipcRenderer.invoke('dialog:pickFolder', defaultPath)
  },
  removeCategory: (id: string): Promise<DeleteReceipt | null> => {
    return ipcRenderer.invoke('categories:remove', id)
  },
  reorderCategories: (orderedIds: string[]): Promise<void> => {
    return ipcRenderer.invoke('categories:reorder', orderedIds)
  },
  addTag: (name: string, color: string, description: string): Promise<string> => {
    return ipcRenderer.invoke('tags:add', name, color, description)
  },
  updateTag: (
    id: string,
    patch: { name?: string; color?: string; description?: string; emphasis?: TagEmphasis | null }
  ): Promise<void> => {
    return ipcRenderer.invoke('tags:update', id, patch)
  },
  removeTag: (id: string): Promise<DeleteReceipt | null> => {
    return ipcRenderer.invoke('tags:remove', id)
  },
  restoreDeleted: (token: string): Promise<boolean> => {
    return ipcRenderer.invoke('deleted:restore', token)
  },
  forgetDeleted: (token: string): Promise<void> => {
    return ipcRenderer.invoke('deleted:forget', token)
  },
  setTodoTags: (todoId: string, tagIds: string[]): Promise<void> => {
    return ipcRenderer.invoke('todos:setTags', todoId, tagIds)
  },
  onChanged: (callback: (state: JotState) => void): (() => void) => {
    const handler = (_event: unknown, state: JotState): void => {
      callback(state)
    }
    ipcRenderer.on('state:changed', handler)
    return () => {
      ipcRenderer.removeListener('state:changed', handler)
    }
  },
  onUpdateReady: (callback: (version: string) => void): (() => void) => {
    const handler = (_event: unknown, version: string): void => {
      callback(version)
    }
    ipcRenderer.on('update:ready', handler)
    return () => {
      ipcRenderer.removeListener('update:ready', handler)
    }
  },
  installUpdate: (): void => {
    ipcRenderer.send('update:install')
  },
  // Window buttons for the frameless main window. Standalone-shell only, like
  // the updater above - Helm's embedded mount owns its own chrome, and the UI
  // feature-detects these before drawing the controls.
  ...windowControlsBridge(ipcRenderer),
  showMainWindow: (): void => {
    ipcRenderer.send('window:showMain')
  }
}

const captureApi = {
  submit: (
    text: string,
    categoryId: string | null,
    priority?: number,
    deadline?: number | null
  ): Promise<void> => {
    return ipcRenderer.invoke('capture:submit', text, categoryId, priority, deadline)
  },
  close: (): void => {
    ipcRenderer.send('capture:close')
  },
  openMain: (): void => {
    ipcRenderer.send('capture:openMain')
  },
  onReset: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('capture:reset', handler)
    return () => {
      ipcRenderer.removeListener('capture:reset', handler)
    }
  }
}

contextBridge.exposeInMainWorld('jot', jotApi)
contextBridge.exposeInMainWorld('capture', captureApi)
