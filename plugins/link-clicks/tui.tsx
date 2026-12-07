import { Plugin } from "@opencode/plugin/tui"
import { MouseButton, ScrollBoxRenderable, type BoxRenderable, type Renderable } from "@opentui/core"
import { onCleanup, onMount } from "solid-js"
import { FilePreview } from "./preview.tsx"
import { openHtmlFile } from "./file.ts"
import { LinkPicker } from "./picker.tsx"

// In OpenCode 2.4.4 the transcript scrollbox and composer are in the same
// session column. Start at the slot so we attach only to this session.
function transcriptScrollbox(marker: BoxRenderable) {
  for (let parent: Renderable | null = marker.parent; parent; parent = parent.parent) {
    for (const sibling of parent.getChildren()) {
      const scroll = sibling.getChildren().find(
        (child) => child instanceof ScrollBoxRenderable && child.stickyStart === "bottom",
      )
      if (scroll) return scroll
    }
  }
}

export default Plugin.define({
  id: "local.link-clicks.tui",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "local.link-clicks.list",
        title: "Open link from session replies",
        group: "Session",
        palette: true,
        slash: { name: "links" },
        enabled: () => context.ui.router.current().type === "session",
        run: () => {
          const route = context.ui.router.current()
          if (route.type !== "session") return
          const { sessionID } = route
          const session = context.data.session.get(sessionID)
          if (!session) return
          context.ui.dialog.show(() => (
            <LinkPicker context={context} sessionID={sessionID} revertID={session.revert?.messageID} directory={session.location.directory} />
          ))
          context.ui.dialog.set({ size: "xlarge", centered: true })
        },
      }],
      bindings: ["local.link-clicks.list"],
    }))
    return context.ui.slot({
      append: "session.composer.top",
      render(slot) {
        let marker!: BoxRenderable
        onMount(() => {
          const scroll = transcriptScrollbox(marker)
          if (!scroll) return

          scroll.onMouseUp = async (event) => {
            if (event.button !== MouseButton.LEFT || !event.isDragging) return
            if (event.modifiers.ctrl || event.modifiers.alt || event.modifiers.shift) return
            // OpenTUI flags even a stationary release as dragging during text
            // selection. An unmoved cell selection distinguishes a single click.
            const selection = context.renderer.getSelection()
            if (!selection?.isStart || selection.behavior !== "cell") return
            const href = context.renderer.getLinkAt(event.x, event.y)
            if (!href || /^https?:/i.test(href)) return

            event.stopPropagation()
            const directory = context.data.session.get(slot.sessionID)?.location.directory
            if (!directory) {
              context.ui.toast.show({ message: "Session directory is unavailable.", variant: "error" })
              return
            }
            try {
              if (await openHtmlFile(href, directory)) return
            } catch (error) {
              context.ui.toast.show({ message: String(error), variant: "error" })
              return
            }
            context.ui.dialog.show(() => <FilePreview context={context} href={href} directory={directory} />)
            context.ui.dialog.set({ size: "xlarge", centered: true })
          }
          onCleanup(() => { scroll.onMouseUp = undefined })
        })
        return <box ref={marker} height={0} width={0} />
      },
    })
  },
})
