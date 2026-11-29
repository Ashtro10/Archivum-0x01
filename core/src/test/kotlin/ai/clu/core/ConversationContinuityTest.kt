package ai.clu.core

import ai.clu.core.agent.AgentEvent
import ai.clu.core.agent.Continuation
import ai.clu.core.agent.TurnRequest
import ai.clu.core.config.Settings
import ai.clu.core.conversation.Role
import ai.clu.core.llm.*
import ai.clu.core.security.Actor
import ai.clu.core.tools.HttpResponse
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import java.io.File
import kotlin.test.*
import org.junit.jupiter.api.Test

/**
 * Phase 6: conversation continuity. The measured failure: "Tell me the names of all 20 Primarchs" → 11 names; "What
 * about the rest?" → an answer about power saving and charging stations from an earlier exchange in the same
 * conversation. Nothing here is specific to Primarchs: the same checks run on other lists and topics.
 */
class ConversationContinuityTest {
    private val owner = Actor.ownerInApp()
    private val eleven = "1. Lion El'Jonson 2. Fulgrim 3. Perturabo 4. Jaghatai Khan 5. Leman Russ 6. Rogal Dorn 7. Konrad Curze 8. Sanguinius 9. Ferrus Manus 10. Angron 11. Roboute Guilliman"
    private val nine = "12. Mortarion 13. Magnus 14. Horus 15. Lorgar 16. Vulkan 17. Corvus Corax 18. Alpharius Omegon 19. Corax's brother is not known\n20. Night Haunter is Konrad Curze"
    private fun say(core: CluCore, conv: String, text: String) = runBlocking { core.agent.respond(TurnRequest(conv, text, owner)).toList() }
    /** These tests are about continuity; a list of named things is researched first (ResearchPolicy), tested in DiagnosticRepairTest. */
    private fun CluCore.noAutoSearch() = apply { settings.set(Settings.SEARCH_AUTO, "explicit") }
    private fun reply(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.Done>().last().text
    private fun lastUser(e: ScriptedEngine) = e.prompts.last().last { it.role == "user" }.content

    @Test fun recognisesContinuationsAndNothingElse() {
        for (t in listOf("What about the rest?", "what about the others", "and the rest?", "continue", "go on", "keep going", "the remaining ones please",
            "ok, what about the other ones?", "You missed some", "finish the list", "and the others?", "give me the rest"))
            assertTrue(Continuation.isContinuation(t), t)
        for (t in listOf("What about the rest of my day?", "what about tomorrow's weather", "continue the timer", "Tell me about Horus", "rest", "what is the rest mass of a proton"))
            assertFalse(Continuation.isContinuation(t), t)
    }

    @Test fun readsHowManyItemsARequestAsksForAndHowManyAnAnswerGave() {
        assertEquals(20, Continuation.requestedCount("Tell me the names of all 20 Primarchs."))
        assertEquals(5, Continuation.requestedCount("What are the top 5 films of 2024?"))
        assertEquals(10, Continuation.requestedCount("name ten rivers in India"))
        assertEquals(12, Continuation.requestedCount("list the 12 apostles"))
        assertEquals(7, Continuation.requestedCount("7 wonders of the ancient world"))
        assertNull(Continuation.requestedCount("remind me in 20 minutes"))
        assertNull(Continuation.requestedCount("what is 20 plus 3"))
        assertNull(Continuation.requestedCount("tell me about the Primarchs"))
        assertEquals(11, Continuation.items(eleven).size)
        assertEquals(3, Continuation.items("Here:\n1. Ganga\n2. Yamuna\n3) Godavari\nThat's it.").size)
        assertEquals(2, Continuation.items("- tea\n- coffee").size)
        assertEquals(0, Continuation.items("There are 20 of them and 11 are loyal.").size)
    }

    @Test fun theRestContinuesThePreviousAnswerNotAnOlderTopic() {
        val platform = TestPlatform(); val core = newCore(platform = platform).noAutoSearch()
        platform.fakeHttp.routes["srsearch="] = HttpResponse(200, """{"query":{"searchinfo":{"totalhits":1},"search":[{"title":"Charging station","snippet":"A charging station supplies electric power for electric vehicles; power saving mode extends battery life.","timestamp":"2025-10-01T10:00:00Z"}]}}""")
        val conv = core.conversations.create("t").id
        val e = ScriptedEngine().also { core.useEngine(it) }
        e.reply("Charging stations supply power to electric vehicles."); say(core, conv, "What is the latest on EV charging stations?")
        // The first answer stops at 11 (the continuation reply is withheld so the short list stays short).
        e.reply(eleven, "I'm not certain of the others."); say(core, conv, "Tell me the names of all 20 Primarchs.")
        e.reply("12. Mortarion 13. Magnus"); val ev = say(core, conv, "What about the rest?")
        val ctx = lastUser(e)
        assertContains(ctx, "continues your previous answer"); assertContains(ctx, "Tell me the names of all 20 Primarchs.")
        assertContains(ctx, "You listed"); assertContains(ctx, "numbered from 12")
        assertFalse("web.search" in ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool }, "a continuation is not a new search")
        // the history the model sees is in order and ends with the right exchange
        val p = e.prompts.last(); val users = p.filter { it.role == "user" }.map { it.content }
        assertTrue(users.dropLast(1).last().contains("Primarchs"), "the exchange before the follow-up is the Primarch one")
    }

    @Test fun aShortCountedListIsCompletedOnceWithoutInventing() {
        val core = newCore().noAutoSearch(); val conv = core.conversations.create("t").id
        val e = ScriptedEngine().also { core.useEngine(it) }
        e.reply(eleven, nine)
        val ev = say(core, conv, "Tell me the names of all 20 Primarchs.")
        assertContains(lastUser(e), "You listed 11 of the 20 items I asked for. Continue the numbered list from 12 to 20")
        assertContains(e.prompts.first().last().content, "list all 20, numbered", message = "the first request already asks for all 20")
        assertContains(e.prompts.first().last().content, "never invent items")
        assertTrue(Continuation.items(reply(ev)).size >= 19, "the stored answer has the full list: ${reply(ev)}")
        // a list that is complete is not continued
        e.reply("1. Ganga\n2. Yamuna\n3. Godavari"); val before = e.prompts.size
        say(core, conv, "name three rivers in India"); assertEquals(before + 1, e.prompts.size)
    }

    @Test fun otherTopicsAndListsWorkTheSameWay() {
        val core = newCore(); val conv = core.conversations.create("t").id
        core.conversations.addMessage(conv, Role.USER, "Give me the top 10 tips for better sleep")
        core.conversations.addMessage(conv, Role.ASSISTANT, "1. Keep a schedule\n2. Dim the lights\n3. No screens late\n4. Cool room")
        val e = ScriptedEngine().also { core.useEngine(it) }; e.reply("5. Exercise")
        say(core, conv, "and the others?")
        val ctx = lastUser(e); assertContains(ctx, "top 10 tips"); assertContains(ctx, "You listed 4 of the 10 requested"); assertContains(ctx, "(6 more)")
    }

    @Test fun theNewestMessagesReachTheModelInALongConversation() {
        val core = newCore(); val conv = core.conversations.create("long").id
        repeat(1100) { i -> core.conversations.addMessage(conv, if (i % 2 == 0) Role.USER else Role.ASSISTANT, "message number $i") }
        val m = core.conversations.messages(conv)
        assertEquals(1000, m.size); assertEquals("message number 1099", m.last().content); assertEquals("message number 100", m.first().content)
        assertTrue(m.zipWithNext().all { (a, b) -> a.createdAt <= b.createdAt }, "oldest first")
    }

    @Test fun conversationsAndFollowUpsSurviveARestart() {
        val dir = File.createTempFile("clu-cont", ".db").also { f -> listOf("", "-journal", "-wal", "-shm").forEach { File(f.path + it).deleteOnExit() } }
        val c1 = CluCore(JdbcDriver(dir.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_000_000L)).noAutoSearch()
        val conv = c1.conversations.create("before restart").id
        ScriptedEngine().also { c1.useEngine(it) }.reply(eleven, "I'm not certain of the others.")
        say(c1, conv, "Tell me the names of all 20 Primarchs."); c1.shutdown()
        val c2 = CluCore(JdbcDriver(dir.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_100_000L))
        assertTrue(c2.conversations.list().any { it.id == conv }, "the conversation is still listed")
        assertTrue(c2.conversations.messages(conv).any { it.content.contains("Roboute Guilliman") }, "and its messages are stored")
        val e = ScriptedEngine().also { c2.useEngine(it) }; e.reply("12. Mortarion")
        say(c2, conv, "What about the rest?")
        assertContains(lastUser(e), "Tell me the names of all 20 Primarchs."); assertTrue(e.prompts.last().any { it.content.contains("Roboute Guilliman") })
    }

    @Test fun earlierMessagesAreRecalledWhenTrimmedAndOtherConversationsOnlyWhenAskedFor() {
        val core = newCore(); val e = ScriptedEngine(ctx = 6000).also { core.useEngine(it) }
        // another conversation holds a fact; an unrelated question must not pull it in
        val other = core.conversations.create("Gym").id
        core.conversations.addMessage(other, Role.USER, "My gym locker code is 4917, keep that in mind"); core.conversations.addMessage(other, Role.ASSISTANT, "Noted.")
        val conv = core.conversations.create("today").id
        e.reply("It is a planet."); say(core, conv, "What is Jupiter?")
        assertFalse(e.prompts.last().any { "4917" in it.content }, "other conversations are not mixed in")
        e.reply("Your locker code was 4917."); val ev = say(core, conv, "Remember when I told you my gym locker code?")
        assertTrue(e.prompts.last().any { "4917" in it.content && "conversation \"Gym\"" in it.content }, "an explicit reference recalls the other conversation, labelled")
        assertTrue(ev.any { it is AgentEvent.Status && it.text.startsWith("Recalled") }, "the owner sees that older messages were retrieved")
        // the same conversation, after its start was trimmed out of a small window
        val long = core.conversations.create("long").id
        core.conversations.addMessage(long, Role.USER, "The garage door code is 2580 and the spare key is under the blue pot"); core.conversations.addMessage(long, Role.ASSISTANT, "Got it.")
        repeat(120) { i -> core.conversations.addMessage(long, Role.USER, "filler question $i about the weekend plans and the weather and the shopping list")
            core.conversations.addMessage(long, Role.ASSISTANT, "filler answer $i " + "about plans and errands ".repeat(6)) }
        e.reply("ok"); say(core, long, "thanks")   // this turn trims the window
        e.reply("It was 2580."); say(core, long, "what was the garage door code?")
        assertFalse(e.prompts.last().any { it.role != "user" && "2580" in it.content }, "the code itself was trimmed out of the history window")
        assertTrue(e.prompts.last().any { "2580" in it.content && "earlier in this conversation" in it.content }, "the trimmed part is searched")
    }

    @Test fun clearingConversationHistoryKeepsLongTermMemories() {
        val core = newCore()
        core.memories.save(ai.clu.core.memory.Memory(category = ai.clu.core.memory.MemoryCategory.PREFERENCE, title = "Tea", content = "I prefer green tea.", source = ai.clu.core.memory.MemorySource.OWNER_INSTRUCTION))
        val a = core.conversations.create("a").id; core.conversations.create("b"); core.conversations.addMessage(a, Role.USER, "hello")
        val routes = ai.clu.core.api.ConversationRoutes(core)
        val del = TestCall("/v1/conversations/$a", "DELETE"); assertTrue(routes.handle(del)); assertEquals(200, del.code)
        assertNull(core.conversations.list().firstOrNull { it.id == a })
        val refused = TestCall("/v1/conversations/clear", "POST"); routes.handle(refused); assertEquals(400, refused.code)
        val clear = TestCall("/v1/conversations/clear", "POST", kotlinx.serialization.json.buildJsonObject { put("confirm", kotlinx.serialization.json.JsonPrimitive(true)) })
        routes.handle(clear); assertEquals(200, clear.code)
        assertTrue(core.conversations.list(includeArchived = true).isEmpty()); assertEquals(1, core.memories.count())
    }

    /** With a 40 000-token window and the real reply reservation, every prompt (history, memories, search results, the message) fits. */
    @Test fun everyPromptFitsTheWindowWithItsReplyReserved() {
        for (ctx in listOf(1600, 8192, 40000)) {
            val core = newCore(); core.settings.set(Settings.MAX_TOKENS, 400)
            val e = ScriptedEngine(ctx = ctx).also { core.useEngine(it) }
            val conv = core.conversations.create("x").id
            repeat(ctx / 60) { i -> core.conversations.addMessage(conv, Role.USER, "question $i " + "word ".repeat(40)); core.conversations.addMessage(conv, Role.ASSISTANT, "answer $i " + "text ".repeat(60)) }
            e.reply("fine"); say(core, conv, "and what do you think now?")
            val p = e.prompts.last(); assertTrue(e.countTokens(p) + 400 <= ctx, "ctx $ctx: ${e.countTokens(p)} + 400")
            assertEquals("system", p.first().role); assertEquals("user", p.last().role); assertContains(p.last().content, "what do you think now")
        }
    }

    /** The real tokenizer (llama.cpp, tiny model): a request for 40 000 tokens loads what the model allows and says so. */
    @Test fun fortyThousandRequestedTheModelsTrainedLengthLoaded() {
        val lib = File(System.getProperty("clu.nativeLib", "../native/build/host/libclu_llama.so")); val model = File(System.getProperty("clu.testModel", "../native/build/test/tiny.gguf"))
        org.junit.jupiter.api.Assumptions.assumeTrue(lib.exists() && model.exists(), "native test artifacts missing")
        val core = newCore(); core.settings.set(Settings.LOAD_ON_START, false)
        assertEquals(40000, core.settings.int(Settings.CONTEXT_LENGTH))
        core.settings.set(Settings.MODEL_ACTIVE, core.models.register(model).id)
        val engine = runBlocking { core.llm.loadIfNeeded() }!!
        val trained = ai.clu.core.llm.GgufReader.read(model).contextLength.toInt()
        assertEquals(minOf(40000, trained), core.llm.state.value.contextSize, "effective context = the model's trained length")
        // the tokenizer count is exactly what the model then processes
        val msgs = listOf(ChatMessage("system", "You are Clu."), ChatMessage("user", "Tell me the names of all 20 Primarchs."))
        val counted = engine.countTokens(msgs)
        val r = engine.generate(msgs, GenParams(maxTokens = 4, temperature = 0f)) {}
        assertEquals(counted, r.stats.promptTokens, "token count = tokens processed")
        runBlocking { core.llm.unload() }
    }
}

/** A minimal ApiCall for route tests. */
class TestCall(path: String, method: String, body: kotlinx.serialization.json.JsonObject = kotlinx.serialization.json.JsonObject(emptyMap())) : ai.clu.core.api.ApiCall(path, method, body) {
    var code = 0; var out: kotlinx.serialization.json.JsonElement? = null
    override fun send(code: Int, body: kotlinx.serialization.json.JsonElement) { this.code = code; out = body }
    override fun header(name: String): String? = null
    override val rawQuery: String? get() = null
}
