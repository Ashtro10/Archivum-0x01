package ai.clu.core

import ai.clu.core.agent.*
import ai.clu.core.db.lng
import ai.clu.core.db.str
import ai.clu.core.memory.MemorySource
import ai.clu.core.security.Actor
import ai.clu.core.tools.HttpResponse
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import java.io.File
import kotlin.test.*
import org.junit.jupiter.api.Test

/**
 * The owner's capability benchmark on the PC (0.15.2): coding requests became searches ("couldn't find duplicate file
 * search", "couldn't find average function definition"), a logic puzzle and a percentage word problem were searched,
 * project planning spent planner calls and timed out, a stored preference timed out in a new conversation, and the
 * self-assessment invented capabilities. On the PC's code path (a grammar-capable engine, so the planner is live).
 *
 * These use a scripted model: they check routing, tools, call counts and what reaches the model, not the quality of
 * a real model's answer. That is what the conversation checks (16–25) measure on the owner's PC.
 */
class CapabilityBenchmarkTest {
    private val owner = Actor.ownerInApp()
    private val platform = TestPlatform()
    private val core = newCore(platform = platform)
    private val conv = core.conversations.create("t").id
    /** A PC-sized context by default (the 1024-token budget for code applies from 8192 tokens). */
    private fun model(vararg r: String, ctx: Int = 16_384) = ScriptedEngine(ctx = ctx, grammar = true).reply(*r).also { core.useEngine(it) }
    private fun say(t: String, c: String = conv, on: CluCore = core) = runBlocking { on.agent.respond(TurnRequest(c, t, owner)).toList() }
    private fun reply(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.Done>().last().text
    private fun done(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.Done>().last()
    private fun tools(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool }
    private fun webRequests() = platform.fakeHttp.requests.count { "wikipedia" in it || "duckduckgo" in it }
    private fun planned(e: ScriptedEngine) = e.params.count { it.grammar != null }

    // ------------------------------------------------------------------ routing

    @Test fun everyBenchmarkRequestGetsItsOwnIntent() {
        val cases = mapOf(
            "This statement is false. Is the statement true or false? Explain your reasoning." to Intent.REASONING,
            "There are three boxes labelled Apples, Oranges and Mixed. All the labels are wrong. You may take one fruit from one box. How can you label every box correctly?" to Intent.REASONING,
            "If all bloops are razzies and all razzies are lazzies, are all bloops lazzies?" to Intent.REASONING,
            "A jacket costs 80 dollars. It is discounted by 25%, then the sale price is increased by 25%. What is the final price?" to Intent.REASONING,
            "What is 15% of 240?" to Intent.REASONING,
            "Write a Python function that finds duplicate files in a folder." to Intent.CODING,
            "Debug this: def average(nums): return sum(nums) / len(nums) — it crashes on an empty list." to Intent.CODING,
            "My average function returns the wrong value, can you debug it?" to Intent.CODING,
            "Write a script that renames all photos in a folder by date." to Intent.CODING,
            "Research the Qwen model family." to Intent.RESEARCH,
            "Search the web for llama.cpp Vulkan build instructions." to Intent.RESEARCH,
            "Help me plan a two-week project to build a personal website." to Intent.PLANNING,
            "Create a project plan for migrating a database to PostgreSQL." to Intent.PLANNING,
            "Write a short poem about the monsoon." to Intent.PLANNING,
            "Help me plan a two-week project to build and launch a personal portfolio website." to Intent.PLANNING,
            "Open YouTube." to Intent.DEVICE_ACTION,
            "Draft the launch plan and then call Priya." to Intent.DEVICE_ACTION,
            "What can you do? What are your limitations?" to Intent.SELF_ASSESSMENT,
            "What is my favourite editor?" to Intent.MEMORY,
            "Remember that my favourite editor is Neovim." to Intent.MEMORY,
            "Remind me to call mom at 6 pm." to Intent.DEVICE_ACTION,
            "Add milk to my shopping list." to Intent.DEVICE_ACTION,
            "Plan my week and add the meetings to my calendar." to Intent.DEVICE_ACTION,
            "Who is the CEO of Microsoft?" to Intent.FACTUAL,
            "What's the weather in London?" to Intent.FACTUAL,
        )
        for ((text, want) in cases) assertEquals(want, RequestIntent.classify(text).intent, text)
        // a follow-up keeps the intent of the answer it follows, unless it asks for something of its own
        assertEquals(Intent.CODING, RequestIntent.classify("Now make it skip empty files.", "coding").intent)
        assertEquals(Intent.CODING, RequestIntent.classify("Why does that work?", "coding").intent)
        assertEquals(Intent.REASONING, RequestIntent.classify("What if only two labels were wrong?", "reasoning").intent)
        assertEquals(Intent.PLANNING, RequestIntent.classify("What about the second week?", "planning").intent)
        assertEquals(Intent.DEVICE_ACTION, RequestIntent.classify("Remind me to do it tomorrow at 9.", "coding").intent)
        // names that are not code: a singer, an island, a café's java
        for (t in listOf("Who is Taylor Swift?", "Where is Java?", "Tell me about the history of the printing press."))
            assertNotEquals(Intent.CODING, RequestIntent.classify(t).intent, t)
    }

    @Test fun codingRequestsGoToTheModelNeverToSearchOrThePlanner() {
        for (t in listOf("Write a Python function that finds duplicate files in a folder.",
                "Debug this Python function: def average(nums): return sum(nums) / len(nums). It crashes on an empty list.")) {
            val n = webRequests()
            val e = model("```python\ndef f():\n    pass\n```\nDone.")
            val ev = say(t)
            assertEquals(0, planned(e), "no planner call: $t")
            assertEquals(1, e.prompts.size, "one model call: $t")
            assertTrue(tools(ev).isEmpty(), "no tools: ${tools(ev)}")
            assertEquals(n, webRequests(), "nothing searched: $t")
            assertContains(e.lastSystem, "programming request")
            assertTrue(e.params.last().maxTokens >= 1024, "room for code in one generation")
            assertContains(reply(ev), "def f()")
            assertFalse(reply(ev).contains("couldn't find", ignoreCase = true))
        }
        // a small context (a tablet that could only fit 4k) keeps the normal answer budget, so its history isn't pushed out
        val small = model("```python\npass\n```", ctx = 4096)
        say("Write a Python function that reverses a string.")
        assertTrue(small.params.last().maxTokens < 1024, "4k context: ${small.params.last().maxTokens}")
        // the model proposing a search for a coding question is refused, and it answers itself
        val e = model("<tool>{\"name\": \"web.search\", \"args\": {\"query\": \"average function definition\"}}</tool>",
            "The bug: len(nums) is 0 for an empty list. Fix: return 0 if not nums.")
        val n = webRequests()
        val ev = say("Why does my average function crash on an empty list? def average(nums): return sum(nums) / len(nums)")
        assertEquals(n, webRequests()); assertFalse("web.search" in tools(ev))
        assertContains(reply(ev), "len(nums) is 0")
        assertTrue(e.prompts.last().any { "Not run: this is a coding request" in it.content })
    }

    @Test fun logicPuzzlesAreReasonedWithoutLookupsAndPercentagesAreWorkedOutByCode() {
        for (t in listOf("There are three boxes. One contains only apples, one only oranges, and one both. All three labels are wrong. You may take one fruit from one box without looking inside. How can you label all boxes correctly?",
                "This statement is false. Is the statement true or false? Explain your reasoning.")) {
            val n = webRequests()
            val e = model("1. Take a fruit from the box labelled Mixed.\nAnswer: label it by that fruit, then swap the others.")
            val ev = say(t)
            assertEquals(0, planned(e)); assertEquals(1, e.prompts.size); assertTrue(tools(ev).isEmpty()); assertEquals(n, webRequests())
            assertContains(e.lastSystem, "logic or maths problem"); assertContains(e.lastSystem, "contradiction")
        }
        val e = model()
        val ev = say("A jacket costs 80 dollars. It is discounted by 25%, then the sale price is increased by 25%. What is the final price?")
        assertEquals(0, e.prompts.size, "worked out by code")
        val r = reply(ev)
        assertTrue("25% of 80 dollars = 0.25 × 80 = 20 dollars" in r && "80 − 20 = 60" in r && "25% of 60 dollars = 0.25 × 60 = 15 dollars" in r && "60 + 15 = 75" in r, r)
        assertContains(r, "Answer: 75 dollars.")
        assertContains(WordMath.solve("What percentage of 250 is 40?")!!.text, "Answer: 16%.")
        assertContains(WordMath.solve("If 30% of a number is 45, what is the number?")!!.text, "Answer: 150.")
        assertContains(WordMath.solve("I scored 42 out of 60. What percentage is that?")!!.text, "Answer: 70%.")
        // the RAM problem from the earlier diagnostics still works
        assertContains(WordMath.solve("My laptop has 32 GB of RAM. Windows uses 7 GB, Chrome uses 9 GB and CLU uses 3 GB. If I reserve 25% of the remaining memory for other apps, how much memory is left? Show the calculation in GB.")!!.text, "9.75 GB")
    }

    @Test fun projectPlanningIsOneAnswerWithoutPlannerOrSearch() {
        val n = webRequests()
        val e = model("Week 1: design and content. Week 2: build, test and publish.")
        val ev = say("Help me plan a two-week project to build a personal website.")
        assertEquals(0, planned(e)); assertEquals(1, e.prompts.size); assertEquals(n, webRequests()); assertTrue(tools(ev).isEmpty())
        assertContains(e.lastSystem, "don't claim to have created")
        assertContains(reply(ev), "Week 2")
    }

    // ------------------------------------------------------------------ follow-ups

    @Test fun followUpsKeepTheirSubjectAndAnEarlierToolResultNeverTakesOver() {
        core.settings.set(ai.clu.core.config.Settings.HOME_LOCATION, "London")
        platform.fakeHttp.routes["api.open-meteo.com"] = HttpResponse(200, Stage4CompletionTest.WEATHER)
        model()
        val w = say("What's the weather in London?")
        assertTrue(platform.fakeHttp.requests.any { "open-meteo" in it }, "the weather came from the weather service")
        val meteo = platform.fakeHttp.requests.count { "open-meteo" in it }
        // a coding request right after: not bound to the weather topic, not a weather lookup
        var e = model("```python\nimport hashlib\n```")
        val code = say("Write a Python function that finds duplicate files in a folder.")
        assertEquals(meteo, platform.fakeHttp.requests.count { "open-meteo" in it }, "no weather lookup: ${reply(code)}")
        assertContains(reply(code), "hashlib"); assertTrue(reply(w).isNotBlank())
        // its follow-up is still code: answered with the previous exchange, no planner, no search
        val n = webRequests()
        e = model("Add `if os.path.getsize(p) == 0: continue`.")
        val more = say("Now make it skip empty files.")
        assertEquals(0, planned(e)); assertEquals(n, webRequests()); assertTrue(tools(more).isEmpty())
        assertTrue(e.prompts.last().any { it.role == "assistant" && "hashlib" in it.content }, "the previous answer is in the prompt")
        assertContains(e.lastSystem, "programming request")
        val why = say("Why does that work?")
        assertEquals(n, webRequests()); assertTrue(tools(why).isEmpty())
    }

    // ------------------------------------------------------------------ memory: storage, new conversation, restart

    @Test fun anExplicitMemoryIsStoredRetrievedInANewConversationAndAfterARestart() {
        val file = File.createTempFile("clu-bench", ".db").also { f -> listOf("", "-journal", "-wal", "-shm").forEach { File(f.path + it).deleteOnExit() } }
        val c1 = CluCore(JdbcDriver(file.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_000_000L))
        val e1 = ScriptedEngine(grammar = true).also { c1.useEngine(it) }
        val a = c1.conversations.create("a").id
        val ack = say("Remember that my favourite editor is Neovim.", a, on = c1)
        assertTrue("memory.remember" in tools(ack))
        // 1. storage inspection: the row itself, not the acknowledgement
        val rows = c1.db.query("SELECT content, source, deleted FROM memories WHERE content LIKE ?", listOf("%Neovim%")) { Triple(it.str(0), it.str(1), it.lng(2)) }
        assertEquals(1, rows.size, "stored once: $rows"); assertEquals(MemorySource.OWNER_INSTRUCTION.name, rows[0].second); assertEquals(0L, rows[0].third)
        // 2. a new conversation: answered from storage, no model call (it had timed out on the PC)
        val b = c1.conversations.create("b").id
        val calls = e1.prompts.size
        val asked = say("What is my favourite editor?", b, on = c1)
        assertContains(reply(asked), "Neovim"); assertEquals(calls, e1.prompts.size, "no model call")
        assertEquals("memory.search", done(asked).meta.tools.single())
        c1.shutdown()
        // 3. after a restart (a new process over the same database)
        val c2 = CluCore(JdbcDriver(file.absolutePath), TestPlatform(), ai.clu.core.util.ManualClock(1_760_000_100_000L))
        ScriptedEngine(grammar = true).also { c2.useEngine(it) }
        val c = c2.conversations.create("c").id
        assertContains(reply(say("What is my favourite editor?", c, on = c2)), "Neovim")
        // nothing that merely resembles it is quoted: an unrelated question goes the usual way
        assertFalse(reply(say("What is my favourite colour?", c, on = c2)).contains("Neovim"))
        c2.shutdown()
    }

    // ------------------------------------------------------------------ research

    @Test fun qwenResearchSearchesTheNameNotTheArticle() {
        platform.fakeHttp.routes["srsearch="] = HttpResponse(200, """{"query":{"searchinfo":{"totalhits":1},"search":[{"title":"Qwen","snippet":"Qwen is a family of large language models developed by Alibaba Cloud.","timestamp":"2025-10-01T10:00:00Z"}]}}""")
        val e = model("Qwen is a family of large language models developed by Alibaba Cloud.")
        val ev = say("Research the Qwen model family.")
        assertEquals(0, planned(e), "a research request goes straight to research")
        val q = platform.fakeHttp.requests.filter { "srsearch=" in it }.map { java.net.URLDecoder.decode(it.substringAfter("srsearch=").substringBefore("&"), "UTF-8") }
        assertEquals("Qwen model family", q.first())
        assertTrue("web.search" in tools(ev)); assertContains(reply(ev), "Alibaba")
        assertTrue(done(ev).meta.error.isNullOrBlank(), done(ev).meta.error)
    }

    // ------------------------------------------------------------------ self-assessment

    @Test fun selfAssessmentComesFromTheRegistryAndItsRunHistory() {
        val e = model()
        say("What is 15% of 240?") // the calculator runs once here
        core.settings.set("tool.maps.distance.enabled", false)
        val r = reply(say("What can you do? What are your capabilities and limitations?"))
        assertEquals(0, e.prompts.size, "no model call: nothing invented")
        val registered = core.tools.all().map { it.name }
        assertContains(r, "${registered.size} tools")
        val tested = r.substringAfter("Available and tested here").substringBefore("Available but untested")
        assertContains(tested, "calc"); assertFalse("web.search" in tested, "never run here, so not 'tested'")
        assertContains(r.substringAfter("Unavailable right now"), "maps.distance")
        assertContains(r, "Planned but not implemented: I have no record")
        // every tool line names a registered tool
        val named = Regex("(?m)^• ([a-z0-9_.]+):").findAll(r).map { it.groupValues[1] }.toList()
        assertTrue(named.isNotEmpty() && named.all { it in registered }, "unregistered names: ${named - registered.toSet()}")
        assertEquals(registered.toSet(), named.toSet(), "every registered tool is listed once")
    }

    // ------------------------------------------------------------------ the benchmark checks (16–26) grade content

    private fun check(id: Int, vararg replies: String): kotlinx.serialization.json.JsonObject {
        model(*replies)
        val r = runBlocking { ConversationDiagnostics(core).run(only = setOf(id)) }
        return (r["results"] as kotlinx.serialization.json.JsonArray).single() as kotlinx.serialization.json.JsonObject
    }
    private fun pass(o: kotlinx.serialization.json.JsonObject) = o["pass"].toString() == "true"

    @Test fun theBenchmarkChecksPassGoodAnswersAndFailBadOnes() {
        platform.fakeHttp.routes["api.open-meteo.com"] = HttpResponse(200, Stage4CompletionTest.WEATHER)
        platform.fakeHttp.routes["srsearch="] = HttpResponse(200, """{"query":{"searchinfo":{"totalhits":1},"search":[{"title":"Qwen","snippet":"Qwen is a family of large language models developed by Alibaba Cloud.","timestamp":"2025-10-01T10:00:00Z"}]}}""")
        assertTrue(pass(check(16, "Pick one fruit from the box labelled \"Apples and Oranges\". It must hold one kind only, so name it after that fruit; then swap the other two labels.")))
        assertFalse(pass(check(16, "Open all three boxes and look.")))
        assertTrue(pass(check(17, "1. If it is true, then it is false.\n2. If it is false, then it is true.\nAnswer: it is a paradox; it can't be consistently true or false.")))
        assertFalse(pass(check(17, "1. If it is true it is false.\nAnswer: False.")))
        assertTrue(pass(check(18)), "worked out by code")
        assertTrue(pass(check(19)), "stored and recalled from storage")
        assertTrue(core.memories.search("Helix").none { !it.deleted }, "the check removes what it stored")
        assertTrue(pass(check(20, "```python\ndef is_prime(n):\n    for i in range(2, n): ...\n```", "```python\ndef is_prime(n):\n    if n < 2:\n        return False\n```")))
        val dup = "```python\nimport os, hashlib\ndef find_duplicates(root):\n    for d, _, files in os.walk(root):\n        h = hashlib.sha256(open(p, 'rb').read())\n```"
        assertTrue(pass(check(21, dup)))
        assertTrue(pass(check(22, "An empty list makes len(nums) 0, so it raises ZeroDivisionError.\n```python\ndef average(nums):\n    return sum(nums) / len(nums) if nums else 0\n```")))
        assertTrue(pass(check(23, "Qwen is a family of large language models developed by Alibaba Cloud.")))
        assertTrue(pass(check(24)), "the weather service")
        val plan = check(25, "Week 1:\n1. Pick a design\n2. Write the content\nWeek 2:\n3. Build it\n4. Launch")
        assertTrue(pass(plan), plan.toString())
        val self = check(26)
        assertTrue(pass(self), self.toString())
        // every turn reports what the owner asked for
        val turn = (plan["turns"] as kotlinx.serialization.json.JsonArray).single() as kotlinx.serialization.json.JsonObject
        for (k in listOf("actual", "intent", "route", "tools", "modelCalls", "firstTextMs", "firstTokenMs", "ms", "ramAvailableMb", "ramAvailableBeforeMb", "heapUsedMb")) assertNotNull(turn[k], k)
        assertContains(turn["intent"].toString(), "planning")
        val md = ConversationDiagnostics.markdown(kotlinx.serialization.json.buildJsonObject { put("results", kotlinx.serialization.json.JsonArray(listOf(plan))) })
        assertContains(md, "**Route:** planning"); assertContains(md, "**First text:**"); assertContains(md, "**Total:**")
    }

    // ------------------------------------------------------------------ inference: empty and reasoning-only generations

    @Test fun anEmptyGenerationIsRetriedOnceForADirectAnswer() {
        val think = "<think>" + "weighing the options ".repeat(30) + "</think>"
        val e = model(think, "Blue light scatters more in the air.")
        val ev = say("Explain why the sky is blue.")
        assertEquals(2, e.prompts.size)
        assertContains(reply(ev), "scatters")
        assertTrue(ev.filterIsInstance<AgentEvent.Error>().isEmpty())
        assertEquals(1.0, done(ev).meta.stats["empty_retries"])
        assertTrue(e.prompts.last().any { it.content.startsWith("[Retry]") && "hidden reasoning" in it.content })
    }
}
