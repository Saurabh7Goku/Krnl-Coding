export * as PreviewAuthorize from "./authorize.js"

import { PreviewHost } from "@krnl/plugin-browser/preview-host"
import { Effect } from "effect"
import { Agent } from "../agent.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { Permission } from "../permission.js"
import { Session } from "../session.js"
import { ShellPermissions } from "../shell/permissions.js"
import { ShellSelect } from "../shell/select.js"

/**
 * Checks a dev-server command exactly as the shell tool checks a command from the same call: each subcommand against
 * the `shell` rules, and the working directory and any directories it names against `external_directory`.
 */
export const make = Effect.gen(function* () {
  const access = yield* FileAccess.Service
  const permission = yield* Permission.Service
  const sessions = yield* Session.Service
  const agents = yield* Agent.Service
  const select = yield* ShellSelect.Service
  const workingDirectory = yield* Environment.workingDirectoryResolver

  return (caller: PreviewHost.Caller, command: string, cwd: string) =>
    Effect.gen(function* () {
      const base = yield* workingDirectory
      const target = yield* access.resolve({ path: cwd, base, kind: "directory" })
      const requests = yield* ShellPermissions.requests(access, {
        command,
        program: yield* select.resolve({ priority: "config" }),
        target,
        policy: Effect.gen(function* () {
          const session = yield* sessions.get(caller.sessionID)
          const agent = yield* agents.resolve(caller.agent)

          return Permission.Policy.fromRules(agent?.permissions ?? [], session.permissions ?? [])
        }),
      })

      yield* Effect.forEach(requests, (request) => permission.assert({ ...request, ...Permission.invocation(caller) }), {
        discard: true,
      })
    }).pipe(
      Effect.mapError(
        (error) =>
          new PreviewHost.PreviewError({
            message: `Not allowed to run ${command}: ${error instanceof Error ? error.message : String(error)}`,
          }),
      ),
    )
})
