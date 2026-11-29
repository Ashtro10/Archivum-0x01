package ai.clu.core

import ai.clu.core.config.Settings
import ai.clu.core.llm.GgufInfo
import ai.clu.core.llm.ModelEntry
import ai.clu.core.llm.ModelRegistry
import kotlin.test.*
import org.junit.jupiter.api.Test

/** What a context costs in memory: the KV-cache estimate must use the model's real head sizes (it decides whether a context fits). */
class ContextMemoryEstimateTest {
    @Test fun qwen3HeadSizesAreUsedNotEmbeddingDividedByHeads() {
        // Qwen3-0.6B: 28 layers, 1024-wide embeddings, 16 query heads, 8 key/value heads of 128.
        val qwen3 = GgufInfo(blockCount = 28, embeddingLength = 1024, headCount = 16, headCountKv = 8, keyLength = 128, valueLength = 128)
        assertEquals(28L * 40000 * 8 * 256 * 2, ModelRegistry.kvCacheBytes(qwen3, 40000)) // ≈ 4.6 GB of f16 cache
        // Without head sizes in the file, the older estimate is unchanged.
        val llama = GgufInfo(blockCount = 16, embeddingLength = 2048, headCount = 32, headCountKv = 8)
        assertEquals(2L * 16 * 4096 * 512 * 2, ModelRegistry.kvCacheBytes(llama, 4096))
    }

    @Test fun fortyThousandIsRequestedAndMemoryDecidesWhatIsLoaded() {
        assertEquals(40000, newCore().settings.int(Settings.CONTEXT_LENGTH))
        val qwen3 = GgufInfo(blockCount = 28, embeddingLength = 1024, headCount = 16, headCountKv = 8, keyLength = 128, valueLength = 128, contextLength = 40960)
        val e = ModelEntry("q", "Qwen3-0.6B", "/x", "gguf", 400L shl 20, 0, ai.clu.core.llm.ModelStatus.values().first(), null, qwen3)
        val gb = 1L shl 30
        // A PC with plenty of free memory: the full 40 000.
        assertEquals(40000, ModelRegistry.fitContext(e, 40000, 20 * gb, (16 * gb * ModelRegistry.KV_SHARE).toLong()))
        // A tablet with 3 GB free: the cache may take 60 % (1.8 GB), so the context comes down, and its cache really fits.
        val avail = 3 * gb; val fit = ModelRegistry.fitContext(e, 40000, (avail * 1.35).toLong(), (avail * ModelRegistry.KV_SHARE).toLong())!!
        assertTrue(fit in 8192 until 40000, "fitted $fit")
        assertTrue(ModelRegistry.kvCacheBytes(qwen3, fit) <= avail * ModelRegistry.KV_SHARE)
    }

    @Test fun theOwnersLaptopFitsFortyThousandForFourAndEightBModels() {
        // 32 GB laptop with Windows (7 GB) and Chrome (9 GB) running: ~16 GB free, 2 GB kept back for the system, CLU's
        // budget 16 GB (GovernorConfig): the governor offers ~14 GB, DesktopPlatform passes 14 / 1.35 to the sizing.
        val gb = 1L shl 30; val avail = (14 * gb / 1.35).toLong()
        val qwen3_4b = GgufInfo(blockCount = 36, embeddingLength = 2560, headCount = 32, headCountKv = 8, keyLength = 128, valueLength = 128, contextLength = 40960)
        val llama8b = GgufInfo(blockCount = 32, embeddingLength = 4096, headCount = 32, headCountKv = 8, keyLength = 128, valueLength = 128, contextLength = 131072)
        for ((name, info, size) in listOf(Triple("Qwen3-4B Q4_K_M", qwen3_4b, 2_500L shl 20), Triple("Llama-3.1-8B Q4_K_M", llama8b, 4_900L shl 20))) {
            val e = ModelEntry(name, name, "/x", "gguf", size, 0, ai.clu.core.llm.ModelStatus.values().first(), null, info)
            val fit = ModelRegistry.fitContext(e, 40000, avail, (avail * ModelRegistry.KV_SHARE).toLong())
            assertEquals(40000, fit, "$name: KV ${ModelRegistry.kvCacheBytes(info, 40000) / (1 shl 20)} MB of ${(avail * ModelRegistry.KV_SHARE).toLong() / (1 shl 20)} MB")
        }
        // With only 6 GB free the same 4B model gets a smaller context, never one whose cache doesn't fit.
        val tight = (4 * gb / 1.35).toLong()
        val e = ModelEntry("q", "Qwen3-4B", "/x", "gguf", 2_500L shl 20, 0, ai.clu.core.llm.ModelStatus.values().first(), null, qwen3_4b)
        val fit = ModelRegistry.fitContext(e, 40000, tight, (tight * ModelRegistry.KV_SHARE).toLong())!!
        assertTrue(fit < 40000 && ModelRegistry.kvCacheBytes(qwen3_4b, fit) <= tight * ModelRegistry.KV_SHARE, "fitted $fit")
    }
}
