import { Brand } from "@opencode/util/brand"
import "./krnl-wordmark.css"

/** Krnl's new-session wordmark: the accent bar and the lowercase name in the UI monospace. */
export function KrnlWordmark(props: { ref?: (element: HTMLDivElement) => void }) {
  return (
    <div data-component="krnl-wordmark" class="mx-auto flex w-full max-w-[720px] justify-center" ref={props.ref}>
      <span data-slot="krnl-wordmark-mark" aria-hidden="true" />
      <span data-slot="krnl-wordmark-name">{Brand.slug}</span>
    </div>
  )
}
