import { Agent } from "@krnl/core/agent"
import { App } from "@krnl/core/app"
import { Artifact } from "@krnl/core/artifact"
import { BlobStore } from "@krnl/core/blob-store"
import { AISDK } from "@krnl/core/aisdk"
import { Automation } from "@krnl/core/automation"
import { Command } from "@krnl/core/command"
import { Config } from "@krnl/core/config"
import { Credential } from "@krnl/core/credential"
import { Database } from "@krnl/core/database/database"
import { Environment } from "@krnl/core/environment/index"
import { FileAccess } from "@krnl/core/file-access"
import { Flag } from "@krnl/core/flag"
import { LayerNodePlatform } from "@krnl/util/effect/app-node-platform"
import { AppProcess } from "@krnl/util/process"
import { LayerNode } from "@krnl/util/effect/layer-node"
import { Bus } from "@krnl/core/bus"
import { FileSystem } from "@krnl/core/filesystem"
import { FSUtil } from "@krnl/util/fs-util"
import { Global } from "@krnl/util/global"
import { Form } from "@krnl/core/form"
import { Generate } from "@krnl/core/generate"
import { InstructionDiscovery } from "@krnl/core/instruction-discovery"
import { Integration } from "@krnl/core/integration"
import { Job } from "@krnl/core/job"
import { KV } from "@krnl/core/kv"
import { Location } from "@krnl/core/location"
import { Machines } from "@krnl/core/machine/machines"
import { Mcp } from "@krnl/core/mcp/index"
import { Model } from "@krnl/core/model"
import { ModelsDev } from "@krnl/core/models-dev"
import { Npm } from "@krnl/util/npm"
import { Plugin } from "@krnl/core/plugin"
import { PluginHooks } from "@krnl/core/plugin/hooks"
import { Provider } from "@krnl/core/provider"
import { PushList } from "@krnl/core/push/list"
import { PushSender } from "@krnl/core/push/sender"
import { Session } from "@krnl/core/session"
import { SessionInbox } from "@krnl/core/session/inbox"
import { SharedCache } from "@krnl/core/shared-cache"
import { InstructionEntry } from "@krnl/core/session/instruction-entry"
import { PersistentPty } from "@krnl/core/persistent-pty"
import { LocationServiceMap } from "@krnl/core/location-service-map"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { Permission } from "@krnl/core/permission"
import { Reference } from "@krnl/core/reference"
import { Rpc } from "@krnl/core/rpc"
import { Skill } from "@krnl/core/skill"
import { SkillDiscovery } from "@krnl/core/skill/discovery"
import { Watcher } from "@krnl/core/filesystem/watcher"
import { Tool } from "@krnl/core/tool"
import { Vcs } from "@krnl/core/vcs"
import { VideoGeneration } from "@krnl/core/video-generation"
import { WebSearch } from "@krnl/core/websearch"
import { Worktree } from "@krnl/core/worktree"
import { WorktreeStrategies } from "@krnl/core/worktree/strategies"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"
import { emptyMcpLayer } from "../fixture/mcp"
import { offlineModels } from "../fixture/models"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: (name) => Effect.succeed({ directory: "", name }),
    resolve: (name) => Effect.succeed({ directory: "", name }),
    check: () => Effect.succeed(false),
    update: (name) => Effect.succeed({ directory: "", name }),
    follows: () => Effect.succeed(false),
    reject: () => Effect.succeed(false),
    which: () => Effect.undefined,
  }),
)

const generateLayer = Layer.succeed(
  Generate.Service,
  Generate.Service.of({
    text: () => Effect.succeed(""),
    image: () => Effect.die("unused"),
    decisions: () => Effect.die("unused"),
    video: {
      start: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      result: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
)

const configLayer = Config.testLayer()

const permissionLayer = Layer.succeed(
  Permission.Service,
  Permission.Service.of({
    close: Effect.void,
    ask: (input) => Effect.succeed({ id: input.id ?? Permission.ID.create(), effect: "ask" }),
    assert: () => Effect.void,
    assertNotDenied: () => Effect.void,
    allows: () => Effect.succeed(false),
    reply: () => Effect.void,
    get: () => Effect.succeed(undefined),
    forSession: () => Effect.succeed([]),
    list: () => Effect.succeed([]),
    nested: () => Effect.void,
  }),
)

export const makePluginTestLayer = (
  permission = permissionLayer,
  generate = generateLayer,
  replacements: LayerNode.Replacements = [],
) =>
  AppNodeBuilder.build(
    LayerNode.group([
      App.node,
      AppProcess.node,
      FileSystem.node,
      FSUtil.node,
      Location.node,
      Npm.node,
      Credential.node,
      Config.node,
      Flag.node,
      Database.node,
      Environment.node,
      FileAccess.node,
      Global.node,
      Bus.node,
      Form.node,
      Generate.node,
      LayerNodePlatform.httpClient,
      Plugin.node,
      Agent.node,
      Artifact.node,
      AISDK.node,
      Automation.node,
      BlobStore.node,
      Provider.node,
      Model.node,
      ModelsDev.node,
      Command.node,
      InstructionDiscovery.node,
      Integration.node,
      Job.node,
      KV.node,
      Machines.node,
      Mcp.node,
      SessionInbox.node,
      Session.node,
      SharedCache.node,
      InstructionEntry.node,
      PersistentPty.node,
      LocationServiceMap.node,
      Permission.node,
      PluginHooks.node,
      PushList.node,
      PushSender.node,
      Reference.node,
      Rpc.node,
      Skill.node,
      SkillDiscovery.node,
      Tool.node,
      Vcs.node,
      VideoGeneration.node,
      Watcher.node,
      WebSearch.node,
      Worktree.node,
      WorktreeStrategies.node,
    ]),
    [
      Location.node.replace(tempLocationLayer),
      Npm.node.replace(npmLayer),
      Config.node.replace(configLayer),
      Mcp.node.replace(emptyMcpLayer),
      Generate.node.replace(generate),
      Permission.node.replace(permission),
      offlineModels,
      ...replacements,
    ],
  ).pipe(Layer.provideMerge(configLayer))

export const PluginTestLayer = makePluginTestLayer()
