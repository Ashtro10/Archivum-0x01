package ai.clu.core.agent

/**
 * Continuity of an answer across turns, for any topic (nothing here knows what is being listed).
 *
 * Measured failure (Phase 6): "Tell me the names of all 20 Primarchs" got 11 names; "What about the rest?" then got an
 * answer about power saving and charging stations. The history was in the prompt, but nothing said which exchange "the
 * rest" belonged to, and a small model took it from an older, unrelated exchange in the same conversation.
 *
 * * [note]: a message that only makes sense as a continuation ("what about the rest?", "continue", "the other ones")
 *   gets an explicit note naming the exchange it continues: the owner's request, how many items were asked for and
 *   given, and the last one, so the model resumes the right answer instead of guessing.
 * * [requestedCount] / [items]: a request for N items ("all 20 …", "top 5 …", "name ten …") is checked against the
 *   items the answer actually listed; a short list is continued once (CluAgent), and the model is told to say so rather
 *   than invent items it isn't sure of.
 */
object Continuation {
    private fun r(p: String) = Regex(p, RegexOption.IGNORE_CASE)
    private const val LEAD = "(?:(?:ok(?:ay)?|and|so|but|please|clu|now|then|alright|right)[ ,]+)*"
    private const val REST = "(?:the )?(?:rest(?: of (?:them|the list|it))?|remaining(?: ones?)?|others|other ones|other (?:\\d+|names|items|ones)|remainder|missing ones?)"
    private val CONTINUE = r("^$LEAD(?:" +
        "(?:what|how) about $REST|" +
        "(?:and |also )?(?:give me |tell me |list |name |show me |what are |who are |and )?$REST(?: (?:please|too|as well))?|" +
        "(?:please )?(?:continue|go on|keep going|carry on|finish(?: (?:the|that|your) (?:list|answer))?|complete (?:the|that|your) (?:list|answer)|more(?: please)?|next|what else|anything else|and then)|" +
        "(?:you )?(?:missed|forgot|skipped) (?:some|the rest|a few|others)" +
        ")[ .!?]*$")

    private val NUMBER_WORDS = mapOf("two" to 2, "three" to 3, "four" to 4, "five" to 5, "six" to 6, "seven" to 7, "eight" to 8, "nine" to 9, "ten" to 10,
        "eleven" to 11, "twelve" to 12, "thirteen" to 13, "fourteen" to 14, "fifteen" to 15, "sixteen" to 16, "seventeen" to 17, "eighteen" to 18,
        "nineteen" to 19, "twenty" to 20, "thirty" to 30, "forty" to 40, "fifty" to 50, "a dozen" to 12, "dozen" to 12)
    private const val NUM = "(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|a dozen|dozen)"
    /** "all 20 Primarchs", "the 12 apostles", "top 5 films", "name ten rivers", "list 7 wonders", "20 names of …". */
    private val COUNT = listOf(
        r("\\b(?:all|the|every one of the|each of the|list(?: all)?(?: the)?|name(?: all)?(?: the)?|give me(?: all)?(?: the)?|tell me(?: all)?(?: the)?|what are(?: all)?(?: the)?|top|best|first)\\s+$NUM\\s+(?:[\\p{L}'-]+\\s+){0,3}?[\\p{L}'-]+"),
        r("^\\s*$NUM\\s+(?:[\\p{L}'-]+\\s+){0,3}?[\\p{L}'-]+"),
    )
    /** A count that is a year, a quantity of something not listed ("20 minutes", "5 km") is not a list request. */
    private val NOT_LIST = r("\\b$NUM\\s+(?:minutes?|hours?|seconds?|days?|weeks?|months?|years?|km|kms|kilometres?|kilometers?|miles?|metres?|meters?|kg|grams?|percent|%|degrees?|rupees?|dollars?|euros?|pounds?|times)\\b")

    /** A single word ("rest", "remaining") is too ambiguous to be read as a continuation; "the rest", "continue" are not. */
    fun isContinuation(text: String): Boolean { val t = text.trim().trimEnd('.', '!', '?', ' ').lowercase()
        return t !in setOf("rest", "remaining", "others") && CONTINUE.matches(text.trim()) }

    /** Any message that only makes sense against the previous answer: a continuation, a reference to it, or a clarification. */
    fun isFollowUp(text: String) = isContinuation(text) || REFERENCE.any { it.first.matches(text.trim()) } ||
        CLARIFY.matchEntire(text.trim())?.let { domainOk(it.groupValues[1]) } == true

    /**
     * A message about the previous answer itself (continue it, explain it, expand one of its points): answered from the
     * conversation, never researched as a new question. "Is that true?" / "tell me more" are not included: those may
     * rightly check or look further.
     */
    fun isAboutPreviousAnswer(text: String) = isContinuation(text) || REFERENCE.take(2).any { it.first.matches(text.trim()) }

    /** A domain is a short name ("Warhammer 40K", "the Marvel films"), not a question or an instruction. */
    private fun domainOk(d: String): Boolean {
        val w = d.trim().split(Regex("\\s+"))
        return w.size in 1..5 && w.none { it.lowercase().trim(',', '.') in NOT_DOMAIN } && !d.any { it.isDigit() && w.size == 1 && d.all { c -> c.isDigit() || c == '.' } }
    }
    private val NOT_DOMAIN = setOf("how", "what", "why", "when", "where", "who", "which", "do", "does", "did", "i", "you", "me", "my", "is", "are", "can", "should",
        "minutes", "minute", "hours", "hour", "days", "seconds", "remind", "set", "tell", "please", "it", "that", "this", "them", "general", "short", "detail", "brief")

    private val ORDINALS = mapOf("first" to 1, "second" to 2, "third" to 3, "fourth" to 4, "fifth" to 5, "sixth" to 6, "seventh" to 7, "eighth" to 8, "ninth" to 9, "tenth" to 10,
        "1st" to 1, "2nd" to 2, "3rd" to 3, "4th" to 4, "5th" to 5, "6th" to 6, "7th" to 7, "8th" to 8, "9th" to 9, "10th" to 10)
    private const val ORD = "(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\\d{1,2}(?:st|nd|rd|th)?)"
    private const val PART = "(?:point|item|one|bullet|step|reason|part|thing|tip|option|name|idea|example|paragraph)"
    /** References to the previous answer, each with what the model is told to do. */
    private val REFERENCE: List<Pair<Regex, String>> = listOf(
        r("^$LEAD(?:what do you mean|what does that mean|what did you mean|meaning\\?|i don'?t (?:get|understand)(?: it| that| you)?|huh|come again|say that again(?: differently)?|" +
            "can you (?:explain|clarify)(?: that| it)?|explain (?:that|it)(?: (?:again|more simply|better))?|clarify(?: that)?)[ .!?]*$") to
            "The owner did not understand your previous answer. Explain it again more clearly and simply, in different words, without adding new claims.",
        r("^$LEAD(?:(?:can you |please )?(?:expand|elaborate) on|(?:tell me |say )?more about|explain|go deeper (?:in|into|on)|what about|why) (?:the |your |that |point |item |number |#)?$ORD(?: $PART)?(?: (?:you (?:mentioned|said|gave|listed)|in your (?:list|answer)))?[ .!?]*$") to
            "ORDINAL",
        r("^$LEAD(?:(?:can you |please )?(?:expand|elaborate)(?: on (?:that|it|this))?|tell me more(?: about (?:that|it|this))?|go on about (?:that|it)|more detail(?:s)?(?: please)?|" +
            "what about (?:that|it|this)|and (?:that|this)|why (?:is|was) that|why|how so|how come|really|is that (?:true|right|correct)|are you sure)[ .!?]*$") to
            "This message is about your previous answer in this conversation. Answer it about that answer, not any earlier topic; if it asks why or whether you are sure, say what your answer rests on and what you are unsure of.",
    )

    /** "From Warhammer 40K.", "I mean the Warhammer ones", "in Warhammer 40k", "no, Warhammer 40K not Warframe": the domain the previous question meant. */
    private val CLARIFY = r("^(?:no[,.]?\\s+|not that[,.]?\\s+|sorry[,.]?\\s+)?(?:i (?:mean|meant)|i'?m (?:talking|asking) about|i am (?:talking|asking) about|i was (?:talking|asking) about|" +
        "the ones? (?:from|in)|from|in|about)\\s+(?:(?-i:the)\\s+)?([\\p{L}\\p{N}][\\p{L}\\p{N}'’:,.\\- ]{1,60}?)(?:\\s+(?:one|ones|version|universe|series|franchise|lore|games?|books?))?(?:\\s*,?\\s*not\\s+[\\p{L}\\p{N}' -]{1,40})?[ .!?]*$")

    /**
     * A clarification of the previous question: that question asked again, about the domain the owner named (null when
     * [text] isn't one, or there is no earlier question). "From Warhammer 40K." after "Tell me the names of all the
     * Primarchs" → "Tell me the names of all the Primarchs (in Warhammer 40K)".
     */
    fun clarified(text: String, previousRequest: String?): String? {
        val t = text.trim()
        if (previousRequest.isNullOrBlank() || t.split(Regex("\\s+")).size > 9) return null
        val m = CLARIFY.matchEntire(t) ?: return null
        val domain = m.groupValues[1].trim().trimEnd('.', ',', ' ')
        if (domain.isBlank() || !domainOk(domain) || domain.equals("english", true)) return null
        // a word the previous question already had is not a new domain ("about Horus" after "tell me about Horus")
        if (previousRequest.contains(domain, ignoreCase = true)) return null
        return previousRequest.trim().trimEnd('.', '?', '!') + " (in $domain)" + (if (previousRequest.trim().endsWith("?")) "?" else "")
    }

    /** The note for a clarified question: the previous answer was about something else and must not be repeated. */
    fun clarifiedNote(domain: String) = "The owner clarified that this question is about $domain. Your previous answer was about something else: " +
        "do not repeat or build on it; answer about $domain only. Give only what you are sure of for $domain, and say which parts you are unsure of."

    /** The domain a [clarified] question names. */
    fun domainOf(clarifiedRequest: String): String? = Regex("\\(in ([^)]+)\\)\\??$").find(clarifiedRequest)?.groupValues?.get(1)

    /** The note for a reference to the previous answer ("what do you mean?", "expand on the second point"), or null. */
    fun referenceNote(text: String, previousAnswer: String?): String? {
        if (previousAnswer.isNullOrBlank()) return null
        val t = text.trim()
        for ((re, note) in REFERENCE) {
            val m = re.matchEntire(t) ?: continue
            if (note != "ORDINAL") return note
            val items = items(previousAnswer).ifEmpty { points(previousAnswer) }
            val raw = m.groupValues[1].lowercase()
            val n = if (raw == "last") items.size else ORDINALS[raw] ?: raw.takeWhile { it.isDigit() }.toIntOrNull() ?: return null
            val item = items.getOrNull(n - 1)
                ?: return "The owner asked about point $n of your previous answer, but that answer has only ${items.size} point${if (items.size == 1) "" else "s"}. Say so, and ask which one they mean."
            return "The owner asks you to expand on point $n of your previous answer, which was: \"${item.take(300)}\". Expand on that point only, " +
                "in more depth, without repeating the other points."
        }
        return null
    }

    /** Paragraph-level points of an answer without a list: its sentences. */
    private fun points(answer: String): List<String> = answer.split(Regex("(?<=[.!?])\\s+|\\n+")).map { it.trim() }.filter { it.length > 15 }

    /** How many items [request] asks for, if it names a number (2–100); null when it doesn't ask for a counted list. */
    fun requestedCount(request: String): Int? {
        val t = request.trim()
        if (NOT_LIST.containsMatchIn(t)) return null
        val m = COUNT.firstNotNullOfOrNull { it.find(t) } ?: return null
        val raw = m.groupValues[1].lowercase()
        return (raw.toIntOrNull() ?: NUMBER_WORDS[raw])?.takeIf { it in 2..100 }
    }

    /** The items an answer lists: numbered items ("1. …", "2) …", inline or on lines), else bullet lines. */
    fun items(answer: String): List<String> {
        val numbered = Regex("(?:^|\\s)(\\d{1,3})[.)]\\s+(.+?)(?=\\s+\\d{1,3}[.)]\\s|\\n|$)").findAll(answer)
            .map { it.groupValues[1].toInt() to it.groupValues[2].trim().trimEnd(',', ';') }.toList()
        if (numbered.size >= 2) {
            // a real list counts up from 1 (or from where a continuation resumed); stray numbers don't
            val run = numbered.zipWithNext().count { (a, b) -> b.first == a.first + 1 }
            if (run >= numbered.size / 2) return numbered.map { it.second }
        }
        val bullets = answer.lines().map { it.trim() }.filter { Regex("^[-*•]\\s+\\S").containsMatchIn(it) }.map { it.drop(1).trim() }
        return if (bullets.size >= 2) bullets else emptyList()
    }

    /** The highest item number already given (for continuing the numbering), or the item count. */
    fun lastNumber(answer: String): Int = Regex("(?:^|\\s)(\\d{1,3})[.)]\\s").findAll(answer).mapNotNull { it.groupValues[1].toIntOrNull() }.maxOrNull() ?: items(answer).size

    /**
     * The note for a continuation message: which exchange it continues and where to resume. Null when [text] is not a
     * continuation or there is no earlier answer in this conversation to continue.
     */
    fun note(text: String, previousRequest: String?, previousAnswer: String?): String? {
        if (!isContinuation(text) || previousRequest.isNullOrBlank() || previousAnswer.isNullOrBlank()) return null
        val asked = requestedCount(previousRequest); val got = items(previousAnswer)
        val req = previousRequest.trim().take(300)
        return buildString {
            append("This message continues your previous answer in this conversation, not any earlier topic. The owner had asked: \"").append(req).append("\". ")
            if (got.isNotEmpty()) {
                append("You listed ").append(got.size).append(if (asked != null) " of the $asked requested" else "").append(" so far; the last was \"").append(got.last().take(80)).append("\". ")
                append("Give the remaining ones")
                if (asked != null && asked > got.size) append(" (").append(asked - got.size).append(" more)")
                append(", numbered from ").append(lastNumber(previousAnswer) + 1).append(", without repeating any. ")
            } else append("Continue that answer from where it stopped, without repeating what you said. ")
            append("If you are not sure of some, say so instead of inventing them.")
        }
    }

    /** The instruction for a request that asks for [n] items (added to that turn's context). */
    fun listInstruction(n: Int) = "The owner asked for $n items: list all $n, numbered, one per line. If you are not certain of some, list the ones you know and say how many you are unsure of; never invent items to reach $n."

    /** The follow-up request when a reply listed fewer items than asked (one extra generation). */
    fun completeRequest(asked: Int, answer: String): String {
        val n = lastNumber(answer)
        return "You listed $n of the $asked items I asked for. Continue the numbered list from ${n + 1} to $asked, without repeating any. " +
            "If you don't know some of them for certain, give the ones you know and say so."
    }
}
