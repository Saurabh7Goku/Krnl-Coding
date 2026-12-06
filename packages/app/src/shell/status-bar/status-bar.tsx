import { For, Show } from "solid-js"
import { statusBar, type StatusItem } from "./model"
import "./status-bar.css"

function Item(props: { item: StatusItem }) {
  const content = () => (
    <>
      <Show when={props.item.tone && props.item.tone !== "muted"}>
        <span data-slot="krnl-status-dot" aria-hidden="true">
          ●
        </span>
      </Show>
      <span>{props.item.text}</span>
    </>
  )

  return (
    <Show
      when={props.item.onClick}
      fallback={
        <span data-slot="krnl-status-item" data-tone={props.item.tone ?? "muted"} title={props.item.title}>
          {content()}
        </span>
      }
    >
      <button
        type="button"
        data-slot="krnl-status-item"
        data-tone={props.item.tone ?? "muted"}
        title={props.item.title}
        onClick={() => props.item.onClick?.()}
      >
        {content()}
      </button>
    </Show>
  )
}

/** Krnl's status bar along the bottom of the window: AWS sign-in, model and graph freshness. */
export function KrnlStatusBar() {
  return (
    <Show when={statusBar.left().length + statusBar.right().length > 0}>
      <footer data-component="krnl-status-bar" role="status">
        <For each={statusBar.left()}>{(item) => <Item item={item} />}</For>
        <span data-slot="krnl-status-spacer" />
        <For each={statusBar.right()}>{(item) => <Item item={item} />}</For>
      </footer>
    </Show>
  )
}
