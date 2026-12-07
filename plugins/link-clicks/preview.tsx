import type { Plugin } from "@opencode/plugin/tui"
import { pathToFiletype, SyntaxStyle, type CodeRenderable, type LineColorConfig, type LineSign, type MouseEvent, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { editFile, readPreview } from "./file.ts"

const defaultKeys = {
  up: "up", down: "down", pageUp: "pageup", pageDown: "pagedown",
  edit: "e", toggleMarkdown: "m", close: "escape",
} as const
type PreviewAction = keyof typeof defaultKeys
const commandID = (action: PreviewAction) => `local.link-clicks.preview.${action}`

export function FilePreview(props: { context: Plugin.Context; href: string; directory: string; onBack?: () => void }) {
  const { context } = props
  const dimensions = useTerminalDimensions()
  const height = () => Math.max(1, Math.min(32, dimensions().height - 9))
  const [file, setFile] = createSignal<Awaited<ReturnType<typeof readPreview>>>()
  const [error, setError] = createSignal("")
  const [rendered, setRendered] = createSignal(false)
  const filetype = createMemo(() => pathToFiletype(file()?.path ?? ""))
  const content = createMemo(() => file()?.lines.join("\n") ?? "")
  let code: CodeRenderable | undefined
  let markdown: ScrollBoxRenderable | undefined
  let sourceOffset: number | undefined
  const scroll = (delta: number) => {
    if (rendered()) {
      if (markdown) markdown.scrollTop += delta
    } else if (code) code.scrollY += delta
  }
  const syntax = createMemo(() => {
    const theme = context.theme
    const tokens = theme.syntax
    const style = SyntaxStyle.fromStyles({
      default: { fg: theme.text.base },
      comment: { fg: tokens.comment, italic: true },
      string: { fg: tokens.string },
      character: { fg: tokens.string },
      keyword: { fg: tokens.keyword },
      operator: { fg: tokens.operator },
      punctuation: { fg: tokens.punctuation },
      number: { fg: tokens.number },
      boolean: { fg: tokens.number },
      constant: { fg: tokens.number },
      function: { fg: tokens.function },
      constructor: { fg: tokens.function },
      type: { fg: tokens.type },
      variable: { fg: tokens.variable },
      property: { fg: tokens.variable },
      tag: { fg: tokens.keyword },
      attribute: { fg: tokens.variable },
      "markup.heading": { fg: theme.markdown.heading, bold: true },
      "markup.link": { fg: theme.markdown.link },
      "markup.strong": { fg: theme.markdown.strong, bold: true },
      "markup.italic": { fg: theme.markdown.emphasis, italic: true },
      "markup.raw": { fg: theme.markdown.code },
      "markup.list": { fg: theme.markdown.listItem },
      "markup.quote": { fg: theme.markdown.blockQuote },
    }, context.renderer.nativeScene)
    onCleanup(() => { void context.renderer.idle().then(() => style.destroy()) })
    return style
  })
  const range = createMemo(() => {
    const current = file()
    const colors = new Map<number, LineColorConfig>()
    const signs = new Map<number, LineSign>()
    if (current?.anchored) {
      const background = context.themeMode === "dark" ? "#303E50" : "#C9DBEF"
      for (let i = current.start - 1; i < current.end; i++) {
        colors.set(i, { gutter: background, content: background })
        signs.set(i, { before: "▸", beforeColor: context.theme.text.feedback.info.base })
      }
    }
    return { colors, signs }
  })

  onMount(async () => {
    try {
      const result = await readPreview(props.href, props.directory)
      setRendered(!result.anchored && pathToFiletype(result.path) === "markdown")
      setFile(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  })

  async function edit() {
    const current = file()
    if (!current) return
    context.ui.dialog.clear()
    try {
      await editFile(context.renderer, props.directory, current.path, current.start)
    } catch (err) {
      context.ui.toast.show({ message: String(err), variant: "error" })
    }
  }

  function binding(action: PreviewAction) {
    const keys = context.options.previewKeys
    const option = keys && typeof keys === "object" ? (keys as Record<string, unknown>)[action] : undefined
    const bind = option === false || option === "none" ? false as const
      : typeof option === "string" && option.trim() ? option.trim() : defaultKeys[action]
    return { id: commandID(action), bind }
  }

  context.keymap.layer(() => ({
    mode: "modal",
    priority: 10,
    commands: [
      { ...binding("edit"), title: "Edit file", enabled: () => !!file(), run: edit },
      { ...binding("toggleMarkdown"), title: "Toggle Markdown source", enabled: () => filetype() === "markdown", run: () => {
        if (!rendered()) sourceOffset = code?.scrollY
        setRendered(!rendered())
      } },
      { ...binding("close"), title: "Close preview", run: () => props.onBack ? props.onBack() : context.ui.dialog.clear() },
      { ...binding("up"), title: "Previous line", run: () => { scroll(-1) } },
      { ...binding("down"), title: "Next line", run: () => { scroll(1) } },
      { ...binding("pageUp"), title: "Previous page", run: () => { scroll(-height()) } },
      { ...binding("pageDown"), title: "Next page", run: () => { scroll(height()) } },
    ],
  }))

  function hint(action: PreviewAction, label: string) {
    const keys = context.keymap.shortcuts(commandID(action)).join("/")
    return keys && `${keys} ${label}`
  }

  const footer = createMemo(() => [
    filetype() === "markdown" && hint("toggleMarkdown", rendered() ? "source" : "render"),
    file() && hint("up", "up"), file() && hint("down", "down"),
    file() && hint("pageUp", "page up"), file() && hint("pageDown", "page down"),
    file() && hint("edit", "edit"), hint("close", props.onBack ? "back to links" : "close"),
  ].filter(Boolean).join("   "))

  function SourceView() {
    const current = file()!
    onMount(() => {
      const length = current.end - current.start + 1
      const before = length === 1 ? Math.floor(height() / 2) : Math.min(3, Math.max(0, height() - length))
      if (code) code.scrollY = sourceOffset ?? Math.min(current.start - 1 - before, current.lines.length - height())
    })
    onCleanup(() => { code = undefined })
    return (
      <line_number
        width="100%" height={Math.min(current.lines.length, height())}
        fg={context.theme.text.muted} paddingRight={2}
        lineColors={range().colors} lineSigns={range().signs}
        onMouseScroll={(event: MouseEvent) => {
          // The code viewport handles its own wheel events. Also scroll from the gutter.
          if (event.target === code) return
          if (event.scroll?.direction === "up") scroll(-3)
          if (event.scroll?.direction === "down") scroll(3)
        }}
      >
        <code ref={(node) => { code = node }} flexGrow={1} height="100%"
          content={content()} filetype={filetype()} syntaxStyle={syntax()}
          fg={context.theme.text.base} wrapMode="none" conceal={false} drawUnstyledText
        />
      </line_number>
    )
  }

  return (
    <box paddingX={1} gap={1}>
      <text fg={context.theme.text.base} wrapMode="none"><b>{props.href}</b></text>
      <Show when={file()} fallback={<text>{error() || "Reading file…"}</text>}>
        <Show when={rendered()} fallback={<SourceView />}>
          <scrollbox ref={(node) => { markdown = node }} maxHeight={height()} width="100%">
            <markdown content={content()} syntaxStyle={syntax()} fg={context.theme.text.base} conceal concealCode={false} />
          </scrollbox>
        </Show>
      </Show>
      <text fg={context.theme.text.muted}>{footer()}</text>
    </box>
  )
}
