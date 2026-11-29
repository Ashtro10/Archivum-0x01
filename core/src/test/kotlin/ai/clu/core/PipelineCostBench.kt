package ai.clu.core

import ai.clu.core.agent.AgentEvent
import ai.clu.core.agent.TurnRequest
import ai.clu.core.config.Settings
import ai.clu.core.llm.*
import ai.clu.core.security.Actor
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test
import java.io.File

/** Opt-in (-Dclu.pipelineBench=out.jsonl; Diagnostic repair evidence): the owner's reported questions through the agent on a real llama.cpp engine; per turn, every model call. */
class PipelineCostBench {
    @Test fun bench() {
        val out = System.getProperty("clu.pipelineBench") ?: return
        val lib = File("../native/build/host/libclu_llama.so"); val model = File("../native/build/test/tiny.gguf")
        assumeTrue(lib.exists() && model.exists())
        LlamaBridge.load(lib.absolutePath)
        val real = LlamaEngine.load("tiny", model.absolutePath, LlamaConfig(contextLength = 8192, batchSize = 256, threads = 4, useMmap = true))
        data class C(val kind: String, val prompt: Int, val fresh: Int, val gen: Int, val promptMs: Double, val genMs: Double, val wall: Double)
        val calls = mutableListOf<C>()
        val metered = object : LlmEngine by real {
            override val supportsGrammar get() = real.supportsGrammar
            override fun generate(messages: List<ChatMessage>, params: GenParams, onText: (String) -> Unit) = run(params) { real.generate(messages, params, onText) }
            override fun generate(messages: List<ChatMessage>, params: GenParams, signal: CancelSignal, onText: (String) -> Unit) = run(params) { real.generate(messages, params, signal, onText) }
            fun run(p: GenParams, f: () -> GenResult): GenResult { val t = System.nanoTime(); val r = f()
                calls += C(if (p.grammar != null) "structured" else "answer", r.stats.promptTokens, r.stats.promptTokens - r.stats.reusedTokens, r.stats.generatedTokens, r.stats.promptMs, r.stats.generateMs, (System.nanoTime() - t) / 1e6); return r }
        }
        val core = newCore(); core.useEngine(metered); core.settings.set(Settings.MAX_TOKENS, 48)
        val conv = core.conversations.create("bench").id
        val qs = listOf("Tell me the names of all the Primarchs and their Legions.", "From Warhammer 40K.", "What about the rest?",
            "What is the latest stable release of Ollama for Windows?",
            "My laptop has 32 GB of RAM. Windows uses 7 GB, Chrome uses 9 GB and CLU uses 3 GB. If I reserve 25% of the remaining memory for other apps, how much memory is left? Show the calculation in GB.",
            "Summarise the benefits of walking in exactly three bullet points.", "Give me exactly four points on why sleep matters, numbered 1 to 4.", "Who wrote Pride and Prejudice?")
        File(out).printWriter().use { w ->
            for (q in qs) {
                calls.clear(); val t0 = System.nanoTime()
                val ev = runBlocking { core.agent.respond(TurnRequest(conv, q, Actor.ownerInApp())).toList() }
                val ms = (System.nanoTime() - t0) / 1e6
                val tools = ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool }
                val reply = ev.filterIsInstance<AgentEvent.Done>().lastOrNull()?.text.orEmpty().replace("\n", " ").take(90).replace("\"", "'")
                w.println("{\"q\":\"${q.take(50)}\",\"ms\":${ms.toLong()},\"calls\":${calls.size},\"structured\":${calls.count { it.kind == "structured" }},\"prompt\":${calls.sumOf { it.prompt }},\"fresh\":${calls.sumOf { it.fresh }},\"prefillMs\":${calls.sumOf { it.promptMs }.toLong()},\"genMs\":${calls.sumOf { it.genMs }.toLong()},\"tools\":\"${tools.joinToString()}\",\"reply\":\"$reply\"}")
            }
        }
        real.release()
    }
}
