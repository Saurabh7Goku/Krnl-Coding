import { Dialog, DialogTitle } from "@krnl/ui/dialog"
import { useDialog } from "@krnl/ui/context/dialog"
import {
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  type Accessor,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import { useServerSDK } from "@/runtime/server/client"
import { useWorkspaceLocation } from "@/workspaces/location"
import { useCodeEditor } from "@/editor/dialog"
import { GraphCanvas, type CanvasHandle } from "./canvas"
import {
  ago,
  allFilters,
  buildFocusGraph,
  buildFolderGraph,
  compact,
  kindCounts,
  labelOf,
  LINK_KINDS,
  LINK_LABELS,
  NODE_COLORS,
  NODE_KINDS,
  NODE_LABELS,
  viewKind,
  type GraphSymbol,
  type LinkKind,
  type NodeKind,
} from "./model"
import "./graph.css"

type Api = ReturnType<typeof useServerSDK>["api"]["graph"]

type Tab = "graph" | "notes" | "architecture" | "health"

const TABS = [
  { id: "graph", label: "Graph" },
  { id: "notes", label: "Notes" },
  { id: "architecture", label: "Architecture" },
  { id: "health", label: "Index health" },
] as const satisfies readonly { id: Tab; label: string }[]

const errorText = (error: Error) => error.message

/** The status poll: quick while indexing, slow when idle. */
function createStatus(api: Api, location: { directory: string }) {
  const [status, { refetch }] = createResource(() => api.status({ location }))
  let timer: ReturnType<typeof setTimeout> | undefined

  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        void refetch()
        schedule()
      },
      status.latest?.status === "indexing" ? 1200 : 8000,
    )
  }

  schedule()
  onCleanup(() => clearTimeout(timer))

  return { status, refetch }
}

/**
 * Krnl's Memory Graph: the current project's code graph and notes, explorable as a graph, a notes list, the ranked
 * architecture overview the agent starts with, and the index's health. Opened with Ctrl+G.
 */
export function DialogMemoryGraph() {
  const sdk = useServerSDK()
  const workspace = useWorkspaceLocation()
  const api = sdk.api.graph
  const location = { directory: workspace().directory }
  const { status, refetch } = createStatus(api, location)
  const [tab, setTab] = createSignal<Tab>("graph")
  const project = () => location.directory.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? location.directory

  const onKey = (event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey) return
    const index = Number(event.key) - 1

    if (TABS[index]) {
      event.preventDefault()
      setTab(TABS[index].id)
    }
  }

  onMount(() => document.addEventListener("keydown", onKey))
  onCleanup(() => document.removeEventListener("keydown", onKey))

  return (
    <Dialog size="x-large" class="krnl-graph-dialog" containerClass="krnl-graph-container">
      <div data-component="krnl-graph">
        <header data-slot="krnl-graph-bar">
          <DialogTitle>
            <span data-slot="krnl-mark">memory graph</span>
          </DialogTitle>
          <span data-slot="krnl-pill" title={location.directory}>
            {project()}
          </span>
          <nav data-slot="krnl-tabs" role="tablist">
            <For each={TABS}>
              {(item, index) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab() === item.id}
                  title={`Alt+${index() + 1}`}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              )}
            </For>
          </nav>
          <div data-slot="krnl-graph-stats">
            <Show when={status.latest} fallback={<span data-slot="krnl-muted">loading…</span>}>
              {(value) => (
                <>
                  <span>
                    <b>{compact(value().symbols)}</b> symbols
                  </span>
                  <span>
                    <b>{compact(value().links)}</b> links
                  </span>
                  <span>
                    <b>{value().notes}</b> notes
                  </span>
                  <StatusPill status={value()} />
                </>
              )}
            </Show>
          </div>
        </header>
        <Switch>
          <Match when={tab() === "graph"}>
            <GraphTab api={api} location={location} status={status.latest} />
          </Match>
          <Match when={tab() === "notes"}>
            <NotesTab api={api} location={location} onChange={() => void refetch()} />
          </Match>
          <Match when={tab() === "architecture"}>
            <ArchitectureTab api={api} location={location} />
          </Match>
          <Match when={tab() === "health"}>
            <HealthTab api={api} location={location} status={status.latest} onReindex={() => void refetch()} />
          </Match>
        </Switch>
        <footer data-slot="krnl-graph-foot">
          <Show when={status.latest}>
            {(value) => (
              <>
                <span>
                  agent graph queries this run: <b>{value().queries}</b>
                </span>
                <span title="Each graph query stands in for about one grep plus the reads after it (~1,500 tokens), less what the query returned.">
                  ≈ <b data-slot="krnl-accent">{compact(value().tokensSaved)}</b> tokens saved vs grep (estimate)
                </span>
                <span data-slot="krnl-spacer" />
                <span>indexed {ago(value().indexedAt)}</span>
                <span data-slot="krnl-muted">Alt+1–4 tabs · / search · Esc close</span>
              </>
            )}
          </Show>
        </footer>
      </div>
    </Dialog>
  )
}

type Status = NonNullable<Awaited<ReturnType<Api["status"]>>>

function StatusPill(props: { status: Status }) {
  const text = () => {
    if (props.status.status === "indexing")
      return props.status.total > 0 ? `indexing ${Math.floor((props.status.done / props.status.total) * 100)}%` : "indexing…"

    if (props.status.status === "error") return "index error"

    return props.status.status === "ready" ? "fresh" : "idle"
  }

  return (
    <span data-slot="krnl-pill" data-tone={props.status.status} title={props.status.message}>
      {text()}
    </span>
  )
}

/** An error block with the reason and a retry, never a blank panel. */
function Failed(props: { error: Error; retry: () => void }) {
  return (
    <div data-slot="krnl-graph-empty" role="alert">
      <span>Couldn't load this view: {errorText(props.error)}</span>
      <button type="button" data-slot="krnl-btn-ghost" onClick={() => props.retry()}>
        Try again
      </button>
    </div>
  )
}

function Empty(props: { children: JSX.Element }) {
  return <div data-slot="krnl-graph-empty">{props.children}</div>
}

type GraphState = {
  focus?: string
  depth: number
  selected?: number
  search: string
  trail: { focus: string; label: string }[]
}

// Graph tab -------------------------------------------------------------------------------------------------------

function GraphTab(props: { api: Api; location: { directory: string }; status?: Status }) {
  const [state, setState] = createStore<GraphState>({ depth: 1, search: "", trail: [] })

  const [kinds, setKinds] = createSignal<ReadonlySet<NodeKind>>(allFilters().kinds)
  const [links, setLinks] = createSignal<ReadonlySet<LinkKind>>(allFilters().links)
  let canvas: CanvasHandle | undefined
  let searchInput: HTMLInputElement | undefined

  const [view, { refetch: reload }] = createResource(
    () => ({ focus: state.focus, depth: state.depth, ready: (props.status?.files ?? 0) > 0 }),
    (input) => props.api.view({ location: props.location, focus: input.focus, depth: input.depth, limit: 400 }),
  )

  const [results] = createResource(
    () => state.search.trim(),
    (query) => (query ? props.api.search({ location: props.location, q: query, limit: 40 }) : Promise.resolve([])),
  )

  const [detail, { refetch: reloadDetail }] = createResource(
    () => state.selected,
    (id) => props.api.node({ location: props.location, id }),
  )

  const drawn = createMemo(() => {
    const value = view.latest

    if (!value) return { nodes: [], edges: [] }

    return state.focus
      ? buildFocusGraph(value, { kinds: kinds(), links: links() })
      : buildFolderGraph(value, value.folders.length > 60 ? 3 : 1)
  })

  const counts = createMemo(() => kindCounts(view.latest?.nodes ?? []))

  const focusOn = (focus: string, label: string) => {
    setState("trail", (trail) => [...trail.filter((entry) => entry.focus !== focus), { focus, label }].slice(-6))
    setState({ focus, selected: Number(focus) || undefined })
  }

  const open = (key: string) => {
    if (key.startsWith("folder:")) {
      setState("search", key.slice("folder:".length) + "/")
      searchInput?.focus()

      return
    }

    const node = view.latest?.nodes.find((entry) => String(entry.id) === key)
    focusOn(key, node ? labelOf(node) : key)
  }

  const select = (key: string | undefined) => {
    if (!key) return setState("selected", undefined)

    if (key.startsWith("folder:")) return open(key)
    setState("selected", Number(key))
  }

  const toggle = <T,>(set: ReadonlySet<T>, value: T) => {
    const next = new Set(set)

    if (next.has(value)) next.delete(value)
    else next.add(value)

    return next
  }

  const onKey = (event: KeyboardEvent) => {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement

    if (event.key === "/" && !typing) {
      event.preventDefault()
      searchInput?.focus()

      return
    }

    if (typing || event.ctrlKey || event.metaKey || event.altKey) return

    if (event.key === "+" || event.key === "=") canvas?.zoomIn()

    if (event.key === "-") canvas?.zoomOut()

    if (event.key === "0") canvas?.fit()

    if (event.key === "Backspace" && state.trail.length > 0) back()
  }

  const back = () => {
    const trail = state.trail.slice(0, -1)
    const previous = trail.at(-1)
    setState({ trail, focus: previous?.focus, selected: previous ? Number(previous.focus) || undefined : undefined })
  }

  onMount(() => document.addEventListener("keydown", onKey))
  onCleanup(() => document.removeEventListener("keydown", onKey))

  return (
    <div data-slot="krnl-graph-body">
      <aside data-slot="krnl-graph-left">
        <input
          ref={searchInput}
          data-slot="krnl-input"
          placeholder="Search symbols, files…  /"
          value={state.search}
          onInput={(event) => setState("search", event.currentTarget.value)}
          onKeyDown={(event) => {
            const first = results.latest?.[0]

            if (event.key === "Enter" && first) {
              focusOn(String(first.id), labelOf(first))
              setState("search", "")
            }

            if (event.key === "Escape" && state.search) {
              event.stopPropagation()
              setState("search", "")
            }
          }}
        />
        <Show when={state.search.trim()}>
          <div data-slot="krnl-results">
            <Show when={(results.latest?.length ?? 0) > 0} fallback={<span data-slot="krnl-muted">{results.loading ? "Searching…" : "No matches"}</span>}>
              <For each={results.latest}>
                {(item) => (
                  <button
                    type="button"
                    data-slot="krnl-result"
                    title={`${item.path}:${item.start_line}`}
                    onClick={() => {
                      focusOn(String(item.id), labelOf(item))
                      setState("search", "")
                    }}
                  >
                    <i style={{ background: NODE_COLORS[viewKind(item)] }} />
                    <span>{labelOf(item)}</span>
                    <small>{item.kind === "file" ? item.path.slice(0, item.path.lastIndexOf("/")) : item.path}</small>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </Show>
        <div data-slot="krnl-label">Nodes</div>
        <For each={NODE_KINDS}>
          {(kind) => (
            <button
              type="button"
              data-slot="krnl-check"
              aria-pressed={kinds().has(kind)}
              onClick={() => setKinds((set) => toggle(set, kind))}
            >
              <i />
              <b style={{ background: NODE_COLORS[kind] }} />
              {NODE_LABELS[kind]}
              <small>{state.focus ? counts()[kind] : ""}</small>
            </button>
          )}
        </For>
        <div data-slot="krnl-label">Links</div>
        <For each={LINK_KINDS}>
          {(kind) => (
            <button
              type="button"
              data-slot="krnl-check"
              aria-pressed={links().has(kind)}
              onClick={() => setLinks((set) => toggle(set, kind))}
            >
              <i />
              {LINK_LABELS[kind]}
            </button>
          )}
        </For>
        <div data-slot="krnl-label">Depth</div>
        <div data-slot="krnl-segment">
          <For each={[1, 2, 3]}>
            {(depth) => (
              <button type="button" aria-pressed={state.depth === depth} onClick={() => setState("depth", depth)}>
                {depth}
              </button>
            )}
          </For>
        </div>
      </aside>

      <section data-slot="krnl-graph-center">
        <div data-slot="krnl-crumbs">
          <button type="button" data-slot="krnl-crumb" onClick={() => setState({ focus: undefined, selected: undefined, trail: [] })}>
            project
          </button>
          <For each={state.trail}>
            {(entry) => (
              <>
                <span data-slot="krnl-muted">›</span>
                <button type="button" data-slot="krnl-crumb" onClick={() => focusOn(entry.focus, entry.label)}>
                  {entry.label}
                </button>
              </>
            )}
          </For>
        </div>
        <div data-slot="krnl-zoom">
          <button type="button" title="Zoom in (+)" onClick={() => canvas?.zoomIn()}>
            +
          </button>
          <button type="button" title="Zoom out (−)" onClick={() => canvas?.zoomOut()}>
            −
          </button>
          <button type="button" title="Fit (0)" onClick={() => canvas?.fit()}>
            ⤢
          </button>
        </div>
        <Switch>
          <Match when={(props.status?.files ?? 0) === 0}>
            <Empty>
              <Show
                when={props.status?.status === "indexing"}
                fallback={
                  <span>
                    {props.status?.status === "error"
                      ? props.status.message
                      : "No TypeScript, JavaScript, Python, Go, Rust, Java or C# files found in this project."}
                  </span>
                }
              >
                <span>
                  Indexing {props.status?.done ?? 0} of {props.status?.total || "…"} files. The graph appears as soon as the
                  first pass finishes.
                </span>
                <div data-slot="krnl-progress">
                  <div style={{ width: `${props.status?.total ? (props.status.done / props.status.total) * 100 : 5}%` }} />
                </div>
              </Show>
            </Empty>
          </Match>
          <Match when={view.error}>
            <Failed error={view.error} retry={() => void reload()} />
          </Match>
          <Match when={true}>
            <GraphCanvas
              nodes={drawn().nodes}
              edges={drawn().edges}
              selected={state.selected === undefined ? undefined : String(state.selected)}
              onSelect={select}
              onOpen={open}
              ref={(handle) => (canvas = handle)}
            />
            <Show when={view.loading}>
              <div data-slot="krnl-loading">Loading…</div>
            </Show>
          </Match>
        </Switch>
        <div data-slot="krnl-legend">
          <Show
            when={state.focus}
            fallback={<span>Folders, sized by symbols. Click one to list its files; search to focus a symbol.</span>}
          >
            <span>
              <b data-slot="krnl-line" /> links (name-based)
            </span>
            <span>
              <b data-slot="krnl-dot" /> focused
            </span>
            <span>double-click a node to focus · Backspace back</span>
          </Show>
        </div>
      </section>

      <aside data-slot="krnl-graph-right">
        <Show
          when={state.selected !== undefined}
          fallback={
            <Empty>
              <span>Select a node to see its callers, callees, impact, tests and notes.</span>
            </Empty>
          }
        >
          <Show when={!detail.error} fallback={<Failed error={detail.error} retry={() => void reloadDetail()} />}>
            <Show when={detail.latest} fallback={<span data-slot="krnl-muted">Loading…</span>}>
              {(value) => (
                <Inspector
                  api={props.api}
                  location={props.location}
                  detail={value}
                  onFocus={(symbol) => focusOn(String(symbol.id), labelOf(symbol))}
                  onImpact={() => {
                    setState("depth", 2)
                    focusOn(String(value().symbol.id), labelOf(value().symbol))
                  }}
                  onNoted={() => void reloadDetail()}
                />
              )}
            </Show>
          </Show>
        </Show>
      </aside>
    </div>
  )
}

type Detail = NonNullable<Awaited<ReturnType<Api["node"]>>>

function Inspector(props: {
  api: Api
  location: { directory: string }
  detail: Accessor<Detail>
  onFocus: (symbol: GraphSymbol) => void
  onImpact: () => void
  onNoted: () => void
}) {
  const [adding, setAdding] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [copied, setCopied] = createSignal(false)
  const symbol = () => props.detail().symbol
  const openInEditor = useCodeEditor()
  const reference = () => `${symbol().path}:${symbol().start_line}`
  const target = () => (symbol().kind === "file" ? symbol().path : `${symbol().path}#${symbol().qualified}`)

  const save = async () => {
    const text = draft().trim()

    if (!text) return
    await props.api.note.add({ location: props.location, target: target(), text })
    setDraft("")
    setAdding(false)
    props.onNoted()
  }

  const List = (list: { title: string; items: readonly GraphSymbol[] }) => (
    <Show when={list.items.length > 0}>
      <div data-slot="krnl-label">
        {list.title} <small>{list.items.length}</small>
      </div>
      <div data-slot="krnl-links">
        <For each={list.items.slice(0, 12)}>
          {(item) => (
            <button type="button" data-slot="krnl-result" title={`${item.path}:${item.start_line}`} onClick={() => props.onFocus(item)}>
              <i style={{ background: NODE_COLORS[viewKind(item)] }} />
              <span>{labelOf(item)}</span>
            </button>
          )}
        </For>
        <Show when={list.items.length > 12}>
          <span data-slot="krnl-muted">+{list.items.length - 12} more</span>
        </Show>
      </div>
    </Show>
  )

  return (
    <div data-slot="krnl-inspector">
      <div data-slot="krnl-muted">{viewKind(symbol())}</div>
      <h4>{labelOf(symbol())}</h4>
      <div data-slot="krnl-kv">
        <span>at</span>
        <span>
          {symbol().path}:{symbol().start_line}–{symbol().end_line}
        </span>
        <span>impact</span>
        <span>
          {props.detail().impactFiles.length} files · {props.detail().tests.length} tests
        </span>
      </div>
      <Show when={symbol().signature}>
        <code data-slot="krnl-signature">{symbol().signature}</code>
      </Show>
      <List title="Callers" items={props.detail().callers} />
      <List title="Callees" items={props.detail().callees} />
      <Show when={props.detail().tests.length > 0}>
        <div data-slot="krnl-label">Tests</div>
        <For each={props.detail().tests.slice(0, 8)}>{(path) => <div data-slot="krnl-path">{path}</div>}</For>
      </Show>
      <div data-slot="krnl-label">
        Notes <small>{props.detail().notes.length}</small>
      </div>
      <For each={props.detail().notes}>
        {(note) => (
          <div data-slot="krnl-note" data-stale={note.stale ? "" : undefined}>
            {note.text}
            <small>
              {note.author} · {ago(note.updated)}
              {note.stale ? " · possibly stale" : ""}
            </small>
          </div>
        )}
      </For>
      <Show when={adding()}>
        <textarea
          data-slot="krnl-input"
          rows={3}
          placeholder="What should the agent remember about this?"
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void save()

            if (event.key === "Escape") {
              event.stopPropagation()
              setAdding(false)
            }
          }}
          ref={(element) => queueMicrotask(() => element.focus())}
        />
      </Show>
      <div data-slot="krnl-actions">
        <button
          type="button"
          data-slot="krnl-btn-ghost"
          title="Open this symbol in Krnl's editor (Ctrl+E)"
          onClick={() => openInEditor(symbol().path, { line: Math.max(0, symbol().start_line - 1) })}
        >
          Open in editor
        </button>
        <button
          type="button"
          data-slot="krnl-btn-ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(reference())
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          }}
        >
          {copied() ? "Copied" : "Copy path:line"}
        </button>
        <button type="button" data-slot="krnl-btn-ghost" onClick={() => props.onImpact()}>
          Show impact
        </button>
        <button type="button" data-slot="krnl-btn" onClick={() => (adding() ? void save() : setAdding(true))}>
          {adding() ? "Save note" : "+ Note"}
        </button>
      </div>
    </div>
  )
}

// Notes tab -------------------------------------------------------------------------------------------------------

function NotesTab(props: { api: Api; location: { directory: string }; onChange: () => void }) {
  const [filter, setFilter] = createStore({ q: "", stale: false })
  const [editing, setEditing] = createStore({ id: 0, text: "" })
  const [draft, setDraft] = createStore({ target: "", text: "", error: "" })

  const [notes, { refetch }] = createResource(
    () => ({ q: filter.q.trim(), stale: filter.stale }),
    (input) =>
      props.api.notes({ location: props.location, q: input.q || undefined, stale: input.stale ? "true" : undefined }),
  )

  const changed = () => {
    void refetch()
    props.onChange()
  }

  const add = async () => {
    if (!draft.text.trim()) return setDraft("error", "Write the note first.")

    try {
      await props.api.note.add({ location: props.location, target: draft.target.trim(), text: draft.text })
      setDraft({ target: "", text: "", error: "" })
      changed()
    } catch (error) {
      setDraft("error", error instanceof Error ? error.message : "Couldn't save the note.")
    }
  }

  return (
    <div data-slot="krnl-graph-page">
      <div data-slot="krnl-toolbar">
        <input
          data-slot="krnl-input"
          placeholder="Search notes…"
          value={filter.q}
          onInput={(event) => setFilter("q", event.currentTarget.value)}
        />
        <button type="button" data-slot="krnl-chip" aria-pressed={filter.stale} onClick={() => setFilter("stale", (value) => !value)}>
          Possibly stale only
        </button>
      </div>
      <div data-slot="krnl-note-form">
        <input
          data-slot="krnl-input"
          placeholder="path#Symbol, file, or blank" title="Attach to a symbol (path#Symbol), a file, or leave blank for the whole project"
          value={draft.target}
          onInput={(event) => setDraft("target", event.currentTarget.value)}
        />
        <input
          data-slot="krnl-input"
          placeholder="A decision, gotcha or preference the agent should remember"
          value={draft.text}
          onInput={(event) => setDraft("text", event.currentTarget.value)}
          onKeyDown={(event) => event.key === "Enter" && void add()}
        />
        <button type="button" data-slot="krnl-btn" onClick={() => void add()}>
          Add note
        </button>
      </div>
      <Show when={draft.error}>
        <div data-slot="krnl-error">{draft.error}</div>
      </Show>
      <Switch>
        <Match when={notes.error}>
          <Failed error={notes.error} retry={() => void refetch()} />
        </Match>
        <Match when={notes.latest && notes.latest.length === 0}>
          <Empty>
            <span>
              {filter.q || filter.stale
                ? "No notes match."
                : "No notes yet. The agent adds them as it learns decisions, gotchas and your preferences; you can add your own above."}
            </span>
          </Empty>
        </Match>
        <Match when={notes.latest}>
          <div data-slot="krnl-note-list">
            <For each={notes.latest}>
              {(note) => (
                <div data-slot="krnl-note" data-stale={note.stale ? "" : undefined}>
                  <div data-slot="krnl-note-head">
                    <span data-slot="krnl-path">{note.target || "project"}</span>
                    <small>
                      {note.author} · {ago(note.updated)}
                      {note.stale ? " · possibly stale: the code changed since" : ""}
                    </small>
                    <span data-slot="krnl-spacer" />
                    <button type="button" data-slot="krnl-link" onClick={() => setEditing({ id: note.id, text: note.text })}>
                      Edit
                    </button>
                    <button
                      type="button"
                      data-slot="krnl-link"
                      onClick={async () => {
                        await props.api.note.delete({ location: props.location, noteID: String(note.id) })
                        changed()
                      }}
                    >
                      Delete
                    </button>
                  </div>
                  <Show when={editing.id === note.id} fallback={<div>{note.text}</div>}>
                    <textarea
                      data-slot="krnl-input"
                      rows={3}
                      value={editing.text}
                      onInput={(event) => setEditing("text", event.currentTarget.value)}
                      onKeyDown={async (event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation()
                          setEditing({ id: 0, text: "" })
                        }

                        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                          await props.api.note.update({ location: props.location, noteID: String(note.id), text: editing.text })
                          setEditing({ id: 0, text: "" })
                          changed()
                        }
                      }}
                    />
                    <small data-slot="krnl-muted">Ctrl+Enter to save · Esc to cancel</small>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

// Architecture tab ------------------------------------------------------------------------------------------------

function ArchitectureTab(props: { api: Api; location: { directory: string } }) {
  const [map, { refetch }] = createResource(() => props.api.map({ location: props.location, budget: 2500 }))
  const top = () => map.latest?.files[0]?.rank ?? 1

  return (
    <div data-slot="krnl-graph-page" data-layout="split">
      <Switch>
        <Match when={map.error}>
          <Failed error={map.error} retry={() => void refetch()} />
        </Match>
        <Match when={map.latest}>
          {(value) => (
            <>
              <section>
                <div data-slot="krnl-label">What the agent sees at session start</div>
                <pre data-slot="krnl-map">{value().text || "Nothing indexed yet."}</pre>
              </section>
              <section>
                <div data-slot="krnl-label">Most depended-on files</div>
                <For each={value().files.slice(0, 60)}>
                  {(file) => (
                    <div data-slot="krnl-rank" title={file.path}>
                      <span>{file.path}</span>
                      <div>
                        <div style={{ width: `${Math.max(2, (file.rank / top()) * 100)}%` }} />
                      </div>
                    </div>
                  )}
                </For>
              </section>
            </>
          )}
        </Match>
        <Match when={true}>
          <span data-slot="krnl-muted">Ranking files…</span>
        </Match>
      </Switch>
    </div>
  )
}

// Health tab ------------------------------------------------------------------------------------------------------

function HealthTab(props: { api: Api; location: { directory: string }; status?: Status; onReindex: () => void }) {
  const [health, { refetch }] = createResource(() => props.api.health({ location: props.location }))
  const sdk = useServerSDK()

  const [servers] = createResource(() =>
    sdk.api.lsp
      .status({ location: props.location })
      .then((result) => result.servers)
      .catch(() => []),
  )

  const [busy, setBusy] = createSignal(false)

  const reindex = async () => {
    setBusy(true)
    await props.api.reindex({ location: props.location }).finally(() => setBusy(false))
    props.onReindex()
    setTimeout(() => void refetch(), 1500)
  }

  return (
    <div data-slot="krnl-graph-page">
      <div data-slot="krnl-toolbar">
        <span>
          {props.status?.files ?? 0} files indexed · {props.status?.parseErrors ?? 0} parse errors · {props.status?.skipped ?? 0}{" "}
          skipped
        </span>
        <span data-slot="krnl-spacer" />
        <button type="button" data-slot="krnl-btn" disabled={busy() || props.status?.status === "indexing"} onClick={() => void reindex()}>
          {props.status?.status === "indexing" ? "Indexing…" : "Re-index"}
        </button>
      </div>
      <Switch>
        <Match when={health.error}>
          <Failed error={health.error} retry={() => void refetch()} />
        </Match>
        <Match when={health.latest}>
          {(value) => (
            <div data-slot="krnl-health">
              <section>
                <div data-slot="krnl-label">Languages</div>
                <For each={value().languages} fallback={<span data-slot="krnl-muted">None yet</span>}>
                  {(language) => (
                    <div data-slot="krnl-row">
                      <span>{language.grammar}</span>
                      <b>{language.files} files</b>
                    </div>
                  )}
                </For>
                <div data-slot="krnl-label">Links</div>
                <div data-slot="krnl-row">
                  <span>Matching</span>
                  <b
                    data-slot={value().exactLinks ? undefined : "krnl-muted"}
                    title="Opening a symbol asks the language server for its real callers: confirmed links turn solid, wrong name matches are removed"
                  >
                    {value().exactLinks ? "by name, confirmed by language server" : "by name only — no language server installed"}
                  </b>
                </div>
                <For each={value().edgeKinds}>
                  {(entry) => (
                    <div data-slot="krnl-row">
                      <span>{entry.kind}</span>
                      <b>{compact(entry.count)}</b>
                    </div>
                  )}
                </For>
                <div data-slot="krnl-label">Language servers</div>
                <For each={servers() ?? []}>
                  {(server) => (
                    <div data-slot="krnl-row" title={server.reason ?? server.command}>
                      <span>{server.name}</span>
                      <b data-slot={server.state === "running" ? undefined : "krnl-muted"}>
                        {server.state === "missing" ? `not installed — ${server.install}` : server.state}
                      </b>
                    </div>
                  )}
                </For>
              </section>
              <section>
                <div data-slot="krnl-label">Skipped files</div>
                <For each={value().skipped} fallback={<span data-slot="krnl-muted">None</span>}>
                  {(entry) => (
                    <div data-slot="krnl-row">
                      <span data-slot="krnl-path">{entry.path}</span>
                      <b data-slot="krnl-muted">{entry.reason}</b>
                    </div>
                  )}
                </For>
                <div data-slot="krnl-label">Parse errors</div>
                <For each={value().errors} fallback={<span data-slot="krnl-muted">None</span>}>
                  {(entry) => (
                    <div data-slot="krnl-row">
                      <span data-slot="krnl-path">{entry.path}</span>
                      <b data-slot="krnl-warn">{entry.error}</b>
                    </div>
                  )}
                </For>
              </section>
            </div>
          )}
        </Match>
        <Match when={true}>
          <span data-slot="krnl-muted">Reading index health…</span>
        </Match>
      </Switch>
    </div>
  )
}

/** Opens the Memory Graph for the current location. */
export function useMemoryGraph() {
  const dialog = useDialog()

  return () => void dialog.show(() => <DialogMemoryGraph />)
}
