// TODO: Keep additional network capabilities inside Schema and Protocol as the client grows; /effect must never import
// Core or Server. Preserve these datatype exports so internal model reorganizations do not require caller migrations.
import type { Effect } from "effect"
import type { Krnl } from "./client.js"

export * from "./generated/index"
export { Krnl } from "./client.js"
export type {
  AgentApi,
  AppApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcClient,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export { Agent } from "@krnl/schema/agent"
export { Command } from "@krnl/schema/command"
export { Config } from "@krnl/schema/config"
export { Credential } from "@krnl/schema/credential"
export { Event } from "@krnl/schema/event"
export { EventLog } from "@krnl/schema/event-log"
export { FileSystem } from "@krnl/schema/filesystem"
export { Form } from "@krnl/schema/form"
export { Integration } from "@krnl/schema/integration"
export { Location } from "@krnl/schema/location"
export { Model } from "@krnl/schema/model"
export { Permission } from "@krnl/schema/permission"
export { PermissionSaved } from "@krnl/schema/permission-saved"
export { Project } from "@krnl/schema/project"
export { Worktree } from "@krnl/schema/worktree"
export { Vcs } from "@krnl/schema/vcs"
export { Provider } from "@krnl/schema/provider"
export { Pty } from "@krnl/schema/pty"
export { Question } from "@krnl/schema/question"
export { Reference } from "@krnl/schema/reference"
export { WebSearch } from "@krnl/schema/websearch"
export { AbsolutePath, RelativePath } from "@krnl/schema/schema"
export { Session } from "@krnl/schema/session"
export { SessionInbox } from "@krnl/schema/session-inbox"
export { SessionMessage } from "@krnl/schema/session-message"
export { Skill } from "@krnl/schema/skill"
export { Prompt } from "@krnl/schema/prompt"
export { PromptInput } from "@krnl/schema/prompt-input"
export type { KrnlEvent } from "@krnl/protocol/groups/event"
export type KrnlClient = Effect.Success<ReturnType<typeof Krnl.make>>
