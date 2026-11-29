package ai.clu.core

import ai.clu.core.agent.*
import ai.clu.core.config.Settings
import ai.clu.core.conversation.Role
import ai.clu.core.search.ReleaseLookup
import ai.clu.core.security.Actor
import ai.clu.core.tools.HttpResponse
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlin.test.*
import org.junit.jupiter.api.Test

/**
 * The failures the owner measured on the PC build, reproduced on the path the PC really takes: a grammar-capable engine
 * (llama.cpp), so the planner runs as it does there — the earlier tests used an engine without grammar support and never
 * exercised it. Each test names the reported failure it covers. Nothing here is specific to one question: the same
 * code paths are checked with other topics.
 */
class DiagnosticRepairTest {
    private val owner = Actor.ownerInApp()
    private val platform = TestPlatform()
    private val core = newCore(platform = platform)
    private val conv = core.conversations.create("t").id
    private fun model(vararg r: String) = ScriptedEngine(grammar = true).reply(*r).also { core.useEngine(it) }
    private fun say(t: String, c: String = conv) = runBlocking { core.agent.respond(TurnRequest(c, t, owner)).toList() }
    private fun reply(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.Done>().last().text
    private fun tools(ev: List<AgentEvent>) = ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool }
    private fun planning(e: ScriptedEngine) = e.params.count { it.grammar != null }
    private fun wiki(title: String, snippet: String) = HttpResponse(200, """{"query":{"searchinfo":{"totalhits":1},"search":[{"title":"$title","snippet":"$snippet","timestamp":"2025-10-01T10:00:00Z"}]}}""")

    // ------------------------------------------------------------------ P4 arithmetic

    @Test fun theRamQuestionIsCalculatedNotLookedUp() {
        // What the PC's planner did with it: "available memory" as a fact to look up (reproduced: "I couldn't find available memory. Nothing was changed.").
        val e = model("""{"kind":"question","goal":"available memory","lookup":["available memory"],"tools":["memory.search"]}""")
        val ev = say("My laptop has 32 GB of RAM. Windows uses 7 GB, Chrome uses 9 GB and CLU uses 3 GB. If I reserve 25% of the remaining memory for other apps, how much memory is left? Show the calculation in GB.")
        val text = reply(ev)
        assertContains(text, "32 − 7 − 9 − 3 = 13 GB"); assertContains(text, "25% of 13 GB = 0.25 × 13 = 3.25 GB"); assertContains(text, "13 − 3.25 = 9.75 GB")
        assertContains(text, "Answer: 9.75 GB.")
        assertTrue(tools(ev).none { it == "web.search" || it == "memory.search" }, "no search for a calculation: ${tools(ev)}")
        assertEquals(0, e.prompts.size, "worked out by code: no model call at all")
        assertFalse("Nothing was changed" in text)
    }

    @Test fun otherWordProblemsAreWorkedOutTheSameWayAndUnclearOnesAreNotGuessed() {
        assertEquals(2700.0, WordMath.solve("I have 5000 rupees. I spend 1200 rupees on groceries and 800 rupees on fuel. Then I save 10% of what is left. How much do I have left to spend?")!!.value)
        assertEquals(45.0, WordMath.solve("A tank holds 120 litres. 45 litres are used on Monday and 30 litres on Tuesday. How much is left?")!!.value)
        assertEquals(12.0, WordMath.solve("I ran 5 km on Monday and 7 km on Tuesday. How far in total?")!!.value)
        assertEquals("km", WordMath.solve("I ran 5 km on Monday and 7 km on Tuesday. How far in total?")!!.unit)
        // multiplication, mixed units: not guessed by the solver (the model works it out and the arithmetic is re-checked)
        assertNull(WordMath.solve("Each box has 12 apples and there are 5 boxes. How many apples in total?"))
        assertNull(WordMath.solve("My drive has 1 TB. Games use 300 GB. How much is left?"))
        // not calculations: lookups and actions with numbers
        assertFalse(WordMath.isCalculation("What is the latest Ollama release for Windows 11?"))
        assertFalse(WordMath.isCalculation("Remind me in 20 minutes to check the 3 GB download"))
        assertFalse(WordMath.isCalculation("Tell me about Warhammer 40K"))
        assertFalse(WordMath.isCalculation("am I free today at 10:20?"))
        assertFalse(WordMath.isCalculation("how much free time do I have between 2 pm and 5 pm?"))
    }

    @Test fun aCalculationTheSolverCantDoIsAnsweredByTheModelWithItsArithmeticRechecked() {
        val e = model("Each box has 12 apples, so 12 × 5 = 65 apples.\nAnswer: 65 apples.")
        val ev = say("Each box has 12 apples and there are 5 boxes. How many apples are there in total?")
        val text = reply(ev)
        assertContains(text, "12 × 5 = 60"); assertContains(text, "corrected")
        assertEquals(0, planning(e), "no planning call"); assertTrue(tools(ev).isEmpty())
        assertContains(e.lastSystem, "Do not search or use tools")
    }

    // ------------------------------------------------------------------ P5 latency: the planner

    @Test fun questionsAreAnsweredWithoutAPlanningCallButRequestsStillArePlanned() {
        for (q in listOf("Explain how vaccines train the immune system.", "Who wrote Pride and Prejudice?", "Summarise the benefits of walking in three bullet points.", "What do you mean?"))
            assertFalse(GoalEngine.needsPlanner(q), q)
        for (q in listOf("Can you nudge me to take my vitamins at 9 tonight?", "find out when the next marathon is and remind me", "Send Asha a note saying dinner at 8",
                "My sister's birthday is on 2 November and I always forget to call her", "Good morning! How's it going?", "add milk to the shopping list"))
            assertTrue(GoalEngine.needsPlanner(q), q)
        val e = model("Jane Austen wrote it, published in 1813.")
        reply(say("Who wrote Pride and Prejudice?"))
        assertEquals(1, e.prompts.size, "one model call (the answer)"); assertEquals(0, planning(e))
        val calls = core.generationMeter.since(0)
        assertEquals(listOf("answer"), calls.map { it.kind }, "the meter records what each call was for")
    }

    @Test fun aPlanThatOnlyLooksThingsUpIsResearchedNotRunAsAGoal() {
        platform.fakeHttp.routes["srsearch="] = wiki("Rust (programming language)", "Rust 1.80 was released in July 2024 by the Rust project.")
        model("""{"kind":"instruction","goal":"rust release","lookup":["latest Rust release"],"tools":["web.search"]}""", "The latest Rust release found is 1.80, from July 2024.")
        val ev = say("look up the newest Rust release for me")
        assertFalse("Nothing was changed" in reply(ev), reply(ev)); assertFalse("I couldn't finish" in reply(ev))
        assertTrue(core.goalEngine.recent(conv).isEmpty(), "no goal was started")
        assertTrue("web.search" in tools(ev))
    }

    // ------------------------------------------------------------------ P1/P2 knowledge, domain and follow-ups

    @Test fun aListOfNamedThingsIsResearchedAndAClarificationAsksTheOriginalQuestionAgainForThatDomain() {
        val d = ResearchPolicy.decide("Tell me the names of all the Primarchs and their Legions", 0)
        assertEquals(ResearchPolicy.Kind.RESEARCH, d.kind); assertEquals("Primarchs", d.subject)
        assertEquals(ResearchPolicy.Kind.RESEARCH, ResearchPolicy.decide("list the members of Radiohead", 0).kind)
        // The reported conversation: a wrong answer, then "From Warhammer 40K."
        core.conversations.addMessage(conv, Role.USER, "Tell me the names of all the Primarchs and their Legions.")
        core.conversations.addMessage(conv, Role.ASSISTANT, "1. Osmo – Kinetic Legion\n2. Circuit – Solar Legion")
        platform.fakeHttp.routes["srsearch="] = wiki("Primarch", "In Warhammer 40,000 the twenty Primarchs led the Space Marine Legions; the II and XI Primarchs were expunged from Imperial records.")
        val e = model("The Primarchs of Warhammer 40,000 include Horus (Luna Wolves) and Rogal Dorn (Imperial Fists); the II and XI were expunged.")
        val ev = say("From Warhammer 40K.")
        assertTrue("web.search" in tools(ev), "researched: ${tools(ev)}")
        val q = platform.fakeHttp.requests.first { "srsearch=" in it }
        assertContains(java.net.URLDecoder.decode(q, "UTF-8"), "Warhammer 40K", message = "the search is about the domain the owner named")
        assertContains(e.lastSystem, "The owner clarified that this question is about Warhammer 40K")
        assertContains(e.lastSystem, "do not repeat or build on it")
        assertEquals(0, planning(e))
        // the owner's own words are what is stored
        assertEquals("From Warhammer 40K.", core.conversations.messages(conv).last { it.role == Role.USER }.content)
    }

    @Test fun clarificationsAreRecognisedWithoutTakingOverOtherMessages() {
        val prev = "Who are the main characters?"
        assertEquals("Who are the main characters (in The Expanse)?", Continuation.clarified("I mean The Expanse", prev))
        assertEquals("Who are the main characters (in Warhammer 40K)?", Continuation.clarified("From Warhammer 40K.", prev))
        for (t in listOf("In Python how do I reverse a list", "in 5 minutes", "about Horus", "from it", "Tell me more"))
            assertNull(Continuation.clarified(t, if (t == "about Horus") "tell me about Horus" else prev), t)
        assertNull(Continuation.clarified("From Warhammer 40K.", null), "nothing to clarify")
    }

    @Test fun theRestAfterAResearchedListContinuesItInsteadOfSearchingAgain() {
        platform.fakeHttp.routes["srsearch="] = wiki("Primarch", "In Warhammer 40,000 the Primarchs led the Space Marine Legions: Lion El'Jonson of the Dark Angels, Fulgrim of the Emperor's Children and Perturabo of the Iron Warriors.")
        model("1. Lion El'Jonson\n2. Fulgrim\n3. Perturabo", "I'm not certain of the others.")
        say("Tell me the names of all 20 Primarchs.")
        val searches = platform.fakeHttp.requests.count { "srsearch=" in it }
        val e = model("4. Jaghatai Khan\n5. Leman Russ")
        val ev = say("What about the rest?")
        assertFalse("web.search" in tools(ev), "a continuation is not a new search: ${tools(ev)}")
        assertEquals(searches, platform.fakeHttp.requests.count { "srsearch=" in it })
        assertContains(e.lastSystem, "continues your previous answer"); assertContains(e.lastSystem, "numbered from 4")
        assertEquals(0, planning(e))
    }

    @Test fun whatDoYouMeanAndExpandOnAPointReferToThePreviousAnswer() {
        core.conversations.addMessage(conv, Role.USER, "Give me three tips for better sleep")
        core.conversations.addMessage(conv, Role.ASSISTANT, "1. Keep a regular schedule\n2. Dim the lights an hour before bed\n3. Keep the room cool")
        var e = model("Lower light tells your body it is evening, so melatonin rises.")
        val ev = say("Expand on the second point.")
        assertContains(e.lastSystem, "expand on point 2 of your previous answer, which was: \"Dim the lights an hour before bed\"")
        assertTrue(tools(ev).isEmpty()); assertEquals(0, planning(e))
        e = model("I meant: go to bed and get up at the same times every day.")
        say("What do you mean?")
        assertContains(e.lastSystem, "did not understand your previous answer")
        e = model("That answer had only one point.")
        say("Expand on the fifth point.")
        assertContains(e.lastSystem, "asked about point 5 of your previous answer, but that answer has only 1 point")
    }

    // ------------------------------------------------------------------ P7 exact formatting

    @Test fun anExactNumberOfPointsIsAskedForAndAnOverlongListIsCutToIt() {
        assertEquals(FormatRule.Rule(FormatRule.Kind.BULLETS, 3), FormatRule.of("Summarise the benefits of walking in exactly three bullet points."))
        assertEquals(FormatRule.Rule(FormatRule.Kind.NUMBERED, 4), FormatRule.of("Give me exactly four points on why sleep matters, numbered 1 to 4."))
        assertEquals(FormatRule.Rule(FormatRule.Kind.SENTENCES, 2), FormatRule.of("Explain DNS in two sentences."))
        assertNull(FormatRule.of("Tell me about walking."))
        val e = model("Walking helps:\n- heart health\n- better mood\n- stronger bones\n- longer life")
        val text = reply(say("Summarise the benefits of walking in exactly three bullet points."))
        assertEquals(3, text.lines().count { it.trimStart().startsWith("- ") }, text); assertFalse("longer life" in text)
        assertContains(e.lastSystem, "exactly 3 bullet points")
        // a short list is never padded
        model("1. Memory\n2. Mood\n3. Immunity")
        assertEquals(3, Regex("(?m)^\\d\\.").findAll(reply(say("Give me exactly four points on why sleep matters, numbered 1 to 4."))).count())
    }

    // ------------------------------------------------------------------ P3 search: official release source

    private fun github() {
        platform.fakeHttp.routes["api.github.com/search/repositories"] = HttpResponse(200, """{"items":[
            {"full_name":"someone/ollama-ui","name":"ollama-ui","stargazers_count":900,"fork":false},
            {"full_name":"ollama/ollama","name":"ollama","stargazers_count":150000,"fork":false,"homepage":"https://ollama.com"},
            {"full_name":"fan/ollama","name":"ollama","stargazers_count":12,"fork":true}]}""")
        platform.fakeHttp.routes["api.github.com/repos/ollama/ollama/releases/latest"] = HttpResponse(200, """{"tag_name":"v0.9.6","name":"v0.9.6",
            "html_url":"https://github.com/ollama/ollama/releases/tag/v0.9.6","published_at":"2025-07-08T21:00:00Z","draft":false,"prerelease":false,
            "assets":[{"name":"OllamaSetup.exe"},{"name":"ollama-windows-amd64.zip"},{"name":"Ollama-darwin.zip"},{"name":"ollama-linux-amd64.tgz"}]}""")
    }

    @Test fun aReleaseQuestionUsesTheProjectsOwnReleasePage() {
        github()
        platform.fakeHttp.routes["srsearch="] = wiki("Ollama", "Ollama is a tool for running large language models locally.")
        val e = model("The latest stable Ollama release is v0.9.6, published on 8 July 2025; the Windows installer is OllamaSetup.exe.")
        val ev = say("What is the latest stable release of Ollama for Windows?")
        val done = ev.filterIsInstance<AgentEvent.Done>().last()
        assertTrue(done.meta.sources.any { it.url == "https://github.com/ollama/ollama/releases/tag/v0.9.6" }, "the release page is a source: ${done.meta.sources.map { it.url }}")
        val evidence = e.prompts.last().joinToString("\n") { it.content }
        assertContains(evidence, "ollama/ollama is v0.9.6, published on 2025-07-08")
        assertContains(evidence, "Windows files in this release: OllamaSetup.exe, ollama-windows-amd64.zip")
        assertFalse("someone/ollama-ui" in evidence, "a similarly named repository is not the project")
        assertContains(reply(ev), "0.9.6")
    }

    @Test fun releaseDetailsAreOnlyWhatTheReleaseSays() {
        assertEquals("Ollama", ReleaseLookup.product("Find the latest Ollama stable release for Windows"))
        assertEquals("llama.cpp", ReleaseLookup.product("latest version of llama.cpp"))
        assertNull(ReleaseLookup.product("Tell me about Ollama"), "not a release question")
        val repo = ReleaseLookup.Repo("acme/tool", 10, null, false)
        assertNull(ReleaseLookup.parseRelease("""{"tag_name":"v2.0.0-rc1","prerelease":true}""", repo, null), "a pre-release is not the stable release")
        val hit = ReleaseLookup.parseRelease("""{"tag_name":"v1.4.0","published_at":"2025-01-02T00:00:00Z","assets":[{"name":"tool-linux.tar.gz"}]}""", repo, "windows")!!
        assertContains(hit.snippet, "lists no file named for Windows"); assertContains(hit.snippet, "check that it is the official project")
        // no repository by that name: no release hit (nothing invented)
        assertNull(ReleaseLookup.pickRepo("""{"items":[{"full_name":"x/other","name":"other","stargazers_count":5}]}""", "Ollama"))
        // the API failing is a failure, not an empty answer
        runBlocking { platform.fakeHttp.failWith = java.io.IOException("offline"); assertNull(ReleaseLookup.lookup(platform.fakeHttp, "latest Ollama release")); platform.fakeHttp.failWith = null }
    }

    // ------------------------------------------------------------------ P8 the diagnostic suite itself

    @Test fun theDiagnosticSuiteGradesContentNotJustThatTextCameBack() {
        val suite = ConversationDiagnostics(core)
        // a reply with two bullets fails the three-bullet check; the RAM check passes without the model; text alone never passes
        model("- walking helps the heart\n- it lifts mood")
        val r = runBlocking { suite.run(only = setOf(7, 9, 12)) }
        val byId = r["results"]!!.let { it as kotlinx.serialization.json.JsonArray }.associate { it.let { o -> o as kotlinx.serialization.json.JsonObject }
            .let { o -> o["id"].toString().toInt() to o } }
        assertEquals("true", byId.getValue(7)["pass"].toString(), byId.getValue(7).toString())
        assertEquals("false", byId.getValue(9)["pass"].toString()); assertContains(byId.getValue(9)["cause"].toString(), "2 bullet lines")
        val turn = (byId.getValue(9)["turns"] as kotlinx.serialization.json.JsonArray).first() as kotlinx.serialization.json.JsonObject
        for (k in listOf("input", "actual", "ms", "tools", "modelCalls", "structuredCalls", "newTokens", "prefillMs", "calls")) assertNotNull(turn[k], k)
        assertContains(r["contextRequested"].toString(), core.settings.int(Settings.CONTEXT_LENGTH).toString())
        val md = ConversationDiagnostics.markdown(r)
        assertContains(md, "| 7 | RAM calculation | PASS"); assertContains(md, "| 9 | Three-bullet summary | FAIL")
        // its conversations are removed afterwards
        assertTrue(core.conversations.list().none { it.title.startsWith("CLU diagnostics") })
    }
}
