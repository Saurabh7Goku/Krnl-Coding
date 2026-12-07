import { Show } from "solid-js"
import { PreviewChip, WorkingBar } from "./working-bar"

type PreviewArgs = { working: boolean; server: string; url: string }

function Preview(props: PreviewArgs) {
  return (
    <div style={{ width: "640px", padding: "24px", background: "#0b0c0d" }}>
      <Show when={props.working}>
        <WorkingBar activity={{ kind: "run", label: "Starting the app", steps: 3, since: Date.now() - 12_000 }} onStop={() => {}} />
      </Show>
      <PreviewChip preview={{ name: props.server, url: props.url }} />
    </div>
  )
}

export default {
  title: "Krnl/Session/Working bar",
  render: (args: PreviewArgs) => <Preview {...args} />,
  args: { working: true, server: "web", url: "http://localhost:5173" },
  argTypes: {
    working: { control: { type: "boolean" } },
    server: { control: { type: "text" } },
    url: { control: { type: "text" } },
  },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component: "What the agent is doing now, and the dev server it started with preview_start, above the composer.",
      },
    },
  },
}

export const Working = {}

export const IdleWithPreview = { args: { working: false } }

export const LongAddress = { args: { server: "storefront", url: "http://127.0.0.1:41873/checkout/review/" } }
