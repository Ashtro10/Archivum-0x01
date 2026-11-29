package ai.clu.core.llm

import java.util.concurrent.ConcurrentLinkedDeque

/**
 * Every model call, measured where it happens: what it was for (a constrained "structured" call such as planning, or
 * an answer), how many prompt tokens it had and how many of them were new (not reused from the cache), and the time
 * spent processing the prompt and generating. Used by the conversation diagnostics to show where a turn's time goes
 * (on the owner's own hardware, with the owner's own model) instead of guessing.
 */
class GenerationMeter(private val keep: Int = 400) {
    data class Call(val seq: Long, val kind: String, val messages: Int, val promptTokens: Int, val newTokens: Int, val generatedTokens: Int,
                    val queueMs: Double, val promptMs: Double, val firstTokenMs: Double, val generateMs: Double, val wallMs: Double, val stopReason: String,
                    val reasoningTokens: Int = 0, val endedAtNs: Long = System.nanoTime())

    private val calls = ConcurrentLinkedDeque<Call>()
    @Volatile private var seq = 0L

    /** A mark to read the calls made after it with [since]. */
    fun mark(): Long = seq
    fun since(mark: Long): List<Call> = calls.filter { it.seq > mark }

    fun record(kind: String, messages: Int, st: GenStats, wallMs: Double) {
        val n = synchronized(this) { ++seq }
        calls.addLast(Call(n, kind, messages, st.promptTokens, (st.promptTokens - st.reusedTokens).coerceAtLeast(0), st.generatedTokens,
            st.queueMs, st.promptMs, st.firstTokenMs, st.generateMs, wallMs, st.stopReason, st.reasoningTokens))
        while (calls.size > keep) calls.pollFirst()
    }

    fun wrap(e: LlmEngine): LlmEngine = object : LlmEngine by e {
        override val supportsGrammar get() = e.supportsGrammar
        override fun generate(messages: List<ChatMessage>, params: GenParams, onText: (String) -> Unit): GenResult = timed(messages, params) { e.generate(messages, params, onText) }
        override fun generate(messages: List<ChatMessage>, params: GenParams, signal: CancelSignal, onText: (String) -> Unit): GenResult =
            timed(messages, params) { e.generate(messages, params, signal, onText) }
    }

    private inline fun timed(messages: List<ChatMessage>, params: GenParams, run: () -> GenResult): GenResult {
        val t0 = System.nanoTime()
        val r = run()
        record(if (params.grammar != null) "structured" else "answer", messages.size, r.stats, (System.nanoTime() - t0) / 1e6)
        return r
    }
}
