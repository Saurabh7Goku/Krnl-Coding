import { createStore, produce } from "solid-js/store"
import type { useServerSDK } from "@/runtime/server/client"
import { decodeFile, diskChange, LARGE_FILE_BYTES, lineBreakOf } from "./model"

export type Api = ReturnType<typeof useServerSDK>["api"]

export type Tab = {
  path: string
  /** The text on disk when the tab was loaded or last saved. */
  base: string
  /** The buffer, with the file's own line breaks. */
  text: string
  lineBreak: "\r\n" | "\n"
  /** Why the tab cannot be edited (binary, too large); undefined when it can. */
  readOnly?: string
  loading: boolean
  error?: string
  /** Disk text that arrived while the buffer had unsaved edits: the user must pick a side. */
  conflict?: string
}

/** Where to put the cursor once a tab shows; the nonce makes a repeat request to the same spot count. */
export type Reveal = { path: string; line: number; character: number; nonce: number }

type Project = { tabs: Tab[]; active?: string; reveal?: Reveal }

const VIM_KEY = "krnl.editor.vim"

const readVim = () => {
  try {
    return globalThis.localStorage?.getItem(VIM_KEY) === "1"
  } catch {
    return false
  }
}

/** One editor session per project, kept for the whole app run so closing the overlay never loses edits. */
export const [editor, setEditor] = createStore<{ projects: { [directory: string]: Project }; vim: boolean }>({
  projects: {},
  vim: readVim(),
})

export const projectOf = (directory: string): Project => editor.projects[directory] ?? { tabs: [] }

export const isDirty = (tab: Tab) => tab.text !== tab.base

export const dirtyCount = () =>
  Object.values(editor.projects).reduce((sum, project) => sum + project.tabs.filter(isDirty).length, 0)

const ensure = (directory: string) => {
  if (!editor.projects[directory]) setEditor("projects", directory, { tabs: [] })
}

const update = (directory: string, path: string, change: (tab: Tab) => void) =>
  setEditor(
    "projects",
    directory,
    "tabs",
    (tab) => tab.path === path,
    produce((tab) => change(tab)),
  )

export function setVim(on: boolean) {
  setEditor("vim", on)

  try {
    globalThis.localStorage?.setItem(VIM_KEY, on ? "1" : "0")
  } catch {
    // Storage can be unavailable; the toggle still works for this run.
  }
}

async function readDisk(api: Api, directory: string, path: string) {
  const bytes = await api.file.read({ location: { directory }, path })

  return { bytes, decoded: decodeFile(bytes) }
}

/** Opens (or focuses) a tab and optionally asks the view to reveal a position. */
export async function openFile(api: Api, directory: string, path: string, at?: { line: number; character?: number }) {
  ensure(directory)
  const reveal = at ? { path, line: at.line, character: at.character ?? 0, nonce: Date.now() } : undefined
  setEditor("projects", directory, "active", path)

  if (reveal) setEditor("projects", directory, "reveal", reveal)

  if (projectOf(directory).tabs.some((tab) => tab.path === path)) return
  const fresh: Tab = { path, base: "", text: "", lineBreak: "\n", loading: true }
  setEditor("projects", directory, "tabs", (tabs) => [...tabs, fresh])

  try {
    const { bytes, decoded } = await readDisk(api, directory, path)

    if (decoded.kind === "binary") {
      update(directory, path, (tab) => {
        tab.loading = false
        tab.readOnly = "Binary file: not shown."
      })

      return
    }

    update(directory, path, (tab) => {
      tab.loading = false
      tab.base = decoded.text
      tab.text = decoded.text
      tab.lineBreak = lineBreakOf(decoded.text)
      tab.readOnly = bytes.byteLength > LARGE_FILE_BYTES ? "Large file: opened read-only without language features." : undefined
    })
  } catch (error) {
    update(directory, path, (tab) => {
      tab.loading = false
      tab.error = error instanceof Error ? error.message : "Could not read the file."
    })
  }
}

export function setText(directory: string, path: string, text: string) {
  update(directory, path, (tab) => {
    tab.text = text
  })
}

export function activate(directory: string, path: string) {
  setEditor("projects", directory, "active", path)
}

/** Closes a tab without asking; callers confirm first when it is dirty. */
export function closeTab(directory: string, path: string) {
  const project = projectOf(directory)
  const index = project.tabs.findIndex((tab) => tab.path === path)

  if (index < 0) return
  const rest = project.tabs.filter((tab) => tab.path !== path)
  setEditor("projects", directory, "tabs", rest)

  if (project.active === path) setEditor("projects", directory, "active", rest[Math.min(index, rest.length - 1)]?.path)
}

export type SaveResult = "saved" | "conflict" | "unchanged" | { error: string }

/** Saves a tab unless the file changed on disk under it, in which case the conflict is raised instead. */
export async function saveTab(api: Api, directory: string, path: string): Promise<SaveResult> {
  const tab = projectOf(directory).tabs.find((item) => item.path === path)

  if (!tab || tab.readOnly || tab.loading) return "unchanged"

  if (!isDirty(tab)) return "unchanged"

  try {
    const disk = await readDisk(api, directory, path).catch(() => undefined)
    const onDisk = disk?.decoded.kind === "text" ? disk.decoded.text : undefined

    if (onDisk !== undefined && onDisk !== tab.base && onDisk !== tab.text && tab.conflict === undefined) {
      update(directory, path, (item) => {
        item.conflict = onDisk
      })

      return "conflict"
    }

    const text = tab.text
    await api.experimental.file.write({ location: { directory }, path, payload: new TextEncoder().encode(text) })
    update(directory, path, (item) => {
      item.base = text
      item.conflict = undefined
    })

    return "saved"
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save the file." }
  }
}

export async function saveAll(api: Api, directory: string) {
  const dirty = projectOf(directory).tabs.filter(isDirty)

  return Promise.all(dirty.map((tab) => saveTab(api, directory, tab.path)))
}

/**
 * Compares open tabs with disk. A clean tab takes the disk version in place; a dirty one gets a
 * conflict to resolve. Returns the paths that reloaded, so the view can refresh them.
 */
export async function checkDisk(api: Api, directory: string, paths: readonly string[]): Promise<string[]> {
  const reloaded: string[] = []
  await Promise.all(
    paths.map(async (path) => {
      const tab = projectOf(directory).tabs.find((item) => item.path === path)

      if (!tab || tab.loading || tab.readOnly) return
      const disk = await readDisk(api, directory, path).catch(() => undefined)

      if (disk?.decoded.kind !== "text") return
      const text = disk.decoded.text
      const change = diskChange(tab, text)

      if (change === "same") return

      if (change === "conflict") {
        if (tab.conflict !== text)
          update(directory, path, (item) => {
            item.conflict = text
          })

        return
      }

      update(directory, path, (item) => {
        item.base = text
        item.text = text
        item.conflict = undefined
      })
      reloaded.push(path)
    }),
  )

  return reloaded
}

/** Conflict resolutions. "mine" keeps the buffer (saving will overwrite disk); "theirs" takes disk. */
export function resolveConflict(directory: string, path: string, choice: "mine" | "theirs" | { merged: string }) {
  update(directory, path, (tab) => {
    const disk = tab.conflict ?? tab.base

    if (choice === "theirs") tab.text = disk
    else if (choice !== "mine") tab.text = choice.merged
    tab.base = disk
    tab.conflict = undefined
  })
}
