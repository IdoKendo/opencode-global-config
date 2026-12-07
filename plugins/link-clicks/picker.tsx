import type { Plugin } from "@opencode/plugin/tui"
import type { InputRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import open from "open"
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { responseLinks, type ResponseLink } from "./links.ts"
import { FilePreview } from "./preview.tsx"
import { openHtmlFile } from "./file.ts"

type ReplyLink = ResponseLink & { reply: number; heading: string }

export function LinkPicker(props: { context: Plugin.Context; sessionID: string; revertID?: string; directory: string }) {
  const { context } = props
  const dimensions = useTerminalDimensions()
  const [query, setQuery] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [all, setAll] = createSignal(false)
  const [links, setLinks] = createSignal<ReplyLink[]>([])
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")
  const controller = new AbortController()
  const seen = new Set<string>()
  let replies = 0
  let cursor: string | undefined
  let exhausted = false

  async function load() {
    if (loading() || exhausted) return
    setLoading(true)
    setError("")
    try {
      while (!controller.signal.aborted && !exhausted && (all() || !replies)) {
        const page = await context.client.message.list({
          sessionID: props.sessionID, type: "assistant", limit: 32, ...(cursor ? { cursor } : { order: "desc" as const }),
        }, { signal: controller.signal })
        if (controller.signal.aborted) return
        const added: ReplyLink[] = []
        for (const message of page.data) {
          if (message.type !== "assistant" || (props.revertID && message.id >= props.revertID)) continue
          if (!message.content.some((part) => part.type === "text" && part.text.trim())) continue
          const reply = replies++
          const time = new Date(message.time.created).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          const heading = reply === 0 ? "Latest reply" : `${reply} ${reply === 1 ? "reply" : "replies"} ago · ${time}`
          for (const link of responseLinks(message)) {
            if (seen.has(link.href)) continue
            seen.add(link.href)
            added.push({ ...link, reply, heading })
          }
        }
        if (added.length) setLinks((previous) => previous.concat(added))
        cursor = page.cursor?.next ?? undefined
        exhausted = !cursor
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(`Could not load reply links: ${err}`)
    } finally {
      setLoading(false)
    }
  }
  onMount(() => { void load() })
  onCleanup(() => controller.abort())

  function toggleScope() {
    setAll(!all())
    setSelected(0)
    void load()
  }
  const [preview, setPreview] = createSignal<ResponseLink>()
  const matches = createMemo(() => {
    const terms = query().toLowerCase().trim().split(/\s+/)
    return links().filter(({ label, href, reply }) => {
      if (!all() && reply !== 0) return false
      const text = `${label} ${href}`.toLowerCase()
      return terms.every((term) => text.includes(term))
    })
  })
  const pageSize = () => Math.max(1, Math.min(10, Math.floor((dimensions().height - 11) / (all() ? 3 : 2))))
  const first = () => Math.max(0, selected() - pageSize() + 1)

  async function choose(link = matches()[selected()]) {
    if (!link) return
    try {
      if (/^https?:/i.test(link.href)) {
        await open(new URL(link.href).href)
      } else if (!await openHtmlFile(link.href, props.directory)) {
        setPreview(link)
        return
      }
      context.ui.dialog.clear()
    } catch (error) {
      context.ui.toast.show({ message: String(error), variant: "error" })
    }
  }

  function List() {
    let input!: InputRenderable
    onMount(() => { input.focus(); input.cursorOffset = input.value.length })
    context.keymap.layer(() => ({
      mode: "modal",
      priority: 20,
      commands: [
        { bind: "tab", title: "Switch reply scope", run: toggleScope },
        { bind: "up", title: "Previous link", run: () => { setSelected(Math.max(0, selected() - 1)) } },
        { bind: "down", title: "Next link", run: () => { setSelected(Math.min(selected() + 1, Math.max(0, matches().length - 1))) } },
        { bind: "return", title: "Open link", run: () => choose() },
        { bind: "escape", title: "Close links", run: () => context.ui.dialog.clear() },
      ],
    }))
    return (
      <box paddingX={1} gap={1}>
        <text><b>Links</b>   {all() ? "Latest reply   [All replies]" : "[Latest reply]   All replies"}</text>
        <input ref={input} value={query()} placeholder="Filter by label or destination…"
          onInput={(value) => {
            if (value === query()) return
            setQuery(value)
            setSelected(0)
          }} />
        <box>
          <For each={matches().slice(first(), first() + pageSize())} fallback={
            <text>{loading() ? "Searching replies…" : error() || (all() ? "No matching links in this session." : "No matches in this reply. Tab to search all replies.")}</text>
          }>
            {(link, index) => (
              <box>
                <Show when={all() && (index() === 0 || matches()[first() + index() - 1]?.reply !== link.reply)}>
                  <text fg={context.theme.text.base}><b>{link.heading}</b></text>
                </Show>
                <box backgroundColor={first() + index() === selected() ? context.theme.background.raised.max : undefined}
                  onMouseUp={() => { setSelected(first() + index()); void choose(link) }}>
                  <text height={1} wrapMode="none">{first() + index() === selected() ? "▸ " : "  "}{link.label}</text>
                  <text height={1} wrapMode="none" fg={context.theme.text.muted}>{"  "}{link.href}</text>
                </box>
              </box>
            )}
          </For>
        </box>
        <Show when={matches().length > 0 && error()}><text>{error()}</text></Show>
        <text fg={context.theme.text.muted}>Tab switch scope   ↑↓ select   Enter open   Esc close{loading() ? "   Searching…" : ""}</text>
      </box>
    )
  }

  return (
    <Show when={preview()} fallback={<List />}>
      {(link) => <FilePreview context={context} href={link().href} directory={props.directory} onBack={() => setPreview(undefined)} />}
    </Show>
  )
}
