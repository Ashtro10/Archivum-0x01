package ai.clu.core.agent

/**
 * An exact shape the owner asked for: "in exactly three bullet points", "four points, numbered 1 to 4", "in two
 * sentences". The model is told the shape in that turn's context, and the reply is checked afterwards: a list longer than
 * asked keeps its first N items (the owner asked for exactly N). A shorter one is left as it is: items are never invented
 * to reach the number.
 */
object FormatRule {
    enum class Kind { BULLETS, NUMBERED, SENTENCES }
    data class Rule(val kind: Kind, val n: Int)

    private const val NUM = "(\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)"
    private val WORDS = mapOf("two" to 2, "three" to 3, "four" to 4, "five" to 5, "six" to 6, "seven" to 7, "eight" to 8, "nine" to 9, "ten" to 10)
    private fun r(p: String) = Regex(p, RegexOption.IGNORE_CASE)
    private val BULLETS = r("\\b(?:exactly |only |just )?$NUM (?:short |brief |concise )?(?:bullet(?:ed)?(?: points?)?|bullets|dot points)\\b")
    private val NUMBERED = r("\\b(?:exactly |only |just )?$NUM (?:short |brief |key |main |numbered )?(?:points|reasons|tips|steps|items|ideas|facts|ways|examples)\\b")
    private val SENTENCES = r("\\b(?:in |using |with )?(?:exactly |only |just )?$NUM (?:short )?sentences\\b")

    fun of(text: String): Rule? {
        fun n(m: MatchResult) = m.groupValues[1].lowercase().let { it.toIntOrNull() ?: WORDS[it] }?.takeIf { it in 1..20 }
        BULLETS.find(text)?.let { m -> n(m)?.let { return Rule(Kind.BULLETS, it) } }
        SENTENCES.find(text)?.let { m -> n(m)?.let { return Rule(Kind.SENTENCES, it) } }
        NUMBERED.find(text)?.let { m -> n(m)?.let { return Rule(Kind.NUMBERED, it) } }
        return null
    }

    fun note(rule: Rule): String = when (rule.kind) {
        Kind.BULLETS -> "Format: exactly ${rule.n} bullet points, each on its own line starting with \"- \". No other bullets or numbered lines; at most one short line before them."
        Kind.NUMBERED -> "Format: exactly ${rule.n} numbered points, \"1.\" to \"${rule.n}.\", each on its own line. No other numbered or bulleted lines; at most one short line before them."
        Kind.SENTENCES -> "Format: exactly ${rule.n} sentence${if (rule.n == 1) "" else "s"}, no list."
    }

    private val BULLET_LINE = Regex("^\\s*[-*•]\\s+\\S")
    private val NUMBER_LINE = Regex("^\\s*\\d{1,2}[.)]\\s+\\S")

    /** The reply with list lines beyond the N asked for removed; unchanged when it has N or fewer (or isn't a list). */
    fun enforce(rule: Rule, answer: String): Pair<String, Int> {
        if (rule.kind == Kind.SENTENCES) return answer to 0
        val lines = answer.lines()
        val isItem: (String) -> Boolean = { l -> BULLET_LINE.containsMatchIn(l) || NUMBER_LINE.containsMatchIn(l) }
        val items = lines.indices.filter { isItem(lines[it]) }
        if (items.size <= rule.n) return answer to 0
        val drop = items.drop(rule.n).toSet()
        // continuation lines of a dropped item (indented, not a new item) go with it
        val out = mutableListOf<String>(); var dropping = false
        for ((i, l) in lines.withIndex()) {
            if (i in drop) { dropping = true; continue }
            if (dropping && l.isNotBlank() && !isItem(l) && (l.startsWith(" ") || l.startsWith("\t"))) continue
            dropping = false; out += l
        }
        return out.joinToString("\n").trimEnd() to drop.size
    }
}
