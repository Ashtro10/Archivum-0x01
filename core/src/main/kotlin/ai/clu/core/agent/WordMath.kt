package ai.clu.core.agent

import ai.clu.core.tools.CalcTool

/**
 * Calculations stated in words ("My laptop has 32 GB of RAM. Windows uses 7 GB … If I keep 25% of the remaining memory
 * free, how much is available?"), worked out by code, not by the model and never by a search.
 *
 * Measured failure: that question went to the planner, which made "available memory" a fact to look up; memory and web
 * search found nothing and the reply was "I couldn't find available memory. Nothing was changed." The numbers were all in
 * the message.
 *
 * [solve] handles the common shape — a starting amount, amounts taken away or added, a percentage of the total or of
 * what is left — and shows every step with its unit. It returns null whenever any number in the message has no clear
 * role (or units differ), rather than guessing; the model then works it out with [note] and [check] re-computes every
 * equation it writes.
 */
object WordMath {
    data class Solution(val steps: List<String>, val value: Double, val unit: String, val text: String)

    private fun r(p: String) = Regex(p, RegexOption.IGNORE_CASE)
    private const val N = "(\\d[\\d,]*(?:\\.\\d+)?)"
    private val UNIT = "(%|percent\\b|per cent\\b|[kmgt]i?b\\b|bytes?\\b|kilobytes?|megabytes?|gigabytes?|terabytes?|km\\b|kms\\b|kilomet(?:er|re)s?|miles?\\b|m\\b|met(?:er|re)s?|cm\\b|mm\\b|" +
        "kg\\b|kilograms?|g\\b|grams?|l\\b|lit(?:er|re)s?|ml\\b|hours?\\b|hrs?\\b|minutes?\\b|mins?\\b|seconds?\\b|secs?\\b|days?\\b|weeks?\\b|months?\\b|" +
        "rupees?\\b|rs\\.?|inr\\b|dollars?\\b|usd\\b|euros?\\b|pounds?\\b|cores?\\b|threads?\\b|tokens?\\b|items?\\b|apples?\\b|people\\b|students?\\b|pages?\\b|books?\\b|units?\\b)?"
    private val QUANTITY = r("(?<![\\w.])([₹$€£])?\\s?$N\\s*$UNIT")
    private val YEAR = r("^(?:19|20)\\d\\d$")

    private val SUBTRACT = r("\\b(?:uses?|used|using|takes?|took|taken|consumes?|consumed|spends?|spent|pays?|paid|costs?|eats?|ate|gives?|gave|given|loses?|lost|" +
        "needs?|occupies|occupied|minus|less|sells?|sold|removes?|removed|withdraws?|withdrew|deducts?|deducted|reserves?|reserved|keeps?|keep|set aside|sets aside|" +
        "saves?|saved|allocates?|allocated|donates?|donated|subtract|off|discount|discounted|reduced|decreased|decreases?|drops?|dropped|falls?|fell|lowered|" +
        "marked down|tax|lend|lent|drinks?|drank|wastes?|wasted|burns?|burned)\\b")
    private val ADD = r("\\b(?:gets?|got|receives?|received|earns?|earned|adds?|added|plus|gains?|gained|finds?|found|deposits?|deposited|buys?|bought|increases?|increased|rises?|rose|raised|grows?|grew|marked up|goes up|went up|more)\\b")
    private val COST = r("costs?|priced")
    private val BASE = r("\\b(?:has|have|had|with|total|totals|start(?:s|ed)? with|budget|is|are|comes with|contains?|holds|of)\\b")
    private val OF_REST = r("\\bof (?:the |what(?:'s| is) )?(?:remaining|remainder|rest|left|left ?over|leftover|what remains|free|available)\\b|\\bof (?:it|that)\\b")
    private val OF_TOTAL = r("\\bof (?:the |my |its |his |her )?(?:total|original|whole|full|entire|all)\\b")
    private val PORTION_ASKED = r("\\bhow much (?:is |do i |will i |would i |should i |does it )?(?:reserve|reserved|keep|set aside|save|saved|spend|spent)\\b|\\bhow much (?:goes|is) (?:to|for)\\b")
    private val CUE = r("\\b(?:calculate|calculation|compute|work out|how (?:much|many)|total|in total|left|remaining|remain|available|free|leftover|sum|difference|" +
        "show (?:the |your )?(?:calculation|working|math|maths|steps)|final (?:price|amount|value|total|cost)|new (?:price|amount|value|total|cost)|" +
        "what (?:is|was) the (?:price|cost|amount) (?:now|after))\\b")
    /** Not a word problem: the numbers belong to something to look up or to do. */
    private val NOT_MATH = r("\\b(?:latest|newest|current(?:ly)?|price of|stock|weather|news|release|version|remind|alarm|timer|schedule|calendar|meeting|appointment|busy|am i free|are you free|o'?clock|in \\d+ (?:minutes|hours|days))\\b|\\d{1,2}:\\d{2}|\\b\\d{1,2}\\s?(?:am|pm|a\\.m\\.|p\\.m\\.)(?!\\w)")
    private val TOTAL_ASK = r("\\b(?:in total|total|altogether|combined|all together|sum|add(?:ed)? up)\\b")
    private val MULTIPLY = r("\\b(?:each|per|every|times|twice|double|triple|half|quarter|average|ratio|split|divided|share(?:d)? equally)\\b")

    private data class Q(val value: Double, val unit: String, val percent: Boolean, val clause: Int, val start: Int, val raw: String)

    /** The numbers belong to something to look up or to do (a release, a price to look up, a time), not to a calculation. */
    fun notMath(text: String) = NOT_MATH.containsMatchIn(text)

    /** The message is a calculation from numbers it states (two or more), not a lookup or an action. */
    fun isCalculation(text: String): Boolean {
        if (NOT_MATH.containsMatchIn(text)) return false
        if (percentForm(text) != null) return true
        val qs = quantities(text)
        return qs.size >= 2 && CUE.containsMatchIn(text)
    }

    private fun unitOf(raw: String?): String {
        val u = raw.orEmpty().trim().lowercase().trimEnd('.')
        return when {
            u.isEmpty() -> ""
            u == "%" || u.startsWith("percent") || u.startsWith("per cent") -> "%"
            u in setOf("gb", "gib", "gigabyte", "gigabytes") -> "GB"; u in setOf("mb", "mib", "megabyte", "megabytes") -> "MB"
            u in setOf("tb", "tib", "terabyte", "terabytes") -> "TB"; u in setOf("kb", "kib", "kilobyte", "kilobytes") -> "KB"
            u in setOf("km", "kms") || u.startsWith("kilomet") -> "km"; u.startsWith("mile") -> "miles"
            u in setOf("hr", "hrs") || u.startsWith("hour") -> "hours"; u in setOf("min", "mins") || u.startsWith("minute") -> "minutes"
            u in setOf("sec", "secs") || u.startsWith("second") -> "seconds"
            u in setOf("rs", "inr", "₹") || u.startsWith("rupee") -> "rupees"; u in setOf("usd", "$") || u.startsWith("dollar") -> "dollars"
            u == "€" || u.startsWith("euro") -> "euros"; u == "£" || u.startsWith("pound") -> "pounds"
            u in setOf("kg") || u.startsWith("kilogram") -> "kg"; u in setOf("l") || u.startsWith("lit") -> "litres"
            else -> u.removeSuffix("s").let { if (it.length > 1) it + "s" else it }
        }
    }

    private fun clauses(text: String): List<IntRange> {
        // Sentences, then commas / semicolons / "and" / "then" / "but" inside them.
        val cuts = r("[.;:!?](?=\\s|$)|,|\\band\\b|\\bthen\\b|\\bbut\\b|\\bif\\b|\\bafter\\b").findAll(text).map { it.range.first }.toList()
        val out = mutableListOf<IntRange>(); var s = 0
        for (c in cuts) { if (c > s) out += s until c; s = c + 1 }
        if (s < text.length) out += s until text.length
        return out
    }

    private fun quantities(text: String): List<Q> {
        val cl = clauses(text)
        return QUANTITY.findAll(text).mapNotNull { m ->
            val num = m.groupValues[2].replace(",", "")
            // "3.25" inside a decimal, ordinal-like "1st", a year: not a quantity of this problem
            if (YEAR.matches(num) && m.groupValues[3].isBlank() && m.groupValues[1].isBlank()) return@mapNotNull null
            // "40K", "3D", "4G": a number joined to a letter is a name, not a quantity
            val numEnd = m.groups[2]!!.range.last + 1
            if (m.groupValues[3].isBlank() && text.getOrNull(numEnd)?.isLetter() == true) return@mapNotNull null
            val v = num.toDoubleOrNull() ?: return@mapNotNull null
            val unit = unitOf(m.groupValues[3].ifBlank { m.groupValues[1] })
            Q(v, unit, unit == "%", cl.indexOfFirst { m.range.first in it }, m.range.first, m.value.trim())
        }.toList()
    }

    private fun fmt(v: Double) = CalcTool.format(v).replace(",", "")
    private fun withUnit(v: Double, unit: String) = if (unit.isEmpty()) fmt(v) else "${fmt(v)} $unit"

    /** The worked solution, or null when the message isn't a calculation this can do without guessing. */
    fun solve(text: String): Solution? {
        if (NOT_MATH.containsMatchIn(text)) return null
        percentForm(text)?.let { return it }
        if (!isCalculation(text) || MULTIPLY.containsMatchIn(text)) return null
        val qs = quantities(text)
        val cl = clauses(text)
        val amounts = qs.filter { !it.percent }
        if (amounts.isEmpty()) return null
        val units = amounts.map { it.unit }.filter { it.isNotEmpty() }.distinct()
        if (units.size > 1) return null // GB with MB, hours with minutes: not mixed silently
        val unit = units.firstOrNull() ?: ""
        val base = amounts.first()
        // The first amount is the starting one: in a clause saying so, before any verb that takes away or adds.
        val baseClause = text.substring(cl[base.clause].first, minOf(text.length, cl[base.clause].last + 1))
        val beforeBase = baseClause.substring(0, (base.start - cl[base.clause].first).coerceIn(0, baseClause.length))
        // "A jacket costs 80 dollars": in the opening clause, "costs" states the starting amount, it doesn't take one away.
        if (SUBTRACT.findAll(beforeBase).any { !(base.clause == 0 && COST.matches(it.value)) }) return null
        val sumAsked = TOTAL_ASK.containsMatchIn(text) && qs.none { it.percent }
        if (!BASE.containsMatchIn(baseClause) && base.clause != 0) return null

        val steps = mutableListOf<String>()
        var running = base.value
        var portion: Double? = null
        val run = mutableListOf(fmt(base.value)); var lastOp: Int? = null; var lastClause = -1
        fun flushRun(label: String) {
            if (run.size > 1) { steps += "${run.joinToString(" ")} = ${withUnit(running, unit)}$label" }
            run.clear(); run += fmt(running)
        }
        for (q in qs) {
            if (q === base) continue
            val c = cl[q.clause]; val clause = text.substring(c.first, minOf(text.length, c.last + 1))
            // the verb before this number in its clause, else the one carried from the previous clause of the same list
            val before = clause.substring(0, (q.start - c.first).coerceIn(0, clause.length))
            val after = clause.substring((q.start - c.first + q.raw.length).coerceIn(0, clause.length))
            val sub = SUBTRACT.containsMatchIn(before) || SUBTRACT.containsMatchIn(after)
            val add = ADD.containsMatchIn(before) || ADD.containsMatchIn(after)
            val op = when { sub && !add -> -1; add && !sub -> 1; !sub && !add && lastOp != null && q.clause == lastClause + 1 -> lastOp
                !sub && !add && sumAsked && !SUBTRACT.containsMatchIn(text) -> 1; else -> return null }
            if (q.percent) {
                val of = if (OF_TOTAL.containsMatchIn(after) && !OF_REST.containsMatchIn(after)) base.value else running
                flushRun("")
                val part = of * q.value / 100.0
                steps += "${fmt(q.value)}% of ${withUnit(of, unit)} = ${fmt(q.value / 100.0)} × ${fmt(of)} = ${withUnit(part, unit)}"
                portion = part
                val next = running + op * part
                steps += "${fmt(running)} ${if (op < 0) "−" else "+"} ${fmt(part)} = ${withUnit(next, unit)}"
                running = next; run.clear(); run += fmt(running)
            } else {
                if (q.unit.isNotEmpty() && q.unit != unit) return null
                run += if (op < 0) "− ${fmt(q.value)}" else "+ ${fmt(q.value)}"
                running += op * q.value
            }
            lastOp = op; lastClause = q.clause
        }
        flushRun("")
        if (steps.isEmpty()) return null
        val wantsPortion = PORTION_ASKED.containsMatchIn(text) && portion != null
        val value = if (wantsPortion) portion!! else running
        val answer = if (wantsPortion) "Answer: ${withUnit(value, unit)}." else "Answer: ${withUnit(value, unit)}${if (value < 0) " (more is used than there is)" else ""}."
        val body = "Calculation${if (unit.isNotEmpty()) " ($unit)" else ""}:\n" + steps.mapIndexed { i, s -> "${i + 1}. $s" }.joinToString("\n") + "\n\n" + answer
        return Solution(steps, value, unit, body)
    }

    private val PART_OF_WHOLE = listOf(
        // "What percentage of 250 is 40?"
        r("\\bwhat (?:percent(?:age)?|per cent|%) of $N\\s*(?:[a-z]+\\s+)?(?:is|are|was|were) $N\\b") to intArrayOf(2, 1),
        // "40 is what percentage of 250?"
        r("(?<![\\w.])$N\\s*(?:[a-z]+\\s+)?(?:is|are|was|were) what (?:percent(?:age)?|per cent|%) of $N\\b") to intArrayOf(1, 2),
        // "I scored 42 out of 60. What percentage is that?"
        r("(?<![\\w.])$N\\s+(?:out of|of|/)\\s+$N\\b.{0,80}\\bwhat (?:percent(?:age)?|per cent|%)\\b") to intArrayOf(1, 2))
    // "If 30% of a number is 45, what is the number?"
    private val WHOLE_FROM_PART = r("(?<![\\w.])$N\\s*(?:%|percent|per cent) of (?:a|an|the|some|this|that) (?:number|amount|value|total|price|sum)\\s+(?:is|was|equals|comes to) $N\\b")

    /** "What percentage of A is B", "B out of A as a percentage", "P% of a number is B": one division, shown with its meaning. */
    private fun percentForm(text: String): Solution? {
        for ((re, idx) in PART_OF_WHOLE) re.find(text)?.let { m ->
            val part = m.groupValues[idx[0]].replace(",", "").toDoubleOrNull() ?: return null
            val whole = m.groupValues[idx[1]].replace(",", "").toDoubleOrNull()?.takeIf { it != 0.0 } ?: return null
            val pct = part / whole * 100
            val steps = listOf("The part is ${fmt(part)} and the whole is ${fmt(whole)}.",
                "${fmt(part)} ÷ ${fmt(whole)} = ${fmt(part / whole)}", "${fmt(part / whole)} × 100 = ${fmt(pct)}%")
            return Solution(steps, pct, "%", "Calculation:\n" + steps.mapIndexed { i, s -> "${i + 1}. $s" }.joinToString("\n") + "\n\nAnswer: ${fmt(pct)}%.")
        }
        WHOLE_FROM_PART.find(text)?.let { m ->
            val p = m.groupValues[1].replace(",", "").toDoubleOrNull()?.takeIf { it != 0.0 } ?: return null
            val part = m.groupValues[2].replace(",", "").toDoubleOrNull() ?: return null
            val whole = part / (p / 100)
            val steps = listOf("${fmt(p)}% of the number is ${fmt(part)}, so the number × ${fmt(p / 100)} = ${fmt(part)}.",
                "number = ${fmt(part)} ÷ ${fmt(p / 100)} = ${fmt(whole)}", "Check: ${fmt(p)}% of ${fmt(whole)} = ${fmt(p / 100)} × ${fmt(whole)} = ${fmt(whole * p / 100)}")
            return Solution(steps, whole, "", "Calculation:\n" + steps.mapIndexed { i, s -> "${i + 1}. $s" }.joinToString("\n") + "\n\nAnswer: ${fmt(whole)}.")
        }
        return null
    }

    /** The instruction for a calculation [solve] could not do: work it out from the message, step by step, with units. */
    const val NOTE = "This is a calculation from the numbers in the message. Do not search or use tools. Work it out step by step, one line per step, " +
        "writing each step as an equation with its units (for example \"32 GB − 7 GB = 25 GB\"), then give the answer on its own line."

    private val EQUATION = Regex("((?:\\d[\\d,]*(?:\\.\\d+)?\\s*(?:[A-Za-z%]{1,8}\\s*)?[-+×x*/÷−]\\s*)+\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:[A-Za-z%]{1,8}\\s*)?=\\s*(\\d[\\d,]*(?:\\.\\d+)?)")

    /**
     * Every "a − b × c = d" the model wrote, re-computed: a wrong result is corrected in place and listed, so a slip in a
     * model's arithmetic never reaches the owner as fact. Returns the answer and the corrections made.
     */
    fun check(answer: String): Pair<String, List<String>> {
        val fixes = mutableListOf<String>()
        val out = EQUATION.replace(answer) { m ->
            val expr = m.groupValues[1].replace(Regex("(?<=\\d)\\s*[A-Za-z]{1,8}\\b"), "").replace("−", "-").replace("×", "*").replace("÷", "/").replace(",", "")
                .replace(Regex("(?<=\\d)\\s*x\\s*(?=\\d)"), "*")
            val v = runCatching { CalcTool.evaluate(expr) }.getOrNull() ?: return@replace m.value
            val said = m.groupValues[2].replace(",", "").toDoubleOrNull() ?: return@replace m.value
            if (kotlin.math.abs(v - said) <= 1e-6 * maxOf(1.0, kotlin.math.abs(v)) || kotlin.math.abs(v - said) < 0.006) m.value
            else { fixes += "${m.groupValues[1].trim()} = ${fmt(v)} (not ${m.groupValues[2]})"; m.value.substring(0, m.value.length - m.groupValues[2].length) + fmt(v) }
        }
        return out to fixes
    }
}
