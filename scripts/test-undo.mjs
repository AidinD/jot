// Undo after a delete: what a delete takes out of the board, and putting it back
// exactly where it was. The positions are the point - "back" at the end of the
// list is a task moved, not restored, and an end-to-end run only sees that the
// task exists, not where it sits.
//
// Two halves, both against the real source (bundled with esbuild, so this tests
// what ships rather than a restated copy):
//   1. the pure take/putBack functions, on boards built in memory;
//   2. TodoStore against a scratch directory under the OS temp dir - never the
//      real board - for what only a store does: images off disk and back,
//      one-shot restores, a delete that is let go.
//
// Run: node scripts/test-undo.mjs
import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jot-undo-'))
const out = path.join(scratch, 'core.mjs')
await build({ entryPoints: [path.join(root, 'src/core/index.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out })
const core = await import(pathToFileURL(out).href)
const { putBack, takeTask, takeCategory, takeTag, takeCompleted, takeImage, LocalJsonStorage, TodoStore } = core

let fails = 0
const ok = (cond, message) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} - ${message}`)
  if (!cond) {
    fails++
  }
}
const ids = (list) => list.map((item) => item.id)
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const todo = (id, extra = {}) => ({
  id, text: `Task ${id}`, status: 'open', description: `about ${id}`, images: [], categoryId: null, tags: [],
  priority: 2, deadline: 1234, pinned: true, parentId: null, createdAt: 1, updatedAt: 2, completedAt: null, ...extra
})
const board = () => ({
  categories: [
    { id: 'c1', name: 'Work', color: '#111', createdAt: 1 },
    { id: 'c2', name: 'Home', color: '#222', createdAt: 2 }
  ],
  tags: [
    { id: 't1', name: 'One', color: '#1', description: '', emphasis: null },
    { id: 't2', name: 'Two', color: '#2', description: '', emphasis: 'stripe' }
  ],
  todos: [
    todo('a', { categoryId: 'c1' }),
    todo('b', { categoryId: 'c1', tags: ['t2', 't1'], status: 'in-progress' }),
    todo('b1', { categoryId: 'c1', parentId: 'b' }),
    todo('b2', { categoryId: 'c1', parentId: 'b', status: 'done' }),
    todo('c', { categoryId: 'c2' }),
    todo('d', { categoryId: null, status: 'done' })
  ]
})
const without = (state, change) => change(structuredClone(state))

// ---------- 1. the pure half ----------

{
  const before = board()
  const taken = takeTask(before, 'b')
  ok(taken.items.length === 3 && taken.label === 'Deleted "Task b" and 2 subtasks', `a task takes its subtasks with it, and says so: ${taken.label}`)
  const after = without(before, (s) => { s.todos = s.todos.filter((t) => !['b', 'b1', 'b2'].includes(t.id)); return s })
  const { state, restored } = putBack(after, taken)
  ok(restored && eq(ids(state.todos), ['a', 'b', 'b1', 'b2', 'c', 'd']), 'a task and its subtasks come back in their old places')
  ok(eq(state.todos.find((t) => t.id === 'b'), before.todos[1]), 'and exactly as they were: status, priority, description, tag order, pin')
  ok(eq(state.todos.find((t) => t.id === 'b2').parentId, 'b'), 'a subtask is back under its parent')
}

{
  const before = board()
  const taken = takeTask(before, 'c')
  // An agent adds a task at the top, and one more near the end, while the offer is open.
  const after = without(before, (s) => {
    s.todos = s.todos.filter((t) => t.id !== 'c')
    s.todos.unshift(todo('new-top'))
    s.todos.push(todo('new-end'))
    return s
  })
  const { state } = putBack(after, taken)
  ok(eq(ids(state.todos), ['new-top', 'a', 'b', 'b1', 'b2', 'c', 'd', 'new-end']), 'a task added at the top meanwhile does not push it one place off, and is kept')
}

{
  const before = board()
  const taken = takeTask(before, 'c')
  const after = without(before, (s) => { s.todos = s.todos.filter((t) => t.id !== 'c' && t.id !== 'b2'); return s })
  ok(eq(ids(putBack(after, taken).state.todos), ['a', 'b', 'b1', 'c', 'd']), 'when the task before it is gone too, it goes by its old index')
}

{
  const before = board()
  const taken = takeTask(before, 'b1')
  const parentGone = without(before, (s) => { s.todos = s.todos.filter((t) => !['b', 'b1', 'b2'].includes(t.id)); return s })
  const back = putBack(parentGone, taken).state.todos.find((t) => t.id === 'b1')
  ok(back.parentId === null, 'a subtask whose parent was deleted meanwhile comes back as a top-level task, not into nothing')
}

{
  const before = board()
  const taken = takeTask(before, 'b')
  const after = without(before, (s) => {
    s.todos = s.todos.filter((t) => !['b', 'b1', 'b2'].includes(t.id))
    s.categories = s.categories.filter((c) => c.id !== 'c1')
    s.tags = s.tags.filter((t) => t.id !== 't1')
    return s
  })
  const back = putBack(after, taken).state.todos.find((t) => t.id === 'b')
  ok(back.categoryId === null && eq(back.tags, ['t2']), 'a list or tag deleted meanwhile is let go of, not left dangling')
}

{
  const before = board()
  const taken = takeTask(before, 'a')
  ok(putBack(before, taken).restored === false, 'nothing is put back twice')
  ok(takeTask(before, 'nope') === null, 'a task that is not there is no take')
}

{
  const before = board()
  const taken = takeCategory(before, 'c1')
  ok(taken.label === 'Deleted "Work" and 4 tasks', `a list says how many tasks went with it: ${taken.label}`)
  const after = without(before, (s) => {
    s.categories = s.categories.filter((c) => c.id !== 'c1')
    s.todos = s.todos.filter((t) => t.categoryId !== 'c1')
    return s
  })
  const { state } = putBack(after, taken)
  ok(eq(ids(state.categories), ['c1', 'c2']), 'a list is back in its place among the lists')
  ok(eq(ids(state.todos), ['a', 'b', 'b1', 'b2', 'c', 'd']), 'and its tasks, subtasks included, in their places on the board')
  ok(state.todos.filter((t) => t.categoryId === 'c1').length === 4, 'still filed under it')
}

{
  const before = board()
  const taken = takeCategory(before, 'c2')
  const after = without(before, (s) => { s.categories.pop(); s.todos = s.todos.filter((t) => t.categoryId !== 'c2'); s.categories.push({ id: 'c3', name: 'New', color: '#3', createdAt: 3 }); return s })
  ok(eq(ids(putBack(after, taken).state.categories), ['c1', 'c2', 'c3']), 'a list goes back after the one before it, ahead of one added since')
}

{
  const before = board()
  const taken = takeTag(before, 't1')
  const after = without(before, (s) => { s.tags.shift(); s.todos = s.todos.map((t) => ({ ...t, tags: t.tags.filter((x) => x !== 't1') })); return s })
  const { state } = putBack(after, taken)
  ok(eq(ids(state.tags), ['t1', 't2']), 'a tag is back in its place in the catalogue')
  ok(eq(state.todos.find((t) => t.id === 'b').tags, ['t2', 't1']), 'and back on the tasks that carried it, at its old place in each')
}

{
  const before = board()
  const taken = takeCompleted(before)
  ok(taken.label === 'Cleared 2 completed tasks', `clearing says how many: ${taken.label}`)
  const gone = new Set(ids(taken.items.map((e) => e.todo)))
  ok(gone.has('d') && gone.has('b2') && !gone.has('b'), 'the finished tasks are taken, and a finished subtask with them')
  const after = without(before, (s) => { s.todos = s.todos.filter((t) => !gone.has(t.id)); return s })
  ok(eq(ids(putBack(after, taken).state.todos), ['a', 'b', 'b1', 'b2', 'c', 'd']), 'and come back in their places')
}

{
  const before = without(board(), (s) => { s.todos[0].images = ['jot-images/a/1.png', 'jot-images/a/2.png', 'jot-images/a/3.png']; return s })
  const taken = takeImage(before, 'a', 'jot-images/a/2.png')
  const after = without(before, (s) => { s.todos[0].images = ['jot-images/a/1.png', 'jot-images/a/3.png']; return s })
  ok(eq(putBack(after, taken).state.todos[0].images, ['jot-images/a/1.png', 'jot-images/a/2.png', 'jot-images/a/3.png']), 'an image goes back among its siblings, in order')
}

// ---------- 2. the store half ----------

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const dir = fs.mkdtempSync(path.join(scratch, 'data-'))
const file = path.join(dir, 'todos.json')
const withImage = (id, name) => ({ ...todo(id), images: [path.join('jot-images', id, name)] })
fs.writeFileSync(file, JSON.stringify({
  categories: board().categories,
  tags: board().tags,
  todos: [todo('first', { categoryId: 'c1' }), withImage('pic', 'one.png'), todo('sub', { parentId: 'pic' }), withImage('keep', 'k.png'), todo('last', { categoryId: 'c1' })]
}))
for (const [id, name] of [['pic', 'one.png'], ['keep', 'k.png']]) {
  fs.mkdirSync(path.join(dir, 'jot-images', id), { recursive: true })
  fs.writeFileSync(path.join(dir, 'jot-images', id, name), PNG)
}
const store = new TodoStore(new LocalJsonStorage(file), dir)
await store.init()
const order = () => ids(store.getState().todos)
const onDisk = () => ids(JSON.parse(fs.readFileSync(file, 'utf-8')).todos)
const imageFile = path.join(dir, 'jot-images', 'pic', 'one.png')

const receipt = await store.removeTodo('pic')
ok(receipt !== null && receipt.label === 'Deleted "Task pic" and 1 subtask', `removing returns a receipt: ${receipt?.label}`)
ok(eq(order(), ['first', 'keep', 'last']) && !fs.existsSync(imageFile), 'the task, its subtask and its image are gone at once')
ok(fs.existsSync(path.join(dir, 'jot-images', 'keep', 'k.png')), 'while another task\'s image is left alone')
ok(await store.restoreDeleted(receipt.token) === true, 'restoring says yes')
ok(eq(order(), ['first', 'pic', 'sub', 'keep', 'last']) && eq(onDisk(), order()), 'the task and subtask are back in place, in memory and in todos.json')
ok(fs.existsSync(imageFile) && fs.readFileSync(imageFile).equals(PNG), 'the image is back on disk, byte for byte')
ok(await store.restoreDeleted(receipt.token) === false && order().length === 5, 'a second restore does nothing')

const second = await store.removeTodo('first')
store.forgetDeleted(second.token)
ok(await store.restoreDeleted(second.token) === false && !order().includes('first'), 'a delete that was let go stays deleted')

ok(await store.removeTodo('no-such-task') === null, 'removing nothing is not a receipt')

const cat = await store.removeCategory('c1')
ok(cat.label === 'Deleted "Work" and 1 task' && store.getState().categories.length === 1, `removing a list: ${cat.label}`)
ok(await store.restoreDeleted(cat.token) && eq(ids(store.getState().categories), ['c1', 'c2']) && order().includes('last'), 'and it comes back with its task')

const tag = await store.removeTag('t1')
ok(await store.restoreDeleted(tag.token) && eq(ids(store.getState().tags), ['t1', 't2']), 'a removed tag comes back')

await store.setStatus('keep', 'done')
const cleared = await store.clearCompleted()
ok(cleared.label === 'Cleared 1 completed task' && !order().includes('keep'), `clearing the finished: ${cleared.label}`)
ok(await store.restoreDeleted(cleared.token) && order().includes('keep') && store.getState().todos.find((t) => t.id === 'keep').status === 'done', 'and they come back finished')

const image = await store.removeImage('keep', path.join('jot-images', 'keep', 'k.png'))
ok(!fs.existsSync(path.join(dir, 'jot-images', 'keep', 'k.png')) && store.getState().todos.find((t) => t.id === 'keep').images.length === 0, 'removing an image takes the file off disk')
ok(await store.restoreDeleted(image.token) && fs.existsSync(path.join(dir, 'jot-images', 'keep', 'k.png')) && store.getState().todos.find((t) => t.id === 'keep').images.length === 1, 'and it comes back, file and reference')

store.dispose()
fs.rmSync(scratch, { recursive: true, force: true })
if (fails > 0) {
  console.log(`\n${fails} failed`)
  process.exit(1)
}
console.log('\nall passed')
