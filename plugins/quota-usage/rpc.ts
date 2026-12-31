import { Rpc } from "@opencode/plugin/rpc"

export const CLAUDE_POLL_MS = 5 * 60_000
export const OPENAI_POLL_MS = 3 * 60_000

export type QuotaEntry = {
    id: string
    name: string
    remaining: number
    unit: string
    progress?: number
    window?: string
    /** Time until the quota resets, in seconds. */
    reset?: number
    /** Time until each credit expires, in seconds. */
    expiries?: number[]
    info?: string
}

export type QuotaProviderID = "openai" | "claude"

export type QuotaProvider = {
    id: QuotaProviderID
    name: string
    entries: QuotaEntry[]
    /** Set when this provider's usage could not be loaded; never contains credentials or response bodies. */
    error?: string
}

export type QuotaResult = { connected: boolean; providers: QuotaProvider[] }

type IntegrationSummary = {
    id: string
    connections: readonly { type: string; method?: string }[]
}

/** Integrations whose usage the plugin can read, keyed by the provider shown in the UI. */
export const QUOTA_INTEGRATIONS: Record<QuotaProviderID, { integrationIDs: readonly string[]; methods: readonly string[] }> = {
    openai: { integrationIDs: ["openai", "codex"], methods: ["oauth"] },
    // The Claude Agent integration signs in through Claude Code's own login ("external" credential).
    claude: { integrationIDs: ["claude-agent"], methods: ["external"] },
}

export function connectedQuotaProviders(integrations: readonly IntegrationSummary[]): QuotaProviderID[] {
    return (Object.keys(QUOTA_INTEGRATIONS) as QuotaProviderID[]).filter((provider) => {
        const { integrationIDs, methods } = QUOTA_INTEGRATIONS[provider]
        return integrations.some((integration) =>
            integrationIDs.includes(integration.id) &&
            integration.connections.some((connection) =>
                connection.type === "credential" && methods.includes(connection.method ?? "")
            )
        )
    })
}

const entrySchema = {
    type: "object",
    properties: {
        id: { type: "string" },
        name: { type: "string" },
        remaining: { type: "number" },
        unit: { type: "string" },
        progress: { type: "number" },
        window: { type: "string" },
        reset: { type: "number" },
        expiries: { type: "array", items: { type: "number" } },
        info: { type: "string" },
    },
    required: ["id", "name", "remaining", "unit"],
    additionalProperties: false,
} as const

export const QuotaUsageRpc = Rpc.define({
    id: "local.quota-usage",
    methods: {
        read: {
            input: { type: "object", properties: { refreshOpenAI: { type: "boolean" } }, additionalProperties: false },
            output: {
                type: "object",
                properties: {
                    connected: { type: "boolean" },
                    providers: {
                        type: "array",
                        items: {
                            type: "object",
                            properties: {
                                id: { type: "string", enum: ["openai", "claude"] },
                                name: { type: "string" },
                                entries: { type: "array", items: entrySchema },
                                error: { type: "string" },
                            },
                            required: ["id", "name", "entries"],
                            additionalProperties: false,
                        },
                    },
                },
                required: ["connected", "providers"],
                additionalProperties: false,
            },
            errors: {
                unavailable: {
                    type: "object",
                    additionalProperties: false,
                },
            },
        },
    },
    events: {},
})
