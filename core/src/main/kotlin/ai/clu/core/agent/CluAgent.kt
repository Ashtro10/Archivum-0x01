package ai.clu.core.agent

import ai.clu.core.commands.CommandKind
import ai.clu.core.commands.CommandRepository
import ai.clu.core.commands.CustomCommand
import ai.clu.core.config.Settings
import ai.clu.core.config.SettingsStore
import ai.clu.core.conversation.*
import ai.clu.core.diag.DiagnosticsLog
import ai.clu.core.diag.RequestTrace
import ai.clu.core.diag.TurnEvent
import ai.clu.core.learning.AlternativeOffer
import ai.clu.core.learning.PreferenceEngine
import ai.clu.core.learning.PreferenceQuestion
import ai.clu.core.llm.*
import ai.clu.core.memory.*
import ai.clu.core.persona.*
import ai.clu.core.security.*
import ai.clu.core.tools.*
import ai.clu.core.voice.WakePhraseMatcher
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** Who started a request. Cancelling one origin never touches another origin's request. */
enum class TurnOrigin { TEXT, VOICE, LIVEKIT }

data class TurnRequest(
    val conversationId: String,
    val text: String,
    val actor: Actor,
    val viaVoice: Boolean = false,
    val attachments: List<Attachment> = emptyList(),
    val speakerName: String? = null,
    /** Timings measured before the agent (e.g. speech recognition), recorded with the reply. */
    val preStats: Map<String, Double> = emptyMap(),
    val origin: TurnOrigin = if (viaVoice) TurnOrigin.VOICE else TurnOrigin.TEXT,
    /** The reply is synthesised on this device while it is generated: generation leaves cores to the synthesiser. */
    val spokenOnDevice: Boolean = false,
    /** Receives this turn's lifecycle trace when the turn begins (the voice agent merges it with its own stages). */
    val onTrace: ((ai.clu.core.diag.RequestTrace.Request) -> Unit)? = null,
    /** Names and words the owner wants recognised (spoken turns): misheard versions are corrected (ProperNouns). */
    val vocabulary: List<String> = emptyList(),
)

sealed class AgentEvent {
    data class Status(val text: String) : AgentEvent()
    /** Progress of a multi-step task: every step with its real status so far. */
    data class TaskProgress(val steps: List<PlanStep>) : AgentEvent()
    data class UserMessageSaved(val message: Message) : AgentEvent()
    data class Text(val delta: String) : AgentEvent()
    /** Discard text streamed so far (it turned out to be a tool call). */
    object ResetText : AgentEvent()
    data class ToolStarted(val tool: String, val args: JsonObject) : AgentEvent()
    data class ToolFinished(val tool: String, val result: ToolResult) : AgentEvent()
    data class NeedsVerification(val reason: String) : AgentEvent()
    data class Alternatives(val messageId: String, val offer: AlternativeOffer, val textA: String, val textB: String) : AgentEvent()
    data class Question(val question: PreferenceQuestion) : AgentEvent()
    data class ProposalCreated(val proposal: MemoryProposal) : AgentEvent()
    /** Voice-session control requested by the turn (e.g. "stop listening" from the owner). */
    data class Control(val command: String) : AgentEvent()
    data class Done(val message: Message?, val text: String, val meta: MessageMeta) : AgentEvent()
    /** The request failed. [kind]: "error" (inference), "timeout" or "model" (the model could not be loaded). */
    data class Error(val text: String, val kind: String = "error") : AgentEvent()
}

/**
 * Generation time limits. No first token within [firstTokenMs] of the generation call (includes waiting for another
 * request's generation and prompt processing), or no new token for [stallMs], ends the request with a timeout error
 * instead of leaving it "thinking" forever.
 */
data class TurnTimeouts(val firstTokenMs: Long = 120_000, val stallMs: Long = 30_000)

/** One running request: its own cancellation and its lifecycle trace. */
class Turn internal constructor(val origin: TurnOrigin, val signal: CancelSignal, val trace: RequestTrace.Request, internal val visible: Long = 0) {
    /** The model wrote hidden reasoning in this turn (removed); explains an empty reply. */
    @Volatile internal var reasoned = false
    /** The reply has been delivered; only optional extra work (alternative reply, diary) is still running. */
    @Volatile var followUp = false
        internal set
    /** Conversation context for this request (ConversationContext.kt): the state it started from, how the message was resolved, what to store. */
    internal var state: ConversationState? = null
    internal var resolved: Resolved? = null
    internal var topicOut: Topic? = null
    internal var pendingOut: Pending? = null
    /** What kind of request this is (RequestIntent.kt): decides planner, search and tool use before anything runs. */
    internal var intent: IntentDecision? = null
    internal var intentFor: String? = null
    /** Notes for the model about this turn only (a clarified question), added to its [Context] block. */
    internal val notes = mutableListOf<String>()
    /** The searches a research ran when it found nothing relevant (for an explanation that says what was tried). */
    internal var searched: List<String> = emptyList()
    /** Stage-by-stage timing of this request (TurnTimeline). */
    internal var timeline: TurnTimeline? = null
}

/** Why a reply's prompt needed the processing it got (Diagnostics; see CluAgent.recordPrefill). */
enum class PrefillCause(val key: String) {
    /** Normal turn: only the new message, its context and the previous reply. */
    STEADY("steady"),
    /** The history was cut to fit the window this turn, so everything after the instructions was read again. */
    RETRIM("retrim"),
    /** A later step of the same request: the tool or search result is new text. */
    TOOL_RESULT("tool_result"),
    /** First request after the model loaded (only the instructions were prepared). */
    AFTER_LOAD("after_load"),
    /** Something else used the model since the last request (another reply style, diary summary, a test). */
    CACHE_REPLACED("cache_replaced"),
    /** The instructions changed (e.g. tools available online vs offline, a new standing instruction). */
    SYSTEM_CHANGED("system_changed"),
    /** Nothing was cached at all. */
    COLD("cold"),
}

/** Chooses the engine for a reply: local model or the paired home device's model. */
interface InferenceRouter {
    suspend fun select(): LlmEngine?
    /** Why [select] returned null when that was a failure (e.g. the model could not be loaded), else null. */
    fun unavailableReason(): String? = null
}

/**
 * Memories for one request: only those relevant enough (BM25 above a size-scaled threshold), ordered so explicit and
 * recent ones come first ([MemoryRanking]). When the request is about a project — or asks to continue one — that
 * project's recorded decisions and status come along ([ProjectContext]), at most 2 beyond the normal limit.
 */
private const val TASK_TOOL = "task.plan"
private const val GOAL_TOOL = "goal"
/** How many times a reply cut off by the token limit is continued (see generateComplete). */
private const val MAX_CONTINUATIONS = 2
private const val TASK_RESUME_MS = 2 * 3_600_000L
/** When the history overflows the context window, it is cut to this share of the room it has (see fitToContext). */
private const val HISTORY_TRIM_TARGET = 0.6
/**
 * Cores token generation leaves to on-device speech synthesis (which runs on 2 threads) during a spoken reply. With
 * both on all cores, each stalls the other: measured on the phone, synthesis ran up to 12× slower than its best and
 * generation dropped to 4 tokens/s; reproduced on the build machine (docs/STAGE3_3_VOICE_LATENCY.md).
 */
private const val SPEECH_RESERVED_THREADS = 2
/** How long a researched subject is remembered for follow-up questions in the same conversation. */
private const val SUBJECT_MEMORY_MS = 15 * 60_000L

/** A hazard check is reused for follow-ups for this long; then it is fetched again. */
private const val HAZARD_FRESH_MS = 30 * 60_000L

/** Correction attempts for a research answer that didn't hold up (each costs one more generation). */
private const val MAX_REPAIRS = 1
/** Question words that say nothing about which memory is meant. */
private val MEMORY_STOP = setOf("what", "which", "who", "whom", "when", "where", "why", "how", "is", "are", "was", "were", "my", "mine", "the", "did", "does",
    "you", "your", "remember", "recall", "tell", "told", "know", "about", "me", "again", "please", "clu", "still", "can", "could", "that", "this", "say", "said")
/** A generation with no answer text is asked again at most this many times (then reported as an error with its cause). */
private const val MAX_EMPTY_RETRIES = 1
/** Room for code, worked solutions and plans in one generation (tokens). */
private const val SELF_CONTAINED_MAX_TOKENS = 1024

/** How a quoted result is introduced, so it is never mistaken for Clu's own explanation. */
internal const val EXTRACT_PREFIX = "From what I found: "
private val LOOKUP = Regex("(?i)^(?:search|look up|look into|find|research|check|compare)\\b")

class MemoryRetriever(private val settings: SettingsStore, private val memories: MemoryRepository, private val now: () -> Long = System::currentTimeMillis,
                      /** Historical perspective: only memories known by the cutoff date (identity when off). */
                      private val visible: (List<ai.clu.core.memory.Memory>) -> List<ai.clu.core.memory.Memory> = { it },
                      /** The unified memory service: records which memories were used, adds connected and semantically close ones. */
                      private val service: MemoryService? = null) {
    fun retrieve(query: String, scopes: List<String>): List<ScoredMemory> {
        if (!settings.bool(Settings.MEMORY_RETRIEVAL) || scopes.isEmpty()) return emptyList()
        val max = settings.int(Settings.MEMORY_MAX)
        if (max == 0) return emptyList()
        val min = effectiveThreshold(settings.double(Settings.MEMORY_MIN_SCORE), memories.count())
        // Instructions are part of the system prompt already; legacy diary rows are not memories.
        fun usable(s: ScoredMemory) = s.memory.category != MemoryCategory.INSTRUCTION && s.memory.category != MemoryCategory.DIARY
        fun seen(list: List<ScoredMemory>): List<ScoredMemory> { val ok = visible(list.map { it.memory }).map { it.id }.toSet(); return list.filter { it.memory.id in ok } }
        val picked = seen(memories.rank(query, scopes, limit = max + 4).filter(::usable).filter { it.score >= min || it.memory.pinned && it.score >= min / 2 })
        val resumed = if (picked.none { it.memory.category == MemoryCategory.PROJECT } && ai.clu.core.memory.ProjectContext.wantsResume(query))
            memories.rank(query, scopes, limit = 3).filter { it.memory.category == MemoryCategory.PROJECT && it.score >= min / 2 }.take(1) else emptyList()
        // Only the best-matching project is expanded: one extra ranking pass, whatever the database size.
        val projects = (picked + resumed).map { it.memory }.filter { it.category == MemoryCategory.PROJECT }.take(1)
        val ordered = ai.clu.core.memory.MemoryRanking.rerank(picked + resumed, now()).take(max)
        // Contextual resurfacing: earlier decisions of the project in question (setting "Bring up related earlier decisions"),
        // including ones that matched but didn't make the cut above.
        val related = if (projects.isEmpty() || !settings.bool(Settings.RESURFACE)) emptyList() else seen(ai.clu.core.memory.ProjectContext.related(projects, { memories.rank(it, scopes, limit = 8) },
            ordered.map { it.memory.id }.toSet(), 3).filter { usable(it) && it.score >= min / 2 })
        val base = ordered + related.filter { r -> ordered.none { it.memory.id == r.memory.id } }.take(2)
        return service?.let { svc -> augment(svc, query, base, scopes, max) } ?: base
    }

    /** Connected memories (one hop from the best two) and meaning-based matches, a few at most; every returned memory is marked as used. */
    private fun augment(svc: MemoryService, query: String, base: List<ScoredMemory>, scopes: List<String>, max: Int): List<ScoredMemory> {
        val have = base.map { it.memory.id }.toMutableSet()
        val extra = mutableListOf<ScoredMemory>()
        fun ok(m: Memory?) = m != null && !m.deleted && m.mergedInto == null && m.scope in scopes && m.id !in have &&
            m.category != MemoryCategory.INSTRUCTION && m.category != MemoryCategory.DIARY && (m.expiresAt == null || m.expiresAt > now()) && visible(listOf(m)).isNotEmpty()
        for (top in base.take(2)) for (rel in svc.relatedTo(top.memory.id).filter { it.kind == ai.clu.core.history.Kind.MEMORY && it.relation != MemoryService.CONTRADICTS }) {
            if (extra.size >= 2) break
            val m = memories.get(rel.id)
            if (ok(m)) { have += m!!.id; extra += ScoredMemory(m, top.score * 0.5) }
        }
        for ((id, sim) in svc.semantic(query, 4)) {
            if (extra.size >= 3 || sim < 0.55) break
            val m = memories.get(id)
            if (ok(m)) { have += m!!.id; extra += ScoredMemory(m, sim) }
        }
        val all = (base + extra).take(max + 3)
        svc.touch(all.map { it.memory.id })
        return all
    }

    companion object {
        /**
         * BM25 scores grow with the size of the collection (IDF ~ ln N), so a fixed cut-off would be too strict for a
         * few memories and too lax for thousands. The configured threshold is scaled by ln(N+1)/ln(51) (1.0 at 50
         * memories), clamped to [0.35, 1.5].
         */
        fun effectiveThreshold(configured: Double, count: Long): Double =
            configured * (kotlin.math.ln(count + 1.0) / kotlin.math.ln(51.0)).coerceIn(0.35, 1.5)
    }
}

/** Citation markers in an answer built from search results: only [n] that refer to a real source survive. */
object Citations {
    private val marker = Regex("\\s?\\[(\\d{1,2})](?!\\()")
    fun clean(text: String, sourceCount: Int, spoken: Boolean): String =
        marker.replace(text) { m -> val n = m.groupValues[1].toInt(); if (!spoken && n in 1..sourceCount) m.value else "" }.trim()
}

/** Suggests (never saves) observations from explicit self-descriptions in the owner's messages. */
object InsightProposer {
    private val pattern = Regex("\\bI(?:'m| am)?\\s+(always|never|usually|often|tend to|hate|love|prefer|really like|can't stand|get stressed|feel anxious)\\b([^.!?]{3,120})", RegexOption.IGNORE_CASE)
    fun candidate(text: String): Pair<String, String>? {
        val m = pattern.find(text) ?: return null
        val phrase = (m.groupValues[1] + m.groupValues[2]).trim().trimEnd(',', ';')
        return "Owner said they $phrase." to "You described this about yourself; it may matter for future advice."
    }
}

class CluAgent(
    private val settings: SettingsStore,
    private val conversations: ConversationRepository,
    private val memories: MemoryRepository,
    private val proposals: ProposalRepository,
    private val prefs: PreferenceEngine,
    private val personas: PersonaManager,
    private val prompt: PromptBuilder,
    private val templates: ResponseTemplates,
    private val tools: ToolExecutor,
    private val commands: CommandRepository,
    private val auth: AuthorizationPolicy,
    private val network: NetworkPolicy,
    private val inference: InferenceRouter,
    private val diag: DiagnosticsLog?,
    private val now: () -> Long = System::currentTimeMillis,
    private val deviceRole: () -> String = { "portable" },
    var timeouts: TurnTimeouts = TurnTimeouts(),
    private val diary: ai.clu.core.diary.DiaryRepository? = null,
    /** Per-conversation context (topic, open question, pending clarification); null = no context (tests of single turns). */
    private val context: ConversationStateStore? = null,
    private val hazards: ai.clu.core.search.Gdacs? = null,
    private val weather: ai.clu.core.search.OpenMeteo? = null,
    /** The personal archive (historical memories, people, projects, documents) and its time service; null in single-turn tests. */
    private val archive: ai.clu.core.history.ArchiveService? = null,
    /** The unified memory service (access tracking, relationships, semantic matches, working memory); null in single-turn tests. */
    private val memoryService: MemoryService? = null,
    /** Finds facts, preferences and procedures the owner states and applies the owner's memory policy. */
    private val formation: MemoryFormation? = null,
    /** Records feedback signals and asks before anything becomes a standing preference. */
    private val learner: ai.clu.core.learning.PreferenceLearner? = null,
    /** Memory as the conversation sees it; null = CLU's own memory (retriever, working memory, formation) built from the above. */
    conversationMemory: ai.clu.core.memory.ConversationMemory? = null,
    /** Facts about CLU's own software for a question about itself (from the self-repair source index); empty when none is connected. */
    private val selfFacts: (String) -> List<String> = { emptyList() },
    /** Model-planned goals with durable state (GoalEngine.kt); null = phrase routing only (single-turn tests). */
    private val goals: GoalEngine? = null,
) {
    private val retriever = MemoryRetriever(settings, memories, now, visible = { list -> archive?.dates?.visible(list) ?: list }, service = memoryService)
    private val memoryAccess: ai.clu.core.memory.ConversationMemory = conversationMemory ?: ai.clu.core.memory.ConversationMemory.Default(retriever, memoryService, formation)
    private val recall = archive?.let { ai.clu.core.history.Recall(it, settings) }
    /** Unfinished multi-step tasks per conversation (in memory only: after a restart there is not enough state to resume safely). */
    private val tasks = java.util.concurrent.ConcurrentHashMap<String, TaskState>()

    /**
     * An action waiting for the owner's yes (deleting an event, sending a reply, a consequential browser click). It is
     * asked in the conversation itself, so it works by voice and by text on every device; it expires after a few
     * minutes or when the owner talks about something else, and only the owner can confirm it.
     */
    /** [goalId]/[step]: the confirmation belongs to a goal, which continues once it is answered. */
    private data class PendingConfirm(val tool: String, val args: JsonObject, val at: Long, val goalId: String? = null, val step: Int = -1)
    private val confirmations = java.util.concurrent.ConcurrentHashMap<String, PendingConfirm>()
    /** How long a "Shall I go ahead?" stays open. */
    private val CONFIRM_TTL_MS = 3 * 60_000L
    private val yesRe = Regex("(?i)^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|confirm(?:ed)?|do it|go ahead|proceed|please do|yes please|correct|that'?s right|affirmative)(?:[,.! ]+(?:please|go ahead|do it|clu|clue|sir))*[.!]*$")
    private val noRe = Regex("(?i)^(?:no|nope|nah|don'?t|do not|cancel|stop|never ?mind|leave it|not now|no thanks?)(?:[,.! ]+\\w+)*[.!]*$")

    /** Asks for confirmation of [tool] with [args]; the owner's next "yes" runs it. */
    /** Carries out a goal from its checkpoint and gives its outcome: the answer, an answer composed from lookups, or a question. */
    private suspend fun runGoal(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit,
                                goal: Goal, engine: LlmEngine?, frame: ((String) -> List<ChatMessage>)?) {
        val g = goals ?: return
        goalOutcome(req, turn, persona, ctx, baseMeta, emit, g.run(goal, engine, ctx, turn.signal, progress = goalProgress(emit), emit = emit, frame = frame))
    }

    private fun goalProgress(emit: (AgentEvent) -> Unit): (Goal) -> Unit = { st -> emit(AgentEvent.TaskProgress(st.steps.map { s ->
        PlanStep((s.extract ?: s.lookup)?.let { "Find ${it.substringBefore(" as ")}" } ?: tools.describe(s.tool ?: ""), when (s.status) {
            GoalStepStatus.DONE -> StepStatus.DONE; GoalStepStatus.FAILED -> StepStatus.FAILED; GoalStepStatus.STARTED -> StepStatus.RUNNING
            GoalStepStatus.SKIPPED -> StepStatus.SKIPPED; GoalStepStatus.PENDING -> StepStatus.PENDING }, (s.spoken ?: s.value).take(120)) })) }

    private suspend fun goalOutcome(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit, out: GoalOutcome) {
        when (out) {
            is GoalOutcome.Answer -> finish(req, turn, out.text, baseMeta.copy(source = "tool", tools = out.tools), emit)
            is GoalOutcome.Compose -> generateReply(req, turn, persona, ctx, baseMeta.copy(tools = out.tools), emit, preToolResult = GOAL_TOOL to out.result)
            is GoalOutcome.Confirm -> askToConfirm(req, turn, out.tool, out.args, out.result, baseMeta, emit, out.goalId, out.step)
        }
    }

    private suspend fun continueGoal(req: TurnRequest, ctx: ToolContext, goalId: String, step: Int, r: ToolResult?, emit: (AgentEvent) -> Unit): GoalOutcome? {
        val g = goals ?: return null
        val engine = runCatching { inference.select() }.getOrNull()
        val frame = engine?.let { planFrame(req, personas.active(), it) }
        return g.confirmed(goalId, step, r, engine, ctx, CancelSignal(), goalProgress(emit), emit, frame)
    }

    /**
     * The goal's objective: the owner's message, after their last two messages of the last half hour when there are
     * any ("My dentist appointment is on 30 October." … "Remind me the day before."). Only the owner's own words: what a
     * goal's details may come from.
     */
    private fun ownerWords(req: TurnRequest, text: String): String {
        val earlier = conversations.messages(req.conversationId).filter { it.role == Role.USER && now() - it.createdAt < 30 * 60_000L }
            .dropLast(1).takeLast(2).map { it.content.trim() }.filter { it.isNotEmpty() && it != text }
        return if (earlier.isEmpty()) text else (earlier + text).joinToString("\n")
    }

    /** Whether CLU plans with this engine: grammar support and the setting on. */
    private fun plannerFor(persona: ActivePersona, engine: LlmEngine): Boolean =
        goals != null && persona.isClu && engine.supportsGrammar && settings.string(Settings.UNDERSTANDING) == "model"

    /**
     * Messages for a planning or extraction turn: the same system prompt and history the reply will use, then [turn]. So
     * llama.cpp reuses its cached prefix for the planning turn, and the reply after it reuses the same prefix again. The
     * planning instructions live only in that last turn, so the conversation itself never sees them (a small model shown
     * plan examples in its system prompt began answering chat in JSON, measured).
     */
    private fun planFrame(req: TurnRequest, persona: ActivePersona, engine: LlmEngine): (String) -> List<ChatMessage> {
        val pctx = PromptContext(persona, emptyList(), toolsFor(persona, req.text), now(), network.isOnline(), deviceRole(),
            standingInstructions = if (auth.decide(req.actor, Sensitivity.PERSONAL) == AuthDecision.Allow) standingInstructions(persona) else emptyList())
        val system = prompt.staticSystem(pctx)
        val history = conversations.messages(req.conversationId).filter { it.role == Role.USER || it.role == Role.ASSISTANT }.dropLast(1)
        return { turn -> fitToContext(engine, system, history, listOf(ChatMessage("user", turn)), 320, req.conversationId) }
    }

    private fun askToConfirm(req: TurnRequest, turn: Turn, tool: String, args: JsonObject, r: ToolResult, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit,
                             goalId: String? = null, step: Int = -1) {
        confirmations[req.conversationId] = PendingConfirm(tool, args, now(), goalId, step)
        val q = r.spoken?.takeIf { it.endsWith("?") } ?: "Please confirm: ${tools.describe(tool)}${argsPreview(args)}. Shall I go ahead?"
        finish(req, turn, q, baseMeta.copy(source = "tool", tools = listOf(tool)), emit)
    }

    private fun argsPreview(args: JsonObject): String = args.entries.mapNotNull { (k, v) -> (v as? kotlinx.serialization.json.JsonPrimitive)?.content?.takeIf { it.isNotBlank() }?.let { "$k \"${it.take(60)}\"" } }
        .takeIf { it.isNotEmpty() }?.joinToString(", ", " (", ")") ?: ""

    /** The owner's answer to a pending confirmation: runs, cancels, or (anything else) drops it. True when handled. */
    private suspend fun answerConfirmation(req: TurnRequest, turn: Turn, ctx: ToolContext, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit, text: String): Boolean {
        val p = confirmations.remove(req.conversationId) ?: return false
        if (now() - p.at > CONFIRM_TTL_MS || req.actor.role != PersonRole.OWNER) return false
        val t = text.trim().lowercase()
        return when {
            yesRe.matches(t) -> {
                emit(AgentEvent.ToolStarted(p.tool, p.args))
                val r = tools.execute(p.tool, p.args, ctx, confirmed = true)
                emit(AgentEvent.ToolFinished(p.tool, r))
                // Part of a goal: record the step and carry on with the rest (completed steps are never repeated).
                val cont = p.goalId?.let { id -> continueGoal(req, ctx, id, p.step, r, emit) }
                if (cont != null) goalOutcome(req, turn, personas.active(), ctx, baseMeta, emit, cont)
                else finish(req, turn, r.spoken ?: r.summary, baseMeta.copy(source = "tool", tools = listOf(p.tool)), emit); true
            }
            noRe.matches(t) -> {
                val cont = p.goalId?.let { id -> continueGoal(req, ctx, id, p.step, null, emit) }
                if (cont != null) goalOutcome(req, turn, personas.active(), ctx, baseMeta, emit, cont)
                else finish(req, turn, "Okay, I won't.", baseMeta.copy(source = "template"), emit); true
            }
            else -> false
        }
    }
    fun activeTask(conversationId: String): TaskState? = tasks[conversationId]
    private val turns = CopyOnWriteArrayList<Turn>()
    /** Request lifecycle (Diagnostics → Requests, logcat tag CluTurn). No conversation content. */
    val trace = RequestTrace()

    /** The routes the most recent request took (Diagnostics → conversation checks). */
    /** The intent of the latest request (for diagnostics and the turn report); the route trace itself is unchanged. */
    @Volatile var lastIntent: IntentDecision? = null
        private set

    fun lastRoute(): List<String> = trace.recent().maxByOrNull { it.id }?.events?.filter { it.name == TurnEvent.ROUTE || it.name == TurnEvent.LLM_CALL }
        ?.map { "${it.name.lowercase()}: ${it.detail}" }.orEmpty()

    /** Drops what this process holds about a conversation beyond its stored messages (what a restart loses). */
    fun forgetConversationCaches(conversationId: String) {
        historyStart.remove(conversationId); tasks.remove(conversationId); confirmations.remove(conversationId)
    }

    private val shutdownRe = Regex("^(?:(?:clu|clue)[, ]+)?(?:turn off|shut down|shutdown|power off|go to sleep|stop listening)(?: now)?[.!]?$", RegexOption.IGNORE_CASE)

    /**
     * Cancels the running requests of [origin] (all origins if null): the Stop button cancels text, closing the voice
     * screen cancels voice. A request from another origin keeps running.
     */
    fun cancel(origin: TurnOrigin?, reason: String = CancelSignal.USER) {
        turns.filter { origin == null || it.origin == origin }.forEach { it.signal.cancel(reason) }
    }

    /** True while a request of [origin] (any if null) is producing its reply (optional follow-up work excluded). */
    fun busy(origin: TurnOrigin? = null) = turns.any { (origin == null || it.origin == origin) && !it.followUp }

    /**
     * Runs one request. Policy for a new request while another runs: a new request of the same origin supersedes the
     * previous one (it is cancelled); requests of different origins both complete, one after the other (the model runs
     * one generation at a time). Optional follow-up work of earlier requests is always cancelled so it never delays a
     * new reply. Closing the flow (e.g. its collector is cancelled) cancels this request's generation natively.
     * Every request ends with exactly one terminal trace event and, unless its collector is gone, a Done or Error event.
     */
    fun respond(req: TurnRequest): Flow<AgentEvent> = callbackFlow {
        val turn = begin(req)
        val job = launch(Dispatchers.Default) {
            try { handle(req, turn) { trySend(it) } } catch (e: CancellationException) { throw e } catch (e: Throwable) {
                diag?.e("agent", "turn failed", e)
                trace.record(turn.trace, TurnEvent.INFERENCE_ERROR, e::class.simpleName ?: "error")
                trySend(AgentEvent.Error("Something went wrong: ${e.message ?: e::class.simpleName}"))
            } finally { end(turn) }
            close()
        }
        awaitClose { turn.signal.cancel(CancelSignal.USER); job.cancel() }
    }.buffer(Channel.UNLIMITED) // never drop a token or the final event when the collector is briefly slow

    private fun begin(req: TurnRequest): Turn {
        turns.forEach { if (it.followUp || it.origin == req.origin) it.signal.cancel(if (it.followUp) "follow-up dropped" else CancelSignal.SUPERSEDED) }
        val t = Turn(req.origin, CancelSignal(), trace.begin(req.origin.name.lowercase(), "chars=${req.text.length}"), diag?.visibilityMark() ?: 0)
        req.onTrace?.invoke(t.trace)
        turns += t
        return t
    }

    private fun end(turn: Turn) {
        turns -= turn
        if (turn.trace.terminal == null) {
            val r = turn.signal.reason
            when (r) {
                null -> trace.record(turn.trace, TurnEvent.INFERENCE_ERROR, "ended without a result")
                CancelSignal.TIMEOUT -> trace.record(turn.trace, TurnEvent.REQUEST_TIMEOUT)
                else -> trace.record(turn.trace, TurnEvent.REQUEST_CANCELLED, r)
            }
        }
    }

    /** Core turn logic. [emit] receives events in order. */
    suspend fun handle(req: TurnRequest, emit: (AgentEvent) -> Unit) {
        val turn = begin(req)
        try { handle(req, turn, emit) } finally { end(turn) }
    }

    /** Every model call the agent makes, measured (set by CluCore); the stage timeline reads it. */
    @Volatile var meter: ai.clu.core.llm.GenerationMeter? = null

    private suspend fun handle(req: TurnRequest, turn: Turn, emit0: (AgentEvent) -> Unit) {
        val tl = TurnTimeline(meter).also { turn.timeline = it }
        // The reply's Done carries the stage timeline (and the stored message gets it too).
        val emit: (AgentEvent) -> Unit = { e ->
            tl.onEvent(e)
            if (e is AgentEvent.Done) {
                val st = tl.stages()
                val meta = e.meta.copy(stats = e.meta.stats + st)
                e.message?.let { m -> runCatching { conversations.updateMessage(m.id, m.content, meta) } }
                diag?.i("timing", "request #${turn.trace.id}: ${TurnTimeline.summary(st)}" + tl.toolLog().takeIf { it.isNotEmpty() }?.let { " [${it.joinToString()}]" }.orEmpty())
                st["stage_total_ms"]?.let { diag?.perfSpan("turn_stage_total_ms", it, turn.visible, "request #${turn.trace.id}") }
                emit0(e.copy(message = e.message?.copy(meta = meta), meta = meta))
            } else emit0(e)
        }
        handleTurn(req, turn, emit)
    }

    private suspend fun handleTurn(req: TurnRequest, turn: Turn, emit: (AgentEvent) -> Unit) {
        // Nothing to answer: never stored, never sent to the model (M1: blank input was saved and answered).
        if (req.text.isBlank() && req.attachments.isEmpty()) {
            trace.record(turn.trace, TurnEvent.ROUTE, "empty input")
            trace.record(turn.trace, TurnEvent.INFERENCE_ERROR, "empty input")
            emit(AgentEvent.Error("There was nothing to answer: the message was empty.", kind = "input"))
            return
        }
        lastIntent = null
        val persona = personas.active()
        val userMsg = conversations.addMessage(req.conversationId, Role.USER, req.text,
            MessageMeta(attachments = req.attachments, speaker = req.actor.personId ?: (if (req.actor.role == PersonRole.OWNER) "" else "unknown"), personaId = persona.id))
        emit(AgentEvent.UserMessageSaved(userMsg))
        trace.record(turn.trace, TurnEvent.REQUEST_CREATED)
        // Spoken corrections and misheard names, resolved from the conversation before anything else: "I said Leman Russ"
        // is the previous request corrected, not a new one; "lemon rust" is "Leman Russ" when the conversation knows him.
        // The raw transcript stays the stored message; what CLU understood is recorded with it (meta.interpreted).
        speechCorrection(req, userMsg)?.let { c ->
            when (c) {
                is SpeechFix.Ask -> {
                    turn.pendingOut = Pending("correction", c.text, listOf(c.name), literal = req.text, turn = (context?.get(req.conversationId) ?: ConversationState()).turn, at = now())
                    turn.state = context?.get(req.conversationId) ?: ConversationState()
                    finish(req, turn, "Did you mean ${c.name}?", MessageMeta(personaId = persona.id, speaker = userMsg.meta.speaker, source = "template"), emit)
                    return
                }
                is SpeechFix.Use -> {
                    trace.record(turn.trace, TurnEvent.ROUTE, "speech corrected (${c.why})")
                    conversations.updateMessage(userMsg.id, userMsg.content, userMsg.meta.copy(interpreted = c.text))
                    return handleUnderstood(req.copy(text = c.text), turn, emit, persona, userMsg)
                }
            }
        }
        handleUnderstood(req, turn, emit, persona, userMsg)
    }

    private sealed class SpeechFix { data class Use(val text: String, val why: String) : SpeechFix(); data class Ask(val text: String, val name: String) : SpeechFix() }

    /** Names the conversation knows (recent messages, the current topic) plus the owner's vocabulary. */
    private fun knownNames(req: TurnRequest): List<String> {
        val recent = conversations.messages(req.conversationId).takeLast(12).dropLast(1).map { it.meta.interpreted?.takeIf { s -> s.isNotBlank() } ?: it.content }
        val topic = context?.get(req.conversationId)?.topic
        // A general chat topic ("Hello, Clue") is not a name; researched subjects and entities are.
        val fromTopic = if (topic != null && topic.kind !in FollowUpResolver.CHAT) listOfNotNull(topic.subject) + topic.entities else topic?.entities.orEmpty()
        return (req.vocabulary + fromTopic + recent.flatMap { ProperNouns.namesIn(it) }).mapNotNull { ProperNouns.clean(it) }.filter { it.contains(' ') || it.length >= 4 }.distinct()
    }

    private fun speechCorrection(req: TurnRequest, userMsg: Message): SpeechFix? {
        val text = req.text.trim()
        SaidCorrection.parse(text)?.let { said ->
            val names = knownNames(req)
            val fixedSaid = ProperNouns.correct(said, names)?.takeIf { it.confident }?.text ?: said
            val previous = conversations.messages(req.conversationId).dropLast(1).lastOrNull { it.role == Role.USER }?.let { it.meta.interpreted?.takeIf { s -> s.isNotBlank() } ?: it.content }
            val corrected = SaidCorrection.apply(fixedSaid, previous)
                ?: context?.get(req.conversationId)?.topic?.let { t -> t.subject?.let { s -> Regex("(?i)\\b${Regex.escape(s)}\\b").replace(t.question, fixedSaid).takeIf { it != t.question } } }
                ?: fixedSaid
            return SpeechFix.Use(corrected, "correction of the previous request")
        }
        if (!req.viaVoice) return null
        val fix = ProperNouns.correct(text, knownNames(req)) ?: return null
        return if (fix.confident) SpeechFix.Use(fix.text, "\"${fix.from}\" heard, ${fix.to} known from the conversation") else SpeechFix.Ask(fix.text, fix.to)
    }

    private suspend fun handleUnderstood(req: TurnRequest, turn: Turn, emit: (AgentEvent) -> Unit, persona: ActivePersona, userMsg: Message) {
        val text = req.text.trim()
        val baseMeta = MessageMeta(personaId = persona.id, speaker = userMsg.meta.speaker, stats = req.preStats)

        // 1. Session termination phrase typed/spoken.
        if (WakePhraseMatcher.isTermination(text, settings.list(Settings.TERMINATION_PHRASES))) {
            finish(req, turn, templates.pick(Settings.TERMINATION_RESPONSES, now()), baseMeta.copy(source = "template"), emit)
            emit(AgentEvent.Control("end_session"))
            turn.followUp = true
            writeDiaryIfDue(req.conversationId, turn.signal)
            return
        }
        // 2. Shutdown/stop listening: owner only.
        if (shutdownRe.matches(text)) {
            when (auth.decide(req.actor, Sensitivity.CONFIG)) {
                AuthDecision.Allow -> { finish(req, turn, "Understood. Going quiet.", baseMeta.copy(source = "template"), emit); emit(AgentEvent.Control("stop_listening")) }
                else -> finish(req, turn, auth.refusalLine(), baseMeta.copy(source = "template"), emit)
            }
            return
        }
        val ctx = ToolContext(req.actor, persona, req.conversationId, now())

        // 2b. An answer to "Shall I go ahead?" for an action waiting for confirmation.
        if (answerConfirmation(req, turn, ctx, baseMeta, emit, text)) return

        // 3. Owner-defined custom commands.
        commands.match(text)?.let { cmd -> runCommand(cmd, req, turn, ctx, baseMeta, emit); return }

        // 3b. Explicit feedback on Clu's replies ("be more concise", "call me …"): changes the matching setting.
        if (persona.isClu && req.actor.role == PersonRole.OWNER) ai.clu.core.learning.FeedbackRouter.match(text)?.let { fb ->
            val r = when (val v = fb.value) { is Boolean -> settings.set(fb.key, v); is Int -> settings.set(fb.key, v); else -> settings.set(fb.key, v.toString()) }
            val reply = when (r) {
                ai.clu.core.config.SettingResult.Ok -> "${fb.confirmation} (Settings → Conversation → ${Settings[fb.key]?.title ?: fb.key}.)"
                ai.clu.core.config.SettingResult.RequiresVerification -> "Changing ${Settings[fb.key]?.title?.lowercase() ?: "that"} needs your verification; change it in Settings."
                else -> "I couldn't change that setting ($r)."
            }
            if (r == ai.clu.core.config.SettingResult.Ok) learner?.record("setting:${fb.key}", fb.value.toString(), explicit = true, taskTag = taskTagOf(lastUserText(req.conversationId)),
                conversationId = req.conversationId, note = text.take(80))
            finish(req, turn, reply, baseMeta.copy(source = "template"), emit)
            return
        }

        // 3b'. CONTEXT: resolve the message against the conversation before routing it, so "search the web and tell me",
        // "look it up", "tell me more", "is it dangerous?" act on what the conversation is about (ConversationContext.kt).
        val state = context?.get(req.conversationId) ?: ConversationState()
        turn.state = state
        // 3b''. MEMORY RECALL: questions about the owner's own past are answered from the archive (records and the configured
        // clock), with one question back when it could be several people, and an honest "nothing stored" otherwise.
        val recall = recall
        val owner = persona.isClu && req.actor.role == PersonRole.OWNER
        // A spoken name that sounds like the person being discussed, but isn't anyone in the People catalog
        // ("where did I meet Leah?" while talking about Riya): asked about, never silently changed (names matter).
        if (owner && req.viaVoice && archive != null && state.pending == null) state.topic?.takeIf { it.kind == "memory" && FollowUpResolver.topicUsable(state, now()) }?.let { topic ->
            ContextualCorrection.misheardName(text, topic) { archive.people.resolve(it).isNotEmpty() }?.let { fix ->
                turn.pendingOut = Pending("correction", fix.text, listOf(fix.to), literal = text, turn = state.turn, at = now())
                turn.topicOut = topic
                finish(req, turn, "Do you mean ${fix.to}?", baseMeta.copy(source = "template"), emit)
                return
            }
        }
        suspend fun tryRecall(q: String): Boolean {
            if (!owner || recall == null) return false
            val recent = conversations.messages(req.conversationId).takeLast(8).map { it.content }
            val a = runCatching { recall.answer(q, state, recent) }.onFailure { diag?.w("agent", "memory recall failed: ${it.message}") }.getOrNull() ?: return false
            turn.topicOut = a.topic; turn.pendingOut = a.pending
            finish(req, turn, a.text, baseMeta.copy(source = "template", tools = listOf("memory.recall")), emit)
            return true
        }
        // 3c. CAPABILITIES: instructions to develop or manage CLU's own capabilities ("give yourself a weather service",
        // "show me my maps") go to the capability manager when this device has one; never answered as chat.
        if (persona.isClu && req.actor.role == PersonRole.OWNER && tools.has(ai.clu.core.capability.CapabilityCommand.TOOL))
            ai.clu.core.capability.CapabilityCommand.parse(text)?.let { c ->
                val args = kotlinx.serialization.json.buildJsonObject { put("text", text); put("op", c.op.name); c.kind?.let { put("kind", it) }; c.style?.let { put("style", it) }
                    c.target?.let { put("target", it) }; put("details", c.details); put("variant", c.variant); req.conversationId.let { put("conversationId", it) } }
                emit(AgentEvent.ToolStarted(ai.clu.core.capability.CapabilityCommand.TOOL, args))
                val r = tools.execute(ai.clu.core.capability.CapabilityCommand.TOOL, args, ctx)
                emit(AgentEvent.ToolFinished(ai.clu.core.capability.CapabilityCommand.TOOL, r))
                finish(req, turn, r.spoken ?: r.summary, baseMeta.copy(source = "tool", tools = listOf(ai.clu.core.capability.CapabilityCommand.TOOL)), emit)
                return
            }
        // 3c'. INTENT: what kind of request this is, decided by code before the planner, search or tools see it.
        val intent = RequestIntent.classify(text, state.topic?.takeIf { FollowUpResolver.topicUsable(state, now()) }?.kind)
        turn.intent = intent; turn.intentFor = text; lastIntent = intent
        // "What can you do? What are your limitations?": from the tool registry and its run history, never from the model.
        if (intent.intent == Intent.SELF_ASSESSMENT && persona.isClu) {
            finish(req, turn, capabilityReport(persona), baseMeta.copy(source = "template", tools = listOf("capability.registry")), emit); return
        }
        if (tryRecall(text)) return
        // "What is my favourite editor?": what the owner explicitly asked CLU to remember, quoted from storage.
        if (owner && intent.intent == Intent.MEMORY && IntentRouter.route(text) == null) rememberedAnswer(text, persona)?.let { a ->
            trace.record(turn.trace, TurnEvent.ROUTE, "memory answer (${a.second})")
            finish(req, turn, a.first, baseMeta.copy(source = "template", tools = listOf("memory.search")), emit); return
        }
        // A clarification of the previous question ("From Warhammer 40K."): that question again, about the domain named,
        // routed like a new question (so it is researched with the domain), with the model told the last answer was off.
        if (persona.isClu && context != null) Continuation.clarified(text, previousExchange(req.conversationId, text).first)?.let { q ->
            trace.record(turn.trace, TurnEvent.ROUTE, "clarified")
            diag?.i("agent", "clarification of the previous question")
            Continuation.domainOf(q)?.let { turn.notes += Continuation.clarifiedNote(it) }
            return handleStandalone(req.copy(text = q), turn, persona, ctx, baseMeta, emit, state)
        }
        // "What about the rest?", "What do you mean?", "Expand on the second point": about the previous answer, so answered
        // with it (the turn notes name it), not re-researched as the conversation's topic (measured: after a researched
        // question, "what about the rest?" became a new search about the topic).
        if (persona.isClu && Continuation.isAboutPreviousAnswer(text) && previousExchange(req.conversationId, text).second != null) {
            trace.record(turn.trace, TurnEvent.ROUTE, "about the previous answer")
            turn.topicOut = state.topic
            generateReply(req, turn, persona, ctx, baseMeta, emit, preToolResult = null); return
        }
        val command = IntentRouter.route(text)?.let { it.tool != "web.search" && tools.has(it.tool) } == true
        // Code, a puzzle or a plan is its own request: never bound to an earlier search, weather or tool topic (measured:
        // follow-ups were answered with the previous subject's search results). Pending questions are still answered.
        val resolved = if (persona.isClu && context != null) FollowUpResolver.resolve(text, state, req.viaVoice, now(), command || intent.selfContained)
            else Resolved(Resolution.Standalone(text), text)
        turn.resolved = resolved
        resolved.corrected?.let { c ->
            diag?.i("agent", "speech re-interpreted from the conversation (raw transcript kept)")
            conversations.updateMessage(userMsg.id, userMsg.content, userMsg.meta.copy(interpreted = c))
        }
        when (val r = resolved.resolution) {
            is Resolution.Clarify -> { finish(req, turn, r.text, baseMeta.copy(source = "template"), emit); return }
            is Resolution.FollowUp -> { followUp(req, turn, persona, ctx, baseMeta, emit, r, state, resolved.placeFromReply); return }
            is Resolution.Standalone -> if (r.text != text) {
                // A confirmed correction ("Do you mean Riya?" — "yes") may be a question about the owner's memories.
                if (resolved.corrected != null && tryRecall(r.text)) return
                return handleStandalone(req.copy(text = r.text), turn, persona, ctx, baseMeta, emit, state)
            }
        }
        handleStandalone(req, turn, persona, ctx, baseMeta, emit, state)
    }

    private suspend fun handleStandalone(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta,
                                         emit: (AgentEvent) -> Unit, state: ConversationState) {
        val text = req.text.trim()
        // 3c'. UNDERSTANDING: the model reads the message (instruction, question, thinking aloud, chat) and plans what to do
        // with the tools there are; a goal with several steps or an action is carried out with durable state (GoalEngine).
        // Only an instruction may change anything: when the owner is thinking aloud, phrases below never trigger actions.
        var understood: Understanding? = null
        val intent = turn.intent?.takeIf { text == req.text.trim() && turn.intentFor == text }
            ?: RequestIntent.classify(text, state.topic?.takeIf { FollowUpResolver.topicUsable(state, now()) }?.kind).also { turn.intent = it; turn.intentFor = text; lastIntent = it }
        RequestIntent.note(intent)?.let { if (it !in turn.notes) turn.notes += it }
        // 3c-. A calculation from numbers the message states: worked out by code (every step shown), never looked up.
        if (persona.isClu && WordMath.isCalculation(text)) {
            WordMath.solve(text)?.let { s ->
                trace.record(turn.trace, TurnEvent.ROUTE, "calc steps=${s.steps.size}")
                finish(req, turn, s.text, baseMeta.copy(source = "tool", tools = listOf("calc")), emit); return
            }
            trace.record(turn.trace, TurnEvent.ROUTE, "calc by model")
            generateReply(req, turn, persona, ctx, baseMeta, emit, preToolResult = null); return
        }
        // An explicit "remember that …" is saved directly (step 4), without model calls first.
        val explicitRemember = IntentRouter.route(text)?.tool == "memory.remember"
        // The model planner only reads requests that may ask for an action: never code, maths, logic or plans to write
        // (measured: each was turned into a lookup or a search, and cost 1–3 model calls before the answer started).
        if (persona.isClu && req.actor.role == PersonRole.OWNER && goals != null && !explicitRemember && intent.mayPlan &&
            (GoalEngine.needsPlanner(text) || TaskPlanner.isResume(text))) {
            if (TaskPlanner.isResume(text)) goals.resumable(req.conversationId)?.let { g ->
                val engine = runCatching { inference.select() }.getOrNull()
                runGoal(req, turn, persona, ctx, baseMeta, emit, g, engine, engine?.let { planFrame(req, persona, it) }); return }
            if (settings.string(Settings.UNDERSTANDING) == "model") {
                val tSel = System.nanoTime()
                val engine = runCatching { inference.select() }.getOrNull()
                turn.timeline?.let { it.modelMs += (System.nanoTime() - tSel) / 1e6 }
                if (engine != null && plannerFor(persona, engine)) {
                    val frame = planFrame(req, persona, engine)
                    val zone = java.time.ZoneId.systemDefault()
                    val today = java.time.Instant.ofEpochMilli(now()).atZone(zone)
                        .format(java.time.format.DateTimeFormatter.ofPattern("EEEE d MMMM yyyy, HH:mm", java.util.Locale.ENGLISH))
                    understood = if (settings.string(Settings.PLANNER) == "plan") goals.understand(engine, text, toolsFor(persona, text), today, turn.signal, frame)
                        else goals.understandStepwise(engine, text, toolsFor(persona, text), today, turn.signal, ownerWords(req, text).removeSuffix(text).trim(), frame)
                    understood?.let { u ->
                        trace.record(turn.trace, TurnEvent.LLM_CALL, "step=understand kind=${u.kind.name.lowercase()} steps=${u.steps.size} calls=${u.modelCalls} ms=${u.ms}")
                        diag?.i("goal", "understood as ${u.kind} with ${u.steps.size} step(s) in ${u.ms} ms")
                        if (u.takesOver) { runGoal(req, turn, persona, ctx, baseMeta, emit, goals.start(req.conversationId, ownerWords(req, text), u), engine, frame); return }
                        // A question the model knows it can't answer from what it was told: researched (search, relevance
                        // checks, sources) instead of answered from the model's memory.
                        (u.research ?: if (u.onlyFindsOut) ResearchPolicy.focus(ai.clu.core.search.SearchTrigger.clean(text)) else null)?.let { q ->
                            if (tools.has("web.search") && tools.isEnabled("web.search") && tools.networkCategory("web.search")?.let { network.check(it) } == null) {
                                diag?.i("goal", "question needs research: $q")
                                research(req, turn, persona, ctx, baseMeta, emit, q, ai.clu.core.search.ReleaseLookup.product(q) ?: ResearchPolicy.keySubject(q) ?: ResearchPolicy.decide(q, now()).subject); return
                            }
                        }
                    }
                }
            }
        }
        val mayAct = understood == null || understood.kind == MessageKind.INSTRUCTION
        // 3c. Multi-step requests: a short plan run step by step with real results; "continue the task" resumes a recent one.
        if (persona.isClu && req.actor.role == PersonRole.OWNER && mayAct && !intent.selfContained) {
            if (TaskPlanner.isResume(text)) {
                val state = tasks[req.conversationId]?.takeIf { now() - it.createdAt < TASK_RESUME_MS && it.unfinished.isNotEmpty() }
                if (state == null) { finish(req, turn, "I don't have a recent unfinished task in this conversation to continue, so I won't guess. Tell me what to do.",
                    baseMeta.copy(source = "template"), emit); return }
                runTask(req, turn, persona, ctx, baseMeta, emit, state.steps.map { if (it.status == StepStatus.DONE || it.status == StepStatus.FAILED) it else it.copy(status = StepStatus.PENDING, result = "") }, 0)
                return
            }
            TaskPlanner.plan(text)?.let { steps -> runTask(req, turn, persona, ctx, baseMeta, emit, steps.map { PlanStep(it) }, TaskPlanner.overflow(text)); return }
        }

        // 4. Deterministic routing of explicit commands (lookups only, when the message was understood not to ask for an action).
        val routed = IntentRouter.route(text)?.takeIf { mayAct || it.tool in GoalEngine.READ_ONLY }?.takeIf { !intent.selfContained || it.tool == "calc" }
        // "Search for cyclones near Chennai": a current hazard goes to the official source, not to web search.
        if (routed?.tool == "web.search" && persona.isClu) HazardPolicy.detect(routed.args.str("query") ?: text)?.let { need ->
            answerHazard(req, turn, baseMeta, emit, need, text, state); return }
        // "Search for …" goes through the same bounded, relevance-checked research as automatic searches: results that
        // don't mention what was asked about are never the answer (offline, the tool path below explains why not).
        if (routed?.tool == "web.search" && persona.isClu && tools.has("web.search") && tools.isEnabled("web.search") &&
            tools.networkCategory("web.search")?.let { network.check(it) } == null) {
            val q = ResearchPolicy.focus(routed.args.str("query") ?: text)
            research(req, turn, persona, ctx, baseMeta, emit, q, ai.clu.core.search.ReleaseLookup.product(q) ?: ResearchPolicy.keySubject(q) ?: ResearchPolicy.decide(q, now()).subject)
            return
        }
        if (routed != null && tools.has(routed.tool)) {
            if (routed.tool == "memory.remember" && !settings.bool(Settings.REMEMBER_COMMAND)) {
                val p = proposals.propose(ai.clu.core.memory.ProposalKind.OBSERVATION, routed.args.str("text") ?: text, "You asked me to remember this.", req.conversationId)
                p?.let { emit(AgentEvent.ProposalCreated(it)) }
                finish(req, turn, if (p != null) "I've added that to your memory suggestions for approval." else "I couldn't add that to memory suggestions.",
                    baseMeta.copy(source = "template"), emit)
                return
            }
            emit(AgentEvent.ToolStarted(routed.tool, routed.args))
            var r = tools.execute(routed.tool, routed.args, ctx)
            emit(AgentEvent.ToolFinished(routed.tool, r))
            // Offline fallback: optionally answer from local knowledge, clearly marked, instead of only explaining.
            if (!r.success && !network.isOnline() && tools.networkCategory(routed.tool) != null && settings.string(Settings.OFFLINE_BEHAVIOR) == "local_answer") {
                r = r.copy(spoken = null, summary = "OFFLINE: live information is unavailable. Answer from your own knowledge only, and begin by saying " +
                    "that you are offline and the answer may be outdated.")
            }
            if (r.needsVerification) { emit(AgentEvent.NeedsVerification(r.error ?: "verification")); finish(req, turn, r.spoken ?: r.summary, baseMeta.copy(source = "tool", tools = listOf(routed.tool)), emit); return }
            if (r.needsConfirmation) { askToConfirm(req, turn, routed.tool, routed.args, r, baseMeta, emit); return }
            val composeWithModel = r.spoken == null && (r.success || r.summary.startsWith("OFFLINE:"))
            if (!composeWithModel) {
                finish(req, turn, r.spoken ?: r.summary, baseMeta.copy(source = "tool", tools = listOf(routed.tool)), emit)
                return
            }
            // Information tools: let the model phrase an answer grounded in the result, if a model is available.
            generateReply(req, turn, persona, ctx, baseMeta.copy(tools = listOf(routed.tool)), emit, preToolResult = routed.tool to r)
            return
        }

        // 5. The agent controller decides whether to research before answering (AgentController.kt): current information,
        // people, characters and named subjects, and follow-ups about them are researched without being asked to; other
        // factual questions are answered from knowledge and researched only if the model can't answer; conversation isn't.
        // Code, maths, logic and plans need nothing from the web: everything is in the message and the conversation.
        val researchable = persona.isClu && !intent.selfContained && settings.string(Settings.SEARCH_AUTO) == "auto" && tools.has("web.search") && tools.isEnabled("web.search")
        // 5a. Current natural hazards and the weather: official or meteorological sources, not an encyclopedia.
        if (researchable) HazardPolicy.detect(text)?.let { need -> answerHazard(req, turn, baseMeta, emit, need, text, state); return }
        val topic = state.topic?.takeIf { FollowUpResolver.topicUsable(state, now()) && it.kind !in FollowUpResolver.CHAT }
        val decision = if (researchable) ResearchPolicy.decide(text, now(), topic?.subject) else ResearchPolicy.Decision(ResearchPolicy.Kind.NONE)
        if (decision.kind == ResearchPolicy.Kind.RESEARCH) {
            diag?.d("agent", "research: ${decision.reason}")
            research(req, turn, persona, ctx, baseMeta, emit, decision.query, decision.subject)
            return
        }

        // 6. Model-driven reply (may propose tool calls, validated by the controller). A real question becomes the topic.
        if (ResearchPolicy.contentWords(text).size >= 2 || (text.endsWith("?") && ResearchPolicy.contentWords(text).isNotEmpty()))
            turn.topicOut = Topic(text, kind = intent.intent.topicKind ?: "general", subject = (decision.subject ?: ResearchPolicy.decide(text, now()).subject
                ?: ResearchPolicy.subjectOf(ResearchPolicy.focus(ai.clu.core.search.SearchTrigger.clean(text))))?.take(80))
        generateReply(req, turn, persona, ctx, baseMeta, emit, preToolResult = null,
            verify = decision.takeIf { it.kind == ResearchPolicy.Kind.VERIFY_IF_UNSURE })
    }


    /** The owner's location: the saved home location, else a place named earlier in this conversation. */
    private fun home(state: ConversationState) = ai.clu.core.search.Places.resolve(settings.string(Settings.HOME_LOCATION)) ?: ai.clu.core.search.Places.resolve(state.place)

    /** A follow-up bound to the active topic: answered from what was found, or researched as the question it stands for. */
    private suspend fun followUp(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit,
                                 r: Resolution.FollowUp, state0: ConversationState, placeFromReply: String?) {
        trace.record(turn.trace, TurnEvent.ROUTE, "follow-up research=${r.research}")
        val state = placeFromReply?.let { state0.copy(place = it) } ?: state0
        if (placeFromReply != null) turn.state = state
        val topic = r.topic
        // Hazard and weather topics: from the stored finding (fresh enough), or checked again.
        if (topic.kind == "hazard" || topic.kind == "weather" || HazardPolicy.detect(r.question) != null) {
            val need = HazardPolicy.detect(r.question) ?: topic.hazard?.let { HazardPolicy.Need(it.type, nearOwner = true, place = null) }
                ?: HazardPolicy.Need("WX", nearOwner = true, place = topic.weather?.place?.let { ai.clu.core.search.Places.resolve(it) })
            val fresh = topic.hazard?.takeIf { now() - it.checkedAt < HAZARD_FRESH_MS && it.error == null && !r.refresh }
            // "Is it heading towards us?" with no known place: ask once, then answer this follow-up for that place.
            if (need.type != "WX" && need.place == null && home(state) == null && HazardPolicy.aboutOwner(r.prompt)) {
                turn.pendingOut = Pending("location", r.prompt)
                turn.topicOut = topic
                finish(req, turn, "Which city or area should I check that for? (You can also save your home location in Settings → General.)", baseMeta.copy(source = "template"), emit)
                return
            }
            if (r.ask != null && fresh != null && need.type != "WX") {
                val text = ai.clu.core.search.HazardAnswers.followUp(r.ask, fresh, need.place ?: home(state), r.compareWith?.hazard, r.focus)
                turn.topicOut = topic
                finish(req, turn, text, baseMeta.copy(source = "tool", tools = listOf("hazards"), sources = hazardSources(fresh)), emit)
                return
            }
            // The weather: tomorrow's or today's forecast from what was just fetched, while it is fresh.
            val day = ai.clu.core.search.OpenMeteo.dayAsked(r.prompt)
            val freshWeather = topic.weather?.takeIf { now() - it.checkedAt < HAZARD_FRESH_MS && it.error == null && !r.refresh && (day == 0 || it.days.size > day) }
            if (need.type == "WX" && freshWeather != null && (need.place == null || need.place.name == freshWeather.place)) {
                turn.topicOut = topic
                finish(req, turn, ai.clu.core.search.OpenMeteo.answer(freshWeather, day), baseMeta.copy(source = "tool", tools = listOf("weather"),
                    sources = listOf(ai.clu.core.conversation.SourceRef("Open-Meteo forecast for ${freshWeather.place}", "https://open-meteo.com/", retrievedAt = freshWeather.checkedAt))), emit)
                return
            }
            answerHazard(req, turn, baseMeta, emit, need, r.question, state, r.ask, r.compareWith?.hazard, focus = r.focus, day = day)
            return
        }
        val prompted = req.copy(text = r.prompt)
        if (!r.research) {
            turn.topicOut = topic
            generateReply(prompted, turn, persona, ctx, baseMeta, emit, preToolResult = null)
            return
        }
        // Research what the follow-up stands for, never its own words ("look it up" is not a query).
        val d = ResearchPolicy.decide(r.question, now(), r.subject)
        val (query, subject) = if (d.kind == ResearchPolicy.Kind.RESEARCH && d.query.isNotBlank()) d.query to (d.subject ?: r.subject)
            else ResearchPolicy.focus(ai.clu.core.search.SearchTrigger.clean(r.question)).let { q -> q to (r.subject ?: ResearchPolicy.keySubject(q)) }
        if (!(settings.string(Settings.SEARCH_AUTO) != "off" && tools.has("web.search") && tools.isEnabled("web.search"))) {
            turn.topicOut = topic
            finish(req, turn, "Web search is turned off, so I can't look that up. You can turn it on in Settings → Search.", baseMeta.copy(source = "template"), emit)
            return
        }
        research(prompted, turn, persona, ctx, baseMeta, emit, query, subject)
    }

    /**
     * A current natural hazard or the weather, from an official or meteorological source. Asks once for the place when
     * the question is about "us" and no location is known; never invents an event, a track or a warning.
     */
    private suspend fun answerHazard(req: TurnRequest, turn: Turn, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit, need: HazardPolicy.Need,
                                     question: String, state: ConversationState, ask: ai.clu.core.search.HazardAnswers.Ask? = null,
                                     previous: ai.clu.core.search.HazardCheck? = null, focus: String? = null,
                                     day: Int = ai.clu.core.search.OpenMeteo.dayAsked(question)) {
        val place = need.place ?: home(state)
        val noun = if (need.type == "WX") "weather" else ai.clu.core.search.HazardAnswers.noun(need.type)
        if (place == null && (need.nearOwner || need.type == "WX")) {
            turn.pendingOut = Pending("location", question)
            turn.topicOut = Topic(question, subject = noun, kind = if (need.type == "WX") "weather" else "hazard", answered = false)
            finish(req, turn, "Which city or area should I check ${if (need.type == "WX") "the weather" else "for ${noun}s"} for? " +
                "(You can also save your home location in Settings → General.)", baseMeta.copy(source = "template"), emit)
            return
        }
        network.check(NetCategory.WEB)?.let { why ->
            turn.topicOut = Topic(question, subject = noun, kind = if (need.type == "WX") "weather" else "hazard", answered = false)
            finish(req, turn, "I'm offline right now, so I can't check current ${if (need.type == "WX") "weather" else "${noun}s"} ($why).", baseMeta.copy(source = "template", error = "search_failed"), emit)
            return
        }
        emit(AgentEvent.Status(if (need.type == "WX") "Checking the weather…" else "Checking current $noun alerts…"))
        if (need.type == "WX") {
            val w = cancellable(turn) { (weather ?: return@cancellable null).now(place!!, now()) } ?: return finish(req, turn, "", baseMeta.copy(interrupted = true), emit).let {}
            turn.topicOut = Topic(question, subject = "weather in ${place!!.name}", kind = "weather", weather = w, answered = w.error == null)
            finish(req, turn, ai.clu.core.search.OpenMeteo.answer(w, day), baseMeta.copy(source = "tool", tools = listOf("weather"), error = if (w.error != null) "search_failed" else "",
                sources = if (w.error == null) listOf(ai.clu.core.conversation.SourceRef("Open-Meteo forecast for ${w.place}", "https://open-meteo.com/", retrievedAt = w.checkedAt)) else emptyList()), emit)
            return
        }
        val check = cancellable(turn) { (hazards ?: return@cancellable null).current(need.type, now()) } ?: return finish(req, turn, "", baseMeta.copy(interrupted = true), emit).let {}
        // The events in play: every one near the owner (so "it" with two of them is asked about), else the first.
        val inPlay = ai.clu.core.search.HazardAnswers.relevant(check, place).let { near -> if (place != null && near.size > 1) near.take(3) else near.take(1) }
        val focused = focus?.takeIf { f -> check.events.any { ai.clu.core.search.HazardAnswers.shortName(it).equals(f, true) } }
        turn.topicOut = Topic(question, subject = noun, kind = "hazard", hazard = check, answered = check.error == null,
            entities = focused?.let { listOf(it) } ?: inPlay.map { ai.clu.core.search.HazardAnswers.shortName(it) })
        val text = if (ask != null) ai.clu.core.search.HazardAnswers.followUp(ask, check, place, previous, focused) else ai.clu.core.search.HazardAnswers.answer(check, place)
        finish(req, turn, text, baseMeta.copy(source = "tool", tools = listOf("hazards"), error = if (check.error != null) "search_failed" else "", sources = hazardSources(check)), emit)
    }

    /** One compact source for a hazard answer: the official service and the event's report page (no list of links). */
    private fun hazardSources(c: ai.clu.core.search.HazardCheck) = if (c.error != null) emptyList() else
        listOf(ai.clu.core.conversation.SourceRef("GDACS — Global Disaster Alert and Coordination System (UN / European Commission)",
            c.events.firstOrNull()?.url?.takeIf { it.startsWith("https://") } ?: "https://www.gdacs.org/", retrievedAt = c.checkedAt))

    /** Runs [block] so that Stop / barge-in cancels it; null when cancelled (or nothing to run). */
    private suspend fun <T> cancellable(turn: Turn, block: suspend () -> T?): T? {
        if (turn.signal.isCancelled) return null
        return coroutineScope {
            val run = async { block() }
            val reg = turn.signal.onCancel { run.cancel() }
            try { run.await() } catch (e: CancellationException) { if (turn.signal.isCancelled && isActive) null else throw e } finally { reg.close() }
        }
    }

    /** Stores what this turn did to the conversation context (every path ends in [finish]). */
    private fun updateContext(req: TurnRequest, turn: Turn, text: String, meta: MessageMeta) {
        val store = context ?: return
        val s = turn.state ?: return
        val n = s.turn + 1; val t = now()
        val failed = text.isBlank() || meta.error.isNotEmpty() || meta.interrupted || NonAnswer.matches(text)
        val r = turn.resolved?.resolution
        val out = turn.topicOut
        val next = when {
            turn.pendingOut != null -> s.copy(turn = n, pending = turn.pendingOut!!.copy(turn = n, at = t),
                topic = out?.copy(turn = n, at = t, answered = false) ?: s.topic, previous = if (out != null && out.question != s.topic?.question) s.topic else s.previous)
            r is Resolution.Clarify -> s.copy(turn = n, pending = r.pending.copy(turn = n, at = t))
            out != null -> {
                val topic = out.copy(turn = n, at = t, answered = out.answered && !failed, entities = out.entities.ifEmpty { entitiesOf(out.subject) })
                val sameTopic = r is Resolution.FollowUp || s.topic?.question == topic.question
                s.copy(turn = n, topic = topic, previous = if (sameTopic) s.previous else s.topic, pending = null)
            }
            r is Resolution.FollowUp -> s.copy(turn = n, topic = r.topic.copy(turn = n, at = t, answered = !failed), pending = null)
            else -> s.copy(turn = n, pending = null)
        }
        runCatching { store.put(req.conversationId, next) }.onFailure { diag?.w("agent", "conversation context not saved: ${it.message}") }
    }

    private fun entitiesOf(subject: String?): List<String> =
        subject?.split(Regex("\\s*(?:,|\\band\\b|\\bor\\b|\\bvs\\.?|\\bversus\\b)\\s*", RegexOption.IGNORE_CASE))?.map { it.trim() }?.filter { it.length > 1 }?.takeIf { it.size >= 2 }
            ?: listOfNotNull(subject)

    /**
     * ACT → OBSERVE → RETRY/ANSWER for a research decision: never contacts a provider while offline or with internet
     * use turned off (answers from knowledge, saying so), runs the bounded [ResearchRunner], and answers from the
     * verified outcome — or asks one clarifying question, or says plainly that nothing reliable was found.
     */
    private suspend fun research(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta,
                                 emit: (AgentEvent) -> Unit, query: String, subject: String?) {
        trace.record(turn.trace, TurnEvent.ROUTE, "research")
        // The question becomes the topic now, whatever the outcome: after a failure, "look it up" refers to it.
        turn.topicOut = Topic(req.text, subject = subject, kind = if (ai.clu.core.search.SearchTrigger.detect(req.text, now()) != null) "current" else "entity")
        tools.networkCategory("web.search")?.let { cat -> network.check(cat) }?.let { why ->
            searchFailed(req, turn, persona, ctx, baseMeta, emit, ToolResult.fail(why), subject ?: query); return
        }
        val history = conversations.messages(req.conversationId).takeLast(20).map { it.content }
        val runner = ResearchRunner { q ->
            val args = kotlinx.serialization.json.buildJsonObject { put("query", kotlinx.serialization.json.JsonPrimitive(q)) }
            emit(AgentEvent.ToolStarted("web.search", args))
            executeCancellable(turn, "web.search", args, ctx)?.also { emit(AgentEvent.ToolFinished("web.search", it)) }
        }
        val meta = baseMeta.copy(tools = listOf("web.search"))
        when (val o = runner.research(query, subject, ResearchRunner.namesIn(history))) {
            is ResearchOutcome.Found -> {
                // The name as the sources spell it ("Lemon Russ" asked → "Leman Russ" found) becomes the topic's name, so
                // the next spoken mention of it can be recognised and corrected.
                // Only for a single name (never "Mars and Venus"), on a strong match, and only as the topic's spelling.
                val asked = subject ?: query
                val single = !Regex("(?i)\\band\\b|,|\\bor\\b|\\bvs\\b").containsMatchIn(asked)
                val canonical = if (!single) null else WebSearchTool.sources(o.result).map { it.title }.firstOrNull { t -> !t.equals(asked, true) &&
                    t.split(' ').size == asked.trim().split(Regex("\\s+")).size && t.first().equals(asked.trim().first(), true) &&
                    ai.clu.core.agent.Phonetics.similarity(t.lowercase().replace(" ", ""), asked.lowercase().replace(" ", "")) >= 0.7 }
                turn.topicOut = turn.topicOut?.copy(subject = o.interpretedAs ?: canonical ?: subject,
                    entities = if (canonical != null) (turn.topicOut?.entities.orEmpty() + canonical).distinct() else turn.topicOut?.entities.orEmpty())
                generateReply(req, turn, persona, ctx, meta, emit, preToolResult = "web.search" to o.result, interpretedAs = o.interpretedAs, subject = subject)
            }
            is ResearchOutcome.Ambiguous -> { turn.pendingOut = Pending("choice", req.text, o.options); finish(req, turn, "Do you mean " + when (o.options.size) { 2 -> "${o.options[0]} or ${o.options[1]}"
                else -> o.options.dropLast(1).joinToString(", ") + ", or " + o.options.last() } + "?", meta.copy(source = "tool", sources = WebSearchTool.sources(o.result)), emit) }
            is ResearchOutcome.NothingFound -> {
                val note = ToolResult(false, false, "SEARCHED: the web search ran (${o.attempts.size} ${if (o.attempts.size == 1) "query" else "different queries"}) but found nothing " +
                    "reliable about \"${subject ?: query}\". Say so briefly and naturally. If you genuinely know the answer, you may give it, saying you couldn't confirm it; " +
                    "if you don't, say you don't know rather than guessing." +
                    // Only speech can mishear a name: a typed, clear name is never asked for again (measured: "Ollama" was).
                    (if (req.viaVoice) " If the name may have been misheard, ask me to repeat or spell it." else ""), error = "nothing found", spoken = null, usedNetwork = true)
                turn.searched = o.attempts
                generateReply(req, turn, persona, ctx, meta.copy(error = "search_empty"), emit, preToolResult = "web.search" to note, subject = subject ?: query)
            }
            is ResearchOutcome.Failed -> searchFailed(req, turn, persona, ctx, baseMeta, emit, o.result, subject ?: query)
            is ResearchOutcome.Cancelled -> finish(req, turn, "", meta.copy(interrupted = true), emit)
        }
    }

    /**
     * Runs a multi-step request. Action steps go through the deterministic routes (the step's status comes from the
     * tool's own result); lookup steps run a web search; anything else is answered by the model afterwards, in one reply
     * under the progress report. A step that needs confirmation or verification stops the plan (later steps may depend
     * on it); cancelling (Stop) skips every step not yet started. The report is built from real results, never by the model.
     */
    private suspend fun runTask(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta,
                                emit: (AgentEvent) -> Unit, initial: List<PlanStep>, overflow: Int) {
        trace.record(turn.trace, TurnEvent.ROUTE, "task steps=${initial.size}")
        val steps = initial.toMutableList()
        val used = mutableListOf<String>()
        val searches = mutableListOf<Pair<Int, ToolResult>>()
        val questions = mutableListOf<Int>()
        var halted = false
        fun line(t: String) = t.replace(Regex("\\s+"), " ").trim().let { if (it.length > 160) it.take(157) + "…" else it }
        emit(AgentEvent.TaskProgress(steps.toList()))
        for (i in steps.indices) {
            if (steps[i].status != StepStatus.PENDING) continue
            if (turn.signal.isCancelled || halted) { steps[i] = steps[i].copy(status = StepStatus.SKIPPED); continue }
            steps[i] = steps[i].copy(status = StepStatus.RUNNING)
            emit(AgentEvent.Status("Step ${i + 1} of ${steps.size}: ${steps[i].text}")); emit(AgentEvent.TaskProgress(steps.toList()))
            val st = steps[i].text
            val direct = IntentRouter.route(st)?.takeIf { tools.has(it.tool) }
            // Lookups (routed to web.search or recognised as needing one) are collected and answered with sources below.
            val routed = direct?.takeIf { it.tool != "web.search" }
            val search = if (routed == null && tools.has("web.search") && tools.isEnabled("web.search"))
                (direct?.args?.str("query") ?: ai.clu.core.search.SearchTrigger.detect(st, now())?.query
                    ?: st.takeIf { LOOKUP.containsMatchIn(it) }?.let { ai.clu.core.search.SearchTrigger.clean(it) }) else null
            steps[i] = when {
                routed != null && routed.tool == "memory.remember" && !settings.bool(Settings.REMEMBER_COMMAND) -> {
                    val p = proposals.propose(ai.clu.core.memory.ProposalKind.OBSERVATION, routed.args.str("text") ?: st, "You asked me to remember this.", req.conversationId)
                    p?.let { emit(AgentEvent.ProposalCreated(it)) }
                    if (p != null) steps[i].copy(status = StepStatus.NEEDS_YOU, result = "added to memory suggestions for your approval")
                    else steps[i].copy(status = StepStatus.FAILED, result = "couldn't add it to memory suggestions")
                }
                routed != null -> {
                    emit(AgentEvent.ToolStarted(routed.tool, routed.args))
                    val r = executeCancellable(turn, routed.tool, routed.args, ctx)
                    if (r != null) { emit(AgentEvent.ToolFinished(routed.tool, r)); used += routed.tool }
                    when {
                        r == null -> steps[i].copy(status = StepStatus.SKIPPED)
                        r.needsVerification -> { halted = true; emit(AgentEvent.NeedsVerification(r.error ?: "verification")); steps[i].copy(status = StepStatus.NEEDS_YOU, result = "needs your verification first") }
                        r.needsConfirmation -> { halted = true; steps[i].copy(status = StepStatus.NEEDS_YOU, result = "not confirmed, so not done") }
                        r.success -> steps[i].copy(status = StepStatus.DONE, result = line(r.spoken ?: r.summary))
                        else -> steps[i].copy(status = StepStatus.FAILED, result = line(r.error ?: r.summary))
                    }
                }
                search != null -> {
                    val args = kotlinx.serialization.json.buildJsonObject { put("query", kotlinx.serialization.json.JsonPrimitive(search)) }
                    emit(AgentEvent.ToolStarted("web.search", args))
                    val r = executeCancellable(turn, "web.search", args, ctx)
                    if (r != null) { emit(AgentEvent.ToolFinished("web.search", r)); used += "web.search" }
                    if (r == null) steps[i].copy(status = StepStatus.SKIPPED)
                    else if (r.success) { searches += i to r; WebSearchTool.sources(r).size.let { n -> steps[i].copy(status = StepStatus.DONE, result = "searched, $n source${if (n == 1) "" else "s"} — answer below") } }
                    else steps[i].copy(status = StepStatus.FAILED, result = line("search failed: " + (r.error ?: r.summary).removePrefix("The web search could not be completed: ")))
                }
                else -> { questions += i; steps[i].copy(status = StepStatus.ANSWER, result = "answered below") }
            }
            emit(AgentEvent.TaskProgress(steps.toList()))
        }
        val cancelled = turn.signal.isCancelled
        val state = TaskState(req.conversationId, now(), steps.toList())
        if (state.unfinished.isNotEmpty()) tasks[req.conversationId] = state else tasks.remove(req.conversationId)
        val report = TaskPlanner.report(steps, overflow, cancelled)
        if (cancelled || (searches.isEmpty() && questions.isEmpty())) {
            finish(req, turn, report, baseMeta.copy(source = "tool", tools = used.distinct(), interrupted = cancelled), emit); return
        }
        // One model reply for the lookups and questions, under the report. Sources are renumbered across searches.
        var offset = 0
        val data = kotlinx.serialization.json.buildJsonArray { searches.forEach { (_, r) -> (r.data as? kotlinx.serialization.json.JsonArray)?.forEach { add(it) } } }
        val summary = buildString {
            appendLine("Task progress, already carried out by the app (do not repeat it or claim anything beyond it):")
            appendLine(report)
            searches.forEach { (i, r) ->
                appendLine("Results for step ${i + 1} (${steps[i].text}):")
                val n = WebSearchTool.sources(r).size; val off = offset
                appendLine(Regex("(?m)^\\[(\\d+)]").replace(r.summary) { m -> "[${m.groupValues[1].toInt() + off}]" })
                offset += n
            }
            if (questions.isNotEmpty()) appendLine("Also answer: " + questions.joinToString(" ") { "Step ${it + 1}: ${steps[it].text}." })
            append("Answer the remaining steps briefly, in order. Do not describe actions as done unless the progress above says so.")
        }
        val combined = ToolResult(true, true, summary.trim(), data = if (searches.isNotEmpty()) data else null, spoken = null, usedNetwork = searches.isNotEmpty())
        generateReply(req, turn, persona, ctx, baseMeta.copy(tools = used.distinct()), emit,
            preToolResult = (if (searches.isNotEmpty()) "web.search" else TASK_TOOL) to combined, prefix = report)
    }

    /**
     * A needed search failed (no internet, provider error, nothing found). Clu says so; with "When offline" set to
     * answer locally, the model may add what it knows, clearly marked as possibly outdated. Ordinary chat is unaffected.
     */
    private suspend fun searchFailed(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta,
                                     emit: (AgentEvent) -> Unit, r: ToolResult, subject: String? = null) {
        // What went wrong, without provider names (a small model repeats them; the owner doesn't need them in the answer).
        val raw = (r.error ?: r.summary).removePrefix("The web search could not be completed: ").trimEnd('.')
        val reason = when {
            raw.contains("internet", true) || raw.contains("turned off", true) -> raw
            raw.contains("did not answer in time", true) || raw.contains("timed out", true) -> "the search service did not answer in time"
            raw.contains("key", true) || raw.contains("quota", true) -> "the search service refused the request"
            else -> "the search service could not be reached"
        }
        if (settings.string(Settings.OFFLINE_BEHAVIOR) == "local_answer") {
            val note = r.copy(spoken = null, error = reason, summary = "OFFLINE: the web search could not be completed ($reason). Begin with one sentence saying so. " +
                "Then, if you know the answer from your own knowledge, give it briefly and say it may be outdated; if it depends on current " +
                "information you don't have, say you can't answer it reliably right now.")
            generateReply(req, turn, persona, ctx, baseMeta.copy(tools = listOf("web.search"), error = "search_failed"), emit, preToolResult = "web.search" to note, subject = subject)
        } else finish(req, turn, "I couldn't search the web just now ($reason), so I can't give you current information on that. " +
            "Ordinary questions still work offline.", baseMeta.copy(source = "tool", tools = listOf("web.search"), error = "search_failed"), emit)
    }

    private suspend fun runCommand(cmd: CustomCommand, req: TurnRequest, turn: Turn, ctx: ToolContext, meta: MessageMeta, emit: (AgentEvent) -> Unit) {
        if (cmd.ownerOnly && req.actor.role != PersonRole.OWNER) { finish(req, turn, auth.refusalLine(), meta.copy(source = "template"), emit); return }
        val out = mutableListOf<String>()
        val used = mutableListOf<String>()
        for (step in cmd.steps) {
            emit(AgentEvent.ToolStarted(step.tool, step.args))
            val r = tools.execute(step.tool, step.args, ctx)
            emit(AgentEvent.ToolFinished(step.tool, r))
            used += step.tool
            out += r.spoken ?: r.summary
            if (!r.success) break
        }
        if (cmd.responses.isNotEmpty()) out.add(0, templates.render(cmd.responses[Math.floorMod(now() / 1000, cmd.responses.size.toLong()).toInt()], now()))
        finish(req, turn, out.joinToString(" "), meta.copy(source = if (used.isEmpty()) "template" else "tool", tools = used), emit)
    }

    private suspend fun generateReply(req: TurnRequest, turn: Turn, persona: ActivePersona, ctx: ToolContext, baseMeta: MessageMeta, emit: (AgentEvent) -> Unit,
                                      preToolResult: Pair<String, ToolResult>?, prefix: String? = null,
                                      verify: ResearchPolicy.Decision? = null, interpretedAs: String? = null, subject: String? = null) {
        val online = network.isOnline() && settings.bool(Settings.NET_ENABLED)
        trace.record(turn.trace, TurnEvent.ROUTE, when { preToolResult != null -> "answer from ${preToolResult.first}"; verify != null -> "answer, research if unsure"; else -> "answer" })
        emit(AgentEvent.Status("Thinking…"))
        val tSelect = System.nanoTime()
        val engine = inference.select()
        if (engine == null) {
            val reason = inference.unavailableReason()
            if (reason != null && preToolResult == null) {
                trace.record(turn.trace, TurnEvent.MODEL_INIT_FAILED, reason.lineSequence().first().take(160))
                emit(AgentEvent.Error("I couldn't load my language model: ${reason.lineSequence().first()}", kind = "model"))
                finish(req, turn, "", baseMeta.copy(source = "template", error = reason), emit)
                return
            }
            if (preToolResult == null) trace.record(turn.trace, TurnEvent.MODEL_INIT_FAILED, "no model selected")
            val pre = preToolResult?.second
            val webSources = if (preToolResult?.first == "web.search" && pre != null) WebSearchTool.sources(pre) else emptyList()
            val fallback = when {
                // Never show internal instructions or the raw result block; list what was found instead.
                preToolResult?.first == TASK_TOOL -> "My language model isn't loaded, so I can't answer the remaining steps."
                webSources.isNotEmpty() -> "My language model isn't loaded, so I can't summarise. Sources found:\n" +
                    webSources.mapIndexed { i, src -> "[${i + 1}] ${src.title} — ${src.snippet.take(160)}" }.joinToString("\n")
                preToolResult?.first == "web.search" -> "I couldn't search the web just now (${pre?.error ?: "search failed"}), and my language model " +
                    "isn't loaded, so I can't answer this offline either."
                pre?.summary?.startsWith("OFFLINE:") == true -> "I can't reach the internet right now, and my language model isn't loaded, so I can't answer this offline either."
                else -> pre?.summary
            } ?: "My language model isn't loaded, so I can only handle direct commands right now (open apps, alarms, timers, memory, settings). Load a model in Models to talk normally."
            finish(req, turn, listOfNotNull(prefix, fallback).joinToString("\n\n"), baseMeta.copy(source = if (preToolResult != null) "tool" else "template", sources = webSources), emit)
            return
        }
        val selectMs = (System.nanoTime() - tSelect) / 1_000_000
        turn.timeline?.let { it.modelMs += (System.nanoTime() - tSelect) / 1e6 }
        trace.record(turn.trace, TurnEvent.MODEL_READY, "${engine.source} ${selectMs}ms")
        val canReadMemory = auth.decide(req.actor, Sensitivity.PERSONAL) == AuthDecision.Allow
        val tMem = System.nanoTime()
        val mems = if (canReadMemory) memoryAccess.relevant(req.text, persona.readableScopes) else emptyList()
        // Passages from the owner's documents, when they match well (what the document says, not verified facts).
        val docs = if (canReadMemory && persona.isClu && settings.bool(Settings.MEMORY_RETRIEVAL)) archive?.documents?.search(req.text, limit = 2)
            ?.filter { it.score >= 3.0 }?.map { "\"${it.document.name}\": " + it.text.replace(Regex("\\s+"), " ").take(500) }.orEmpty() else emptyList()
        if (canReadMemory) diag?.perf("memory_retrieval_ms", (System.nanoTime() - tMem) / 1e6)
        trace.record(turn.trace, TurnEvent.MEMORY, "${(System.nanoTime() - tMem) / 1_000_000}ms memories=${mems.size} docs=${docs.size}")
        turn.timeline?.let { it.memoryMs += (System.nanoTime() - tMem) / 1e6 }
        val toolList = toolsFor(persona, req.text)
        val working = if (canReadMemory && persona.isClu) memoryAccess.workingNotes(req.conversationId) else emptyList()
        val taskPrefs = if (canReadMemory && persona.isClu) learner?.taskInstructions(taskTagOf(req.text)).orEmpty() else emptyList()
        val pctx = PromptContext(persona, mems, toolList, now(), online, deviceRole(), req.speakerName, req.actor.role == PersonRole.OWNER,
            viaSpeech = req.viaVoice, standingInstructions = if (canReadMemory) standingInstructions(persona) else emptyList(),
            timeLine = archive?.time?.promptLine(), toldOf = { m -> archive?.dates?.told(m) ?: m.told }, documents = docs,
            today = archive?.time?.today(), workingNotes = working, taskPreferences = taskPrefs,
            selfFacts = if (persona.isClu) runCatching { selfFacts(req.text) }.getOrDefault(emptyList()) else emptyList(),
            // The owner's "brief" length setting wins over a message that looks like it wants an explanation.
            depth = ai.clu.core.persona.AnswerDepth.of(req.text).takeUnless { it == ai.clu.core.persona.AnswerDepth.Depth.EXPLAIN && settings.string(Settings.RESPONSE_LENGTH) == "brief" },
            turnNotes = turnNotes(req, turn, emit))
        val params = GenerationParams.from(settings, prefs, false).copy(stop = listOf("</tool>"),
            reserveThreads = if (req.spokenOnDevice) SPEECH_RESERVED_THREADS else 0).let { p ->
                // Code, worked solutions and plans are longer than chat: room for them in one generation instead of continuations.
                // Only where the context has room: reserving it in a small one would push the conversation out of the prompt
                // (measured with a 2k-token test model: the follow-up "now make it skip empty files" lost the code it referred to).
                // 8k and up: a tablet that could only fit a 4k context keeps its history instead.
                if (turn.intent?.selfContained == true && !req.viaVoice && engine.contextSize().let { it <= 0 || it >= 8 * SELF_CONTAINED_MAX_TOKENS })
                    p.copy(maxTokens = maxOf(p.maxTokens, SELF_CONTAINED_MAX_TOKENS)) else p }
        val history = conversations.messages(req.conversationId).filter { it.role == Role.USER || it.role == Role.ASSISTANT }.dropLast(1)
        val usedTools = baseMeta.tools.toMutableList()
        var usedNetwork = preToolResult?.second?.usedNetwork == true
        // Per-message context rides on the newest user message so the system prompt and history stay cacheable.
        val withContext = "[Context]\n${prompt.turnContext(pctx).trimEnd()}\n[/Context]\n"
        val extra = mutableListOf<ChatMessage>()
        var sources = if (preToolResult?.first == "web.search" && preToolResult.second.success) WebSearchTool.sources(preToolResult.second) else emptyList()
        var webRead = sources.isNotEmpty()
        var searchesByModel = 0
        if (preToolResult != null) {
            extra += ChatMessage("user", withContext + req.text)
            extra += ChatMessage("user", when {
                sources.isNotEmpty() -> AnswerStyle.evidence(Evidence.condense(preToolResult.second.summary, req.text, listOfNotNull(subject, interpretedAs)), interpretedAs, req.text)
                preToolResult.first == TASK_TOOL -> "[Task]\n${preToolResult.second.summary}"
                else -> "[Tool result: ${preToolResult.first}]\n${preToolResult.second.summary}\nAnswer my request from this result, naturally and directly; " +
                    "mention any uncertainty, but not tools or sources."
            })
        }
        if (prefix != null) emit(AgentEvent.Text(prefix + "\n\n"))
        val maxSteps = settings.int(Settings.AGENT_MAX_STEPS)
        var finalText = ""
        var stats = GenStats()
        var step = 0
        var firstTokenRecorded = false
        var prefill: Map<String, Double> = emptyMap()
        var groundingFallback = false
        // What an answer is checked against: the results' sentences, per result (Claims).
        var units: List<List<String>> = preToolResult?.takeIf { sources.isNotEmpty() }?.let { Evidence.units(it.second.summary, sources, listOfNotNull(subject, interpretedAs)) }.orEmpty()
        // A research answer whose opening doesn't hold up gets one correction attempt before Clu falls back to quoting
        // the best result (clearly attributed); repairs and quotes are recorded in the reply's stats.
        var repairs = 0
        var emptyRetries = 0
        var extractive = false
        // After a search that failed or found nothing, the reply must say so; if its opening doesn't, Clu says it plainly.
        val honestyFallback: String? = if (preToolResult?.first == "web.search" && !preToolResult.second.success) when {
            baseMeta.error == "search_empty" -> "I searched for " + (turn.searched.ifEmpty { listOf(subject ?: req.text) }.joinToString(" and ") { "\"$it\"" }) +
                " but none of the results were about ${subject ?: "it"}, so I can't give you a reliable answer." + (if (req.viaVoice) " If I misheard the name, please say or spell it again." else "")
            preToolResult.second.error?.contains("internet", ignoreCase = true) == true || !network.isOnline() -> "I'm offline right now, so I can't look that up."
            else -> "I couldn't reach the search service just now, so I can't check that."
        } else null
        // …and when the search could not run, a reply from the model's own knowledge is kept after Clu says plainly that
        // it is unchecked. Not after a search that ran and found nothing: that is evidence the model doesn't know either
        // (a small model's "from memory" answers there were inventions, measured).
        val honestyNote: String? = honestyFallback?.takeIf { baseMeta.error != "search_empty" }?.let {
            if (it.startsWith("I'm offline")) "I'm offline, so this is from memory and not checked." else "I couldn't check online just now, so this is from memory."
        }
        val validator = ActionValidator(tools::tool)
        val actionsRun = mutableSetOf<String>()
        // "Verify if unsure": the first sentence is held back until it is clear the model is answering; a non-answer
        // ("I'm not familiar with…") is never shown or spoken and the controller researches instead (see below).
        var held = verify != null && preToolResult == null
        var nonAnswer = false
        while (true) {
            val system = prompt.staticSystem(pctx)
            val convo = if (preToolResult == null) listOf(ChatMessage("user", withContext + req.text)) + extra else extra
            val tBuild = System.nanoTime()
            var trimmed = false
            val msgs = fitToContext(engine, system, history, convo, params.maxTokens, req.conversationId) { trimmed = true }
            val buildMs = (System.nanoTime() - tBuild) / 1e6
            turn.timeline?.let { it.promptMs += buildMs }
            val buf = StringBuilder()
            var streaming = false
            var shown = 0
            // A reply to researched information is held until its opening is checked against the evidence (Grounding);
            // one that ignores it is never shown or spoken: what the best result says is used instead.
            val unusable = CancelSignal() // set once the reply is known to be replaced: stop generating it at once
            var groundHeld = sources.isNotEmpty() || (honestyFallback != null && step == 0)
            var ungrounded = false
            // What the model was told by the app (not the evidence, not the owner's words): copying it is not answering.
            val instructions = system + "\n" + prompt.turnContext(pctx) + "\n" + AnswerStyle.evidence("", null, "") +
                (preToolResult?.second?.takeIf { !it.success }?.summary ?: "")
            var note: String? = null // Clu's own words shown before the reply (see honestyNote)
            var problem: String? = null // why the opening was rejected (for the correction attempt)
            val subjects = listOfNotNull(subject, interpretedAs)
            fun holds(t: String): Boolean = when {
                sources.isNotEmpty() -> Claims.opening(t, units, req.text, subjects, sources, instructions).let { problem = it.problem; it.verdict == Claims.Verdict.SUPPORTED }
                Grounding.acknowledgesFailure(t, instructions) -> true
                honestyNote != null && Grounding.usableWithoutSearch(AnswerStyle.withoutInternalMarkup(t), instructions, subject) -> { note = honestyNote; true }
                else -> false
            }
            // After the opening, each sentence of such a reply is shown only once it checks out; the first that doesn't
            // ends the reply there (and generation stops), so nothing unsupported is shown, spoken or saved.
            val checked = sources.isNotEmpty() || honestyFallback != null
            fun sentenceOk(t: String) = if (sources.isNotEmpty()) Claims.check(t, units, req.text, subjects, sources, instructions).verdict != Claims.Verdict.UNSUPPORTED
                else Grounding.sentenceHonest(t, instructions)
            var accepted = 0 // the reply up to here is checked
            var cutAt = -1 // where an unsupported sentence began
            val t0 = now()
            if (step == 0) trace.record(turn.trace, TurnEvent.GENERATION_STARTED, "messages=${msgs.size}")
            val result = try {
                generateComplete(turn, engine, msgs, params, stop = unusable, allow = !req.viaVoice,
                    asked = if (step == 0 && sources.isEmpty()) Continuation.requestedCount(req.text) else null) { delta ->
                    if (!firstTokenRecorded) { firstTokenRecorded = true; trace.record(turn.trace, TurnEvent.FIRST_TOKEN) }
                    buf.append(delta)
                    val s = buf.toString()
                    if (!streaming && !ToolCallParser.maybeToolPrefix(s)) streaming = true
                    if (streaming && held && step == 0) {
                        val firstSentence = Regex("[.!?]\\s").find(s)?.range?.last
                        if (firstSentence != null || s.length >= 160) { held = false; nonAnswer = NonAnswer.matches(s); if (nonAnswer) unusable.cancel("non-answer") }
                    }
                    if (streaming && groundHeld && !s.trimStart().startsWith("<tool>")) {
                        val opening = s.substringBefore("<tool>")
                        val end = Regex("[.!?]\\s").findAll(opening).firstOrNull { it.range.last >= 30 }
                        if (end != null || opening.length >= 200) { groundHeld = false; ungrounded = !holds(opening); if (ungrounded) unusable.cancel("not grounded") }
                    }
                    if (streaming && !held && !nonAnswer && !groundHeld && !ungrounded) {
                        var cut = s.indexOf("<tool>").let { if (it < 0) s.length else it }
                        if (checked) {
                            if (cutAt < 0) for (m in Regex("[.!?]\\s").findAll(s.substring(0, cut), accepted)) {
                                if (sentenceOk(s.substring(accepted, m.range.last))) accepted = m.range.last
                                else { cutAt = accepted; unusable.cancel("unsupported sentence"); break }
                            }
                            cut = accepted
                        }
                        if (cut > shown) { if (shown == 0) note?.let { emit(AgentEvent.Text("$it ")) }; emit(AgentEvent.Text(s.substring(shown, cut))); shown = cut }
                    }
                }
            } catch (e: LlmException) {
                diag?.e("agent", "generation failed", e)
                val first = e.message?.lineSequence()?.firstOrNull() ?: "unknown error"
                // Shown as an error with Retry, not saved as Clu's reply (it would end up in the next prompt's history).
                emit(AgentEvent.Error("My model failed to produce a reply: $first"))
                finish(req, turn, "", baseMeta.copy(source = engine.source, error = e.message ?: "inference error"), emit)
                return
            }
            stats = result.stats
            if (engine.source == "local") prefill = recordPrefill(turn, step, system, trimmed, buildMs, result.stats) ?: prefill
            diag?.d("agent", "gen ${now() - t0}ms tokens=${result.stats.generatedTokens} stop=${result.stats.stopReason}")
            val raw = buf.toString()
            val call = if (raw.contains("<tool>")) ToolCallParser.find(raw + if (raw.contains("</tool>")) "" else "</tool>") else null
            if (call != null && step < maxSteps && !turn.signal.isCancelled) {
                step++
                if (shown > 0) emit(AgentEvent.ResetText)
                // The model proposed an action: the controller validates it (tool exists, schema, not a repeat) first.
                val action = validator.validate(call, actionsRun)
                actionsRun += call.name + call.args.toString()
                // Web text is untrusted: once it is in this turn, the model may search again (bounded) but not act.
                val refusal = when {
                    // Code, maths, logic and plans are answered from the message: no searching or tools (the calculator excepted).
                    turn.intent?.selfContained == true && call.name != "calc" ->
                        "Not run: this is a ${turn.intent?.intent?.name?.lowercase()} request. Answer it yourself from the message and the conversation, without tools or searching."
                    action is AgentAction.Rejected -> "Not run: ${action.reason}. Correct the call, or answer without it."
                    webRead && call.name != "web.search" ->
                        "Not run: actions can't be started after reading web content in the same reply. Tell the owner what you would do; they can ask for it directly."
                    call.name == "web.search" && searchesByModel >= 2 -> "Not run: the search limit for one reply was reached. Answer from the results you have."
                    call.name == "web.search" -> ai.clu.core.search.SearchPrivacy.leaks(call.args["query"]?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }.orEmpty(),
                        req.text, privateContext(mems, pctx)).takeIf { it.isNotEmpty() }?.let {
                        diag?.w("agent", "search query blocked: contained ${it.size} private word(s)")
                        "Not run: the query contained private details (from memory or the owner's profile) that the owner didn't write in this request. " +
                            "Search only with words from the owner's question."
                    }
                    else -> null
                }
                if (refusal != null) {
                    extra += ChatMessage("assistant", "<tool>{\"name\": \"${call.name}\", \"args\": ${call.args}}</tool>")
                    extra += ChatMessage("user", "[Tool result: ${call.name}] $refusal")
                    emit(AgentEvent.Status("Not running ${call.name}"))
                    continue
                }
                if (action is AgentAction.Research) {
                    searchesByModel++
                    val o = ResearchRunner { q ->
                        val a = kotlinx.serialization.json.buildJsonObject { put("query", kotlinx.serialization.json.JsonPrimitive(q)) }
                        emit(AgentEvent.ToolStarted("web.search", a))
                        executeCancellable(turn, "web.search", a, ctx)?.also { emit(AgentEvent.ToolFinished("web.search", it)) }
                    }.research(action.query, null)
                    usedTools += "web.search"; usedNetwork = true
                    extra += ChatMessage("assistant", "<tool>{\"name\": \"web.search\", \"args\": ${call.args}}</tool>")
                    when (o) {
                        is ResearchOutcome.Cancelled -> break
                        is ResearchOutcome.Found -> { webRead = true; sources = WebSearchTool.sources(o.result); units = Evidence.units(o.result.summary, sources)
                            extra += ChatMessage("user", AnswerStyle.evidence(Evidence.condense(o.result.summary, req.text, emptyList()).take(6000), null, req.text)) }
                        is ResearchOutcome.Ambiguous -> { webRead = true; sources = WebSearchTool.sources(o.result); units = Evidence.units(o.result.summary, sources)
                            extra += ChatMessage("user", AnswerStyle.evidence(Evidence.condense(o.result.summary, req.text, emptyList()).take(6000), null, req.text)) }
                        is ResearchOutcome.NothingFound -> extra += ChatMessage("user", "[Tool result: web.search] The search ran (${o.attempts.size} queries) " +
                            "but found nothing relevant. Do not claim anything was found or verified.")
                        is ResearchOutcome.Failed -> extra += ChatMessage("user", "[Tool result: web.search] FAILED: the search could not run (${o.reason}). " +
                            "Do not claim a search happened.")
                    }
                    emit(AgentEvent.Status("Thinking…"))
                    continue
                }
                // Without permission to share memories, the external AI only receives the owner's own words.
                val args = if (call.name == "external.ai" && !settings.bool(Settings.EXT_AI_SHARE_MEMORY))
                    kotlinx.serialization.json.buildJsonObject { put("question", kotlinx.serialization.json.JsonPrimitive(req.text)) } else call.args
                emit(AgentEvent.ToolStarted(call.name, args))
                val r = executeCancellable(turn, call.name, args, ctx) ?: break
                emit(AgentEvent.ToolFinished(call.name, r))
                usedTools += call.name
                usedNetwork = usedNetwork || r.usedNetwork
                if (r.needsVerification) {
                    emit(AgentEvent.NeedsVerification(r.error ?: "verification"))
                    finish(req, turn, "That requires your verification first.", baseMeta.copy(source = engine.source, tools = usedTools), emit)
                    return
                }
                if (r.needsConfirmation) { askToConfirm(req, turn, call.name, args, r, baseMeta.copy(source = engine.source), emit); return }
                extra += ChatMessage("assistant", "<tool>{\"name\": \"${call.name}\", \"args\": ${call.args}}</tool>")
                extra += ChatMessage("user", "[Tool result: ${call.name}] ${if (r.success) "" else "FAILED: "}${r.summary.take(3000)}")
                emit(AgentEvent.Status("Using ${call.name}…"))
                continue
            }
            // A short reply that never reached a sentence end while held is checked whole ("I'm not familiar with that.").
            if (held && step == 0) { held = false; nonAnswer = NonAnswer.matches(raw)
                if (!nonAnswer) raw.indexOf("<tool>").let { if (it < 0) raw.length else it }.let { cut -> if (cut > shown) { emit(AgentEvent.Text(raw.substring(shown, cut))); shown = cut } } }
            // OBSERVE the answer: a non-answer to a factual question → research once, then answer from the evidence.
            if (nonAnswer && verify != null && step == 0 && !turn.signal.isCancelled) {
                diag?.d("agent", "model could not answer a factual question; researching")
                research(req, turn, persona, ctx, baseMeta, emit, verify.query, verify.subject)
                return
            }
            // Tool markup is never reply text, also when it could not be parsed (malformed call from a small model).
            var body = raw.substringBefore("<tool>")
            if (checked && !ungrounded && cutAt < 0) { // sentences not yet checked: the last one, or all of a short reply
                var from = if (groundHeld) 0 else accepted
                for (m in Regex("[.!?]\\s").findAll(body, from)) { if (sentenceOk(body.substring(from, m.range.last))) from = m.range.last else { cutAt = from; break } }
                if (cutAt < 0 && body.substring(from).isNotBlank() && !sentenceOk(body.substring(from))) cutAt = from
            }
            if (cutAt >= 0) {
                diag?.w("agent", "reply cut at an unsupported sentence (${body.length - cutAt} chars dropped)")
                body = body.substring(0, minOf(cutAt, body.length))
                if (body.isBlank()) ungrounded = true
            }
            val shownText = body.substring(0, minOf(shown, body.length)).trim()
            finalText = body.trim()
            val echoed = (sources.isNotEmpty() || honestyFallback != null) && Grounding.echoes(finalText, instructions) // the whole reply
            finalText = AnswerStyle.withoutInternalMarkup(finalText)
            // A calculation the model worked out: every equation it wrote is re-computed, and a wrong result corrected.
            if (WordMath.isCalculation(req.text)) WordMath.check(finalText).let { (fixed, fixes) ->
                if (fixes.isNotEmpty()) { diag?.w("agent", "corrected ${fixes.size} arithmetic result(s) in the reply")
                    finalText = fixed + "\n\n(I re-checked the arithmetic and corrected: ${fixes.joinToString("; ")}.)" }
            }
            // An exact number of points or bullets asked for: a longer list keeps its first N (a shorter one is never padded).
            FormatRule.of(req.text)?.let { rule -> FormatRule.enforce(rule, finalText).let { (t, dropped) ->
                if (dropped > 0) { diag?.i("agent", "kept the ${rule.n} list items asked for ($dropped extra removed)"); finalText = t } } }
            if (groundHeld) { groundHeld = false; ungrounded = !holds(finalText) }
            if (echoed) ungrounded = true // the saved reply never keeps an echo
            // REPAIR (once): nothing has been shown yet, so the model can answer again with the problem named.
            if (ungrounded && sources.isNotEmpty() && repairs < MAX_REPAIRS && shown == 0 && !turn.signal.isCancelled) {
                repairs++
                diag?.w("agent", "research answer rejected (${problem ?: "unsupported"}); one correction attempt")
                extra += ChatMessage("user", "[Correction] That answer can't be used: ${problem ?: "it wasn't supported by the information"}. Using only the " +
                    "information above, answer my question again in one or two short sentences. Start with the direct answer.")
                emit(AgentEvent.Status("Checking…"))
                continue
            }
            if (ungrounded && !turn.signal.isCancelled) {
                // What Clu has said lately in this conversation is not quoted again ("tell me more" gets something new, or says so).
                val said = conversations.messages(req.conversationId).takeLast(6).filter { it.role == ai.clu.core.conversation.Role.ASSISTANT }.joinToString(" ") { it.content }
                val extracted = if (sources.isNotEmpty()) Grounding.extract(sources, req.text, said) else null
                val nothingNew = extracted == null && sources.isNotEmpty() && Grounding.extract(sources, req.text) != null
                diag?.w("agent", if (sources.isNotEmpty()) "research answer did not use the evidence" else "reply did not acknowledge the failed search")
                // A quote is said to be one: never presented as Clu's own explanation.
                extractive = extracted != null
                finalText = extracted?.let { "$EXTRACT_PREFIX$it" }
                    ?: (if (nothingNew) "What I found doesn't say more than I've already told you." else null)
                    ?: honestyFallback ?: "I found results, but I couldn't put together a reliable answer from them."
                groundingFallback = true
                if (shown > 0) emit(AgentEvent.ResetText) // part of it was already shown: replace, don't append
                emit(AgentEvent.Text(finalText)); shown = finalText.length
            } else if (checked && !turn.signal.isCancelled && finalText.length > shownText.length) { // the checked rest, or a short reply checked only at the end
                if (shown == 0) note?.let { emit(AgentEvent.Text("$it ")) }
                if (finalText.startsWith(shownText)) emit(AgentEvent.Text((if (shown == 0) "" else " ".takeIf { body.getOrNull(shown)?.isWhitespace() == true }.orEmpty()) +
                    finalText.substring(shownText.length).trimStart()))
                else { emit(AgentEvent.ResetText); note?.let { emit(AgentEvent.Text("$it ")) }; emit(AgentEvent.Text(finalText)) }
                shown = body.length
            }
            // A conversational answer: no citation markers or "according to …" (the sources stay on the message's cards).
            if (sources.isNotEmpty() || preToolResult?.first == "web.search") finalText = AnswerStyle.withoutSourceTalk(Citations.clean(finalText, sources.size, spoken = true))
            if (!ungrounded) note?.let { finalText = "$it $finalText" }
            // A generation that produced no answer text (hidden reasoning only, an immediate stop, or only markup) is a
            // failed generation, not a reply: asked again once, for a direct and simpler answer. Never more than once.
            if (finalText.isBlank() && shown == 0 && emptyRetries < MAX_EMPTY_RETRIES && !turn.signal.isCancelled && sources.isEmpty() && honestyFallback == null) {
                emptyRetries++
                val why = if (turn.reasoned || stats.stopReason == "reasoning") "only hidden reasoning and no answer" else "no answer text"
                diag?.w("agent", "empty generation ($why, stop=${stats.stopReason}); asking once more for a direct answer")
                trace.record(turn.trace, TurnEvent.ROUTE, "retry after empty generation ($why)")
                extra += ChatMessage("user", "[Retry] Your previous attempt produced $why. Answer my request now in plain text: start with the answer itself, " +
                    "keep any working short, and don't think out loud.")
                emit(AgentEvent.Status("Retrying…"))
                continue
            }
            if (prefix != null) finalText = (prefix + "\n\n" + finalText).trim()
            break
        }
        // A reply never claims an action that did not run this turn ("I'll remind you…" with no reminder set): said plainly.
        if (!turn.signal.isCancelled && finalText.isNotBlank()) ActionClaims.unbacked(finalText, usedTools)?.let { what ->
            val fix = "To be clear: I haven't actually $what. Tell me again what to do and when, and I'll do it."
            diag?.w("agent", "reply claimed an action that did not run ($what)")
            emit(AgentEvent.Text("\n\n$fix")); finalText = "$finalText\n\n$fix"
        }
        val timedOut = turn.signal.reason == CancelSignal.TIMEOUT
        val emptyOutput = finalText.isEmpty() && !turn.signal.isCancelled
        if (timedOut) {
            val limit = if (firstTokenRecorded) "no new words for ${timeouts.stallMs / 1000} s" else "no reply after ${timeouts.firstTokenMs / 1000} s"
            emit(AgentEvent.Error("My model took too long ($limit) and was stopped. Try again, or choose a smaller model or shorter context in AI models.", kind = "timeout"))
        }
        // An empty reply (immediate end-of-generation, or only a malformed tool call) is an error with Retry, not "…".
        // Why it was empty, from the generation's own stop reason and token counts (never a bare "empty reply").
        val emptyCause = if (!emptyOutput) null else when {
            turn.reasoned || stats.stopReason == "reasoning" -> "reasoning: ${stats.reasoningTokens} hidden reasoning tokens and no answer (stop: ${stats.stopReason})"
            stats.generatedTokens == 0 -> "the model ended its reply immediately (0 tokens, stop: ${stats.stopReason.ifBlank { "eog" }})"
            else -> "${stats.generatedTokens} tokens were generated but none were answer text (only markup or a malformed tool call; stop: ${stats.stopReason})"
        }
        emptyCause?.let { diag?.w("agent", "empty reply: $it") }
        if (emptyOutput) emit(AgentEvent.Error(when {
            turn.reasoned || stats.stopReason == "reasoning" -> "My model kept reasoning and never got to an answer, so I stopped it. Please ask again; a shorter question or a non-reasoning model helps."
            stats.generatedTokens == 0 -> "My model ended its reply without writing anything. Please ask again."
            else -> "My model's reply contained no answer text (only internal markup), so nothing was shown. Please ask again."
        }, kind = "empty"))
        val source = when { usedTools.contains("external.ai") -> "external"; else -> engine.source }
        // A reply that was stopped before any words claims no sources (nothing was answered from them).
        val meta = baseMeta.copy(source = source, engine = engine.id, tools = usedTools.distinct(), interrupted = turn.signal.isCancelled,
            sources = if (finalText.isBlank() || finalText == prefix?.trim()) emptyList() else sources,
            error = when { timedOut -> "timeout"; emptyOutput -> "empty_output: $emptyCause"; else -> baseMeta.error },
            stats = baseMeta.stats + mapOf("prompt_ms" to stats.promptMs, "first_token_ms" to stats.firstTokenMs, "gen_ms" to stats.generateMs,
                "tokens" to stats.generatedTokens.toDouble(), "tok_per_s" to stats.tokensPerSecond, "reused_tokens" to stats.reusedTokens.toDouble(),
                "prompt_tokens" to stats.promptTokens.toDouble(), "request_id" to turn.trace.id.toDouble())
                + turn.trace.at(TurnEvent.MODEL_READY).let { if (it != null) mapOf("model_ready_ms" to it.toDouble()) else emptyMap() }
                + prefill
                + (if (groundingFallback) mapOf("grounding_fallback" to 1.0) else emptyMap())
                + (if (repairs > 0) mapOf("answer_repairs" to repairs.toDouble()) else emptyMap())
                + (if (emptyRetries > 0) mapOf("empty_retries" to emptyRetries.toDouble()) else emptyMap())
                + (if (extractive) mapOf("answer_extractive" to 1.0) else emptyMap())
                + (if (usedNetwork) mapOf("network" to 1.0) else emptyMap()))
        val msg = finish(req, turn, finalText, meta, emit, alreadyStreamed = true)
        turnMetrics(turn)

        // Post-turn learning (never during voice turns to avoid interrupting conversation). Runs as follow-up work: the
        // reply is already delivered and any new request cancels it, so it never delays the next answer.
        if (persona.isClu && !req.viaVoice && msg != null && !turn.signal.isCancelled) {
            prefs.recordReply()
            val alt = prefs.nextAlternative()
            if (alt != null) {
                turn.followUp = true
                try {
                    prefs.markAlternativeOffered()
                    // Same system prompt and history as the reply (the style goes at the end of the message), so the
                    // model's prompt cache still matches the conversation for the next turn.
                    val altMsgs = fitToContext(engine, prompt.staticSystem(pctx), history,
                        listOf(ChatMessage("user", withContext + req.text + "\n\n(For this reply only: ${alt.styleB})")), params.maxTokens)
                    val b = timedGenerate(turn, engine, altMsgs, params) {}
                    val bText = b.text.substringBefore("<tool>").trim()
                    if (bText.isNotEmpty() && b.stats.stopReason != "cancelled") emit(AgentEvent.Alternatives(msg.id, alt, finalText, bText))
                } catch (e: LlmException) { diag?.w("agent", "alternative reply failed: ${e.message?.lineSequence()?.firstOrNull()}") }
            } else prefs.nextQuestion()?.let { emit(AgentEvent.Question(it)) }
        }
        // What the owner stated (facts, preferences, procedures): working memory, suggestions or direct saves per memory.formation.
        if (req.actor.role == PersonRole.OWNER && persona.isClu)
            runCatching { memoryAccess.afterTurn(req.text, req.conversationId) }.onFailure { diag?.w("memory", "memory formation failed: ${it.message}") }.getOrDefault(emptyList()).forEach { o ->
                if (o is MemoryFormation.Outcome.Suggested) emit(AgentEvent.ProposalCreated(o.proposal)) }
        if (req.actor.role == PersonRole.OWNER && persona.isClu) InsightProposer.candidate(req.text)?.let { (t, why) ->
            proposals.propose(ai.clu.core.memory.ProposalKind.OBSERVATION, t, why, req.conversationId)?.let { emit(AgentEvent.ProposalCreated(it)) }
        }
    }

    /**
     * Runs a tool so that cancelling the turn (Stop, a newer request, closing voice) cancels it too: no further network
     * requests start (provider, robots.txt, pages) and the agent doesn't continue with its result. Null = cancelled.
     */
    private suspend fun executeCancellable(turn: Turn, name: String, args: JsonObject, ctx: ToolContext): ToolResult? {
        if (turn.signal.isCancelled) return null
        return coroutineScope {
            val run = async { tools.execute(name, args, ctx) }
            val reg = turn.signal.onCancel { run.cancel() }
            try { run.await() } catch (e: CancellationException) { if (turn.signal.isCancelled && isActive) null else throw e } finally { reg.close() }
        }
    }

    /** What a model-written search query must not carry: memories and instructions in this prompt, and the owner's names. */
    private fun privateContext(mems: List<ai.clu.core.memory.ScoredMemory>, pctx: PromptContext): List<String> =
        mems.map { it.memory.bodyForPrompt() + " " + it.memory.title + " " + it.memory.people.joinToString(" ") } + pctx.standingInstructions +
            listOf(settings.string(Settings.OWNER_NAME), settings.string(Settings.OWNER_ADDRESS))

    /** Tokens the model's cache should hold now if nothing else used the model since this agent's last call (-1: unknown). */
    private val expectedCache = java.util.concurrent.atomic.AtomicInteger(-1)
    @Volatile private var afterLoad = false
    @Volatile private var lastSystemHash = 0

    /**
     * Why one generation had to process the prompt tokens it did ([PrefillCause]), recorded per request as
     * "turn_prefill_<cause>_ms" and "turn_new_tokens_<cause>" (numbers only). Returns the values for the reply's stats.
     */
    private fun recordPrefill(turn: Turn, step: Int, system: String, trimmed: Boolean, buildMs: Double, st: GenStats): Map<String, Double>? {
        val systemChanged = system.hashCode().let { h -> (lastSystemHash != 0 && h != lastSystemHash).also { lastSystemHash = h } }
        val expected = expectedCache.getAndSet(if (st.stopReason == "cancelled" && st.promptTokens == 0) -1 else st.promptTokens + st.generatedTokens)
        val cause = when {
            st.promptTokens == 0 -> return null // stopped before the prompt was processed: nothing measured
            step > 0 -> PrefillCause.TOOL_RESULT
            st.cachedTokens == 0 -> PrefillCause.COLD
            afterLoad -> PrefillCause.AFTER_LOAD
            expected >= 0 && st.cachedTokens != expected -> PrefillCause.CACHE_REPLACED
            systemChanged -> PrefillCause.SYSTEM_CHANGED
            trimmed -> PrefillCause.RETRIM
            else -> PrefillCause.STEADY
        }
        afterLoad = false
        val d = diag
        val fresh = st.promptTokens - st.reusedTokens
        if (d != null) {
            val note = "request #${turn.trace.id} ${cause.key} new $fresh of ${st.promptTokens} cached ${st.cachedTokens} queue ${st.queueMs.toLong()} build ${buildMs.toLong()}"
            val outcome = if (st.stopReason == "cancelled") "_cancelled" else ""
            d.perfSpan("turn_prefill_${cause.key}${outcome}_ms", st.promptMs, turn.visible, note)
            d.perf("turn_new_tokens_${cause.key}$outcome", fresh.toDouble(), note)
        }
        return if (step > 0) null else mapOf("prefill_cause" to cause.ordinal.toDouble(), "cached_tokens" to st.cachedTokens.toDouble(),
            "queue_ms" to st.queueMs, "prompt_build_ms" to buildMs)
    }

    /**
     * Submit → model ready / first token / end, per request (Diagnostics → Performance), noted with the request number.
     * Requests that were stopped, timed out or failed are kept under their own names ("turn_total_cancelled_ms", …), and
     * any request during which the app was not visible under "…_background_ms", so they don't distort the normal timings.
     */
    private fun turnMetrics(turn: Turn) {
        val d = diag ?: return
        val t = turn.trace
        val note = "request #${t.id} ${turn.origin.name.lowercase()}"
        val outcome = when (t.terminal?.name) {
            TurnEvent.REQUEST_CANCELLED -> "cancelled"; TurnEvent.REQUEST_TIMEOUT -> "timeout"
            TurnEvent.INFERENCE_ERROR, TurnEvent.MODEL_INIT_FAILED -> "error"; else -> null
        }
        fun rec(metric: String, ms: Long) = d.perfSpan(outcome?.let { DiagnosticsLog.classified(metric, it) } ?: metric, ms.toDouble(), turn.visible, note)
        t.at(TurnEvent.MODEL_READY)?.let { rec("turn_model_ready_ms", it) }
        t.at(TurnEvent.GENERATION_STARTED)?.let { rec("turn_generation_start_ms", it) }
        t.at(TurnEvent.FIRST_TOKEN)?.let { rec("turn_first_token_ms", it) }
        t.terminal?.let { rec("turn_total_ms", it.atMs - t.startedAt) }
    }

    /**
     * Generates on the IO pool under [turn]'s signal. A watchdog cancels the generation with reason "timeout" when the
     * first token or the next token takes too long, and cancels it when this coroutine is cancelled (the blocking native
     * call cannot see coroutine cancellation by itself; before this, a cancelled turn kept the model busy to max tokens).
     */
    /**
     * A reply cut off by the token limit (stop reason "max_tokens") is continued, up to [MAX_CONTINUATIONS] times and
     * only while it fits the context window, so a long answer ends where the model ends it, not mid-sentence where the
     * budget ran out (measured: 400-token answers to open questions stopped mid-sentence). Spoken replies stay short.
     */
    private suspend fun generateComplete(turn: Turn, engine: LlmEngine, msgs: List<ChatMessage>, params: GenParams, stop: CancelSignal?,
                                         allow: Boolean, asked: Int? = null, onText: (String) -> Unit): GenResult {
        var r = timedGenerate(turn, engine, msgs, params, stop, onText)
        var text = r.text; var tokens = r.stats.generatedTokens; var n = 0
        while (allow && r.stats.stopReason == "max_tokens" && n < MAX_CONTINUATIONS && stop?.isCancelled != true && !turn.signal.isCancelled &&
            !text.contains("<tool>") && text.isNotBlank()) {
            val more = msgs + ChatMessage("assistant", text) + ChatMessage("user", "Continue exactly where you stopped, mid-sentence if needed. Do not repeat anything or start over.")
            val ctxSize = engine.contextSize()
            if (ctxSize > 0 && engine.countTokens(more) + params.maxTokens + 32 > ctxSize) break
            n++
            var first = true
            val r2 = timedGenerate(turn, engine, more, params, stop) { d ->
                // A new sentence after a finished one needs a space; a cut word continues as it is.
                if (first && d.isNotEmpty()) { first = false; if (text.last() in ".!?:" && d.first().isLetterOrDigit()) { onText(" "); text += " " } }
                onText(d)
            }
            text += r2.text; tokens += r2.stats.generatedTokens
            r = r2.copy(text = text, stats = r2.stats.copy(generatedTokens = tokens))
        }
        if (n > 0) diag?.i("agent", "reply continued $n time(s) after reaching the token limit")
        // A counted list that came back short ("all 20" with 11 listed) is continued once, from where it stopped. The model
        // is told to say what it isn't sure of rather than invent items to reach the number.
        val listed = if (asked != null) Continuation.items(text).size else 0
        if (allow && asked != null && listed in 1 until asked && r.stats.stopReason != "cancelled" && stop?.isCancelled != true && !turn.signal.isCancelled && !text.contains("<tool>")) {
            val more = msgs + ChatMessage("assistant", text) + ChatMessage("user", Continuation.completeRequest(asked, text))
            val ctxSize = engine.contextSize()
            if (ctxSize <= 0 || engine.countTokens(more) + params.maxTokens + 32 <= ctxSize) {
                onText("\n"); text += "\n"
                val r2 = timedGenerate(turn, engine, more, params, stop) { d -> onText(d) }
                text += r2.text; tokens += r2.stats.generatedTokens
                r = r2.copy(text = text, stats = r2.stats.copy(generatedTokens = tokens))
                diag?.i("agent", "counted list: $listed of $asked given, continued once (now ${Continuation.items(text).size})")
            }
        }
        return r
    }

    private suspend fun timedGenerate(turn: Turn, engine: LlmEngine, msgs: List<ChatMessage>, params: GenParams,
                                      stop: CancelSignal? = null, onText: (String) -> Unit): GenResult =
        coroutineScope {
            // [stop] ends this one generation early (its output is not going to be used) without ending the request;
            // cancelling the request still stops it.
            val signal = stop ?: turn.signal
            val link = stop?.let { s -> turn.signal.onCancel { s.cancel(turn.signal.reason ?: CancelSignal.USER) } }
            val started = System.nanoTime()
            val lastToken = AtomicLong(0)
            val done = AtomicBoolean(false)
            val watchdog = launch {
                try {
                    while (true) {
                        delay(100)
                        val lt = lastToken.get()
                        val waitedMs = (System.nanoTime() - (if (lt == 0L) started else lt)) / 1_000_000
                        if (waitedMs > (if (lt == 0L) timeouts.firstTokenMs else timeouts.stallMs)) { turn.signal.cancel(CancelSignal.TIMEOUT); break }
                    }
                } finally { if (!done.get()) turn.signal.cancel(CancelSignal.USER) }
            }
            // Every engine (local, remote "home" engine, test stand-ins) passes the reasoning filter here: hidden reasoning is
            // never streamed, spoken, checked or stored, whatever produced it (the local engine also switches it off).
            val think = ReasoningFilter()
            try {
                withContext(Dispatchers.IO) { engine.generate(msgs, params, signal) { lastToken.set(System.nanoTime()); think.push(it).takeIf { s -> s.isNotEmpty() }?.let(onText) }
                    .let { r -> think.finish().takeIf { it.isNotEmpty() }?.let(onText); if (think.sawReasoning || r.stats.reasoningTokens > 0) turn.reasoned = true
                        if (think.sawReasoning || '<' in r.text) r.copy(text = Reasoning.strip(r.text)) else r } }.also { r ->
                    val s = r.stats
                    trace.record(turn.trace, TurnEvent.LLM_CALL, "${(System.nanoTime() - started) / 1_000_000}ms prompt=${s.promptTokens} reused=${s.reusedTokens} gen=${s.generatedTokens} " +
                        "queue=${s.queueMs.toLong()}ms prefill=${s.promptMs.toLong()}ms max=${params.maxTokens} stop=${s.stopReason}" + (if (s.reasoningTokens > 0) " reasoning=${s.reasoningTokens}" else ""))
                }
            } finally { done.set(true); watchdog.cancel(); link?.close() }
        }

    /** Instruction memories ("from now on…"), Clu only, newest last, at most 12 (they are part of the instructions). */
    /**
     * How this message relates to the conversation, for the model: a continuation of the previous answer (and where to
     * resume), or a request for a counted list. See [Continuation].
     */
    /** The previous exchange of this conversation (the owner's request and Clu's answer), not counting the message [text] itself. */
    private fun previousExchange(conversationId: String, text: String): Pair<String?, String?> {
        val msgs = conversations.messages(conversationId, limit = 40).filter { it.role == Role.USER || it.role == Role.ASSISTANT }
        // the newest owner message is this one (stored before routing), whatever text routing now uses
        val earlier = if (msgs.lastOrNull()?.role == Role.USER) msgs.dropLast(1) else msgs
        val lastAnswer = earlier.lastOrNull { it.role == Role.ASSISTANT }
        val lastRequest = lastAnswer?.let { a -> earlier.subList(0, earlier.indexOf(a)).lastOrNull { it.role == Role.USER } }
        return lastRequest?.content to lastAnswer?.content
    }

    private fun turnNotes(req: TurnRequest, turn: Turn, emit: (AgentEvent) -> Unit): List<String> {
        val notes = turn.notes.toMutableList()
        recallNote(req)?.let { (note, n) -> notes += note; emit(AgentEvent.Status("Recalled $n earlier message${if (n == 1) "" else "s"}")) }
        val (lastRequest, lastAnswer) = previousExchange(req.conversationId, req.text)
        Continuation.note(req.text, lastRequest, lastAnswer)?.let { notes += it; diag?.i("agent", "continuation of the previous answer") }
        Continuation.referenceNote(req.text, lastAnswer)?.let { notes += it; diag?.i("agent", "reference to the previous answer") }
        Continuation.requestedCount(req.text)?.let { notes += Continuation.listInstruction(it) }
        if (WordMath.isCalculation(req.text)) notes += WordMath.NOTE
        FormatRule.of(req.text)?.let { notes += FormatRule.note(it) }
        return notes
    }

    private val messageRecall = ai.clu.core.conversation.MessageRecall(conversations.db)

    /**
     * Earlier messages the new one depends on, when they are not already in the prompt: the trimmed part of this
     * conversation, or (only when the owner explicitly refers back) other conversations. Shown to the model as a
     * bounded block, labelled with where and when it was said; never presented as something Clu remembers otherwise.
     */
    private fun recallNote(req: TurnRequest): Pair<String, Int>? {
        if (!settings.bool(Settings.MEMORY_ENABLED)) return null
        // The trimmed part is searched only for what the kept history doesn't already contain: words of the new message that
        // appear nowhere in the window (a long conversation about one subject would otherwise pull in old messages every
        // turn, growing the prompt and moving the cached history; measured by VoiceLatencyTest).
        val anchor = historyStart[req.conversationId]?.let { conversations.message(it) }
        val missing = anchor?.let { a ->
            val window = conversations.messages(req.conversationId).dropWhile { it.id != a.id }
                .let { w -> if (w.lastOrNull()?.let { it.role == Role.USER && it.content.trim() == req.text.trim() } == true) w.dropLast(1) else w }.joinToString(" ") { it.content }
            val have = ai.clu.core.memory.TextAnalysis.tokens(window).toSet()
            ai.clu.core.memory.TextAnalysis.tokens(req.text).distinct().filter { it !in have && it.length >= 3 && it.none(Char::isDigit) }
        }.orEmpty()
        val hits = buildList {
            if (anchor != null && missing.isNotEmpty()) addAll(messageRecall.search(missing.joinToString(" "), onlyConversation = req.conversationId, beforeMessage = anchor.id, limit = 3, minScore = 1.0))
            if (ai.clu.core.conversation.MessageRecall.RECALL_CUE.containsMatchIn(req.text)) addAll(messageRecall.search(req.text, excludeConversation = req.conversationId, limit = 3))
        }.distinctBy { it.messageId }.take(4)
        if (hits.isEmpty()) return null
        val fmt = java.text.SimpleDateFormat("d MMM yyyy", java.util.Locale.ENGLISH)
        val text = buildString {
            append("Earlier messages that match this one (stored conversation history, not part of the recent exchange; use only if relevant, and say they are from earlier):")
            hits.sortedBy { it.createdAt }.forEach { h ->
                val where = if (h.conversationId == req.conversationId) "earlier in this conversation" else "conversation \"${h.conversationTitle.take(60)}\""
                append("\n- (").append(where).append(", ").append(fmt.format(java.util.Date(h.createdAt))).append(") ")
                    .append(if (h.role == Role.USER) "owner: " else "you: ").append(h.content.replace('\n', ' ').take(320))
            }
        }
        diag?.i("agent", "recalled ${hits.size} earlier message(s)")
        return text to hits.size
    }

    private fun standingInstructions(persona: ActivePersona): List<String> = if (!persona.isClu || !settings.bool(Settings.MEMORY_ENABLED)) emptyList()
        else memories.list(CLU_SCOPE, MemoryCategory.INSTRUCTION, limit = 12).sortedBy { it.updatedAt }.map { it.bodyForPrompt().take(300) }

    /**
     * The answer to "what can you do / what are your limitations?", generated from what is actually registered on this
     * device and what has actually run here (the tool_runs table), never from the model (measured: the model's
     * self-description invented capabilities and limitations). Every line names the tool it comes from.
     */
    internal fun capabilityReport(persona: ActivePersona): String {
        val runs = runCatching { tools.reliability() }.getOrDefault(emptyList()).associateBy { it.tool }
        fun desc(t: ai.clu.core.tools.Tool) = t.description.trim().substringBefore("\n").let { d -> d.substringBefore(". ").trimEnd('.').let { if (it.length > 90) it.take(87) + "…" else it } }
        val tested = mutableListOf<String>(); val untested = mutableListOf<String>(); val failing = mutableListOf<String>(); val unavailable = mutableListOf<String>()
        for (t in tools.all()) {
            val blocked = when {
                !tools.isEnabled(t.name) -> "turned off in Settings → Tools"
                else -> tools.refusalFor(persona, t) ?: t.network?.let { network.check(it) }
            }
            val r = runs[t.name]
            when {
                blocked != null -> unavailable += "• ${t.name}: ${desc(t)} (unavailable: ${blocked.trimEnd('.')})"
                r != null && r.runs > r.failures -> tested += "• ${t.name}: ${desc(t)} (${r.runs - r.failures} successful run${if (r.runs - r.failures == 1L) "" else "s"} here" +
                    (if (r.failures > 0) ", ${r.failures} failed" else "") + ")"
                r != null -> failing += "• ${t.name}: ${desc(t)} (every run here failed so far, ${r.runs} in all; last error: ${r.lastError?.take(80) ?: "not recorded"})"
                else -> untested += "• ${t.name}: ${desc(t)}"
            }
        }
        val model = inference.unavailableReason()?.let { "My language model is not available right now (${it.lineSequence().first().take(120)}), so conversation, writing, " +
            "code and reasoning are unavailable until it loads." }
            ?: "Conversation, explanations, writing, code, maths and logic are done by my local language model; they are not tools, so they have no run history here."
        return buildString {
            append("This comes from my tool registry on this device (${tools.all().size} tools) and their run history here. Nothing in it is guessed.\n\n")
            append("Available and tested here (at least one successful run):\n").append(tested.ifEmpty { listOf("• none yet") }.joinToString("\n")).append("\n\n")
            append("Available but untested here (never run on this device):\n").append(untested.ifEmpty { listOf("• none") }.joinToString("\n"))
            if (failing.isNotEmpty()) append("\n\nAvailable but not working in its runs so far:\n").append(failing.joinToString("\n"))
            append("\n\nUnavailable right now:\n").append(unavailable.ifEmpty { listOf("• none") }.joinToString("\n")).append("\n\n")
            append("Planned but not implemented: I have no record of planned features, so I won't name any.\n\n")
            append(model)
        }
    }

    /**
     * "What is my favourite editor?" answered from what the owner explicitly asked CLU to remember (source
     * OWNER_INSTRUCTION), quoted as stored, when one memory clearly matches the question's words; null otherwise (the
     * model then answers with the retrieved memories, as before). No model call, so it can't time out.
     */
    internal fun rememberedAnswer(text: String, persona: ActivePersona): Pair<String, String>? {
        if (!settings.bool(Settings.MEMORY_ENABLED) || !settings.bool(Settings.MEMORY_RETRIEVAL)) return null
        val asked = MEMORY_STOP.let { stop -> Regex("[\\p{L}\\p{N}]+").findAll(text.lowercase()).map { it.value }.filter { it.length >= 3 && it !in stop }.distinct().toList() }
        if (asked.isEmpty()) return null
        fun stem(w: String) = w.removeSuffix("s").removeSuffix("e").take(6)
        val scored = runCatching { memories.rank(text, persona.readableScopes, 8) }.getOrDefault(emptyList())
            .map { it.memory }.filter { !it.deleted && it.mergedInto == null && it.source == ai.clu.core.memory.MemorySource.OWNER_INSTRUCTION && it.category != MemoryCategory.INSTRUCTION }
            .map { m -> val have = Regex("[\\p{L}\\p{N}]+").findAll(m.content.lowercase()).map { stem(it.value) }.toSet(); m to asked.count { stem(it) in have } }
            .filter { (_, hits) -> hits == asked.size || (asked.size >= 3 && hits >= asked.size - 1) }
            .sortedByDescending { it.second }
        if (scored.isEmpty() || (scored.size > 1 && scored[0].second == scored[1].second)) return null
        val m = scored[0].first
        return "You asked me to remember: \u201c${m.content.trim().trimEnd('.')}.\u201d" to "memory ${m.id}"
    }

    private fun toolsFor(persona: ActivePersona, text: String) = tools.available(persona).filter { t ->
        t.network == null || network.check(t.network!!) == null
    }.filter { it.name != "external.ai" || settings.string(Settings.EXT_AI_MODE) == "auto" || wantsDeepAnalysis(text) && settings.string(Settings.EXT_AI_MODE) == "on_request" }

    /**
     * Processes the fixed instructions (persona, tools, rules) right after the model loads, so the first message only
     * has to process its own words. Uses the same text the next reply starts with, so llama.cpp reuses it from its
     * cache. Skipped while a request is running and for remote engines. Returns the prompt statistics.
     */
    suspend fun warmUp(): GenStats? {
        if (busy()) return null
        val engine = inference.select()?.takeIf { it.source == "local" } ?: return null
        val persona = personas.active()
        val pctx = PromptContext(persona, emptyList(), toolsFor(persona, ""), now(), network.isOnline(), deviceRole(),
            standingInstructions = standingInstructions(persona))
        val system = ChatMessage("system", prompt.staticSystem(pctx))
        return try {
            withContext(Dispatchers.IO) { engine.generate(listOf(system), GenParams(maxTokens = 0), CancelSignal()) {} }.stats
                .also { diag?.i("llm", "warm-up: ${it.promptTokens} instruction tokens in ${it.promptMs.toLong()}ms"); expectedCache.set(it.promptTokens); afterLoad = true }
        } catch (e: LlmException) { diag?.w("llm", "warm-up failed: ${e.message?.lineSequence()?.firstOrNull()}"); null }
    }

    private fun wantsDeepAnalysis(text: String) = Regex("\\b(deep|deeper|in-depth|thorough|detailed) (analysis|research|look)|analy[sz]e (this )?(deeply|thoroughly)", RegexOption.IGNORE_CASE).containsMatchIn(text)

    /** Per conversation: the first history message kept in the prompt since the window last overflowed. */
    private val historyStart = java.util.concurrent.ConcurrentHashMap<String, String>()

    /**
     * Keeps the newest history that fits the context window together with system prompt and reply budget.
     *
     * When the history no longer fits, the oldest messages are dropped down to [HISTORY_TRIM_TARGET] of its room in one
     * step, and later turns start from the same message (per [conversationId]) until it overflows again. Dropping one
     * message per turn instead moved the start of the history every turn, so llama.cpp could reuse only the system
     * prompt from its cache and re-read the whole history before every reply of a long conversation.
     */
    fun fitToContext(engine: LlmEngine, system: String, history: List<Message>, tail: List<ChatMessage>, maxTokens: Int, conversationId: String? = null,
                     onTrim: () -> Unit = {}): List<ChatMessage> {
        val ctxSize = engine.contextSize().takeIf { it > 0 } ?: 2048
        val budget = ctxSize - maxTokens - 32
        var hist = history
        // Messages far beyond any window (a token is never more than ~8 characters here) are not worth counting exactly.
        var chars = hist.sumOf { it.content.length.toLong() }
        while (hist.size > 1 && chars / 8 > ctxSize) { chars -= hist[0].content.length; hist = hist.drop(1) }
        conversationId?.let { historyStart[it] }?.let { anchor -> hist.indexOfFirst { it.id == anchor }.takeIf { it > 0 }?.let { hist = hist.drop(it) } }
        // Earlier quotes go back to the model as what was said, without Clu's "the top result says" framing: a weak model
        // otherwise imitates it in turns where nothing was searched (a fabricated attribution, measured with SmolLM2-135M).
        fun build(h: List<Message>) = listOf(ChatMessage("system", system)) +
            h.map { ChatMessage(if (it.role == Role.USER) "user" else "assistant", if (it.role == Role.USER) it.content else it.content.removePrefix(EXTRACT_PREFIX)) } + tail
        var msgs = build(hist)
        var exact = engine.countTokens(msgs)
        if (exact > budget && hist.isNotEmpty()) {
            // Keep HISTORY_TRIM_TARGET of the room left for history after the instructions and the new message; the rest is
            // room to grow before the next cut. Exact counts, binary search over where the kept history starts.
            val room = budget - engine.countTokens(build(emptyList()))
            val target = budget - room + (room * HISTORY_TRIM_TARGET).toInt()
            var lo = 0; var hi = hist.size // smallest start whose prompt fits target (hist.size = no history)
            while (lo < hi) { val mid = (lo + hi) / 2; if (engine.countTokens(build(hist.drop(mid))) <= target) hi = mid else lo = mid + 1 }
            val h = hist.drop(lo).dropWhile { it.role == Role.ASSISTANT } // the kept history starts with the owner's message
            msgs = build(h); exact = engine.countTokens(msgs)
            hist = h
            conversationId?.let { id -> h.firstOrNull()?.let { historyStart[id] = it.id } ?: historyStart.remove(id) }
            onTrim()
        }
        if (exact > budget) {
            // Still too large: shrink the per-message context (memories) first, then the instructions, as a last resort.
            val over = (exact - budget) * 4
            val i = tail.indexOfFirst { it.content.startsWith("[Context]") }
            if (i >= 0) {
                val c = tail[i].content
                val end = c.indexOf("[/Context]")
                val ctxText = if (end > 0) c.substring(0, end) else ""
                val keep = ctxText.take(maxOf(80, ctxText.length - over))
                val shrunk = tail.toMutableList().also { it[i] = ChatMessage(it[i].role, keep.trimEnd() + "\n" + c.substring(maxOf(end, 0))) }
                msgs = listOf(ChatMessage("system", system)) + shrunk
                exact = engine.countTokens(msgs)
            }
            if (exact > budget) msgs = listOf(ChatMessage("system", system.take(maxOf(500, system.length - (exact - budget) * 4)))) + msgs.drop(1)
        }
        return msgs
    }

    private fun finish(req: TurnRequest, turn: Turn, text: String, meta: MessageMeta, emit: (AgentEvent) -> Unit, alreadyStreamed: Boolean = false): Message? {
        if (turn.trace.events.none { it.name == TurnEvent.ROUTE }) trace.record(turn.trace, TurnEvent.ROUTE, meta.source.ifBlank { "direct" })
        when {
            turn.signal.reason == CancelSignal.TIMEOUT -> trace.record(turn.trace, TurnEvent.REQUEST_TIMEOUT, "chars=${text.length}")
            turn.signal.isCancelled -> trace.record(turn.trace, TurnEvent.REQUEST_CANCELLED, "${turn.signal.reason} chars=${text.length}")
            meta.error.isNotEmpty() -> trace.record(turn.trace, TurnEvent.INFERENCE_ERROR, meta.error.lineSequence().first().take(120))
            else -> trace.record(turn.trace, TurnEvent.GENERATION_COMPLETED, "source=${meta.source}" + (meta.stats["tokens"]?.let { " tokens=${it.toInt()}" } ?: ""))
        }
        if (!alreadyStreamed && text.isNotEmpty()) emit(AgentEvent.Text(text))
        val m = if (text.isNotEmpty()) conversations.addMessage(req.conversationId, Role.ASSISTANT, text, meta) else null
        updateContext(req, turn, text, meta)
        maybeTitle(req.conversationId, req.text)
        emit(AgentEvent.Done(m, text, meta))
        return m
    }

    private fun maybeTitle(conversationId: String, firstUserText: String) {
        val c = conversations.get(conversationId) ?: return
        if (c.title == "New conversation") conversations.rename(conversationId, firstUserText.lineSequence().first().take(48))
    }

    private fun lastUserText(conversationId: String): String =
        conversations.messages(conversationId).lastOrNull { it.role == Role.USER && !ai.clu.core.learning.FeedbackRouter.isFeedback(it.content) }?.content.orEmpty()

    /** A coarse kind of task, so preferences can hold for "coding questions" without becoming global. */
    internal fun taskTagOf(text: String): String = when {
        Regex("(?i)\\b(?:code|function|bug|compile|script|class|stack ?trace|kotlin|python|java|sql|regex|git)\\b").containsMatchIn(text) -> "coding"
        Regex("(?i)\\b(?:email|draft|write|rewrite|letter|essay|summar(?:y|ise|ize)|translate)\\b").containsMatchIn(text) -> "writing"
        Regex("(?i)\\b(?:plan|schedule|project|milestone|roadmap|decide|decision|should i)\\b").containsMatchIn(text) -> "planning"
        Regex("(?i)\\b(?:search|look up|news|weather|who is|what is|research)\\b").containsMatchIn(text) -> "research"
        else -> ""
    }

    /** Owner picked one of two alternative replies. */
    fun chooseAlternative(messageId: String, offer: AlternativeOffer, chosenA: Boolean, textChosen: String, persist: Boolean) {
        prefs.chooseAlternative(offer, if (chosenA) offer.optionA else offer.optionB, persist)
        learner?.record("pref:${offer.dimension}", if (chosenA) offer.optionA else offer.optionB, explicit = persist, conversationId = conversations.message(messageId)?.conversationId.orEmpty(), note = "chose between two replies")
        conversations.message(messageId)?.let { conversations.updateMessage(messageId, textChosen, it.meta) }
    }

    /** Creates a diary entry/proposal for a finished conversation according to diary.mode. */
    suspend fun writeDiaryIfDue(conversationId: String, signal: CancelSignal = CancelSignal()) {
        val mode = settings.string(Settings.DIARY_MODE)
        if (mode == "off" || !settings.bool(Settings.MEMORY_ENABLED)) return
        val msgs = conversations.messages(conversationId)
        val userMsgs = msgs.filter { it.role == Role.USER }
        if (userMsgs.size < 3) return
        val engine = inference.select()
        val summary = engine?.let { e ->
            runCatching {
                val transcript = msgs.takeLast(30).joinToString("\n") { "${if (it.role == Role.USER) "Owner" else "Clu"}: ${it.content.take(400)}" }
                withContext(Dispatchers.IO) {
                    e.generate(listOf(ChatMessage("system", "Write a 2-3 sentence diary entry, in third person about the owner, summarising what mattered in this conversation. No preamble."),
                        ChatMessage("user", transcript)), GenParams(maxTokens = 160, temperature = 0.3f), signal) {}
                }.takeIf { it.stats.stopReason != "cancelled" }?.text?.trim()
            }.getOrNull()
        } ?: ("Conversation about: " + userMsgs.take(4).joinToString("; ") { it.content.take(80) })
        // Diary entries go to the diary, never straight into memory.
        if (mode == "automatic" && diary != null) diary.add(summary, title = "Conversation " +
            java.text.SimpleDateFormat("d MMM yyyy", java.util.Locale.ENGLISH).format(java.util.Date(now())),
            source = ai.clu.core.diary.DiarySource.CONVERSATION, conversationId = conversationId, date = ai.clu.core.diary.DiaryRepository.dayOf(now()))
        else proposals.propose(ai.clu.core.memory.ProposalKind.DIARY, summary, "Summary of a conversation", conversationId)
    }
}
