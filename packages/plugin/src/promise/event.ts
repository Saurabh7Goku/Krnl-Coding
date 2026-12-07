import type { KrnlEvent } from "@krnl/client"
import type { SelectedEvent, SubscribeOptions } from "@krnl/client/promise/api"

// Space events go only to event stream subscribers of their space, never to plugins.
type EventType = Exclude<KrnlEvent["type"], "server.connected" | `experimental.space.${string}`>

export interface EventDomain {
  readonly subscribe: <Type extends EventType = EventType>(
    options?: SubscribeOptions<Type>,
  ) => AsyncIterable<SelectedEvent<KrnlEvent, Type>>
}
