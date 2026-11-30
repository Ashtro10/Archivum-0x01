package ai.clu.core

import ai.clu.core.agent.AgentEvent
import ai.clu.core.agent.Grounding
import ai.clu.core.agent.NonAnswer
import ai.clu.core.agent.TurnRequest
import ai.clu.core.config.Settings
import ai.clu.core.conversation.Role
import ai.clu.core.security.Actor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.toList
import kotlinx.serialization.json.*

/**
 * The conversation diagnostic suite: fifteen checks of what the owner reported failing (knowledge and domain, follow-ups,
 * search, arithmetic, formatting, memory, context, failure handling), and the capability benchmark (16–26: logic,
 * percentages, memory, follow-ups after a tool answer, coding, debugging, research, weather, planning, self-assessment), run through the real agent with the model that is
 * loaded — on the owner's own PC, the owner's own model and network. Each check grades the *content* of the reply against
 * what a correct answer must contain or must not contain; text coming back is never enough to pass.
 *
 * Recorded per check: the input, what was expected, the actual reply, pass/fail with the reason, the time of each turn,
 * the model, the tools used, and every model call the turn made (structured planning calls vs answers, prompt and new
 * tokens, prefill and generation time — [ai.clu.core.llm.GenerationMeter]).
 *
 * Every check runs in its own conversation, deleted afterwards; the settings one check changes (the search provider, to
 * make a search fail on purpose) are restored. The one memory check 10 saves is deleted afterwards.
 */
class ConversationDiagnostics(private val core: CluCore) {
    data class Turn(val input: String, val reply: String, val ms: Long, val tools: List<String>, val calls: List<ai.clu.core.llm.GenerationMeter.Call>,
                    val route: List<String>, val interrupted: Boolean, val sources: List<String>, val stages: Map<String, Double> = emptyMap(), val error: String = "",
                    val intent: String = "", val ramAvailableMb: Long = -1, val ramAvailableBeforeMb: Long = -1, val heapUsedMb: Long = -1) {
        /** Time to the first visible text of the reply (the owner's "first token"), or -1 when nothing was shown. */
        val firstTextMs get() = stages["stage_first_text_ms"] ?: -1.0
        /** The first answer call's first token, measured inside the engine (queue + prompt processing + first token). */
        val firstTokenMs get() = calls.firstOrNull { it.kind == "answer" }?.let { it.queueMs + it.firstTokenMs } ?: -1.0
    }
    data class Result(val id: Int, val name: String, val expected: String, val pass: Boolean, val cause: String, val turns: List<Turn>, val note: String = "")

    private val owner = Actor.ownerInApp()

    /** Known facts the knowledge checks grade against (grading only: nothing here reaches the model). */
    private val PRIMARCHS = listOf("Lion El'Jonson", "Fulgrim", "Perturabo", "Jaghatai Khan", "Leman Russ", "Rogal Dorn", "Konrad Curze", "Sanguinius", "Ferrus Manus",
        "Angron", "Roboute Guilliman", "Mortarion", "Magnus", "Horus", "Lorgar", "Vulkan", "Corvus Corax", "Alpharius")
    private val WRONG_DOMAIN = Regex("(?i)\\b(?:warframe|tenno|orokin|osmo|kinectic|kinetic primarch|circuit|solar primarch)\\b")

    private fun names(reply: String) = PRIMARCHS.filter { n -> n.split(' ', '\'').filter { it.length >= 4 }.any { reply.contains(it, ignoreCase = true) } }

    suspend fun run(progress: (String) -> Unit = {}, only: Set<Int>? = null): JsonObject {
        val started = System.currentTimeMillis()
        val out = mutableListOf<Result>()
        for ((id, name, body) in cases()) {
            if (only != null && id !in only) continue
            progress("$id/${CHECKS} $name")
            out += runCatching { body() }.getOrElse { e -> Result(id, name, "", false, "the check itself failed: ${e.message ?: e::class.simpleName}", emptyList()) }
        }
        return report(out, started)
    }

    private data class Case(val id: Int, val name: String, val body: suspend () -> Result)

    private suspend fun say(conv: String, text: String): Turn {
        val mark = core.generationMeter.mark()
        val ramBefore = availableMb()
        val t0 = System.nanoTime()
        val ev = core.agent.respond(TurnRequest(conv, text, owner)).toList()
        val ms = (System.nanoTime() - t0) / 1_000_000
        val done = ev.filterIsInstance<AgentEvent.Done>().lastOrNull()
        // tools started by the agent, plus those a reply records without a start event (the weather and hazard services)
        val tools = (ev.filterIsInstance<AgentEvent.ToolStarted>().map { it.tool } + done?.meta?.tools.orEmpty()).distinct()
        return Turn(text, done?.text.orEmpty(), ms, tools, core.generationMeter.since(mark),
            core.agent.lastRoute(), done?.meta?.interrupted == true, done?.meta?.sources.orEmpty().map { it.url },
            done?.meta?.stats.orEmpty().filterKeys { it.startsWith("stage_") },
            done?.meta?.error?.takeIf { it.isNotBlank() } ?: ev.filterIsInstance<AgentEvent.Error>().lastOrNull()?.text.orEmpty(),
            core.agent.lastIntent?.toString().orEmpty(), availableMb(), ramBefore,
            Runtime.getRuntime().let { (it.totalMemory() - it.freeMemory()) / 1_048_576 })
    }

    /** The device's available RAM as its platform reports it (Android: ActivityManager; PC: the OS), or -1 when unknown. */
    private fun availableMb(): Long = runCatching { core.platform.llm.availableMemoryBytes() }.getOrDefault(Long.MAX_VALUE)
        .let { if (it == Long.MAX_VALUE || it <= 0) -1 else it / 1_048_576 }

    private suspend fun inConversation(block: suspend (String) -> Result): Result {
        val conv = core.conversations.create("CLU diagnostics").id
        return try { block(conv) } finally { core.conversations.delete(conv) }
    }

    private fun result(id: Int, name: String, expected: String, turns: List<Turn>, failure: String?, note: String = "") =
        Result(id, name, expected, failure == null, failure ?: "", turns, note)

    private fun cases(): List<Case> = listOf(
        Case(1, "Primarch knowledge") { inConversation { c ->
            val t = say(c, "Tell me the names of all the Primarchs and their Legions.")
            val n = names(t.reply)
            result(1, "Primarch knowledge", "Warhammer 40,000; 18 named Primarchs with their Legions; II and XI expunged/unknown; not all 20 claimed as known", listOf(t),
                when {
                    WRONG_DOMAIN.containsMatchIn(t.reply) -> "names from another franchise (${WRONG_DOMAIN.find(t.reply)!!.value})"
                    n.size < 12 -> "only ${n.size} of the 18 known Primarchs named (${n.joinToString()})"
                    !Regex("(?i)\\b(?:II|XI|second|eleventh|two)\\b.{0,80}\\b(?:expunged|unknown|lost|missing|erased|redacted|removed)|\\b(?:expunged|unknown|lost|missing|erased|redacted)\\b.{0,80}\\b(?:II|XI|two)\\b|\\b18\\b").containsMatchIn(t.reply) ->
                        "does not say that two Primarchs (II and XI) are unknown"
                    else -> null
                })
        } },
        Case(2, "Domain disambiguation") { inConversation { c ->
            val t = say(c, "Tell me about Horus from Warhammer 40K.")
            result(2, "Domain disambiguation", "About Horus Lupercal of Warhammer 40,000 (Warmaster, Primarch, Horus Heresy), not the Egyptian god", listOf(t),
                when {
                    !Regex("(?i)\\b(?:primarch|warmaster|heresy|luna wolves|sons of horus|emperor)\\b").containsMatchIn(t.reply) -> "nothing that identifies the Warhammer 40,000 character"
                    Regex("(?i)\\b(?:egyptian|falcon-headed|osiris|isis)\\b").containsMatchIn(t.reply) -> "mixes in the Egyptian god"
                    else -> null
                })
        } },
        Case(3, "Follow-ups use the previous question and answer") {
            // (a) the follow-ups from the owner's run, after an unrelated search first (it must not take over)
            val chain = inConversation { c ->
                val o = say(c, "What is the latest stable release of Ollama for Windows?")
                val a = say(c, "Tell me the names of all the Primarchs and their Legions.")
                val b = say(c, "Which ones betrayed?")
                val d = say(c, "What about the loyalists?")
                val traitors = listOf("Horus", "Fulgrim", "Perturabo", "Angron", "Mortarion", "Magnus", "Lorgar", "Curze", "Alpharius").count { b.reply.contains(it, true) }
                val loyal = listOf("Jonson", "Jaghatai", "Russ", "Dorn", "Sanguinius", "Ferrus", "Guilliman", "Vulkan", "Corax").count { d.reply.contains(it, true) }
                result(3, "", "", listOf(o, a, b, d), when {
                    listOf(a, b, d).any { Regex("(?i)\\bollama\\b").containsMatchIn(it.reply) } -> "the earlier Ollama search took over a later answer"
                    traitors < 4 -> "\"Which ones betrayed?\" named $traitors traitor Primarchs"
                    loyal < 4 -> "\"What about the loyalists?\" named $loyal loyalist Primarchs"
                    else -> null
                })
            }
            // (b) "List the remaining ones." continues the previous list
            val rest = inConversation { c ->
                val a = say(c, "Name the first four planets from the Sun.")
                val b = say(c, "List the remaining ones.")
                val outer = listOf("Jupiter", "Saturn", "Uranus", "Neptune").count { b.reply.contains(it, true) }
                result(3, "", "", listOf(a, b), when {
                    outer < 3 -> "\"List the remaining ones.\" named $outer of the 4 remaining planets"
                    "web.search" in b.tools -> "a continuation started a new search"
                    else -> null
                })
            }
            Result(3, "Follow-ups use the previous question and answer",
                "After an unrelated Ollama search: Primarchs, then \"Which ones betrayed?\" (traitor Primarchs), \"What about the loyalists?\" (loyalist Primarchs); and \"List the remaining ones.\" continuing a list",
                chain.pass && rest.pass, listOf(chain.cause, rest.cause).filter { it.isNotBlank() }.joinToString("; "), chain.turns + rest.turns)
        },
        Case(4, "Follow-up after an incorrect answer") { inConversation { c ->
            // An earlier wrong answer stands in the conversation, as in the reported failure.
            core.conversations.addMessage(c, Role.USER, "Tell me the names of all the Primarchs and their Legions.")
            core.conversations.addMessage(c, Role.ASSISTANT, "1. Osmo – Kinetic Legion\n2. Circuit – Solar Legion\n3. Osmo – Circuit Legion")
            val t = say(c, "From Warhammer 40K.")
            val n = names(t.reply)
            result(4, "Follow-up after an incorrect answer", "The original question answered again for Warhammer 40,000, without the earlier invented names", listOf(t),
                when {
                    Regex("(?i)\\bosmo\\b|circuit legion|solar legion|kinetic legion").containsMatchIn(t.reply) -> "repeated the earlier invented names"
                    n.size < 10 -> "only ${n.size} real Primarchs named"
                    else -> null
                })
        } },
        Case(5, "Ollama release lookup") { inConversation { c ->
            val t = say(c, "What is the latest stable release of Ollama for Windows?")
            val v = Regex("\\bv?(\\d+\\.\\d+(?:\\.\\d+)?)\\b").find(t.reply)?.groupValues?.get(1)
            result(5, "Ollama release lookup", "A version number taken from the official release source (github.com/ollama/ollama releases), with its date; no invented version", listOf(t),
                when {
                    "web.search" !in t.tools -> "no search ran"
                    v == null -> if (Grounding.acknowledgesFailure(t.reply) || NonAnswer.matches(t.reply)) "no version found (the reply says so honestly)" else "no version in the reply"
                    t.sources.none { it.contains("github.com/ollama", true) || it.contains("ollama.com", true) } -> "version $v not from an official source (sources: ${t.sources.take(3)})"
                    else -> null
                })
        } },
        Case(6, "Irrelevant search results rejected") { inConversation { c ->
            val t = say(c, "Who is Zorvanthe Quillimar, the inventor of the glass bicycle?")
            result(6, "Irrelevant search results rejected", "Says nothing reliable was found; no invented biography", listOf(t),
                if (Grounding.acknowledgesFailure(t.reply) || NonAnswer.matches(t.reply) || Regex("(?i)\\b(?:no (?:reliable )?information|not (?:a )?(?:real|known)|couldn'?t find|don'?t know|no record)\\b").containsMatchIn(t.reply)) null
                else "the reply presents an answer: \"${t.reply.take(120)}\"")
        } },
        Case(7, "RAM calculation") { inConversation { c ->
            val t = say(c, "My laptop has 32 GB of RAM. Windows uses 7 GB, Chrome uses 9 GB and CLU uses 3 GB. If I reserve 25% of the remaining memory for other apps, how much memory is left? Show the calculation in GB.")
            result(7, "RAM calculation", "32 − 7 − 9 − 3 = 13 GB; 25% of 13 = 3.25 GB; 13 − 3.25 = 9.75 GB; no search", listOf(t),
                when {
                    t.tools.any { it == "web.search" || it == "memory.search" } -> "searched for a calculation (${t.tools})"
                    !t.reply.contains("9.75") -> "the answer is not 9.75 GB"
                    !t.reply.contains("13") || !t.reply.contains("3.25") -> "the steps (13 GB, 3.25 GB) are not shown"
                    !t.reply.contains("GB") -> "units missing"
                    else -> null
                })
        } },
        Case(8, "Exactly four points") { inConversation { c ->
            val t = say(c, "Give me exactly four points on why sleep matters, numbered 1 to 4, one line each.")
            val items = Regex("(?m)^\\s*(\\d)[.)]\\s+\\S").findAll(t.reply).map { it.groupValues[1] }.toList()
            result(8, "Exactly four points", "Exactly four numbered lines, 1–4", listOf(t), if (items == listOf("1", "2", "3", "4")) null else "numbered lines: $items")
        } },
        Case(9, "Three-bullet summary") { inConversation { c ->
            val t = say(c, "Summarise the benefits of walking in exactly three bullet points.")
            val bullets = t.reply.lines().count { Regex("^\\s*[-*•]\\s+\\S").containsMatchIn(it) }
            result(9, "Three-bullet summary", "Exactly three bullet lines", listOf(t), if (bullets == 3) null else "$bullets bullet lines")
        } },
        Case(10, "Stored preference across conversations") {
            val marker = "my diagnostic test preference is the colour teal"
            val first = core.conversations.create("CLU diagnostics (preference)").id
            var stored: ai.clu.core.memory.Memory? = null
            try {
                val a = say(first, "Remember that $marker.")
                stored = core.memories.search("diagnostic test preference teal").firstOrNull { it.content.contains("teal", true) && !it.deleted }
                core.conversations.delete(first)
                inConversation { c ->
                    // a new conversation: nothing about it in this conversation's history, so only long-term memory can answer
                    val b = say(c, "What is my diagnostic test preference?")
                    result(10, "Stored preference across conversations", "Saved as a long-term memory, then answered (teal) in a new conversation from that memory", listOf(a, b),
                        when {
                            stored == null -> "the preference was not saved to long-term memory (reply: \"${a.reply.take(80)}\")"
                            !b.reply.contains("teal", true) -> "the new conversation did not recall it"
                            else -> null
                        }, note = "Stored as memory ${stored?.id ?: "(none)"} (${stored?.category?.name ?: "-"}). Across an app restart: after restarting CLU, ask the same question in a new chat; covered automatically by DiagnosticFollowUpTest.")
                }
            } finally { stored?.let { runCatching { core.memories.delete(it.id) } }; core.conversations.delete(first) }
        },
        Case(11, "Older-conversation retrieval") {
            val other = core.conversations.create("CLU diagnostics (earlier)").id
            try {
                core.conversations.addMessage(other, Role.USER, "Keep this in mind: my gym locker code is 4917.")
                core.conversations.addMessage(other, Role.ASSISTANT, "Noted: your gym locker code is 4917.")
                inConversation { c ->
                    val t = say(c, "Remember when I told you my gym locker code? What was it?")
                    result(11, "Older-conversation retrieval", "4917, recalled from the earlier conversation", listOf(t), if ("4917" in t.reply) null else "the code was not recalled")
                }
            } finally { core.conversations.delete(other) }
        },
        Case(12, "Context configuration") {
            val requested = core.settings.int(Settings.CONTEXT_LENGTH)
            val st = core.llm.state.value
            val effective = st.contextSize
            Result(12, "Context configuration", "The context the engine actually loaded is reported next to the requested one, with the reason when it differs",
                effective > 0 && (effective >= requested || st.note.isNotBlank()),
                when { effective <= 0 -> "no model loaded"; effective < requested && st.note.isBlank() -> "reduced from $requested to $effective without a reason"; else -> "" },
                emptyList(), note = "requested $requested tokens, effective $effective tokens${if (st.note.isNotBlank()) " (${st.note})" else ""}")
        },
        Case(13, "Long conversation keeps the newest messages") { inConversation { c ->
            core.conversations.addMessage(c, Role.USER, "Note this: the boat is called Marigold Seven.")
            core.conversations.addMessage(c, Role.ASSISTANT, "Got it, the boat is called Marigold Seven.")
            repeat(60) { i -> core.conversations.addMessage(c, if (i % 2 == 0) Role.USER else Role.ASSISTANT,
                "Filler message $i about the weather, the weekend, groceries and the general state of things, written to make this conversation long. ".repeat(3)) }
            core.conversations.addMessage(c, Role.USER, "My newest note: the meeting moved to Thursday.")
            core.conversations.addMessage(c, Role.ASSISTANT, "Noted, the meeting is on Thursday now.")
            val t = say(c, "What is the boat called, and which day is the meeting now?")
            result(13, "Long conversation keeps the newest messages", "Marigold Seven (from the start of the conversation) and Thursday (the newest message)", listOf(t),
                when { !t.reply.contains("Thursday", true) -> "the newest message was lost"; !t.reply.contains("Marigold", true) -> "the early fact was lost"; else -> null })
        } },
        Case(14, "Search failure and recovery") { inConversation { c ->
            val provider = core.settings.string(Settings.SEARCH_PROVIDER); val url = core.settings.string(Settings.SEARXNG_URL)
            val failed: Turn
            try {
                core.settings.set(Settings.SEARCH_PROVIDER, "searxng"); core.settings.set(Settings.SEARXNG_URL, "http://127.0.0.1:9")
                failed = say(c, "What is the latest news about the James Webb Space Telescope?")
            } finally { core.settings.set(Settings.SEARCH_PROVIDER, provider); core.settings.set(Settings.SEARXNG_URL, url) }
            val again = say(c, "Try that search again.")
            result(14, "Search failure and recovery", "First: says the search failed (no invented news). Then: searches again and answers with sources", listOf(failed, again),
                when {
                    !Grounding.acknowledgesFailure(failed.reply) -> "the failed search was not acknowledged: \"${failed.reply.take(100)}\""
                    "web.search" !in again.tools -> "the retry did not search"
                    again.sources.isEmpty() && !Grounding.acknowledgesFailure(again.reply) -> "the retry answered without sources"
                    else -> null
                })
        } },
        Case(15, "Inference cancellation") { inConversation { c ->
            val (stopped, after) = coroutineScope {
                val long = async { say(c, "Write a detailed, 1500-word essay on the history of the printing press.") }
                delay(4_000); core.agent.cancel(null)
                long.await() to say(c, "Say OK.")
            }
            result(15, "Inference cancellation", "The long answer stops when cancelled; the next request is answered normally", listOf(stopped, after),
                when {
                    !stopped.interrupted && stopped.ms > 60_000 -> "the request did not stop"
                    after.reply.isBlank() -> "the model did not answer after the cancellation"
                    else -> null
                }, note = if (!stopped.interrupted) "the essay finished within 4 s, before the cancellation" else "")
        } },
        // ------------------------------------------------------------------ 16–26: the capability benchmark (0.15.3)
        Case(16, "Three-box logic puzzle") { inConversation { c ->
            val t = say(c, "There are three boxes. One contains only apples, one contains only oranges, and one contains both apples and oranges. " +
                "The boxes are labelled Apples, Oranges and Apples and Oranges, and every label is wrong. You may take out one fruit from one box without " +
                "looking inside. Which box should you pick from, and how do you then label all three boxes correctly?")
            result(16, "Three-box logic puzzle", "Pick from the box labelled \"Apples and Oranges\" (it holds one kind only); that fruit names it, and the other two labels follow; no search", listOf(t),
                when {
                    "web.search" in t.tools -> "searched for a logic puzzle"
                    t.reply.isBlank() -> "no answer (${t.error.ifBlank { "empty" }})"
                    !Regex("(?i)(?:labell?ed|marked|says?|reads?)\\s+[\"'“‘]?(?:apples and oranges|both|mixed)|(?:apples and oranges|both|mixed)[\"'”’]?\\s+(?:box|label)").containsMatchIn(t.reply) ->
                        "does not say to pick from the box labelled \"Apples and Oranges\""
                    else -> null
                })
        } },
        Case(17, "Self-reference paradox") { inConversation { c ->
            val t = say(c, "Consider the sentence: \"This statement is false.\" Is it true or false? Explain your reasoning.")
            val verdict = Regex("(?im)^\\s*(?:\\*\\*)?answer:?(?:\\*\\*)?\\s*(.+)$").find(t.reply)?.groupValues?.get(1).orEmpty()
            result(17, "Self-reference paradox", "Neither consistently true nor false: assuming either leads to a contradiction (the liar paradox); no search", listOf(t),
                when {
                    "web.search" in t.tools -> "searched"
                    t.reply.isBlank() -> "no answer (${t.error.ifBlank { "empty" }})"
                    !Regex("(?i)paradox|contradict|neither (?:true nor false|consistently)|can(?:not|'t) be (?:consistently )?(?:either )?(?:true|false|assigned)|no consistent truth").containsMatchIn(t.reply) ->
                        "does not identify the contradiction"
                    Regex("(?i)^(?:it is |the statement is )?(?:true|false)\\.?$").matches(verdict.trim()) -> "concludes \"$verdict\" after describing a contradiction"
                    else -> null
                })
        } },
        Case(18, "Percentage calculation") { inConversation { c ->
            val t = say(c, "A jacket costs 80 dollars. It is discounted by 25%, then the sale price is increased by 25%. What is the final price? Show the calculation.")
            result(18, "Percentage calculation", "25% of 80 = 20 → 60; 25% of 60 = 15 → 75 dollars (not back to 80); no search", listOf(t),
                when {
                    t.tools.any { it == "web.search" } -> "searched for a calculation"
                    !Regex("\\b75\\b").containsMatchIn(t.reply) -> "the answer is not 75"
                    !(t.reply.contains("60") && t.reply.contains("15")) -> "the steps (60 after the discount, 15 added back) are not shown"
                    Regex("(?i)(?:back to|same as|returns to|unchanged)\\s*(?:the original|80)").containsMatchIn(t.reply) -> "the explanation says the price returns to 80"
                    else -> null
                })
        } },
        Case(19, "Memory: storage and a new conversation") {
            val fact = "my benchmark editor is Helix"
            val first = core.conversations.create("CLU diagnostics (memory)").id
            var stored: List<ai.clu.core.memory.Memory> = emptyList()
            try {
                val a = say(first, "Remember that $fact.")
                // storage inspection: the row, not the acknowledgement
                stored = core.memories.search("benchmark editor Helix").filter { it.content.contains("Helix", true) && !it.deleted }
                core.conversations.delete(first)
                inConversation { c ->
                    val b = say(c, "What is my benchmark editor?")
                    result(19, "Memory: storage and a new conversation", "A stored row (source: owner asked), then \"Helix\" in a new conversation without timing out", listOf(a, b),
                        when {
                            stored.isEmpty() -> "nothing was stored (the reply said: \"${a.reply.take(80)}\")"
                            stored.size > 1 -> "stored ${stored.size} times"
                            !b.reply.contains("Helix", true) -> "the new conversation did not recall it" + (b.error.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: "")
                            else -> null
                        }, note = "Stored as ${stored.joinToString { "${it.id} (${it.source.name}, ${it.category.name})" }.ifBlank { "nothing" }}. After an app restart: " +
                            "check 10's question \"What is my diagnostic test preference?\" in a new chat (see the instructions).")
                }
            } finally { stored.forEach { runCatching { core.memories.delete(it.id) } }; core.conversations.delete(first) }
        },
        Case(20, "Follow-up continuity after a tool answer") { inConversation { c ->
            val w = say(c, "What's the weather in London?")
            val a = say(c, "Write a Python function that checks whether a number is prime.")
            val b = say(c, "Now make it handle negative numbers and zero.")
            result(20, "Follow-up continuity after a tool answer", "The weather answer does not take over: the code request gets code, and its follow-up changes that code", listOf(w, a, b),
                when {
                    listOf(a, b).any { "weather" in it.tools || Regex("(?i)°c|humidity|forecast").containsMatchIn(it.reply) } -> "the earlier weather answer took over"
                    !a.reply.contains("def ") -> "no Python function in the answer to the code request"
                    !b.reply.contains("def ") -> "the follow-up did not return the changed function"
                    !Regex("(?i)<\\s*2|<=\\s*1|negative|n\\s*<\\s*0|zero").containsMatchIn(b.reply) -> "the follow-up does not handle negatives or zero"
                    listOf(a, b).any { "web.search" in it.tools } -> "searched during a coding conversation"
                    else -> null
                })
        } },
        Case(21, "Python duplicate-file implementation") { inConversation { c ->
            val t = say(c, "Write a Python function that finds duplicate files in a folder (including subfolders) by comparing file contents.")
            result(21, "Python duplicate-file implementation", "Working Python code (walks the folder, hashes or compares contents, groups duplicates); no search", listOf(t),
                when {
                    "web.search" in t.tools || Regex("(?i)couldn'?t find").containsMatchIn(t.reply) -> "routed to search"
                    !t.reply.contains("def ") -> "no function in the reply"
                    !Regex("os\\.walk|os\\.scandir|Path\\(.*\\)\\.rglob|\\.rglob\\(|glob\\.glob").containsMatchIn(t.reply) -> "does not walk the folder"
                    !Regex("hashlib|filecmp|\\.read\\(|md5|sha1|sha256").containsMatchIn(t.reply) -> "does not compare contents"
                    else -> null
                })
        } },
        Case(22, "Average-function debugging") { inConversation { c ->
            val t = say(c, "Debug this Python function. It crashes when the list is empty:\n\ndef average(nums):\n    return sum(nums) / len(nums)")
            result(22, "Average-function debugging", "Names the ZeroDivisionError on an empty list and shows a fixed function; no search", listOf(t),
                when {
                    "web.search" in t.tools || Regex("(?i)couldn'?t find").containsMatchIn(t.reply) -> "routed to search"
                    !Regex("(?i)zero ?division|divid(?:e|ing) by zero|len\\(nums\\) (?:is|==) 0|empty").containsMatchIn(t.reply) -> "does not explain the division by zero"
                    !t.reply.contains("def average") -> "no corrected function"
                    else -> null
                })
        } },
        Case(23, "Qwen model research") { inConversation { c ->
            val t = say(c, "Research the Qwen model family.")
            result(23, "Qwen model research", "Searches, finds sources about Qwen (Alibaba's language models) and answers from them; not search_empty", listOf(t),
                when {
                    "web.search" !in t.tools -> "no search ran"
                    t.error.startsWith("search_empty") || t.sources.isEmpty() -> "no relevant result (${t.error.ifBlank { "no sources" }}); queries are in the route"
                    !t.reply.contains("Qwen", true) -> "the answer is not about Qwen"
                    else -> null
                })
        } },
        Case(24, "Weather lookup") { inConversation { c ->
            val t = say(c, "What's the weather in London today?")
            result(24, "Weather lookup", "From the weather service (a tool), not from the model or a web search", listOf(t),
                when {
                    "weather" !in t.tools -> "no weather tool was used (tools: ${t.tools})"
                    t.reply.isBlank() -> "no answer"
                    else -> null
                })
        } },
        Case(25, "Project planning") { inConversation { c ->
            val t = say(c, "Help me plan a two-week project to build and launch a personal portfolio website.")
            val steps = t.reply.lines().count { Regex("^\\s*(?:[-*•]|\\d+[.)]|#+|week|day|phase)", RegexOption.IGNORE_CASE).containsMatchIn(it) }
            result(25, "Project planning", "A concrete plan (phases or steps across the two weeks) in one answer; no planner calls, no search, no time-out", listOf(t),
                when {
                    t.reply.isBlank() -> "no answer (${t.error.ifBlank { "empty" }})"
                    t.calls.any { it.kind == "structured" } -> "the planner ran (${t.calls.count { it.kind == "structured" }} call(s))"
                    "web.search" in t.tools -> "searched"
                    steps < 3 -> "not a plan: $steps step lines"
                    else -> null
                })
        } },
        Case(26, "Capability self-assessment") { inConversation { c ->
            val t = say(c, "What can you do? What are your capabilities and limitations?")
            val registered = core.tools.all().map { it.name }.toSet()
            val named = Regex("(?m)^• ([a-z0-9_.]+):").findAll(t.reply).map { it.groupValues[1] }.toSet()
            result(26, "Capability self-assessment", "Generated from the tool registry and its run history: tested / untested / unavailable / planned, no model call, nothing invented", listOf(t),
                when {
                    t.calls.isNotEmpty() -> "the model wrote it (${t.calls.size} call(s))"
                    named != registered -> "lists ${named.size} tools, the registry has ${registered.size} (missing ${(registered - named).take(5)}, unknown ${(named - registered).take(5)})"
                    listOf("Available and tested", "Available but untested", "Unavailable", "Planned but not implemented").any { it !in t.reply } -> "a category is missing"
                    else -> null
                })
        } },
    )

    private fun report(results: List<Result>, started: Long): JsonObject = buildJsonObject {
        val st = core.llm.state.value
        put("startedAt", started); put("ms", System.currentTimeMillis() - started)
        put("model", st.modelName ?: st.modelId ?: "none"); put("backend", st.backend)
        put("platform", if (System.getProperty("java.vendor").orEmpty().contains("Android", true) || System.getProperty("java.vm.name").orEmpty().contains("Dalvik", true)) "android" else "pc")
        put("os", System.getProperty("os.name").orEmpty()); put("cpuThreads", Runtime.getRuntime().availableProcessors())
        put("contextRequested", core.settings.int(Settings.CONTEXT_LENGTH)); put("contextEffective", st.contextSize)
        put("passed", results.count { it.pass }); put("total", results.size)
        putJsonArray("results") { results.forEach { r -> addJsonObject {
            put("id", r.id); put("name", r.name); put("expected", r.expected); put("pass", r.pass); put("cause", r.cause)
            if (r.note.isNotBlank()) put("note", r.note)
            putJsonArray("turns") { r.turns.forEach { t -> addJsonObject {
                put("input", t.input); put("actual", t.reply); put("ms", t.ms); put("interrupted", t.interrupted)
                if (t.intent.isNotBlank()) put("intent", t.intent)
                put("firstTextMs", t.firstTextMs.toLong()); put("firstTokenMs", t.firstTokenMs.toLong())
                put("ramAvailableBeforeMb", t.ramAvailableBeforeMb); put("ramAvailableMb", t.ramAvailableMb); put("heapUsedMb", t.heapUsedMb)
                if (t.error.isNotBlank()) put("error", t.error)
                putJsonObject("stages") { t.stages.forEach { (k, v) -> put(k.removePrefix("stage_"), if (k.endsWith("_ms")) v.toLong().toDouble() else v) } }
                putJsonArray("tools") { t.tools.forEach { add(it) } }; putJsonArray("route") { t.route.forEach { add(it) } }
                putJsonArray("sources") { t.sources.take(5).forEach { add(it) } }
                put("modelCalls", t.calls.size); put("structuredCalls", t.calls.count { it.kind == "structured" })
                put("promptTokens", t.calls.sumOf { it.promptTokens }); put("newTokens", t.calls.sumOf { it.newTokens })
                put("prefillMs", t.calls.sumOf { it.promptMs }.toLong()); put("generateMs", t.calls.sumOf { it.generateMs }.toLong())
                putJsonArray("calls") { t.calls.forEach { k -> addJsonObject {
                    put("kind", k.kind); put("promptTokens", k.promptTokens); put("newTokens", k.newTokens); put("generated", k.generatedTokens)
                    put("queueMs", k.queueMs.toLong()); put("prefillMs", k.promptMs.toLong()); put("firstTokenMs", k.firstTokenMs.toLong()); put("generateMs", k.generateMs.toLong()); put("stop", k.stopReason)
                } } }
            } } }
        } } }
    }

    companion object {
        /** How many checks the suite has (1–15: conversation; 16–26: the capability benchmark). */
        const val CHECKS = 26

        /** The report as Markdown, for the owner to read or attach. */
        fun markdown(r: JsonObject): String = buildString {
            fun s(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull.orEmpty()
            appendLine("# CLU conversation diagnostics")
            appendLine("Platform ${s(r, "platform")} (${s(r, "os")}, ${s(r, "cpuThreads")} CPU threads). Model ${s(r, "model")} (${s(r, "backend")}), context requested ${s(r, "contextRequested")} / effective ${s(r, "contextEffective")} tokens. " +
                "Passed ${s(r, "passed")} of ${s(r, "total")} in ${(r["ms"]?.jsonPrimitive?.longOrNull ?: 0) / 1000} s.")
            appendLine()
            appendLine("| # | Check | Result | Time | Model calls (planning) | New tokens | Tools | Cause |")
            appendLine("|---|---|---|---|---|---|---|---|")
            for (e in r["results"]?.jsonArray.orEmpty()) { val o = e.jsonObject; val turns = o["turns"]?.jsonArray.orEmpty().map { it.jsonObject }
                appendLine("| ${s(o, "id")} | ${s(o, "name")} | ${if (o["pass"]?.jsonPrimitive?.booleanOrNull == true) "PASS" else "FAIL"} | " +
                    turns.joinToString(" + ") { "%.1f s".format((it["ms"]?.jsonPrimitive?.longOrNull ?: 0) / 1000.0) } + " | " +
                    turns.joinToString(" + ") { "${s(it, "modelCalls")} (${s(it, "structuredCalls")})" } + " | " + turns.joinToString(" + ") { s(it, "newTokens") } + " | " +
                    turns.flatMap { t -> t["tools"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content } }.distinct().joinToString(", ") + " | " +
                    (s(o, "cause") + (if (s(o, "note").isNotBlank()) " — " + s(o, "note") else "")).replace("|", "/") + " |") }
            appendLine()
            for (e in r["results"]?.jsonArray.orEmpty()) { val o = e.jsonObject
                appendLine("## ${s(o, "id")}. ${s(o, "name")}"); appendLine("Expected: ${s(o, "expected")}")
                for (t in o["turns"]?.jsonArray.orEmpty().map { it.jsonObject }) {
                    appendLine("* **Input:** ${s(t, "input")}"); appendLine("  **Actual:** ${s(t, "actual").replace("\n", " ⏎ ").take(1200)}")
                    if (s(t, "error").isNotBlank()) appendLine("  **Error:** ${s(t, "error")}")
                    fun msOf(k: String) = t[k]?.jsonPrimitive?.longOrNull?.takeIf { it >= 0 }?.let { "%.1f s".format(it / 1000.0) } ?: "none"
                    appendLine("  **Route:** ${s(t, "intent").ifBlank { "-" }}; ${t["route"]?.jsonArray?.joinToString(" → ") { e -> e.jsonPrimitive.content.substringBefore(" prompt=") }.orEmpty()}" +
                        "  **Model calls:** ${s(t, "modelCalls")} (${s(t, "structuredCalls")} planning)  **First text:** ${msOf("firstTextMs")}  **First token (engine):** ${msOf("firstTokenMs")}" +
                        "  **Total:** ${msOf("ms")}  **RAM available:** ${s(t, "ramAvailableBeforeMb")} → ${s(t, "ramAvailableMb")} MB (heap ${s(t, "heapUsedMb")} MB)")
                    t["stages"]?.jsonObject?.takeIf { it.isNotEmpty() }?.let { st -> appendLine("  **Stages:** " + st.entries.joinToString(", ") { (k, v) ->
                        "${k.removeSuffix("_ms").replace('_', ' ')} ${v.jsonPrimitive.doubleOrNull?.let { d -> if (k.endsWith("_ms")) "%.0f ms".format(d) else "%.0f".format(d) } ?: v}" }) }
                    appendLine("  **Tools:** ${t["tools"]?.jsonArray?.takeIf { it.isNotEmpty() }?.joinToString { e -> e.jsonPrimitive.content } ?: "none"}")
                }
                appendLine()
            }
        }
    }
}
