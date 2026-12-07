import { Option, Schema } from "effect"

declare const KRNL_VERSION: string
declare const KRNL_CHANNEL: string
declare const KRNL_ARTIFACT: string
declare const KRNL_RELEASE_HIGHLIGHTS: string

const version = typeof KRNL_VERSION === "string" ? KRNL_VERSION : "local"
const channel = typeof KRNL_CHANNEL === "string" ? KRNL_CHANNEL : "local"
const artifact = typeof KRNL_ARTIFACT === "string" ? KRNL_ARTIFACT : "cli"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof KRNL_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(KRNL_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as KRNL_VERSION,
  channel as KRNL_CHANNEL,
  artifact as KRNL_ARTIFACT,
  highlights as KRNL_HIGHLIGHTS,
}
export const KRNL_LOCAL = channel === "local"
