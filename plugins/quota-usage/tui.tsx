/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { createTextAttributes, MouseButton, type TextRenderable } from "@opentui/core"
import { createSignal, onCleanup, Show } from "solid-js"
import { connectedQuotaProviders, QuotaUsageRpc, type QuotaEntry, type QuotaProvider, type QuotaResult } from "./rpc.js"

const BOLD = createTextAttributes({ bold: true })
const POLL_INTERVAL_MS = 3 * 60 * 1000
const TOKYO_NIGHT = { blue: "#7aa2f7", purple: "#bb9af7", orange: "#ff9e64" } as const

function createCountdown(durationSeconds: number, updated: number) {
    const seconds = Math.ceil(durationSeconds)
    const [remaining, setRemaining] = createSignal(0)
    let timer: ReturnType<typeof setTimeout> | undefined

    function tick() {
        const elapsedMs = Math.max(0, Date.now() - updated)
        const elapsed = Math.floor(elapsedMs / 1000)
        const untilFinal = seconds - 10 * 60
        const sample = elapsed < untilFinal ? elapsed - elapsed % (3 * 60) : elapsed
        setRemaining(Math.max(0, seconds - sample))
        if (elapsed >= seconds) return
        const next = elapsed < untilFinal ? Math.min(sample + 3 * 60, untilFinal) : elapsed + 1
        timer = setTimeout(tick, next * 1000 - elapsedMs)
    }

    tick()
    onCleanup(() => clearTimeout(timer))
    return remaining
}

function quotaColor(value: number, urgent: number, warning: number) {
    return value <= urgent ? TOKYO_NIGHT.orange : value <= warning ? TOKYO_NIGHT.purple : TOKYO_NIGHT.blue
}

type UsageState =
    | { status: "loading"; updated?: number; data?: QuotaProvider[] }
    | { status: "ok"; updated: number; data: QuotaProvider[] }
    | { status: "error"; updated: number; data?: QuotaProvider[]; message: string }

export default Plugin.define({
    id: "local.quota-usage",
    async setup(api) {
        const { data: integrations } = await api.client.integration.list({
            location: api.location ?? api.data.location.default(),
        })
        if (connectedQuotaProviders(integrations).length === 0) return

        const quota = api.client.rpc(QuotaUsageRpc)
        const [state, setState] = createSignal<UsageState>({ status: "loading" })
        const [visible, setVisible] = createSignal(true)
        let request: AbortController | undefined
        let pollTimer: ReturnType<typeof setTimeout> | undefined

        const refresh = async () => {
            clearTimeout(pollTimer)
            pollTimer = setTimeout(refresh, POLL_INTERVAL_MS)
            request?.abort()
            const controller = new AbortController()
            request = controller
            setState((current) => ({ status: "loading", updated: current.updated, data: current.data }))
            try {
                const result = await quota.read({}, {
                    location: api.location ?? api.data.location.default(),
                    signal: controller.signal,
                }) as QuotaResult
                if (controller.signal.aborted) return
                setVisible(result.connected)
                // Keep a provider's last numbers on screen while it reports an error. Countdowns tick
                // from `updated`, so shift the kept resets to the new timestamp.
                const { data: previous = [], updated: previousUpdated } = state()
                const updated = Date.now()
                const elapsed = previousUpdated === undefined ? 0 : Math.floor((updated - previousUpdated) / 1000)
                const providers = result.providers.map((provider) => provider.error && provider.entries.length === 0
                    ? { ...provider, entries: (previous.find((cached) => cached.id === provider.id)?.entries ?? []).map((entry) =>
                        entry.reset === undefined ? entry : { ...entry, reset: Math.max(0, entry.reset - elapsed) }) }
                    : provider)
                setState({ status: "ok", data: providers, updated })
            } catch {
                if (controller.signal.aborted) return
                setVisible(true)
                setState((current) => ({
                    status: "error",
                    data: current.data,
                    updated: current.updated ?? Date.now(),
                    message: "Unable to load quota usage; check the quota server plugin and provider connections",
                }))
            }
        }

        const removeSlot = api.ui.slot({
            append: "sidebar.content",
            render: () => <Show when={visible()}><QuotaUsagePanel api={api} state={state} /></Show>,
        })
        const openQuota = () => {
            api.ui.dialog.show(() => (
                <box flexDirection="column">
                    <box flexDirection="row" alignItems="center" gap={2} paddingX={3} paddingY={1} backgroundColor={api.theme.background.raised.base}>
                        <text fg={api.theme.text.base} attributes={BOLD}>Quota Remaining</text>
                        <text fg={api.theme.text.muted} flexGrow={1} truncate wrapMode="none">Updated {formatUpdatedAt(state().updated)}</text>
                        <text fg={api.theme.text.muted} onMouseUp={() => api.ui.dialog.clear()}>esc</text>
                    </box>
                    <scrollbox height={quotaBodyRows(state())} maxHeight={Math.max(6, Math.floor(api.renderer.height * 0.6))} backgroundColor={api.theme.background.raised.high}>
                        <box paddingX={3} paddingY={1} flexShrink={0}>
                            <QuotaUsagePanel api={api} state={state} inDialog />
                        </box>
                    </scrollbox>
                </box>
            ))
            api.ui.dialog.set({ size: "medium", centered: true })
        }
        api.keymap.layer(() => ({
            mode: "global",
            commands: [
                { id: "quota-usage.open", title: "Show quota remaining", enabled: visible, bind: "<leader>p", palette: true, run: openQuota },
                { id: "quota-usage.refresh", run: refresh },
            ],
            bindings: ["quota-usage.open"],
        }))
        const removeFooter = api.ui.slot({
            append: "prompt.footer.status",
            render: () => (
                <Show when={visible()}>
                    <text fg={api.theme.text.muted} wrapMode="none" truncate onMouseUp={openQuota}>{quotaSummary(state())}</text>
                </Show>
            ),
        })
        const unsubscribe = api.data.listen(({ details: event }) => {
            if (event.type !== "session.execution.succeeded" &&
                event.type !== "session.execution.failed" &&
                event.type !== "session.execution.interrupted") return
            if (event.type === "session.execution.interrupted" && event.data.reason === "shutdown") return
            const sessionID = event.data.sessionID
            if (!api.data.session.get(sessionID)?.parentID) void refresh()
        })
        const unsubscribeCredentials = api.data.on("credential.switched", () => void refresh())
        void refresh()
        return () => {
            clearTimeout(pollTimer)
            request?.abort()
            unsubscribe()
            unsubscribeCredentials()
            removeFooter()
            removeSlot()
        }
    },
})

function quotaBodyRows(state: UsageState) {
    const providers = state.data ?? []
    const labelled = providers.length > 1
    const rows = providers.reduce((total, provider, index) => total
        + Number(labelled) + Number(labelled && index > 0) + Number(provider.error !== undefined)
        + provider.entries.reduce((sum, entry) => sum + 1 + Number(entry.progress !== undefined)
            + Number(entry.reset !== undefined) + Math.min(entry.expiries?.length ?? 0, 5), 0), 0)
    return 2 + Math.max(1, rows) + (state.status === "error" ? 2 : 0)
}

function quotaSummary(state: UsageState) {
    if (state.status === "error") return "Quota unavailable ›"
    const providers = (state.data ?? [])
        .map((provider) => ({ provider, windows: provider.entries.filter((entry) => entry.id === "primary" || entry.id === "secondary") }))
        .filter(({ windows }) => windows.length > 0)
    if (providers.length) {
        const labelled = providers.length > 1
        const width = labelled ? 5 : 8
        const limits = providers.map(({ provider, windows }, providerIndex) => (
            <span>{providerIndex ? " │ " : ""}{labelled ? `${provider.name} ` : ""}{windows.map((entry, index) => {
                const filled = Math.round(Math.max(0, Math.min(100, entry.remaining)) * width / 100)
                const color = entry.remaining > 80 ? TOKYO_NIGHT.blue : entry.remaining < 30 ? TOKYO_NIGHT.orange : TOKYO_NIGHT.purple
                return <span>{index ? " · " : ""}{Math.round(entry.remaining)}% <span style={{ fg: color }}>{"█".repeat(filled)}{"░".repeat(width - filled)}</span></span>
            })}</span>
        ))
        return <span>Quota left: {limits} ›</span>
    }
    return state.status === "loading" ? "Quota loading…" : "Quota details ›"
}

function QuotaUsagePanel(props: { api: Plugin.Context; state: () => UsageState; inDialog?: boolean }) {
    const theme = props.api.theme
    const reviewReset = () => {
        if (props.inDialog) props.api.ui.dialog.clear()
        props.api.keymap.dispatch("local.redeem-reset.confirm")
    }
    const extraUsageColor = (entry: QuotaEntry) => {
        if (entry.id !== "extra-usage" || entry.progress === undefined) return undefined
        return quotaColor(entry.progress, 10, 25)
    }
    const countdown = (seconds: number) => {
        const remaining = createCountdown(seconds, props.state().updated ?? Date.now())
        return <span style={{ fg: quotaColor(remaining(), 86_400, 7 * 86_400) }}>{formatRelativeSeconds(remaining())}</span>
    }
    const providers = () => props.state().data ?? []
    const errorMessage = () => {
        const state = props.state()
        return state.status === "error" ? state.message : undefined
    }
    return (
        <box flexDirection="column">
            <Show when={!props.inDialog}>
                <box flexDirection="row">
                    <text fg={theme.text.base} attributes={BOLD}>Quota Remaining</text>
                    {props.state().status === "loading" ? <text fg={theme.text.feedback.info.base}> loading…</text> : null}
                </box>
                <text fg={theme.text.muted}>Updated {formatUpdatedAt(props.state().updated)}</text>
            </Show>
            {errorMessage() ? <text fg={theme.text.feedback.error.base}>{truncate(errorMessage() ?? "")}</text> : null}
            {providers().length === 0 ? <text fg={theme.text.muted}>Waiting for usage data…</text> : null}
            {providers().map((provider, providerIndex) => (
                <box flexDirection="column" marginTop={providers().length > 1 && providerIndex > 0 ? 1 : 0}>
                    {providers().length > 1 ? <text fg={theme.text.base} attributes={BOLD}>{provider.name}</text> : null}
                    {provider.error ? <text fg={theme.text.feedback.error.base}>{truncate(provider.error)}</text> : null}
                    {provider.entries.map((entry) => (
                        <box flexDirection="column">
                            <text fg={theme.text.muted}>{entry.name}: <span style={{ fg: extraUsageColor(entry) ?? theme.text.muted }}>{formatQuotaValue(entry)}</span></text>
                            {entry.progress !== undefined ? (
                                <box height={1} width="100%" backgroundColor={theme.background.raised.base}>
                                    {entry.progress > 0 ? <box height={1} width={`${entry.progress}%`} backgroundColor={extraUsageColor(entry) ?? theme.text.feedback.info.base} /> : null}
                                </box>
                            ) : null}
                            {entry.reset !== undefined ? <text fg={theme.text.muted}>  resets in {countdown(entry.reset)}</text> : null}
                            {entry.expiries?.slice(0, 4).map((seconds, index) => (
                                <box flexDirection="row" gap={1}>
                                    <text fg={theme.text.muted}>  • {countdown(seconds)}</text>
                                    {entry.id === "reset-credits" && index === 0 ? (
                                        <RedeemButton theme={theme} onClick={reviewReset} />
                                    ) : null}
                                </box>
                            ))}
                            {entry.expiries && entry.expiries.length > 4 ? <text fg={theme.text.muted}>  +{entry.expiries.length - 4} more</text> : null}
                        </box>
                    ))}
                </box>
            ))}
        </box>
    )
}

function RedeemButton(props: { theme: Plugin.Context["theme"]; onClick: () => void }) {
    let label: TextRenderable
    let pressed = false
    const underline = createTextAttributes({ underline: true })
    return (
        <text
            ref={(element: TextRenderable) => { label = element }}
            fg={props.theme.text.feedback.info.base}
            onMouseOver={() => { label.attributes = underline }}
            onMouseOut={() => {
                pressed = false
                label.attributes = 0
                label.fg = props.theme.text.feedback.info.base
            }}
            onMouseDown={(event) => {
                if (event.button !== MouseButton.LEFT) return
                pressed = true
                label.attributes = underline
                label.fg = "#ffffff"
            }}
            onMouseUp={(event) => {
                if (event.button !== MouseButton.LEFT || !pressed) return
                pressed = false
                label.fg = props.theme.text.feedback.info.base
                props.onClick()
            }}
        >[Redeem]</text>
    )
}

function formatQuotaValue(entry: QuotaEntry) {
    const window = entry.window ? ` (${entry.window})` : ""
    const info = entry.info ? ` ${entry.info}` : ""
    return truncate(`${entry.remaining}${entry.unit}${window}${info}`, 72 - entry.name.length - 2)
}

function formatRelativeSeconds(seconds: number) {
    seconds = Math.ceil(seconds)
    if (seconds <= 0) return "now"
    const minutes = Math.floor(seconds / 60)
    if (minutes === 0) return `${seconds}s`
    if (minutes < 10) return `${minutes}m ${seconds % 60}s`
    const hours = Math.floor(minutes / 60)
    const days = Math.floor(hours / 24)
    if (days > 0) return `${days}d ${hours % 24}h ${minutes % 60}m`
    if (hours > 0) return `${hours}h ${minutes % 60}m`
    return `${minutes}m`
}

function formatUpdatedAt(timestamp?: number) {
    if (!timestamp) return "never"
    return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
}

function truncate(value: string, maxLength = 80) {
    if (value.length <= maxLength) return value
    return `${value.slice(0, maxLength - 1)}…`
}
