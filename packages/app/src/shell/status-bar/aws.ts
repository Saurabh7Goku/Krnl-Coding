import type { StatusItem } from "./model"

export const BEDROCK_INTEGRATION = "amazon-bedrock"

const KIND = { oauth: "AWS SSO", key: "Bedrock key", external: "AWS profile" } as const

type Connection =
  | { type: "credential"; label: string; method: "key" | "oauth" | "external"; status?: { message: string } }
  | { type: "env"; name: string; status?: { message: string } }

/**
 * The status bar's AWS entry for the Bedrock integration's connections: who you are signed in as, a warning when
 * the sign-in needs renewing, or an invitation to sign in.
 */
export function awsStatusItem(
  connections: readonly Connection[] | undefined,
  onClick?: () => void,
): Omit<StatusItem, "id"> {
  const base = { order: 10, onClick } as const
  const connection = connections?.[0]

  if (!connection) return { ...base, text: "AWS · sign in", tone: "muted", title: "Sign in to AWS for Bedrock models" }

  if (connection.status)
    return { ...base, text: "AWS SSO · sign in again", tone: "warn", title: connection.status.message }

  if (connection.type === "env")
    return { ...base, text: `AWS · ${connection.name}`, tone: "ok", title: "Bedrock uses AWS credentials from the environment" }

  const kind = KIND[connection.method]

  return {
    ...base,
    text: connection.label ? `${kind} · ${connection.label}` : kind,
    tone: "ok",
    title: "Bedrock sign-in",
  }
}
