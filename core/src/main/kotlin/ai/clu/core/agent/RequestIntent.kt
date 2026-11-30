package ai.clu.core.agent

/**
 * What kind of request a message is, decided by code (microseconds, no model call) before anything routes it.
 *
 * Measured on the owner's PC (capability benchmark, 0.15.2): every message that wasn't shaped like a question went to the
 * model planner first, which turned "Write a Python function that finds duplicate files" into a lookup ("I couldn't find
 * duplicate file search"), the average-function debugging into another, a logic puzzle and a percentage word problem
 * into web searches, and spent one to three model calls on project planning before the answer started (time-outs).
 * Words such as "write", "file", "plan" and "make" were read as actions on the device.
 *
 * The intents and what each may use:
 *
 * | intent          | planner | web search             | tool commands      | answered by                         |
 * |-----------------|---------|------------------------|--------------------|-------------------------------------|
 * | CODING          | no      | no (unless asked)      | no                 | the local model, code in the reply  |
 * | REASONING       | no      | no                     | calculator only    | code (WordMath) or the local model  |
 * | PLANNING        | no      | no                     | no                 | the local model                     |
 * | SELF_ASSESSMENT | no      | no                     | no                 | the tool registry (no model)        |
 * | MEMORY          | no      | no                     | memory tools       | the owner's stored memories         |
 * | RESEARCH        | no      | yes                    | web.search         | evidence + the local model          |
 * | DEVICE_ACTION   | yes     | only for a lookup step | yes                | tools (goal engine)                 |
 * | FACTUAL         | no      | if the model can't     | lookups            | the local model, research if unsure |
 * | CONVERSATION    | no      | no                     | no                 | the local model                     |
 *
 * A follow-up inherits the intent of the turn it follows ("now make it recursive" after code is still code), unless it
 * clearly asks for something of its own (a reminder, a search).
 */
enum class Intent {
    MEMORY, DEVICE_ACTION, RESEARCH, CODING, REASONING, PLANNING, SELF_ASSESSMENT, FACTUAL, CONVERSATION;

    /** The topic kind stored for a turn of this intent (so follow-ups can inherit it), or null for the existing kinds. */
    val topicKind: String? get() = when (this) { CODING -> "coding"; REASONING -> "reasoning"; PLANNING -> "planning"; else -> null }
}

data class IntentDecision(val intent: Intent, val reason: String, val followUp: Boolean = false) {
    /** Answered from the conversation alone: no planner, no automatic web search, no tool commands. */
    val selfContained get() = intent == Intent.CODING || intent == Intent.REASONING || intent == Intent.PLANNING
    /** The model planner may read it first (it may ask for an action on the device). */
    val mayPlan get() = !selfContained && intent != Intent.RESEARCH && intent != Intent.SELF_ASSESSMENT
    override fun toString() = "${intent.name.lowercase()}${if (followUp) " (follow-up)" else ""}: $reason"
}

object RequestIntent {
    private fun r(p: String) = Regex(p, RegexOption.IGNORE_CASE)

    // ------------------------------------------------------------------ explicit research
    /** Asked in so many words to look something up. Wins over coding ("search for a Python library that …"). */
    private val RESEARCH = r("^(?:(?:hey |ok |okay )?(?:clu|clue)[, ]+)?(?:please |can you |could you |would you )?(?:research|search|look up|google|browse|find (?:information|info|sources))\\b|" +
        "\\b(?:search (?:the web|online|the internet|for)|look (?:it |that |this )?up|on the (?:web|internet)|online sources|with sources|cite (?:your )?sources|latest news)\\b")

    // ------------------------------------------------------------------ coding
    /** Code in the message itself. */
    private val CODE_SYNTAX = r("```|\\bdef \\w+\\s*\\(|\\bfunction\\s*\\w*\\s*\\(|=>|#include\\b|\\bconsole\\.log\\b|\\bprint\\(|\\bSystem\\.out\\b|" +
        "\\b(?:public|private|static)\\s+\\w+\\s+\\w+\\s*\\(|\\bfun \\w+\\s*\\(|\\bclass \\w+\\s*[:({]|Traceback \\(most recent call last\\)|\\b\\w+(?:Error|Exception):|" +
        "\\breturn\\s+[\\w(\\[]+[^.?!]*\\)|\\bimport \\w+(?:\\.\\w+)*\\s*(?:$|\\n|;)|\\bfor \\w+ in \\w+\\s*:|\\b\\w+\\s*\\([^)]*\\)\\s*[:{]\\s*$|\\blen\\(|\\bnull pointer\\b|\\bsegfault\\b")
    private val LANGUAGE = r("\\b(?:python|javascript|typescript|java|kotlin|c\\+\\+|c#|csharp|rust|golang|ruby|php|swift|scala|haskell|perl|lua|dart|sql|sqlite|bash|powershell|" +
        "shell script|regex|regular expression|html|css|node\\.?js|react|django|flask|pandas|numpy|gradle|cmake|makefile|dockerfile|json schema)\\b|\\bgo (?:code|program|function)\\b|\\bc (?:code|program|function)\\b")
    private val PROGRAM_NOUN = r("\\b(?:functions?|methods?|class(?:es)?|scripts?|programs?|code|algorithms?|snippets?|regex|unit tests?|test cases?|bugs?|stack ?traces?|" +
        "exceptions?|compil(?:e|er|ing|ation)|syntax errors?|variables?|loops?|recursion|recursive|data structures?|linked lists?|binary search|sort(?:ing)? algorithm|" +
        "api (?:call|endpoint|client)|endpoints?|cli tool|command[- ]line tool|library|libraries|modules?|refactor(?:ing)?|pull request|git)\\b")
    private val CODE_VERB = r("\\b(?:write|writing|implement|implementing|code|coding|debug|debugging|fix|fixing|refactor|optimi[sz]e|review|convert|port|rewrite|" +
        "create|make|build|generate|test|crash(?:es|ed|ing)?|fails?|failing|throws?|raises?|error|errors|returns? (?:the )?wrong|doesn'?t work|isn'?t working|not working)\\b")
    /** Doing words that are only about code when there is something to program ("debug the average function"). */
    private val STRONG_CODE_VERB = r("\\b(?:debug|debugging|refactor|implement|implementing|compile|unit test)\\b")

    // ------------------------------------------------------------------ reasoning
    private val LOGIC = r("\\b(?:puzzles?|riddles?|paradox(?:es)?|brain ?teasers?|logic(?:al)? (?:problem|question|puzzle)|syllogism|deduce|deduction|contradiction|" +
        "liar|knights? and knaves|truth[- ]tellers?|statement is (?:true|false)|(?:is|was) (?:this|that|the) statement (?:true|false)|true or false|" +
        "labels? (?:are|is) (?:all )?(?:wrong|incorrect|mislabel+ed|swapped)|mislabel+ed|if all \\w+ are \\w+|all \\w+ are \\w+.{0,40}\\bare (?:all|some) \\w+|" +
        "explain your reasoning|reason (?:it )?(?:out|step by step)|think step by step|step[- ]by[- ]step reasoning|prove (?:that|it)|work out (?:which|who|how)|" +
        "which (?:box|door|switch|coin|ball|person|one) (?:should|must|would|is|has)|how (?:can|could|would|do) (?:you|i|we) (?:tell|determine|figure out|know|label|identify))\\b")
    private val MATH_CUE = r("\\b(?:calculate|calculation|compute|solve|equation|percent(?:age)?|per cent|average of|mean of|median|probability|odds|ratio|fraction|" +
        "how (?:much|many|long|far|fast)|what (?:is|was|will be) the (?:final|new|total|average|remaining|original)|final (?:price|amount|value|total|cost)|" +
        "show (?:the |your )?(?:working|calculation|steps|math|maths)|interest|discount(?:ed)?|increase[ds]?|decrease[ds]?|profit|loss)\\b|%|\\d\\s*[-+*/×÷x^]\\s*\\d|\\bsquare root\\b")
    private val NUMBER = Regex("(?<![\\w.])\\d[\\d,]*(?:\\.\\d+)?(?![\\d])")

    // ------------------------------------------------------------------ planning and composing
    private val PLAN = r("\\b(?:plan|planning|outline|brainstorm|draft|design|structure|organi[sz]e|prioriti[sz]e|break (?:down|up))\\b.{0,80}\\b(?:projects?|plans?|roadmap|timeline|" +
        "milestones?|phases?|strategy|steps|approach|study|curriculum|trip|itinerary|launch|migration|website|app|essay|presentation|budget|workout|routine|week|weeks|month|months|sprint|backlog|tasks)\\b|" +
        "\\b(?:project plan|roadmap|work breakdown|milestones for|gantt)\\b|^(?:please |can you |could you )?help me (?:plan|organi[sz]e|structure|think through|prepare)\\b")
    private val COMPOSE = r("^(?:please |can you |could you |would you )?(?:write|draft|compose|create|give me)\\b.{0,40}\\b(?:poem|story|essay|letter|speech|summary|paragraph|article|" +
        "blog post|post|haiku|song|lyrics|cover letter|outline|toast|limerick|joke|description|bio|proposal|report|email|e-mail|message to)\\b")
    /** Asks the device to do something now: these keep the action path even when they also say "plan" or "write". */
    private val DEVICE = r("\\b(?:remind(?:er|ers)?|alarm|timer|calendar|add (?:it |this |that )?to (?:my|the)|set (?:a|an|the|up a)|schedule (?:a|an|the|it)|book (?:a|an|the)|" +
        "save (?:it|this|that|to)|to my (?:documents|files|diary|journal|notes|tasks|list|shopping list)|to-?do list|shopping list|diary|journal entry|make sure|don'?t let me)\\b|" +
        // imperative verbs count only where an instruction starts ("Open YouTube", "… and then call Mum"), not inside a
        // description ("a plan to build and launch a website")
        "(?:^|[,;.:]\\s*|\\b(?:and then|then|also|and)\\s+)(?:please\\s+)?(?:send|text|call|phone|ring|open|launch|play|pause|turn (?:on|off)|switch (?:on|off)|delete|cancel|navigate|" +
        "give me directions)\\b(?!\\s+(?:[\\w'-]+\\s+){0,3}(?:website|site|blog|portfolio|product|project|business|campaign|feature|startup|newsletter|course|book)s?\\b)")

    // ------------------------------------------------------------------ self-assessment and memory
    private val SELF = r("\\b(?:your|yourself)\\b.{0,30}\\b(?:capabilit(?:y|ies)|abilit(?:y|ies)|limitations?|limits|strengths?|weakness(?:es)?|features|tools|skills)\\b|" +
        "^(?:(?:so|and|ok|okay|hey)[, ]+)?(?:clu[, ]+)?what (?:else )?can (?:you|clu) do\\b[^a-z]*(?:for me|here|offline|now|exactly|right now)?[?.! ]*$|" +
        "\\bwhat (?:are|is) (?:you|clu) (?:able|capable)\\b|\\bwhat can'?t you do\\b|\\bwhat (?:tools|features|capabilities) do you have\\b|\\b(?:assess|evaluate) (?:yourself|your own)\\b|\\bself[- ]assessment\\b")
    private val MEMORY_Q = r("^(?:(?:so|and|ok|okay|hey)[, ]+)?(?:clu[, ]+)?(?:what|which|who|when|where)(?:'s| is| are| was| were| do| did)? (?:my|i)\\b|" +
        "\\b(?:do|can) you (?:still )?(?:remember|recall) (?:my|what i|that i|when i)\\b|\\bwhat did i (?:tell|say to) you\\b|\\bwhat do you (?:know|remember) about me\\b")

    // ------------------------------------------------------------------ follow-ups
    private val REFERS = r("\\b(?:it|its|that|this|those|these|them|the (?:code|function|script|program|answer|result|plan|puzzle|solution|steps?|list|version|example|calculation))\\b|" +
        "^(?:(?:and|so|but|ok|okay|now|then|also)[, ]+)|^(?:why|how|what about|what if|how about|instead|again|also)\\b|\\b(?:instead|as well|too|again|now)\\s*[?.!]*$")

    private val QUESTION = r("^(?:what|who|whom|whose|when|where|which|why|how|is|are|was|were|do|does|did|can|could|should|would|tell me|explain|describe|define)\\b")

    fun classify(text: String, previousKind: String? = null): IntentDecision {
        val t = text.trim()
        val route = IntentRouter.route(t)
        if (route?.tool?.startsWith("memory.") == true) return IntentDecision(Intent.MEMORY, "memory command (${route.tool})")
        if (SELF.containsMatchIn(t)) return IntentDecision(Intent.SELF_ASSESSMENT, "about CLU's own capabilities")
        // "Look up the date and add it to my calendar" still acts: the planner splits it into a lookup and an action.
        if (RESEARCH.containsMatchIn(t)) return if (DEVICE.containsMatchIn(t) || GoalEngine.actionCue(t)) IntentDecision(Intent.DEVICE_ACTION, "look up, then act")
            else IntentDecision(Intent.RESEARCH, "asked to look it up")
        coding(t)?.let { return IntentDecision(Intent.CODING, it) }
        reasoning(t)?.let { return IntentDecision(Intent.REASONING, it) }
        val device = DEVICE.containsMatchIn(t)
        if (!device && (PLAN.containsMatchIn(t) || COMPOSE.containsMatchIn(t))) return IntentDecision(Intent.PLANNING, if (PLAN.containsMatchIn(t)) "planning" else "writing")
        // A follow-up of code, a puzzle or a plan keeps that intent ("now make it recursive", "why?", "what about step 3?").
        val prev = Intent.values().firstOrNull { it.topicKind != null && it.topicKind == previousKind }
        if (prev != null && !device && wordCount(t) <= 25 && (REFERS.containsMatchIn(t) || Continuation.isFollowUp(t)))
            return IntentDecision(prev, "follows the previous ${prev.name.lowercase()} answer", followUp = true)
        if (MEMORY_Q.containsMatchIn(t)) return IntentDecision(Intent.MEMORY, "about the owner")
        // Everything the action path handled before keeps it (reminders, lists, documents, apps, goals with steps).
        if (route != null && route.tool != "web.search") return IntentDecision(Intent.DEVICE_ACTION, "command (${route.tool})")
        if (device || GoalEngine.needsPlanner(t)) return IntentDecision(Intent.DEVICE_ACTION, "may ask for an action")
        if (t.endsWith("?") || QUESTION.containsMatchIn(t)) return IntentDecision(Intent.FACTUAL, "a question")
        return IntentDecision(Intent.CONVERSATION, "conversation")
    }

    /** Why [t] is a programming request, or null. */
    fun coding(t: String): String? = when {
        CODE_SYNTAX.containsMatchIn(t) -> "contains code"
        LANGUAGE.containsMatchIn(t) && (CODE_VERB.containsMatchIn(t) || PROGRAM_NOUN.containsMatchIn(t)) -> "programming language named"
        PROGRAM_NOUN.containsMatchIn(t) && STRONG_CODE_VERB.containsMatchIn(t) -> "asks to debug or implement code"
        r("\\b(?:write|create|make|build|generate|give me)\\b.{0,30}\\b(?:a |an |the |some )?(?:\\w+ ){0,3}(?:function|script|program|class|method|algorithm|regex|unit tests?|code)\\b").containsMatchIn(t) -> "asks for code"
        else -> null
    }

    /** Why [t] is mathematical or logical reasoning (answered without looking anything up), or null. */
    fun reasoning(t: String): String? {
        if (LOGIC.containsMatchIn(t)) return "logic"
        if (WordMath.isCalculation(t)) return "calculation from the numbers given"
        val numbers = NUMBER.findAll(t).map { it.value.replace(",", "") }.filterNot { Regex("^(?:19|20)\\d\\d$").matches(it) }.count()
        if (numbers >= 2 && MATH_CUE.containsMatchIn(t) && !WordMath.notMath(t)) return "arithmetic"
        if (numbers >= 1 && r("%|\\bpercent(?:age)?\\b|\\bsquare root\\b|\\d\\s*[-+*/×÷^]\\s*\\d").containsMatchIn(t) && !WordMath.notMath(t)) return "arithmetic"
        return null
    }

    private fun wordCount(t: String) = t.split(Regex("\\s+")).count { it.isNotBlank() }

    /** Instructions for the model for this turn (in its [Context] block), by intent. */
    fun note(d: IntentDecision): String? = when (d.intent) {
        Intent.CODING -> "This is a programming request. Answer it yourself from your own knowledge: do not search the web or use tools. " +
            "Give complete, working code in one fenced code block with the language named, then a short explanation. When debugging, say what " +
            "the bug is, why it happens, and show the corrected code. Don't invent library functions."
        Intent.REASONING -> "This is a logic or maths problem. Do not search or use tools: everything needed is in the message. Work through it in " +
            "short numbered steps, checking each step against every condition given. Then give one final answer on its own line, starting \"Answer:\". " +
            "The final answer must agree with your steps; if the steps show a contradiction (for example a self-referential statement), say that " +
            "plainly instead of choosing true or false. Explanations must match the numbers: say what each number is."
        Intent.PLANNING -> "Answer this yourself from your own knowledge: do not search the web or use tools, and don't claim to have created, saved " +
            "or scheduled anything. Be concrete and organised (phases or numbered steps, with what to do in each), and keep it to what was asked."
        else -> null
    }
}
