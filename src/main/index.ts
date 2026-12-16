import { appendFileSync } from 'fs'
import { join } from 'path'
import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Tray,
  dialog
} from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
// electron-updater is CommonJS; a named ESM import ("import { autoUpdater }")
// fails at runtime in the packaged app (main is built as ESM). Import the
// default export and destructure - the pattern electron-vite documents for
// CJS deps. This crashed 1.5.7 on launch; keep it as a default import.
import electronUpdater from 'electron-updater'
const { autoUpdater } = electronUpdater
import { registerWindowControls } from 'keel/window'
import { LocalJsonStorage, TodoStore } from '../core'
import { resolveDataDir, migrateLegacyData } from './data-dir'
import { loadPrefs, savePrefs } from './prefs'
import {
  createCaptureWindow,
  createMainWindow,
  createPinboardWindow,
  positionCaptureWindow
} from './windows'
import type { TagEmphasis, TodoStatus } from '../core/types'

const CAPTURE_SHORTCUT = 'Control+Alt+.'

let mainWindow: BrowserWindow | null = null
let captureWindow: BrowserWindow | null = null
let pinboardWindow: BrowserWindow | null = null
let pinboardBoundsTimer: NodeJS.Timeout | null = null
let tray: Tray | null = null
let autoLaunch = true

// The shell owns data-dir resolution (electron userData or JOT_DATA_DIR) and
// injects it into the electron-free core: the todos.json path into storage, and
// the dir into the store (for image + archive paths).
const jotDataDir = resolveDataDir()
const store = new TodoStore(new LocalJsonStorage(join(jotDataDir, 'todos.json')), jotDataDir)

function logStartup(message: string): void {
  try {
    const startupLogPath = join(app.getPath('userData'), 'startup.log')
    appendFileSync(startupLogPath, `${new Date().toISOString()} ${message}\n`, 'utf-8')
  } catch {
    // Logging must never block startup.
  }
}

function initAutoUpdater(): void {
  // Only packaged installs have a real release channel to update against.
  // Running `electron-vite dev` should never reach out to GitHub.
  if (!app.isPackaged) {
    return
  }

  autoUpdater.on('checking-for-update', () => {
    logStartup('autoUpdater: checking for update')
  })
  autoUpdater.on('update-available', (info) => {
    logStartup(`autoUpdater: update available ${info.version}`)
  })
  autoUpdater.on('update-not-available', (info) => {
    logStartup(`autoUpdater: no update available (current ${info.version})`)
  })
  autoUpdater.on('error', (error) => {
    logStartup(`autoUpdater: error ${String(error)}`)
  })
  autoUpdater.on('download-progress', (progress) => {
    logStartup(`autoUpdater: downloading ${Math.round(progress.percent)}%`)
  })
  autoUpdater.on('update-downloaded', (info) => {
    logStartup(`autoUpdater: update downloaded ${info.version}, will install on quit`)
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('update:ready', info.version)
    }
  })

  autoUpdater.checkForUpdatesAndNotify().catch((error) => {
    logStartup(`autoUpdater: checkForUpdatesAndNotify failed ${String(error)}`)
  })
}

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception', error)
  logStartup(`uncaughtException: ${String(error)}`)
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection', reason)
  logStartup(`unhandledRejection: ${String(reason)}`)
})

// Only one instance may own the global shortcut and the tray.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

function showMainWindow(): void {
  if (mainWindow === null) {
    return
  }
  mainWindow.show()
  mainWindow.focus()
}

function toggleCaptureWindow(): void {
  if (captureWindow === null) {
    return
  }
  if (captureWindow.isVisible()) {
    captureWindow.hide()
    return
  }
  positionCaptureWindow(captureWindow)
  captureWindow.show()
  captureWindow.focus()
  // Reset the input each time the popover opens.
  captureWindow.webContents.send('capture:reset')
}

function broadcastChange(): void {
  const state = store.getState()
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('state:changed', state)
  }
}

/**
 * The desktop panel exists exactly while something is pinned — pin a todo and it
 * appears, unpin (or finish) the last one and it goes away. That one rule is the
 * whole lifecycle, so there is no separate "show the panel" toggle to keep in
 * sync with the data. Created lazily and then hidden rather than destroyed, so
 * the user's position survives an empty stretch.
 */
function syncPinboardWindow(): void {
  const hasPinned = store.getState().todos.some((todo) => todo.pinned && todo.status !== 'done')
  if (!hasPinned) {
    if (pinboardWindow !== null && !pinboardWindow.isDestroyed()) {
      pinboardWindow.hide()
    }
    return
  }
  if (pinboardWindow === null || pinboardWindow.isDestroyed()) {
    pinboardWindow = createPinboardWindow(loadPrefs().pinboardBounds)
    rememberPinboardBounds(pinboardWindow)
  }
  if (!pinboardWindow.isVisible()) {
    // showInactive: pinning happens from the main window, and stealing focus
    // mid-flow would interrupt the keyboard-first loop the whole app is built on.
    pinboardWindow.showInactive()
  }
}

function rememberPinboardBounds(window: BrowserWindow): void {
  const save = (): void => {
    // Debounced: 'moved' fires continuously while the panel is dragged.
    if (pinboardBoundsTimer !== null) {
      clearTimeout(pinboardBoundsTimer)
    }
    pinboardBoundsTimer = setTimeout(() => {
      if (!window.isDestroyed()) {
        savePrefs({ ...loadPrefs(), pinboardBounds: window.getBounds() })
      }
    }, 400)
  }
  window.on('moved', save)
  window.on('resized', save)
}

function applyAutoLaunch(): void {
  // setLoginItemSettings only makes sense for the installed app; in dev it
  // would point at electron.exe, so we just persist the preference.
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: autoLaunch })
  }
}

function initAutoLaunch(): void {
  const prefs = loadPrefs()
  if (prefs.autoLaunch === undefined) {
    autoLaunch = true
    savePrefs({ ...prefs, autoLaunch })
  } else {
    autoLaunch = prefs.autoLaunch
  }
  applyAutoLaunch()
}

function setAutoLaunch(value: boolean): void {
  autoLaunch = value
  savePrefs({ ...loadPrefs(), autoLaunch })
  applyAutoLaunch()
  buildTray()
}

function buildTray(): void {
  // The multi-size .ico rather than a single PNG, so Windows can pick the frame
  // for the current DPI scale (16 at 100%, 20 at 125%, 24 at 150%, 32 at 200%)
  // instead of shrinking one bitmap - see scripts/generate-icon.mjs.
  const iconPath = join(__dirname, '../../resources/icon.ico')
  let image = nativeImage.createFromPath(iconPath)
  if (image.isEmpty()) {
    // Fall back to a blank 16x16 so the tray still mounts in dev.
    image = nativeImage.createEmpty()
  }
  if (tray === null) {
    tray = new Tray(image)
    tray.setToolTip('Jot — quick capture todos')
    tray.on('click', () => {
      showMainWindow()
    })
  }
  const menu = Menu.buildFromTemplate([
    {
      label: 'Open Jot',
      click: () => {
        showMainWindow()
      }
    },
    {
      label: 'Quick capture',
      accelerator: CAPTURE_SHORTCUT,
      click: () => {
        toggleCaptureWindow()
      }
    },
    { type: 'separator' },
    {
      label: 'Start at login',
      type: 'checkbox',
      checked: autoLaunch,
      click: (item) => {
        setAutoLaunch(item.checked)
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        const target = mainWindow as (BrowserWindow & { forceClose?: boolean }) | null
        if (target !== null) {
          target.forceClose = true
        }
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => {
    return store.getState()
  })
  ipcMain.handle(
    'todos:add',
    (
      _event,
      text: string,
      categoryId: string | null,
      priority?: number,
      deadline?: number | null
    ) => {
      return store.addTodo(text, categoryId, priority, deadline ?? null)
    }
  )
  ipcMain.handle('todos:setStatus', (_event, id: string, status: TodoStatus, toTop?: boolean) => {
    return store.setStatus(id, status, toTop)
  })
  ipcMain.handle('todos:setPriority', (_event, id: string, priority: number) => {
    return store.setTodoPriority(id, priority)
  })
  ipcMain.handle('todos:setDeadline', (_event, id: string, deadline: number | null) => {
    return store.setTodoDeadline(id, deadline)
  })
  ipcMain.handle('todos:setPinned', (_event, id: string, pinned: boolean) => {
    return store.setTodoPinned(id, pinned)
  })
  ipcMain.handle('todos:addSubtask', (_event, parentId: string, text: string) => {
    return store.addSubtask(parentId, text)
  })
  ipcMain.handle('todos:update', (_event, id: string, patch: { text?: string; description?: string }) => {
    return store.updateTodo(id, patch)
  })
  ipcMain.handle('todos:addImage', async (_event, todoId: string) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }]
    })
    if (!result.canceled && result.filePaths.length > 0) {
      await store.addImage(todoId, result.filePaths[0])
    }
  })
  ipcMain.handle(
    'todos:addImageData',
    (_event, todoId: string, bytes: Uint8Array, ext: string) => {
      return store.addImageFromBytes(todoId, bytes, ext)
    }
  )
  ipcMain.handle('todos:removeImage', (_event, todoId: string, imagePath: string) => {
    return store.removeImage(todoId, imagePath)
  })
  /*
   * The clipboard, through the main process.
   *
   * Not `navigator.clipboard` in the renderer: it needs a focused document, and
   * when it does not have one it rejects instead of throwing where you asked -
   * a copy that reports success and copies nothing. Electron's own clipboard has
   * no such condition and is two lines.
   */
  ipcMain.handle('clipboard:write', (_event, text: unknown) => {
    clipboard.writeText(String(text ?? ''))
  })
  ipcMain.handle('images:resolve', (_event, relativePath: string) => {
    return join(resolveDataDir(), relativePath)
  })
  ipcMain.handle('todos:remove', (_event, id: string) => {
    return store.removeTodo(id)
  })
  ipcMain.handle('todos:setCategory', (_event, id: string, categoryId: string | null) => {
    return store.setTodoCategory(id, categoryId)
  })
  ipcMain.handle('todos:reorder', (_event, orderedVisibleIds: string[]) => {
    return store.reorderTodos(orderedVisibleIds)
  })
  ipcMain.handle('todos:clearCompleted', () => {
    return store.clearCompleted()
  })
  ipcMain.handle('todos:archiveCompleted', () => {
    return store.archiveCompleted()
  })
  ipcMain.handle('todos:readArchive', () => {
    return store.readArchive()
  })
  ipcMain.handle('todos:archiveTodo', (_event, id: string) => {
    return store.archiveTodo(id)
  })
  ipcMain.handle('todos:restoreFromArchive', (_event, id: string) => {
    return store.restoreFromArchive(id)
  })

  ipcMain.handle('categories:add', (_event, name: string) => {
    return store.addCategory(name)
  })
  ipcMain.handle('categories:rename', (_event, id: string, name: string) => {
    return store.renameCategory(id, name)
  })
  ipcMain.handle('categories:setRepoPath', (_event, id: string, repoPath: string) => {
    return store.setCategoryRepoPath(id, repoPath)
  })
  ipcMain.handle('categories:setDomain', (_event, id: string, domain: 'work' | 'private' | null) => {
    return store.setCategoryDomain(id, domain)
  })
  ipcMain.handle('dialog:pickFolder', async (_event, defaultPath?: string) => {
    const options = { properties: ['openDirectory' as const], defaultPath }
    const result =
      mainWindow !== null
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })
  ipcMain.handle('categories:remove', (_event, id: string) => {
    return store.removeCategory(id)
  })
  ipcMain.handle('categories:reorder', (_event, orderedIds: string[]) => {
    return store.reorderCategories(orderedIds)
  })
  ipcMain.handle('tags:add', (_event, name: string, color: string, description: string) => {
    return store.addTag(name, color, description)
  })
  ipcMain.handle(
    'tags:update',
    (_event, id: string, patch: { name?: string; color?: string; description?: string; emphasis?: TagEmphasis | null }) => {
      return store.updateTag(id, patch)
    }
  )
  ipcMain.handle('tags:remove', (_event, id: string) => {
    return store.removeTag(id)
  })
  // Undo after a delete: the token a delete's receipt carried. See TodoStore.hold.
  ipcMain.handle('deleted:restore', (_event, token: string) => {
    return store.restoreDeleted(token)
  })
  ipcMain.handle('deleted:forget', (_event, token: string) => {
    store.forgetDeleted(token)
  })
  ipcMain.handle('todos:setTags', (_event, todoId: string, tagIds: string[]) => {
    return store.setTodoTags(todoId, tagIds)
  })

  ipcMain.handle(
    'capture:submit',
    async (
      _event,
      text: string,
      categoryId: string | null,
      priority?: number,
      deadline?: number | null
    ) => {
      await store.addTodo(text, categoryId, priority, deadline ?? null)
      if (captureWindow !== null) {
        captureWindow.hide()
      }
    }
  )
  ipcMain.on('capture:close', () => {
    if (captureWindow !== null) {
      captureWindow.hide()
    }
  })
  ipcMain.on('capture:openMain', () => {
    if (captureWindow !== null) {
      captureWindow.hide()
    }
    showMainWindow()
  })

  ipcMain.on('update:install', () => {
    autoUpdater.quitAndInstall()
  })

  // The main window is frameless, so its header row owns the window buttons.
  // Shared with the rest of the suite; close goes through the normal close path,
  // which the main window intercepts above to hide into the tray instead.
  registerWindowControls({ ipcMain, BrowserWindow })
  ipcMain.on('window:showMain', () => {
    showMainWindow()
  })
}

app.whenReady().then(async () => {
  try {
    logStartup('app ready')
    electronApp.setAppUserModelId('io.github.aidind.jot')

    logStartup('loading store')
    migrateLegacyData()
    logStartup(`data dir ${resolveDataDir()}`)
    await store.init()
    logStartup('store loaded')
    store.subscribe(() => {
      broadcastChange()
      syncPinboardWindow()
    })

    app.on('browser-window-created', (_event, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    registerIpc()
    logStartup('ipc registered')

    mainWindow = createMainWindow()
    captureWindow = createCaptureWindow()
    // Pinned todos survive a restart, so the panel has to come back with them.
    syncPinboardWindow()
    logStartup('windows created')

    if (is.dev) {
      mainWindow.show()
      mainWindow.webContents.openDevTools()
    }

    initAutoLaunch()
    buildTray()
    logStartup('tray built')

    initAutoUpdater()

    const registered = globalShortcut.register(CAPTURE_SHORTCUT, () => {
      console.log(`[shortcut] ${CAPTURE_SHORTCUT} fired`)
      logStartup(`shortcut fired ${CAPTURE_SHORTCUT}`)
      toggleCaptureWindow()
    })
    console.log(`[shortcut] register ${CAPTURE_SHORTCUT}: ${registered}`)
    console.log(`[shortcut] isRegistered: ${globalShortcut.isRegistered(CAPTURE_SHORTCUT)}`)
    logStartup(`shortcut register ${registered}`)

    app.on('activate', () => {
      showMainWindow()
    })
  } catch (error) {
    console.error('Jot failed to start', error)
    logStartup(`startup error: ${String(error)}`)
  }
})

app.on('second-instance', () => {
  showMainWindow()
})

// The app is a tray resident — do not quit when all windows are hidden.
app.on('window-all-closed', () => {
  // Intentionally left blank on all platforms; the tray keeps it alive.
})

app.on('will-quit', () => {
  store.dispose()
  globalShortcut.unregisterAll()
})
