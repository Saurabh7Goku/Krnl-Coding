import { NodeFileSystem } from "@effect/platform-node"
import { compile, emitEffectImported, emitEffectShape, emitPromise, write } from "@krnl/httpapi-codegen"
import {
  ClientApi,
  clientNamespace,
  deprecatedClientPaths,
  effectOmitEndpoints,
  groupNames,
  promiseOmitEndpoints,
} from "@krnl/protocol/client"
import { Agent } from "@krnl/schema/agent"
import { Artifact } from "@krnl/schema/artifact"
import { Automation } from "@krnl/schema/automation"
import { BlobStore } from "@krnl/schema/blob-store"
import { Command } from "@krnl/schema/command"
import { Config } from "@krnl/schema/config"
import { Credential } from "@krnl/schema/credential"
import { Event } from "@krnl/schema/event"
import { EventLog } from "@krnl/schema/event-log"
import { FileDiff } from "@krnl/schema/file-diff"
import { FileSystem } from "@krnl/schema/filesystem"
import { Form } from "@krnl/schema/form"
import { Generate } from "@krnl/schema/generate"
import { Instruction } from "@krnl/schema/instruction"
import { InstructionEntry } from "@krnl/schema/instruction-entry"
import { Integration } from "@krnl/schema/integration"
import { Job } from "@krnl/schema/job"
import { Location } from "@krnl/schema/location"
import { Mcp } from "@krnl/schema/mcp"
import { Model } from "@krnl/schema/model"
import { Money } from "@krnl/schema/money"
import { Permission } from "@krnl/schema/permission"
import { PermissionSaved } from "@krnl/schema/permission-saved"
import { Plugin } from "@krnl/schema/plugin"
import { Project } from "@krnl/schema/project"
import { Worktree } from "@krnl/schema/worktree"
import { AgentAttachment, FileAttachment, Prompt, PromptMention } from "@krnl/schema/prompt"
import { PromptInput } from "@krnl/schema/prompt-input"
import { Provider } from "@krnl/schema/provider"
import { Pty } from "@krnl/schema/pty"
import { Push } from "@krnl/schema/push"
import { PtyTicket } from "@krnl/schema/pty-ticket"
import { Question } from "@krnl/schema/question"
import { Reference } from "@krnl/schema/reference"
import { AbsolutePath, RelativePath } from "@krnl/schema/schema"
import { Session } from "@krnl/schema/session"
import { SessionMessage } from "@krnl/schema/session-message"
import { SessionInbox } from "@krnl/schema/session-inbox"
import { Shell } from "@krnl/schema/shell"
import { Skill } from "@krnl/schema/skill"
import { Snapshot } from "@krnl/schema/snapshot"
import { UsageLimits } from "@krnl/schema/usage-limits"
import { Vcs } from "@krnl/schema/vcs"
import { WebSearch } from "@krnl/schema/websearch"
import { Workspace } from "@krnl/schema/workspace"
import { Effect, Schema } from "effect"
import { fileURLToPath } from "url"

const promiseContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: promiseOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: effectOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectTypeReferences = [
  ...namespaceTypes("Agent", "@krnl/schema/agent", Agent),
  ...namespaceTypes("Artifact", "@krnl/schema/artifact", Artifact),
  ...namespaceTypes("BlobStore", "@krnl/schema/blob-store", BlobStore),
  ...namespaceTypes("Automation", "@krnl/schema/automation", Automation),
  ...namespaceTypes("Command", "@krnl/schema/command", Command),
  ...namespaceTypes("Config", "@krnl/schema/config", Config),
  ...namespaceTypes("Credential", "@krnl/schema/credential", Credential),
  ...namespaceTypes("Event", "@krnl/schema/event", Event),
  ...namespaceTypes("EventLog", "@krnl/schema/event-log", EventLog),
  ...namespaceTypes("FileDiff", "@krnl/schema/file-diff", FileDiff),
  ...namespaceTypes("FileSystem", "@krnl/schema/filesystem", FileSystem),
  ...namespaceTypes("Form", "@krnl/schema/form", Form),
  ...namespaceTypes("Generate", "@krnl/schema/generate", Generate),
  ...namespaceTypes("Instruction", "@krnl/schema/instruction", Instruction),
  ...namespaceTypes("InstructionEntry", "@krnl/schema/instruction-entry", InstructionEntry),
  ...namespaceTypes("Integration", "@krnl/schema/integration", Integration),
  ...namespaceTypes("Job", "@krnl/schema/job", Job),
  typeReference("Location.PublicRef", "@krnl/schema/location", Location.PublicRef),
  typeReference("Location.PublicInfo", "@krnl/schema/location", Location.PublicInfo),
  ...namespaceTypes("Mcp", "@krnl/schema/mcp", Mcp),
  ...namespaceTypes("Model", "@krnl/schema/model", Model),
  ...namespaceTypes("Money", "@krnl/schema/money", Money),
  ...namespaceTypes("Permission", "@krnl/schema/permission", Permission),
  ...namespaceTypes("PermissionSaved", "@krnl/schema/permission-saved", PermissionSaved),
  ...namespaceTypes("Plugin", "@krnl/schema/plugin", Plugin),
  ...namespaceTypes("Project", "@krnl/schema/project", Project),
  ...namespaceTypes("Worktree", "@krnl/schema/worktree", Worktree),
  ...namespaceTypes("PromptInput", "@krnl/schema/prompt-input", PromptInput),
  ...namespaceTypes("Provider", "@krnl/schema/provider", Provider),
  ...namespaceTypes("Pty", "@krnl/schema/pty", Pty),
  ...namespaceTypes("Push", "@krnl/schema/push", Push),
  ...namespaceTypes("PtyTicket", "@krnl/schema/pty-ticket", PtyTicket),
  ...namespaceTypes("Question", "@krnl/schema/question", Question),
  ...namespaceTypes("Reference", "@krnl/schema/reference", Reference),
  ...namespaceTypes("Session", "@krnl/schema/session", Session),
  ...namespaceTypes("SessionMessage", "@krnl/schema/session-message", SessionMessage),
  ...namespaceTypes("SessionInbox", "@krnl/schema/session-inbox", SessionInbox),
  ...namespaceTypes("Shell", "@krnl/schema/shell", Shell),
  ...namespaceTypes("Skill", "@krnl/schema/skill", Skill),
  ...namespaceTypes("Snapshot", "@krnl/schema/snapshot", Snapshot),
  ...namespaceTypes("UsageLimits", "@krnl/schema/usage-limits", UsageLimits),
  ...namespaceTypes("Vcs", "@krnl/schema/vcs", Vcs),
  ...namespaceTypes("WebSearch", "@krnl/schema/websearch", WebSearch),
  ...namespaceTypes("Workspace", "@krnl/schema/workspace", Workspace),
  typeReference("Prompt", "@krnl/schema/prompt", Prompt),
  typeReference("PromptMention", "@krnl/schema/prompt", PromptMention),
  typeReference("FileAttachment", "@krnl/schema/prompt", FileAttachment),
  typeReference("AgentAttachment", "@krnl/schema/prompt", AgentAttachment),
  typeReference("AbsolutePath", "@krnl/schema/schema", AbsolutePath),
  typeReference("RelativePath", "@krnl/schema/schema", RelativePath),
]

await Effect.runPromise(
  Effect.all(
    [
      write(
        emitPromise(promiseContract, {
          mutableOutputs: true,
        }),
        fileURLToPath(new URL("../src/promise/generated", import.meta.url)),
      ),
      write(
        emitEffectImported(effectContract, {
          module: "../../contract",
          api: "ClientApi",
          shapeModule: "../api/api.js",
        }),
        fileURLToPath(new URL("../src/effect/generated", import.meta.url)),
      ),
      write(
        emitEffectShape(effectContract, {
          typeReferences: effectTypeReferences,
          outputTypes: {
            "event.subscribe": {
              name: "KrnlEvent",
              import: 'import type { KrnlEvent } from "@krnl/protocol/groups/event"',
            },
          },
        }),
        fileURLToPath(new URL("../src/effect/api", import.meta.url)),
      ),
    ],
    { concurrency: 3, discard: true },
  ).pipe(Effect.provide(NodeFileSystem.layer)),
)

function namespaceTypes(namespace: string, module: string, values: object) {
  return Object.entries(values).flatMap(([name, schema]) =>
    Schema.isSchema(schema) ? [typeReference(`${namespace}.${name}`, module, schema)] : [],
  )
}

function typeReference(name: string, module: string, schema: Schema.Top) {
  return {
    schema,
    name,
    import: `import type { ${name.split(".")[0]} } from ${JSON.stringify(module)}`,
  }
}
