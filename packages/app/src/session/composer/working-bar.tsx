import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { formatElapsed, type RunningPreview, type WorkingActivity } from "./working"
import "./working-bar.css"

/**
 * Krnl's working bar: while the agent runs, one quiet line above the composer says what it is doing now, how many
 * steps it has taken and for how long, with Stop (Esc) beside it.
 */
export function WorkingBar(props: { activity: WorkingActivity; onStop: () => void; stopKey?: string }) {
  const [now, setNow] = createSignal(Date.now())

  onMount(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)

    onCleanup(() => clearInterval(timer))
  })

  const elapsed = createMemo(() => {
    const since = props.activity.since

    return since === undefined ? undefined : formatElapsed(now() - since)
  })

  const steps = () => props.activity.steps

  return (
    <div data-component="krnl-working" data-kind={props.activity.kind} role="group" aria-label="Agent activity">
      <span data-slot="krnl-working-mark" aria-hidden="true" />
      <span data-slot="krnl-working-label" role="status" aria-live="polite" title={props.activity.detail ?? props.activity.label}>
        {props.activity.label}
      </span>
      <span data-slot="krnl-working-meta">
        <Show when={steps() > 0}>
          <span>
            {steps()} {steps() === 1 ? "step" : "steps"}
          </span>
        </Show>
        <Show when={elapsed()}>{(value) => <span data-slot="krnl-working-time">{value()}</span>}</Show>
      </span>
      <button type="button" data-slot="krnl-working-stop" onClick={() => props.onStop()} title="Stop the agent">
        <span data-slot="krnl-working-square" aria-hidden="true" />
        Stop
        <kbd>{props.stopKey ?? "Esc"}</kbd>
      </button>
      <span data-slot="krnl-working-scan" aria-hidden="true" />
    </div>
  )
}

/** The dev server the agent started, shown above the composer while it runs, even when the agent is idle. */
export function PreviewChip(props: { preview: RunningPreview }) {
  const host = () => props.preview.url.replace(/^https?:\/\//, "").replace(/\/$/, "")

  return (
    <div data-component="krnl-preview-chip" role="status" title={`${props.preview.url} is open in Krnl's browser`}>
      <span data-slot="krnl-preview-dot" aria-hidden="true" />
      <span data-slot="krnl-preview-name">{props.preview.name}</span>
      <span data-slot="krnl-preview-host">{host()}</span>
    </div>
  )
}
