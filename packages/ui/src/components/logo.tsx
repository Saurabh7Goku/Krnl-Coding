import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-mark-bar" d="M0 3H3V17H0V3Z" fill="var(--krnl-accent, #c6f432)" />
      <path data-slot="logo-mark-k" d="M5 3H8V10L13 3H16.5L11.3 10L16.5 17H13L8 10.6V17H5V3Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M0 15H15V85H0V15Z" fill="var(--krnl-accent, #c6f432)" />
      <path d="M25 15H40V50L65 15H82L56 50L82 85H65L40 53V85H25V15Z" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 234 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <path d="M0 6H9V36H0V6Z" fill="var(--krnl-accent, #c6f432)" />
      <text x="20" y="34" fill="var(--icon-strong-base)" font-family="var(--font-family-mono)" font-weight="700" font-size="38" letter-spacing="-1">krnl</text>
    </svg>
  )
}
