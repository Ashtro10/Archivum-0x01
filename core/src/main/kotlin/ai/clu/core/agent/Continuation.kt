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
