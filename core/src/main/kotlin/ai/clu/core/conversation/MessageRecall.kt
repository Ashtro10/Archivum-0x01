package ai.clu.core.conversation

import ai.clu.core.db.SqlDriver
import ai.clu.core.db.lng
import ai.clu.core.db.str
import ai.clu.core.memory.TextAnalysis
import kotlin.math.ln

/**
 * Earlier messages that matter to the current one, found in the stored conversations (SQLite) and ranked with BM25 —
 * the same retrieval idea as long-term memory, over conversation history instead. It reads candidate rows with an
 * indexed, bounded query (never the whole archive) and keeps the few best.
 *
 * Used for two cases only, so unrelated conversations are not mixed in:
 * * the current conversation has outgrown the context window: its trimmed part is searched for what the new message
 *   refers to;
 * * the owner explicitly refers to another conversation ("remember when we talked about…", "last time you said…").
 */
class MessageRecall(private val db: SqlDriver) {
    data class Hit(val messageId: String, val conversationId: String, val conversationTitle: String, val role: Role, val content: String,
                   val createdAt: Long, val score: Double)

    /**
     * The best earlier messages for [query]. [onlyConversation]: search that conversation only, messages before
     * [beforeMessage] (its trimmed part). [excludeConversation]: search all other conversations. At most [limit] hits scoring
     * at least [minScore].
     */
    fun search(query: String, onlyConversation: String? = null, beforeMessage: String? = null, excludeConversation: String? = null,
               limit: Int = 4, minScore: Double = 1.0): List<Hit> {
        val terms = TextAnalysis.tokens(query).distinct()
        if (terms.isEmpty()) return emptyList()
        // Candidates: messages containing at least one of the (up to six) longest terms, newest first, bounded.
        val probe = terms.sortedByDescending { it.length }.take(6)
        val where = mutableListOf("m.deleted = 0", "c.deleted = 0", "(" + probe.joinToString(" OR ") { "m.content LIKE ?" } + ")")
        val args = mutableListOf<Any?>().apply { probe.forEach { add("%$it%") } }
        onlyConversation?.let { where += "m.conversation_id = ?"; args += it }
        // before a message: earlier in time, or stored before it at the same millisecond
        beforeMessage?.let { where += "(m.created_at < (SELECT created_at FROM messages WHERE id = ?) OR (m.created_at = (SELECT created_at FROM messages WHERE id = ?) AND m.rowid < (SELECT rowid FROM messages WHERE id = ?)))"; args += it; args += it; args += it }
        excludeConversation?.let { where += "m.conversation_id <> ?"; args += it }
        val rows = db.query("""SELECT m.id, m.conversation_id, c.title, m.role, m.content, m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id
            WHERE ${where.joinToString(" AND ")} ORDER BY m.created_at DESC LIMIT $CANDIDATES""", args) {
            Hit(it.str(0), it.str(1), it.str(2), runCatching { Role.valueOf(it.str(3)) }.getOrDefault(Role.USER), it.str(4), it.lng(5), 0.0)
        }.filter { it.role == Role.USER || it.role == Role.ASSISTANT }
        if (rows.isEmpty()) return emptyList()
        val docs = rows.map { TextAnalysis.termFrequencies(it.content) }
        val avg = docs.map { d -> d.values.sum() }.average().coerceAtLeast(1.0)
        val n = docs.size
        val df = terms.associateWith { t -> docs.count { t in it } }
        return rows.mapIndexed { i, h ->
            val d = docs[i]; val len = d.values.sum().toDouble()
            var s = 0.0
            for (t in terms) {
                val f = d[t] ?: continue
                val idf = ln(1 + (n - df.getValue(t) + 0.5) / (df.getValue(t) + 0.5)) + 0.3 // +0.3 keeps terms common in a small candidate set meaningful
                s += idf * f * (K1 + 1) / (f + K1 * (1 - B + B * len / avg))
            }
            // a hit must cover at least half of the query's terms (and two, when the query has two or more)
            val matched = terms.count { it in d }
            val need = minOf(terms.size, maxOf(2, (terms.size + 1) / 2))
            h.copy(score = if (matched < need) 0.0 else s)
        }.filter { it.score >= minScore }.sortedByDescending { it.score }.take(limit)
    }

    companion object {
        private const val CANDIDATES = 300
        private const val K1 = 1.2
        private const val B = 0.75
        /** The owner explicitly refers to an earlier conversation. */
        val RECALL_CUE = Regex("(?i)\\b(?:remember (?:when|what|that|how)|(?:earlier|before|previously),? (?:you|i|we)|last time|the other day|" +
            "we (?:talked|spoke|discussed|chatted|were talking)|you (?:told|said to|mentioned to|suggested|recommended) (?:me|us)|i (?:told|asked|mentioned to) you|" +
            "did i (?:tell|mention|ask)|what did (?:we|you|i) (?:say|discuss|talk|decide)|in (?:our|a) (?:previous|earlier|last|other) (?:chat|conversation))\\b")
    }
}
