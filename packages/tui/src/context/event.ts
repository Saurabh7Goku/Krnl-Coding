import type { KrnlEvent } from "@krnl/client"
import { useClient } from "./client"

type EventMetadata = {
  directory: string | undefined
}
type KrnlEventMap = { [Type in KrnlEvent["type"]]: Extract<KrnlEvent, { type: Type }> }

export function useEvent() {
  const client = useClient()

  function subscribe(handler: (event: KrnlEvent, metadata: EventMetadata) => void) {
    return client.event.listen(({ details }) => {
      if (details.type === "server.connected") return
      handler(details, { directory: details.location?.directory })
    })
  }

  function on<T extends KrnlEvent["type"]>(
    type: T,
    handler: (event: KrnlEventMap[T], metadata: EventMetadata) => void,
  ) {
    return client.event.on(type, (event) => {
      handler(event, { directory: event.location?.directory })
    })
  }

  return {
    subscribe,
    on,
  }
}
