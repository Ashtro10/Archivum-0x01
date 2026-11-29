package ai.clu.core

import ai.clu.core.agent.CluAgent
import ai.clu.core.agent.InferenceRouter
import ai.clu.core.commands.CommandRepository
import ai.clu.core.config.Settings
import ai.clu.core.config.SettingsStore
import ai.clu.core.conversation.ConversationRepository
import ai.clu.core.db.CluStore
import ai.clu.core.db.SqlDriver
import ai.clu.core.diag.DiagnosticsLog
import ai.clu.core.learning.PreferenceEngine
import ai.clu.core.llm.LlmEngine
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import ai.clu.core.llm.LlmPlatform
import ai.clu.core.llm.LlmService
import ai.clu.core.llm.ModelRegistry
import ai.clu.core.memory.MemoryRepository
import ai.clu.core.memory.ProposalRepository
import ai.clu.core.persona.*
import ai.clu.core.proactive.ProactivePlanner
import ai.clu.core.security.*
import ai.clu.core.sync.KeyVault
import ai.clu.core.sync.PairingHandler
import ai.clu.core.sync.SyncEngine
import ai.clu.core.sync.SyncNode
import ai.clu.core.tools.*
import ai.clu.core.util.Clock
import ai.clu.core.util.SystemClock

/** Platform services supplied by the host (Android app or tests). */
interface CluPlatform {
    val llm: LlmPlatform
    val http: HttpFetcher
    val keyVault: KeyVault
    fun isOnline(): Boolean
    fun deviceName(): String
    /** Folders that agent tasks may never touch, whatever they are told (the desktop host's own data folder). */
    fun protectedFolders(): List<java.io.File> = emptyList()
    /** Secret storage for API keys (Android: Keystore-encrypted). */
    fun secret(name: String): String?
    /** App-private storage for archive files (managed copies of imported documents and photos); null = no file storage. */
    fun filesDir(): java.io.File? = null
}

/**
 * Composition root: one Clu entity per installation, regardless of which device runs it. All components operate on
 * behalf of this single identity; they are modules, not separate agents.
 */
/**
 * CLU: one entity. [conversationMemory] replaces the memory the conversation engine reads and writes (null = CLU's own
 * memory store); the model backend is chosen per reply by [inference] (local llama.cpp through [inferenceService], or the
 * paired home device).
 */
class CluCore(val db: SqlDriver, val platform: CluPlatform, val clock: Clock = SystemClock,
              private val conversationMemory: ai.clu.core.memory.ConversationMemory? = null) {
    val store = CluStore(db, clock)
    val settings = SettingsStore(store)
    val diag = DiagnosticsLog(store, settings)
    val conversations = ConversationRepository(store)
    val memories = MemoryRepository(store, settings)
    /** Real clock, simulated conversation date and historical perspective (one time service for the whole app). */
    val time = ai.clu.core.history.CluTime(settings, clock) { keys ->
        db.query("SELECT MAX(updated_at) FROM settings WHERE key IN (${keys.joinToString(",") { "?" }})", keys) { it.long(0) }.firstOrNull() }
    /** The personal archive: historical memories, People catalog, projects, documents, links, conflicts, import/backup. */
    val archive = ai.clu.core.history.ArchiveService(store, settings, memories, time, platform::filesDir)
    val proposals = ProposalRepository(store, settings, memories)
    /** The owner's diary: separate from memory; entries reach memory only when promoted. */
    val diary = ai.clu.core.diary.DiaryRepository(store, memories)
    /** Tasks, lists and reminders (local). */
    val butler = ai.clu.core.butler.Butler(store)
    /** Set by the platform that can deliver reminders (Android: AlarmManager); null = reminders are kept but cannot ring. */
    @Volatile var reminderScheduler: ai.clu.core.butler.ReminderScheduler? = null
    /** Web search through documented provider APIs (key/URL configured on the device; none built in). */
    val search = ai.clu.core.search.SearchService(settings, platform.http, { platform.secret(BRAVE_SEARCH_KEY) }, clock::now)
    val prefs = PreferenceEngine(store, settings)
    /** The one memory API: kinds, metadata, working memory, hybrid recall, relationships (over the same stores as everything above). */
    val memory = ai.clu.core.memory.MemoryService(store, settings, memories, archive)
    val formation = ai.clu.core.memory.MemoryFormation(settings, memory, proposals)
    val consolidator = ai.clu.core.memory.Consolidator(store, settings, memory)
    val memoryHealth = ai.clu.core.memory.MemoryHealth(store, memory)
    val learner = ai.clu.core.learning.PreferenceLearner(store, settings, prefs) { text ->
        prefs.set("custom:" + ai.clu.core.memory.TextAnalysis.tokens(text).take(4).joinToString("-").ifEmpty { "note" }, text, ai.clu.core.learning.PreferenceSource.FEEDBACK, "Confirmed after repeated feedback") }
    val maintenance = ai.clu.core.memory.MemoryMaintenance(store, settings, memory, consolidator, memoryHealth, learner)
    val characters = CharacterRepository(store, memories)
    val personas = PersonaManager(settings, characters)
    val people = PeopleRepository(store)
    val credentials = CredentialStore(store)
    val auth = AuthorizationPolicy(settings, people, clock::now)
    val commands = CommandRepository(store)
    val templates = ResponseTemplates(settings)
    val promptBuilder = PromptBuilder(settings, prefs)
    val models = ModelRegistry(store)
    val llm = LlmService(settings, models, platform.llm, diag, clock::now)
    val network = NetworkPolicy(settings, platform::isOnline)
    val toolRegistry = ToolRegistry()
    val tools = ToolExecutor(store, toolRegistry, settings, auth, network, diag)
    /** An optional local vision engine; when set, the vision tool is registered. Null = CLU says it can't see images. */
    var visionEngine: ai.clu.core.vision.VisionEngine? = null
        set(v) { field = v; if (v != null) toolRegistry.register(ai.clu.core.vision.VisionDescribeTool(v)) }
    /** The owner's calendar (Android: the calendar provider); null where none exists. */
    @Volatile var calendarSource: ai.clu.core.calendar.CalendarSource? = null
    /** Apps that notified the owner today (Android, with notification access). */
    @Volatile var notifiedApps: (() -> List<String>?)? = null
    val dayBrief = ai.clu.core.butler.DayBrief(butler, settings, { calendarSource }, diary, { notifiedApps?.invoke() })
    val routines = ai.clu.core.butler.RoutineDetector(store, settings, butler, proposals)
    val proactive = ProactivePlanner(store, settings, memories, templates, diag = diag,
        briefing = { val now = clock.now(); if (dayBrief.morningWorthSaying(now)) dayBrief.morning(now) else null },
        evening = dayBrief, routines = { runCatching { routines.run() } })
    /** Optional LiveKit voice path: room tokens from the owner's token endpoint (no LiveKit secrets in the app). */
    val liveKitTokens = ai.clu.core.livekit.TokenProvisioner(settings, platform.http, { platform.secret(LIVEKIT_DEVICE_KEY) }, clock::now)
    val syncEngine = SyncEngine(store, settings, conversations, memories, characters, people, prefs, commands, diag, diary, butler)
    val syncFiles = ai.clu.core.sync.SyncBundle(store, syncEngine)

    /** Remote engine provider (set by the app when a paired home device is configured). */
    @Volatile var remoteEngineProvider: (suspend () -> LlmEngine?)? = null

    /** The one inference API for every component (see [ai.clu.core.llm.InferenceService]). */
    val inferenceService = ai.clu.core.llm.InferenceService(llm, settings, clock::now)
    private suspend fun localEngine(): LlmEngine? = inferenceService.engine()

    /** Every model call the agent makes, measured (Diagnostics → conversation checks). */
    val generationMeter = ai.clu.core.llm.GenerationMeter()

    val inference = object : InferenceRouter {
        override suspend fun select(): LlmEngine? = route()?.let(generationMeter::wrap)
        private suspend fun route(): LlmEngine? {
            val mode = settings.string(Settings.REMOTE_INFERENCE)
            val iAmHome = settings.string(Settings.DEVICE_ROLE) == "home"
            val remote = if (iAmHome || mode == "local") null else remoteEngineProvider
            return when (mode) {
                "prefer_home" -> remote?.invoke() ?: localEngine()
                "fallback" -> localEngine() ?: remote?.invoke()
                // "local": the same path as the other modes (queue limit, watchdog, output guard), never the raw engine (M1).
                else -> localEngine()
            }
        }
        override fun unavailableReason(): String? = llm.state.value.takeIf { it.status == ai.clu.core.llm.LlmStatus.ERROR }?.message
    }

    /** CLU's knowledge of its own source (set by the desktop host when a repository is connected for self-repair). */
    @Volatile var selfKnowledge: ai.clu.core.evolution.SelfKnowledge? = null

    /** Model-planned goals with durable state (agent/GoalEngine.kt). */
    val goalEngine = ai.clu.core.agent.GoalEngine(ai.clu.core.agent.GoalStore(db, clock::now), tools, clock::now, diag)

    val agent = CluAgent(settings, conversations, memories, proposals, prefs, personas, promptBuilder, templates, tools, commands, auth, network,
        inference, diag, clock::now, deviceRole = { settings.string(Settings.DEVICE_ROLE) }, diary = diary,
        context = ai.clu.core.agent.ConversationStateStore(store), hazards = ai.clu.core.search.Gdacs(platform.http), weather = ai.clu.core.search.OpenMeteo(platform.http),
        archive = archive, memoryService = memory, formation = formation, learner = learner, conversationMemory = conversationMemory,
        selfFacts = { q -> selfKnowledge?.factsFor(q).orEmpty() }, goals = goalEngine).also { it.meter = generationMeter }

    // ---------------------------------------------------------------- supervised agents (M7)
    private val agentScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)
    val agentAudit = ai.clu.core.agents.AuditLog(db, clock)
    val agentTools = ai.clu.core.agents.AgentToolRegistry()
    val agentSwitches = ai.clu.core.agents.ToolSwitches(db, agentTools, agentAudit)
    val agentRoots = ai.clu.core.agents.AgentRoots(db, clock) { platform.protectedFolders() }
    val agentBroker = ai.clu.core.agents.PermissionBroker(db, clock, agentAudit, agentRoots, agentTools) { agentSwitches.disabled() }
    /** Supervised multi-step tasks: planned, approved by the owner, carried out by role agents over the one shared model (see docs/convergence/M7_AGENTS_PERMISSIONS.md). */
    val agents = ai.clu.core.agents.AgentService(db, clock, settings, agentTools, agentAudit, agentBroker, ai.clu.core.agents.InferenceReasoner(inferenceService), agentScope, agentSwitches)

    private var node: SyncNode? = null

    fun syncNode(pairing: PairingHandler): SyncNode = node ?: SyncNode(store, settings, syncEngine, platform.keyVault, platform::deviceName, pairing,
        inferenceProvider = { localEngine() }, diag).also { node = it }

    init {
        registerCoreTools()
        ai.clu.core.agents.BuiltinTools.registerAll(agentTools, ai.clu.core.agents.AgentDeps(memory, proposals, search, agentRoots, clock, status = ::agentStatus, shellAllowlist = { settings.list(Settings.AGENTS_SHELL_ALLOWLIST) }))
        agents.recoverAfterRestart()
        goalEngine.recoverAfterRestart().takeIf { it > 0 }?.let { diag.i("goal", "$it goal(s) interrupted by the restart can be resumed (\"continue the task\")") }
        proposals.diarySink = { text, at, conv ->
            diary.add(text, source = ai.clu.core.diary.DiarySource.CONVERSATION, conversationId = conv, date = ai.clu.core.diary.DiaryRepository.dayOf(at)) }
        proposals.onApproved = { p, m ->
            memory.setMeta(m.id, confidence = p.confidence, sourceRef = p.sourceRef.ifBlank { p.conversationId?.let { c -> "conversation:$c" } ?: "" }, approval = ai.clu.core.memory.Approval.APPROVED)
            p.relatedId?.takeIf { memories.get(it)?.deleted == false }?.let { memory.relate(ai.clu.core.history.Kind.MEMORY, m.id, ai.clu.core.history.Kind.MEMORY, it, ai.clu.core.memory.MemoryService.CONTRADICTS, "stated later; the owner decides which stands") }
        }
        people.ensureOwner(settings.string(Settings.OWNER_NAME))
        commands.seedDefaults()
        memories.purgeExpired()
        tools.purgeHistory()
        ai.clu.core.agent.ConversationStateStore(store).prune(conversations, clock.now())
        diag.i("core", "Clu core started (entity ${store.entityId.take(8)}, device ${store.deviceId.take(8)})")
    }

    private fun registerCoreTools() {
        val zone = { java.time.ZoneId.systemDefault() }
        val web = WebSearchTool(search)
        val geo = Geocoder(platform.http)
        listOf(TimeTool(time::conversationNow), CalcTool(), DocumentWriteTool { archive.documents }, DateCalcTool { java.time.Instant.ofEpochMilli(time.conversationNow()).atZone(java.time.ZoneId.systemDefault()).toLocalDate() }, MemorySearchTool(memories), RememberTool(memories, settings), DiaryRecentTool(diary), DiarySearchTool(diary),
            DiaryAddTool(diary, conversations), PersonaSwitchTool(personas),
            web, GeocodeTool(geo), DistanceTool(platform.http, geo), TrainTool(web), ExternalAiTool(platform.http, settings) { platform.secret("external_ai_key") },
            ai.clu.core.butler.TaskAddTool(butler), ai.clu.core.butler.TaskListTool(butler), ai.clu.core.butler.TaskDoneTool(butler) { reminderScheduler },
            ai.clu.core.butler.ReminderSetTool(butler, { java.time.ZoneId.systemDefault() }) { reminderScheduler }, ai.clu.core.butler.BriefingTool(dayBrief), ai.clu.core.butler.EveningTool(dayBrief),
            ai.clu.core.calendar.CalendarReadTool({ calendarSource }, zone), ai.clu.core.calendar.CalendarFreeTool({ calendarSource }, zone),
            ai.clu.core.calendar.CalendarCreateTool({ calendarSource }, zone), ai.clu.core.calendar.CalendarMoveTool({ calendarSource }, zone),
            ai.clu.core.calendar.CalendarDeleteTool({ calendarSource }, zone), ai.clu.core.vision.VisionUnavailableTool(), PresenceTool { settings.string(Settings.CLU_NAME) })
            .forEach(toolRegistry::register)
    }

    companion object {
        /** SecretStore name of the per-device key that authorises token requests at the owner's token endpoint. */
        const val LIVEKIT_DEVICE_KEY = "livekit_device_key"
        /** SecretStore name of the owner's Brave Search API key (entered on the device; never in the app). */
        const val BRAVE_SEARCH_KEY = "brave_search_key"
    }

    private val warmScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)

    /** Typed chat requests, owned by the app rather than a screen. */
    val chat = ai.clu.core.agent.ChatTurns(agent, warmScope)

    /**
     * Starts the model service and warms the instruction prefix after every model load (see [CluAgent.warmUp]).
     * [preload] = false: the app loads the model through [LlmService.prepare] once the owner is actually there.
     */
    fun startModel(preload: Boolean = true) {
        llm.start(preload)
        warmScope.launch {
            var warmed = 0L
            llm.state.collect { st ->
                if (st.status == ai.clu.core.llm.LlmStatus.READY && st.loadSeq != warmed) { warmed = st.loadSeq; if (!platform.llm.loadOnDemand) agent.warmUp() }
            }
        }
    }

    private fun agentStatus(): kotlinx.serialization.json.JsonObject {
        val st = llm.state.value
        val j = kotlinx.serialization.json.JsonPrimitive(java.time.Instant.ofEpochMilli(clock.now()).toString())
        return kotlinx.serialization.json.JsonObject(mapOf("time" to j, "model" to kotlinx.serialization.json.JsonPrimitive(st.status.name.lowercase()),
            "backend" to kotlinx.serialization.json.JsonPrimitive(st.backend), "agentTasksActive" to kotlinx.serialization.json.JsonPrimitive(agents.activeCount())))
    }

    fun shutdown() {
        agentScope.cancel()
        warmScope.cancel()
        node?.shutdown()
        llm.shutdown()
    }
}
