package ai.clu.core

import ai.clu.core.agent.*
import ai.clu.core.conversation.Role
import ai.clu.core.llm.*
import ai.clu.core.security.Actor
import ai.clu.core.tools.HttpResponse
import ai.clu.core.tools.ToolResult
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import java.io.File
import kotlin.test.*
import org.junit.jupiter.api.Test

/**
 * The owner's second diagnostic run on the PC (0.15.0): follow-ups that lost the thread, an unrelated search taking
 * over a later question, a clear product name asked for again, a stored preference that had to survive a new
 * conversation and a restart, empty replies without a reason, and stage timings. All on the PC's code path (a
 * grammar-capable engine).
 */
class DiagnosticFollowUpTest {
    private val owner = Actor.ownerInApp()
    private val platform = TestPlatform()
    private val core = newCore(platform = platform)
    private val conv = core.conversations.create("t").id
    private fun model(vararg r: String) = ScriptedEngine(grammar = true).reply(*r).also { core.useEngine(it) }
    private fun say(t: String, c: String = conv, voice: Boolean = false, on: CluCore = core) = runBlocking { on.agent.respond(TurnRequest(c, t, owner, viaVoice = voice)).toList() }
    private fun reply(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.Done>().last().text
    private fun tools(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool }
    private fun queries(from: Int) = platform.fakeHttp.requests.drop(from).filter { "srsearch=" in it }
        .map { java.net.URLDecoder.decode(it.substringAfter("srsearch=").substringBefore("&"), "UTF-8") }
    private fun wiki(title: String, snippet: String) = HttpResponse(200, """{"query":{"searchinfo":{"totalhits":1},"search":[{"title":"$title","snippet":"$snippet","timestamp":"2025-10-01T10:00:00Z"}]}}""")
    private val primarchs = wiki("Primarch", "In Warhammer 40,000 the Primarchs led the Space Marine Legions. Horus, Fulgrim, Perturabo, Angron, Mortarion, Magnus, Lorgar, Konrad Curze and Alpharius betrayed the Imperium in the Horus Heresy; Lion El'Jonson, Rogal Dorn, Sanguinius, Roboute Guilliman, Leman Russ, Vulkan, Corvus Corax, Jaghatai Khan and Ferrus Manus stayed loyal.")

    // ------------------------------------------------------------------ C: continuity, no hijacking

    @Test fun anEarlierSearchNeverTakesOverAQuestionThatNamesItsOwnSubject() {
        // measured before the fix: "Ollama Windows names all Primarchs Legions" ("their" was read as referring back)
        platform.fakeHttp.routes["srsearch="] = wiki("Ollama", "Ollama is software for running language models locally on Windows, macOS and Linux.")
        model("Ollama runs models locally.")
        say("What is the latest stable release of Ollama for Windows?")
        platform.fakeHttp.routes["srsearch="] = primarchs
        val n = platform.fakeHttp.requests.size
        model("Horus led the Luna Wolves; Rogal Dorn led the Imperial Fists.")
        say("Tell me the names of all the Primarchs and their Legions.")
        val q = queries(n)
        assertTrue(q.isNotEmpty() && q.none { "Ollama" in it }, "queries: $q")
        assertTrue(q.first().contains("Primarchs"))
    }

    @Test fun whichOnesWhatAboutAndTheRemainingOnesFollowThePreviousQuestion() {
        platform.fakeHttp.routes["srsearch="] = primarchs
        model("The Primarchs led the Legions: Horus, Fulgrim, Perturabo, Lion El'Jonson, Rogal Dorn and Sanguinius among them.")
        say("Tell me the names of all the Primarchs and their Legions.")
        var n = platform.fakeHttp.requests.size
        var e = model("Horus, Fulgrim, Perturabo, Angron, Mortarion, Magnus, Lorgar, Konrad Curze and Alpharius betrayed the Imperium.")
        val betrayed = say("Which ones betrayed?")
        assertTrue("web.search" in tools(betrayed)); val q1 = queries(n)
        assertTrue(q1.first().contains("Primarch") && q1.first().contains("betrayed"), "the follow-up is searched with the subject it refers to: $q1")
        assertTrue(e.prompts.last().any { it.role == "assistant" && "Primarchs led the Legions" in it.content }, "the previous answer is in the prompt")
        n = platform.fakeHttp.requests.size
        e = model("Lion El'Jonson, Rogal Dorn, Sanguinius, Roboute Guilliman, Leman Russ, Vulkan, Corvus Corax, Jaghatai Khan and Ferrus Manus stayed loyal.")
        val loyal = say("What about the loyalists?")
        val q2 = queries(n); assertTrue(q2.first().contains("Primarch") && q2.first().contains("loyalists"), "$q2")
        assertContains(reply(loyal), "Rogal Dorn")
        // a continuation is answered from the conversation, without searching again
        n = platform.fakeHttp.requests.size
        e = model("The others who stayed loyal were Vulkan and Corvus Corax.")
        val rest = say("List the remaining ones.")
        assertFalse("web.search" in tools(rest)); assertEquals(n, platform.fakeHttp.requests.size)
        assertContains(e.lastSystem, "continues your previous answer"); assertContains(e.lastSystem, "What about the loyalists?")
        // and "Which Primarchs betrayed the Imperium?" in full is researched about the Primarchs, not answered from memory
        assertEquals(ResearchPolicy.Kind.RESEARCH, ResearchPolicy.decide("Which Primarchs betrayed the Imperium?", 0).kind)
        assertEquals("Primarchs", ResearchPolicy.decide("Which Primarchs betrayed the Imperium?", 0).subject)
        // questions about the owner are never web questions
        assertNotEquals(ResearchPolicy.Kind.RESEARCH, ResearchPolicy.decide("Did I tell you about Riya?", 0).kind)
    }

    // ------------------------------------------------------------------ D: search

    @Test fun aClearTypedNameIsNeverAskedForAgainAndAFailedSearchSaysWhatWasTried() {
        platform.fakeHttp.routes["srsearch="] = wiki("Glass", "Glass is a non-crystalline solid.")
        model("I don't know.")
        val text = reply(say("What is the latest stable release of Ollama for Windows?"))
        assertFalse(Regex("(?i)spell|say .* again|repeat").containsMatchIn(text), text)
        assertContains(text, "I searched for"); assertContains(text, "Ollama")
        // by voice a name can be misheard: then asking again is right
        model("I don't know.")
        assertContains(reply(say("What is the latest stable release of Ollama for Windows?", voice = true)), "spell")
    }

    @Test fun aReleaseQuestionIsAboutTheProductResultsNeedNotRepeatThePlatform() {
        assertEquals("Ollama", ResearchPolicy.decide("What is the latest stable release of Ollama for Windows?", 0).subject)
        platform.fakeHttp.routes["srsearch="] = wiki("Ollama", "Ollama is open-source software for running large language models locally; version 0.12.6 was released in October 2025.")
        model("The latest Ollama version I found is 0.12.6, from October 2025.")
        val ev = say("What is the latest stable release of Ollama for Windows?")
        assertTrue(ev.filterIsInstance<AgentEvent.Done>().last().meta.sources.isNotEmpty(), "a result about Ollama counts even without the word Windows")
        assertContains(reply(ev), "0.12.6")
    }

    @Test fun aSearchThatFailsInTransitIsTriedOnceMore() = runBlocking {
        ResearchRunner.RETRY_DELAY_MS = 1
        var calls = 0
        val r = ResearchRunner { calls++; if (calls == 1) ToolResult.fail("The web search could not be completed: Wikipedia could not be reached (connection reset).")
            else ToolResult.ok("Ollama: software for local models.", data = kotlinx.serialization.json.buildJsonObject {
                put("results", kotlinx.serialization.json.buildJsonArray { add(kotlinx.serialization.json.buildJsonObject {
                    put("title", kotlinx.serialization.json.JsonPrimitive("Ollama")); put("url", kotlinx.serialization.json.JsonPrimitive("https://en.wikipedia.org/wiki/Ollama"))
                    put("snippet", kotlinx.serialization.json.JsonPrimitive("Ollama runs language models locally.")) }) }) }) }
        val o = r.research("Ollama", "Ollama")
        assertEquals(2, calls)
        assertTrue(o is ResearchOutcome.Found || o is ResearchOutcome.NothingFound, "retried, not failed: $o")
        // a failure that isn't transient is not retried
        calls = 0
        val r2 = ResearchRunner { calls++; ToolResult.fail("Web search is turned off in Settings.") }
        assertTrue(r2.research("Ollama", "Ollama") is ResearchOutcome.Failed); assertEquals(1, calls)
    }

    // ------------------------------------------------------------------ E: persistent memory

    @Test fun anExplicitPreferenceIsStoredAndRecalledInANewConversationAndAfterARestart() {
        for (t in listOf("Remember that I prefer temperatures in Celsius.", "Please remember: I prefer temperatures in Celsius", "Keep in mind that I prefer temperatures in Celsius",
                "I prefer temperatures in Celsius, remember that.", "Clu, don't forget that I prefer temperatures in Celsius"))
            assertEquals("memory.remember", IntentRouter.route(t)?.tool, t)
        assertNotEquals("memory.remember", IntentRouter.route("Don't forget to call mom at 6")?.tool)
        val file = File.createTempFile("clu-mem", ".db").also { f -> listOf("", "-journal", "-wal", "-shm").forEach { File(f.path + it).deleteOnExit() } }
        val c1 = CluCore(JdbcDriver(file.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_000_000L))
        val e1 = ScriptedEngine(grammar = true).also { c1.useEngine(it) }
        val a = c1.conversations.create("a").id
        val saved = say("Remember that I prefer temperatures in Celsius.", a, on = c1)
        assertTrue("memory.remember" in tools(saved)); assertEquals(0, e1.prompts.size, "saved directly, without model calls")
        val m = c1.memories.search("Celsius").singleOrNull() ?: fail("not stored: ${c1.memories.list().map { it.content }} reply=${reply(saved)}")
        assertEquals(ai.clu.core.memory.MemorySource.OWNER_INSTRUCTION, m.source)
        // a new conversation: its history has nothing about it, so the answer can only come from long-term memory
        val b = c1.conversations.create("b").id
        e1.reply("You prefer Celsius.")
        val asked = say("Which temperature unit do I prefer?", b, on = c1)
        assertFalse("weather" in reply(asked).lowercase(), "a preference question is not a weather question: ${reply(asked)}")
        assertTrue(e1.prompts.isNotEmpty(), "answered by the model with memory: tools ${tools(asked)}, reply ${reply(asked)}")
        assertTrue(e1.prompts.last().filter { it.role == "assistant" }.none { "Celsius" in it.content }, "not from this conversation's history")
        assertContains(e1.lastSystem, "I prefer temperatures in Celsius")
        c1.shutdown()
        // a restart: a new process state over the same database
        val c2 = CluCore(JdbcDriver(file.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_100_000L))
        val e2 = ScriptedEngine(grammar = true).reply("You prefer Celsius.").also { c2.useEngine(it) }
        val c = c2.conversations.create("c").id
        say("Which temperature unit do I prefer?", c, on = c2)
        assertContains(e2.lastSystem, "I prefer temperatures in Celsius")
    }

    // ------------------------------------------------------------------ A: stage timings, B: empty replies, cancellation

    @Test fun everyReplyCarriesItsStageTimings() {
        platform.fakeHttp.routes["srsearch="] = primarchs; platform.fakeHttp.delayMs = 40
        model("Horus, Fulgrim and Perturabo betrayed the Imperium.")
        val done = say("Tell me the names of all the Primarchs and their Legions.").filterIsInstance<AgentEvent.Done>().last()
        val st = done.meta.stats
        for (k in listOf("stage_total_ms", "stage_model_ms", "stage_memory_ms", "stage_prompt_ms", "stage_planner_ms", "stage_tools_ms", "stage_queue_ms",
                "stage_prefill_ms", "stage_generation_ms", "stage_reasoning_tokens", "stage_first_text_ms", "stage_delivery_ms", "stage_other_ms"))
            assertNotNull(st[k], k)
        assertTrue(st.getValue("stage_tools_ms") >= 40.0, "the search's time is the tools stage: $st")
        assertEquals(1.0, st["stage_answer_calls"]); assertEquals(0.0, st["stage_planner_calls"])
        assertTrue(st.getValue("stage_total_ms") >= st.getValue("stage_tools_ms"))
        // stored with the message, so the diagnostics can read it later
        assertNotNull(core.conversations.messages(conv).last { it.role == Role.ASSISTANT }.meta.stats["stage_tools_ms"])
    }

    @Test fun anEmptyReplyAlwaysSaysWhy() {
        // An empty generation is retried once (bounded), never more; still empty, it is an error with its cause.
        val e0 = model("", "")
        val ev = say("Explain why the sky is blue.")
        assertEquals(2, e0.prompts.size, "one retry, no more")
        val err = ev.filterIsInstance<AgentEvent.Error>().single()
        assertContains(err.text, "without writing anything")
        assertContains(ev.filterIsInstance<AgentEvent.Done>().last().meta.error, "ended its reply immediately")
        // reasoning and no answer, also on the retry: said so, with the reason recorded
        val think = "<think>" + "considering the chemistry of leaves ".repeat(20) + "</think>"
        model(think, think, think)
        val ev2 = say("Explain why leaves change colour.")
        val done2 = ev2.filterIsInstance<AgentEvent.Done>().last()
        if (done2.text.isBlank()) { assertContains(ev2.filterIsInstance<AgentEvent.Error>().single().text, "kept reasoning"); assertContains(done2.meta.error, "reasoning") }
        else fail("a reasoning-only reply must not become an answer: ${done2.text}")
    }

    /** Streams slowly until cancelled. */
    private class Slow : LlmEngine {
        override val id = "slow"; override val source = "local"; override val supportsGrammar = true
        override fun isReady() = true; override fun countTokens(messages: List<ChatMessage>) = messages.sumOf { it.content.length / 4 + 4 }
        override fun contextSize() = 8192; override fun cancel() {}
        val prompts = mutableListOf<List<ChatMessage>>()
        override fun generate(messages: List<ChatMessage>, params: GenParams, onText: (String) -> Unit) = generate(messages, params, CancelSignal(), onText)
        override fun generate(messages: List<ChatMessage>, params: GenParams, signal: CancelSignal, onText: (String) -> Unit): GenResult {
            prompts += messages
            if (messages.last().content.contains("Say OK")) { onText("OK."); return GenResult("OK.", GenStats(generatedTokens = 2, stopReason = "eog"), source) }
            val sb = StringBuilder()
            repeat(400) { if (signal.isCancelled) return GenResult(sb.toString(), GenStats(generatedTokens = it, stopReason = "cancelled"), source)
                Thread.sleep(10); val w = "word$it "; sb.append(w); onText(w) }
            return GenResult(sb.toString(), GenStats(generatedTokens = 400, stopReason = "max_tokens"), source)
        }
    }

    @Test fun aCancelledAnswerLeavesTheConversationWorking() {
        val e = Slow(); core.useEngine(e)
        val (stopped, next) = runBlocking {
            val long = async { core.agent.respond(TurnRequest(conv, "Write a detailed essay on the printing press.", owner)).toList() }
            delay(400); core.agent.cancel(null)
            long.await() to say("Say OK.")
        }
        assertTrue(stopped.filterIsInstance<AgentEvent.Done>().last().meta.interrupted, "the essay was stopped")
        assertEquals("OK.", reply(next), "the next request is answered normally")
        // the stored conversation is consistent: each owner message in order, the stopped reply marked as interrupted
        val msgs = core.conversations.messages(conv)
        assertEquals(listOf("Write a detailed essay on the printing press.", "Say OK."), msgs.filter { it.role == Role.USER }.map { it.content })
        msgs.filter { it.role == Role.ASSISTANT && it.content.startsWith("word") }.forEach { assertTrue(it.meta.interrupted) }
        assertEquals("OK.", msgs.last().content)
    }
}
