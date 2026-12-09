import { Plugin } from "@opencode/plugin"
import type { SessionRequest } from "@opencode/plugin/promise/session"

const HEBREW_RTL_HISTORY = "hebrewRtlHistory"

export default Plugin.define({
    id: "hebrew-history-compat",
    async setup(ctx) {
        // Older sessions stored reversed user text. Restore it for model requests only.
        const restore = async (event: SessionRequest) => {
            if (!event.messages.some((message) => message.role === "user" && message.metadata?.[HEBREW_RTL_HISTORY])) return
            const history = await ctx.session.context({ sessionID: event.sessionID })
            event.messages = event.messages.map((message) => {
                if (message.role !== "user") return message
                const saved = message.metadata?.[HEBREW_RTL_HISTORY]
                if (!saved || typeof saved !== "object" || !("original" in saved) || !("display" in saved)) return message
                if (typeof saved.original !== "string" || typeof saved.display !== "string") return message

                const user = history.find((entry) => entry.id === message.id)
                if (user?.type !== "user") return message
                // V2 assembles resolved skills, user text, then file contents. Do not
                // restore matching Hebrew inside a skill or an attached document.
                const index = user.skills?.filter((skill) => skill.text !== undefined).length ?? 0
                const part = message.content[index]
                if (part?.type !== "text" || part.text !== saved.display) return message
                const content = [...message.content]
                content[index] = { ...part, text: saved.original }
                return { ...message, content }
            })
        }

        await ctx.session.hook("context", restore)
        await ctx.session.hook("compaction", restore)
        await ctx.session.hook("generate", restore)
    },
})
