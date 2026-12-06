/** Krnl's mark at icon size (kept under its upstream name so imports stay unchanged). */
export function OpenCodeLogo(props: { class?: string }) {
  return (
    <svg
      data-component="krnl-logo"
      aria-hidden="true"
      class={props.class}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M1 2H3.5V14H1V2Z" fill="var(--krnl-accent, #c6f432)" />
      <path d="M5.5 2H8V8L12 2H15L10.8 8L15 14H12L8 8.6V14H5.5V2Z" fill="currentColor" />
    </svg>
  )
}
