package ai.clu.core

import ai.clu.core.llm.GgufInfo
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
}
