import { MergeView } from "@codemirror/merge"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Dialog, DialogTitle } from "@opencode/ui/dialog"
import { useDialog } from "@opencode/ui/context/dialog"
import { createMemo, createResource, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useServerSDK } from "@/runtime/server/client"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"
import { kernelHighlight, kernelTheme, languageExtension } from "./codemirror"
import { crumbs, fileName, fuzzyScore, LANGUAGE_NAMES, languageFor, relativePath, tabLabels } from "./model"
import {
  activate,
  checkDisk,
  closeTab,
  editor,
  isDirty,
  openFile,
  projectOf,
  resolveConflict,
  saveAll,
  saveTab,
  setText,
  setVim,
  type Api,
  type SaveResult,
  type Tab,
} from "./store"
import { CodeView, type ViewHandle } from "./view"
import "./editor.css"

const DISK_POLL_MS = 3000

const STATUS_POLL_MS = 5000

type LspStatus = Awaited<ReturnType<Api["lsp"]["status"]>>["servers"][number]

type Reference = { path: string; line: number; character: number }

type UiState = {
  tree: boolean
  quickOpen: boolean
  merging: boolean
  confirmClose?: string
  references?: Reference[]
  line: number
  column: number
  selections: number
}

const extensionOf = (path: string) => {
  const name = fileName(path)
  const dot = name.lastIndexOf(".")

  return dot > 0 ? name.slice(dot).toLowerCase() : ""
}

/** The project's language server for a file, if any knows its extension. */
const serverFor = (servers: readonly LspStatus[], path: string) =>
  servers.find((server) => server.extensions.includes(extensionOf(path)))

const reportSave = (path: string, result: SaveResult) => {
  if (result === "conflict")
    return showToast({
      variant: "error",
      title: `${fileName(path)} changed on disk`,
      description: "Not saved. Pick a side or review the diff in the banner above the editor.",
    })

  if (result === "saved" || result === "unchanged") return
  showToast({ variant: "error", title: `Couldn't save ${fileName(path)}`, description: result.error })
}

/**
 * Krnl's code editor: a file tree, tabs and a CodeMirror editor wired to the project's language
 * servers. Edits live in a store outside the overlay, so closing it never loses work.
 */
export function DialogCodeEditor() {
  const sdk = useServerSDK()
  const dialog = useDialog()
  const workspace = useWorkspaceLocation()
  const api = sdk.api
  const directory = workspace().directory
  const project = () => projectOf(directory)
  const tabs = () => project().tabs
  const active = createMemo(() => tabs().find((tab) => tab.path === project().active))
  const [ui, setUi] = createStore<UiState>({ tree: true, quickOpen: false, merging: false, line: 1, column: 1, selections: 1 })
  let handle: ViewHandle | undefined

  const [servers, { refetch: refetchServers }] = createResource(() =>
    api.lsp.status({ location: { directory } }).then((result) => result.servers).catch(() => []),
  )

  const server = () => {
    const tab = active()

    return tab ? serverFor(servers() ?? [], tab.path) : undefined
  }

  const open = (path: string, at?: { line: number; character?: number }) => void openFile(api, directory, path, at)

  const save = async (path?: string) => {
    const target = path ?? project().active

    if (!target) return
    reportSave(target, await saveTab(api, directory, target))
  }

  const requestClose = (path: string) => {
    const tab = tabs().find((item) => item.path === path)

    if (tab && isDirty(tab)) return setUi("confirmClose", path)
    closeTab(directory, path)
  }

  const cycle = (step: number) => {
    const list = tabs()
    const index = list.findIndex((tab) => tab.path === project().active)
    const next = list[(index + step + list.length) % list.length]

    if (next) activate(directory, next.path)
  }

  const definitionAtCursor = async () => {
    const tab = active()
    const at = handle?.cursor()

    if (!tab || !at) return
    const [target] = await api.lsp.definition({ location: { directory }, path: tab.path, ...at, text: tab.text }).catch(() => [])

    if (target) open(target.path, target)
    else showToast({ title: "No definition found", description: server()?.state === "running" ? undefined : "No language server is running for this file." })
  }

  const referencesAtCursor = async () => {
    const tab = active()
    const at = handle?.cursor()

    if (!tab || !at) return
    const found = await api.lsp.references({ location: { directory }, path: tab.path, ...at, text: tab.text }).catch(() => [])
    setUi("references", found)
  }

  const onKey = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()

    const handled = () => {
      event.preventDefault()
      event.stopPropagation()
    }

    if (mod && key === "p") return handled(), setUi("quickOpen", true)

    if (mod && event.shiftKey && key === "s") return handled(), void saveAll(api, directory)

    if (mod && key === "s") return handled(), void save()

    if (mod && key === "w") return handled(), project().active && requestClose(project().active ?? "")

    if (mod && key === "b") return handled(), setUi("tree", (value) => !value)

    if (mod && key === "e") return handled(), dialog.close()

    if (mod && event.key === "Tab") return handled(), cycle(event.shiftKey ? -1 : 1)

    if (event.key === "F12" && event.shiftKey) return handled(), void referencesAtCursor()

    if (event.key === "F12") return handled(), void definitionAtCursor()

    if (event.altKey && key === "v") return handled(), setVim(!editor.vim)
  }

  const pollDisk = async (paths: readonly string[]) => {
    const reloaded = await checkDisk(api, directory, paths)

    for (const path of reloaded) {
      const tab = tabs().find((item) => item.path === path)

      if (tab) handle?.replace(path, tab.text)
    }
  }

  const onFocus = () => void pollDisk(tabs().map((tab) => tab.path))

  onMount(() => {
    window.addEventListener("keydown", onKey, { capture: true })
    window.addEventListener("focus", onFocus)

    const disk = setInterval(() => {
      const path = project().active

      if (path) void pollDisk([path])
    }, DISK_POLL_MS)

    const status = setInterval(() => void refetchServers(), STATUS_POLL_MS)
    onCleanup(() => {
      clearInterval(disk)
      clearInterval(status)
    })
    onFocus()
  })

  onCleanup(() => {
    window.removeEventListener("keydown", onKey, { capture: true })
    window.removeEventListener("focus", onFocus)
  })

  const labels = createMemo(() => tabLabels(tabs().map((tab) => tab.path)))
  const name = () => directory.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? directory

  return (
    <Dialog size="x-large" class="krnl-editor-dialog" containerClass="krnl-editor-container">
      <div data-component="krnl-editor" data-tree={ui.tree ? "shown" : "hidden"}>
        <header data-slot="krnl-editor-bar">
          <DialogTitle>
            <span data-slot="krnl-mark">editor</span>
          </DialogTitle>
          <span data-slot="krnl-chip">{name()}</span>
          <div data-slot="krnl-editor-tabs" role="tablist" aria-label="Open files">
            <For each={tabs()}>
              {(tab, index) => (
                <div
                  data-slot="krnl-editor-tab"
                  data-active={tab.path === project().active ? "" : undefined}
                  data-dirty={isDirty(tab) ? "" : undefined}
                  role="tab"
                  aria-selected={tab.path === project().active}
                  title={tab.path}
                >
                  <button type="button" data-slot="krnl-editor-tab-name" onClick={() => activate(directory, tab.path)}>
                    {labels()[index()]}
                  </button>
                  <button
                    type="button"
                    data-slot="krnl-editor-tab-close"
                    aria-label={isDirty(tab) ? `Close ${tab.path} (unsaved)` : `Close ${tab.path}`}
                    onClick={() => requestClose(tab.path)}
                  >
                    <span data-slot="krnl-dot" aria-hidden="true" />
                    <span data-slot="krnl-x" aria-hidden="true">
                      ×
                    </span>
                  </button>
                </div>
              )}
            </For>
          </div>
          <button type="button" data-slot="krnl-btn-ghost" onClick={() => setUi("quickOpen", true)} title="Quick open (Ctrl+P)">
            Open file <kbd>Ctrl P</kbd>
          </button>
        </header>

        <div data-slot="krnl-editor-body">
          <Show when={ui.tree}>
            <FileTree api={api} directory={directory} active={project().active} onOpen={(path) => open(path)} />
          </Show>
          <main data-slot="krnl-editor-main">
            <Show when={ui.confirmClose}>
              {(path) => (
                <div data-slot="krnl-editor-banner" role="alertdialog" aria-label="Unsaved changes">
                  <span>
                    <strong>{fileName(path())}</strong> has unsaved changes.
                  </span>
                  <button
                    type="button"
                    data-slot="krnl-btn"
                    onClick={async () => {
                      const result = await saveTab(api, directory, path())
                      reportSave(path(), result)

                      if (result === "saved" || result === "unchanged") closeTab(directory, path())
                      setUi("confirmClose", undefined)
                    }}
                  >
                    Save and close
                  </button>
                  <button
                    type="button"
                    data-slot="krnl-btn-ghost"
                    onClick={() => {
                      closeTab(directory, path())
                      setUi("confirmClose", undefined)
                    }}
                  >
                    Discard
                  </button>
                  <button type="button" data-slot="krnl-btn-ghost" onClick={() => setUi("confirmClose", undefined)}>
                    Cancel
                  </button>
                </div>
              )}
            </Show>
            <Switch fallback={<EmptyEditor onQuickOpen={() => setUi("quickOpen", true)} />}>
              <Match when={active()}>
                {(tab) => (
                  <>
                    <nav data-slot="krnl-editor-crumbs" aria-label="File path">
                      <For each={crumbs(tab().path)}>{(part) => <span>{part}</span>}</For>
                      <Show when={tab().readOnly}>
                        <em data-slot="krnl-editor-readonly">{tab().readOnly}</em>
                      </Show>
                    </nav>
                    <Show when={tab().conflict !== undefined && !ui.merging}>
                      <div data-slot="krnl-editor-banner" data-tone="warn" role="alert">
                        <span>The file changed on disk (likely the agent) while you had unsaved edits.</span>
                        <button type="button" data-slot="krnl-btn" onClick={() => setUi("merging", true)}>
                          Review diff
                        </button>
                        <button
                          type="button"
                          data-slot="krnl-btn-ghost"
                          onClick={() => {
                            resolveConflict(directory, tab().path, "theirs")
                            handle?.replace(tab().path, tab().text)
                          }}
                        >
                          Take theirs
                        </button>
                        <button type="button" data-slot="krnl-btn-ghost" onClick={() => resolveConflict(directory, tab().path, "mine")}>
                          Keep mine
                        </button>
                      </div>
                    </Show>
                    <Switch>
                      <Match when={tab().loading}>
                        <div data-slot="krnl-editor-empty" aria-busy="true">
                          Opening {fileName(tab().path)}…
                        </div>
                      </Match>
                      <Match when={tab().error}>
                        <div data-slot="krnl-editor-empty" role="alert">
                          <span>Couldn't open {tab().path}: {tab().error}</span>
                          <button
                            type="button"
                            data-slot="krnl-btn-ghost"
                            onClick={() => {
                              closeTab(directory, tab().path)
                              open(tab().path)
                            }}
                          >
                            Try again
                          </button>
                        </div>
                      </Match>
                      <Match when={ui.merging && tab().conflict !== undefined}>
                        <MergePanel
                          tab={tab()}
                          onDone={(merged) => {
                            resolveConflict(directory, tab().path, merged === undefined ? "mine" : { merged })
                            setUi("merging", false)
                            handle?.replace(tab().path, tab().text)
                          }}
                          onCancel={() => setUi("merging", false)}
                        />
                      </Match>
                      <Match when={tab().readOnly?.startsWith("Binary")}>
                        <div data-slot="krnl-editor-empty">{tab().readOnly}</div>
                      </Match>
                      <Match when={true}>
                        <CodeView
                          tab={tab()}
                          vim={editor.vim}
                          lsp={{ api: api.lsp, directory }}
                          reveal={project().reveal}
                          onChange={(path, text) => setText(directory, path, text)}
                          onCursor={(line, column, selections) => setUi({ line, column, selections })}
                          onDefinition={(target) => open(target.path, target)}
                          ref={(value) => (handle = value)}
                        />
                      </Match>
                    </Switch>
                    <Show when={ui.references}>
                      {(found) => (
                        <ReferencesPanel
                          references={found()}
                          onOpen={(reference) => open(reference.path, reference)}
                          onClose={() => setUi("references", undefined)}
                        />
                      )}
                    </Show>
                  </>
                )}
              </Match>
            </Switch>
          </main>
        </div>

        <footer data-slot="krnl-editor-status">
          <Show when={active()}>
            {(tab) => (
              <>
                <span>
                  Ln {ui.line}, Col {ui.column}
                  <Show when={ui.selections > 1}> · {ui.selections} cursors</Show>
                </span>
                <span>{LANGUAGE_NAMES[languageFor(tab().path)]}</span>
                <span>{tab().lineBreak === "\r\n" ? "CRLF" : "LF"}</span>
                <LspBadge server={server()} />
              </>
            )}
          </Show>
          <span data-slot="krnl-spacer" />
          <button
            type="button"
            data-slot="krnl-editor-toggle"
            aria-pressed={editor.vim}
            onClick={() => setVim(!editor.vim)}
            title="Vim keys (Alt+V)"
          >
            vim {editor.vim ? "on" : "off"}
          </button>
          <span data-slot="krnl-hint">
            Ctrl+S save · Ctrl+Shift+S all · F12 definition · Shift+F12 references · Ctrl+B tree · Ctrl+E close
          </span>
        </footer>

        <Show when={ui.quickOpen}>
          <QuickOpen
            api={api}
            directory={directory}
            recent={tabs().map((tab) => tab.path)}
            onPick={(path) => {
              setUi("quickOpen", false)
              open(path)
            }}
            onClose={() => {
              setUi("quickOpen", false)
              handle?.focus()
            }}
          />
        </Show>
      </div>
    </Dialog>
  )
}

function EmptyEditor(props: { onQuickOpen: () => void }) {
  return (
    <div data-slot="krnl-editor-empty">
      <span>No file open.</span>
      <span data-slot="krnl-muted">Pick one in the tree, or press Ctrl+P to find a file by name.</span>
      <button type="button" data-slot="krnl-btn" onClick={() => props.onQuickOpen()}>
        Find a file
      </button>
    </div>
  )
}

function LspBadge(props: { server?: LspStatus }) {
  return (
    <Show when={props.server} fallback={<span data-slot="krnl-lsp" data-state="none">no language server</span>}>
      {(server) => (
        <span data-slot="krnl-lsp" data-state={server().state} title={server().reason ?? server().command}>
          {server().name} · {server().state}
        </span>
      )}
    </Show>
  )
}

type Entry = { path: string; type: "file" | "directory" }

/** Lazy file tree: folders load their children when first opened. */
function FileTree(props: { api: Api; directory: string; active?: string; onOpen: (path: string) => void }) {
  const [children, setChildren] = createStore<{ [folder: string]: Entry[] | "loading" | { error: string } }>({})
  const [expanded, setExpanded] = createStore<{ [folder: string]: boolean }>({ "": true })

  const load = async (folder: string) => {
    setChildren(folder, "loading")

    try {
      const result = await props.api.file.list({ location: { directory: props.directory }, path: folder || undefined })
      setChildren(folder, result.data.map((entry) => ({ path: relativePath(props.directory, entry.path), type: entry.type })))
    } catch (error) {
      setChildren(folder, { error: error instanceof Error ? error.message : "Could not list this folder." })
    }
  }

  const toggle = (folder: string) => {
    const open = !expanded[folder]
    setExpanded(folder, open)

    if (open && children[folder] === undefined) void load(folder)
  }

  onMount(() => void load(""))

  const Level = (levelProps: { folder: string; depth: number }) => {
    const state = () => children[levelProps.folder]

    const entries = () => {
      const value = state()

      return Array.isArray(value) ? value : []
    }

    return (
      <Switch>
        <Match when={state() === "loading" || state() === undefined}>
          <div data-slot="krnl-tree-note" style={{ "padding-left": `${levelProps.depth * 12 + 8}px` }}>
            Loading…
          </div>
        </Match>
        <Match when={!Array.isArray(state()) && state() !== "loading"}>
          <div data-slot="krnl-tree-note" data-tone="error" style={{ "padding-left": `${levelProps.depth * 12 + 8}px` }}>
            Couldn't list this folder.
          </div>
        </Match>
        <Match when={Array.isArray(state())}>
          <For each={entries()}>
            {(entry) => (
              <>
                <button
                  type="button"
                  data-slot="krnl-tree-row"
                  data-kind={entry.type}
                  data-active={entry.path === props.active ? "" : undefined}
                  aria-expanded={entry.type === "directory" ? expanded[entry.path] === true : undefined}
                  style={{ "padding-left": `${levelProps.depth * 12 + 8}px` }}
                  onClick={() => (entry.type === "directory" ? toggle(entry.path) : props.onOpen(entry.path))}
                  title={entry.path}
                >
                  <span data-slot="krnl-tree-caret" aria-hidden="true">
                    {entry.type === "directory" ? (expanded[entry.path] ? "▾" : "▸") : ""}
                  </span>
                  {fileName(entry.path)}
                </button>
                <Show when={entry.type === "directory" && expanded[entry.path]}>
                  <Level folder={entry.path} depth={levelProps.depth + 1} />
                </Show>
              </>
            )}
          </For>
        </Match>
      </Switch>
    )
  }

  return (
    <nav data-slot="krnl-editor-tree" aria-label="Project files">
      <Level folder="" depth={0} />
    </nav>
  )
}

/** Ctrl+P: open tabs first, then the server's file finder, ranked by a fuzzy match on the path. */
function QuickOpen(props: { api: Api; directory: string; recent: readonly string[]; onPick: (path: string) => void; onClose: () => void }) {
  const [query, setQuery] = createSignal("")
  const [index, setIndex] = createSignal(0)

  const [found] = createResource(query, async (value) => {
    // The server finder matches one term; send the longest word and let the fuzzy ranking use the rest.
    const term = value.split(/\s+/).reduce((longest, word) => (word.length > longest.length ? word : longest), "")

    if (!term) return []
    const result = await props.api.file.find({ location: { directory: props.directory }, query: term, type: "file", limit: 80 })

    return result.data.map((entry) => relativePath(props.directory, entry.path))
  })

  const results = createMemo(() => {
    const value = query().trim()
    const pool = [...new Set([...props.recent, ...(found() ?? [])])]

    if (!value) return props.recent.slice(0, 30)

    const ranked = pool
      .flatMap((path) => {
        const score = fuzzyScore(value, path)

        return score >= 0 ? [{ path, score }] : []
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map((item) => item.path)

    // A typed path opens as-is, even a file the finder has not indexed yet (just created by the agent).
    const typed = value.replaceAll("\\", "/")
    const looksLikePath = /[./]/.test(typed) && !/\s/.test(typed)

    return looksLikePath && !ranked.includes(typed) ? [...ranked, typed] : ranked
  })

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setIndex((value) => Math.min(results().length - 1, value + 1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setIndex((value) => Math.max(0, value - 1))
    } else if (event.key === "Enter") {
      event.preventDefault()
      const path = results()[index()]

      if (path) props.onPick(path)
    } else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      props.onClose()
    }
  }

  return (
    <div data-slot="krnl-quickopen" role="dialog" aria-label="Open file" data-owns-escape>
      <input
        data-slot="krnl-input"
        autofocus
        ref={(element) => queueMicrotask(() => element.focus())}
        placeholder="Type a file name…"
        value={query()}
        onInput={(event) => {
          setQuery(event.currentTarget.value)
          setIndex(0)
        }}
        onKeyDown={onKey}
        aria-controls="krnl-quickopen-list"
      />
      <ul id="krnl-quickopen-list" role="listbox">
        <For each={results()}>
          {(path, position) => (
            <li role="option" aria-selected={position() === index()}>
              <button type="button" onClick={() => props.onPick(path)} onMouseEnter={() => setIndex(position())}>
                <span>{fileName(path)}</span>
                <span data-slot="krnl-muted">{path}</span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={results().length === 0}>
        <div data-slot="krnl-tree-note">
          {found.loading ? "Searching…" : query().trim() ? "No files match." : "Start typing to search the project."}
        </div>
      </Show>
    </div>
  )
}

function ReferencesPanel(props: { references: readonly Reference[]; onOpen: (reference: Reference) => void; onClose: () => void }) {
  return (
    <section data-slot="krnl-editor-refs" aria-label="References">
      <header>
        <span>
          {props.references.length} reference{props.references.length === 1 ? "" : "s"}
        </span>
        <button type="button" data-slot="krnl-btn-ghost" onClick={() => props.onClose()}>
          Close
        </button>
      </header>
      <Show when={props.references.length > 0} fallback={<div data-slot="krnl-tree-note">No references found (or no language server is running).</div>}>
        <ul>
          <For each={props.references}>
            {(reference) => (
              <li>
                <button type="button" onClick={() => props.onOpen(reference)}>
                  {reference.path}:{reference.line + 1}:{reference.character + 1}
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

/** Side-by-side diff: your buffer (left, editable) against the disk version (right); arrows pull hunks left. */
function MergePanel(props: { tab: Tab; onDone: (merged: string | undefined) => void; onCancel: () => void }) {
  let host: HTMLDivElement | undefined
  let merge: MergeView | undefined
  const language = languageExtension(languageFor(props.tab.path))

  onMount(() => {
    if (!host) return
    const base = [kernelTheme, kernelHighlight, language, EditorView.lineWrapping, EditorState.lineSeparator.of(props.tab.lineBreak)]
    merge = new MergeView({
      parent: host,
      a: { doc: props.tab.text, extensions: base },
      b: { doc: props.tab.conflict ?? "", extensions: [...base, EditorState.readOnly.of(true)] },
      revertControls: "b-to-a",
      highlightChanges: true,
      gutter: true,
    })
  })

  onCleanup(() => merge?.destroy())

  return (
    <div
      data-slot="krnl-editor-merge"
      data-owns-escape
      onKeyDown={(event) => {
        if (event.key === "Escape") event.preventDefault()
      }}
    >
      <div data-slot="krnl-editor-merge-head">
        <span>Yours (editable)</span>
        <span>On disk now</span>
      </div>
      <div ref={host} data-slot="krnl-editor-merge-view" />
      <div data-slot="krnl-editor-banner">
        <span>Use the arrows to pull changes from disk into yours, then keep the result.</span>
        <button type="button" data-slot="krnl-btn" onClick={() => props.onDone(merge?.a.state.doc.toString())}>
          Use merged result
        </button>
        <button type="button" data-slot="krnl-btn-ghost" onClick={() => props.onCancel()}>
          Back
        </button>
      </div>
    </div>
  )
}

/** Opens the editor, optionally at a file and line (0-based line). */
export function useCodeEditor() {
  const dialog = useDialog()
  const sdk = useServerSDK()
  const workspace = useWorkspaceLocation()

  return (path?: string, at?: { line: number; character?: number }) => {
    if (path) void openFile(sdk.api, workspace().directory, path, at)
    dialog.show(() => <DialogCodeEditor />)
  }
}
