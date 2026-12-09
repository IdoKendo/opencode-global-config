import { Plugin } from "@opencode/plugin/tui"
import type { OptimizedBuffer } from "@opentui/core"

const decoder = new TextDecoder()

// Only join words across a single space, so terminal padding stays in place.
const runs = /[\u0590-\u05ff](?:[\u0590-\u05ff.,!?:;'"]| (?=[\u0590-\u05ff]))*/gu
const graphemes = new Intl.Segmenter("he", { granularity: "grapheme" })

export default Plugin.define({
    id: "hebrew-rtl",
    setup({ renderer }) {
        function display(buffer: OptimizedBuffer) {
            const text = decoder.decode(buffer.getRealCharBytes(true))
            if (!/[\u0590-\u05ff]/u.test(text)) return
            for (const [y, line] of buffer.getSpanLines().entries()) {
                let x = 0
                for (const span of line.spans) {
                    for (const match of span.text.matchAll(runs)) {
                        const prefix = buffer.encodeUnicode(span.text.slice(0, match.index))
                        const offset = prefix.data.reduce((width, glyph) => width + glyph.width, 0)
                        buffer.freeUnicode(prefix)
                        const visual = Array.from(graphemes.segment(match[0])).reverse()
                        for (const [i, glyph] of visual.entries()) {
                            const column = x + offset + i
                            if (glyph.segment === " ") {
                                buffer.setCell(column, y, " ", span.fg, span.bg, span.attributes)
                            } else {
                                buffer.drawText(glyph.segment, column, y, span.fg, span.bg, span.attributes)
                            }
                        }
                    }
                    x += span.width
                }
            }
        }
        renderer.addPostProcessFn(display)
        renderer.requestRender()
        return () => {
            renderer.removePostProcessFn(display)
            renderer.requestRender()
        }
    },
})
