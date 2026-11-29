package ai.clu.core.agent

import ai.clu.core.llm.GenerationMeter

/**
 * Where one request's time went, stage by stage, measured as it runs (Diagnostics; stored with the reply as
 * `stage_*` stats). Every figure is a measured duration; nothing is estimated:
 *
 * * `received → routed`: reading the message against the conversation, memory recall, routing (code only);
 * * model selection / loading (`stage_model_ms`): waiting for `inference.select()`, which loads the model if needed;
 * * memory and prompt construction (`stage_memory_ms`, `stage_prompt_ms`);
 * * planner (`stage_planner_ms`): grammar-constrained calls (planning, intent checks);
 * * tools and search (`stage_tools_ms`): from each ToolStarted to its ToolFinished;
 * * per answer call: waiting for the model thread (`stage_queue_ms`), prompt processing (`stage_prefill_ms`),
 *   generation (`stage_generation_ms`) and hidden reasoning tokens the model wrote (`stage_reasoning_tokens`);
 * * first visible text (`stage_first_text_ms`, from the request), and delivery (`stage_delivery_ms`: after the last
 *   model call until the reply was stored and sent).
 *
 * The "model" figure the console showed earlier was only model selection; on a loaded model it is a few ms, while the
 * request spends its time in search, prompt processing and generation — this records each of them.
 */
class TurnTimeline(private val meter: GenerationMeter?) {
    private val t0 = System.nanoTime()
    private val mark = meter?.mark() ?: 0L
    private val toolStart = HashMap<String, Long>()
    @Volatile var toolsMs = 0.0; private set
    @Volatile private var firstTextNs = 0L
    @Volatile var modelMs = 0.0
    @Volatile var memoryMs = 0.0
    @Volatile var promptMs = 0.0
    private val tools = mutableListOf<String>()

    private fun ms(from: Long, to: Long = System.nanoTime()) = (to - from) / 1e6

    fun onEvent(e: AgentEvent) {
        when (e) {
            is AgentEvent.ToolStarted -> synchronized(toolStart) { toolStart[e.tool] = System.nanoTime() }
            is AgentEvent.ToolFinished -> synchronized(toolStart) { toolStart.remove(e.tool)?.let { val d = ms(it); toolsMs += d; tools += "${e.tool} ${d.toLong()}ms" } }
            is AgentEvent.Text -> if (firstTextNs == 0L && e.delta.isNotBlank()) firstTextNs = System.nanoTime()
            else -> {}
        }
    }

    /** The stage figures for a request ending now. */
    fun stages(): Map<String, Double> {
        val end = System.nanoTime()
        val calls = meter?.since(mark).orEmpty()
        val answer = calls.filter { it.kind == "answer" }; val structured = calls.filter { it.kind == "structured" }
        val out = linkedMapOf(
            "stage_total_ms" to ms(t0, end),
            "stage_model_ms" to modelMs,
            "stage_memory_ms" to memoryMs,
            "stage_prompt_ms" to promptMs,
            "stage_planner_ms" to structured.sumOf { it.wallMs },
            "stage_planner_calls" to structured.size.toDouble(),
            "stage_tools_ms" to toolsMs,
            "stage_answer_calls" to answer.size.toDouble(),
            "stage_queue_ms" to answer.sumOf { it.queueMs },
            "stage_prefill_ms" to answer.sumOf { it.promptMs },
            "stage_prompt_tokens" to answer.sumOf { it.promptTokens }.toDouble(),
            "stage_new_tokens" to answer.sumOf { it.newTokens }.toDouble(),
            "stage_generation_ms" to answer.sumOf { it.generateMs },
            "stage_generated_tokens" to answer.sumOf { it.generatedTokens }.toDouble(),
            "stage_reasoning_tokens" to calls.sumOf { it.reasoningTokens }.toDouble(),
        )
        if (firstTextNs != 0L) out["stage_first_text_ms"] = ms(t0, firstTextNs)
        calls.maxOfOrNull { it.endedAtNs }?.takeIf { it > t0 }?.let { out["stage_delivery_ms"] = ms(it, end) }
        // what no stage above accounts for (routing, recall, grounding checks, storing)
        val accounted = modelMs + memoryMs + promptMs + calls.sumOf { it.wallMs } + toolsMs
        out["stage_other_ms"] = (ms(t0, end) - accounted).coerceAtLeast(0.0)
        return out
    }

    fun toolLog(): List<String> = synchronized(toolStart) { tools.toList() }

    companion object {
        /** A one-line summary for the diagnostics log. */
        fun summary(s: Map<String, Double>): String = listOf("total" to "stage_total_ms", "model" to "stage_model_ms", "memory" to "stage_memory_ms",
            "prompt" to "stage_prompt_ms", "planner" to "stage_planner_ms", "tools" to "stage_tools_ms", "queue" to "stage_queue_ms",
            "prefill" to "stage_prefill_ms", "first text" to "stage_first_text_ms", "generation" to "stage_generation_ms", "delivery" to "stage_delivery_ms",
            "other" to "stage_other_ms").mapNotNull { (n, k) -> s[k]?.let { "$n ${it.toLong()} ms" } }.joinToString(", ") +
            (s["stage_reasoning_tokens"]?.takeIf { it > 0 }?.let { ", reasoning tokens ${it.toInt()}" } ?: "")
    }
}
