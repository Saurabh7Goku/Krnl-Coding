import { createUniqueId, type ComponentProps } from "solid-js"

/** Krnl wordmark: lowercase "krnl" drawn on the same block grid as the original mark. */
export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 295 129"
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.6} class="[[data-color-scheme=dark]_&]:opacity-100">
        <g mask={props.fade === false ? undefined : `url(#${mask})`}>
          <g
            opacity={props.muted === false ? 1 : 0.16 * 0.7}
            fill={props.outline ? "none" : "currentColor"}
            stroke={props.outline ? "currentColor" : undefined}
            stroke-width={props.outline ? 1 : undefined}
          >
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M0 0H18.4615V54.8571H36.9231V18H55.3846V54.8571H73.8462V110.143H55.3846V73.2857H18.4615V110.143H0V0Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M92 18H165.846V36.4286H110.462V110.143H92V18Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M239.385 36.4286H202.462V110.143H184V18H239.385V36.4286ZM257.846 110.143H239.385V36.4286H257.846V110.143Z"
            />
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M276 0H294.462V110.143H276V0Z"
            />
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="295" height="129">
          <rect width="295" height="129" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="147.5" y1="68" x2="147.5" y2="129" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
