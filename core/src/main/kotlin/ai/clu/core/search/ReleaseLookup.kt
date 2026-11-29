package ai.clu.core.search

import ai.clu.core.tools.HttpFetcher
import ai.clu.core.tools.USER_AGENT
import ai.clu.core.util.CluJson
import kotlinx.serialization.json.*
import java.net.URLEncoder

/**
 * "What is the latest stable release of Ollama for Windows?": the version comes from the project's own release page,
 * not from an encyclopedia or a search snippet. Measured failure: the keyless search (Wikipedia + DuckDuckGo instant
 * answers) has no release data, and the reply was "I couldn't find latest Ollama stable release for Windows".
 *
 * Source: GitHub's REST API (documented, keyless, rate-limited): the product's repository is the best-starred repository
 * whose name is the product's name (`/search/repositories`), and its latest release is `/repos/{repo}/releases/latest`,
 * which by GitHub's definition is the newest non-draft, non-prerelease release. Nothing about any one product is
 * built in. Every value shown (version, date, file names) is quoted from that response; when the platform asked for
 * has no file in the release, the hit says so rather than implying one.
 */
object ReleaseLookup {
    private fun r(p: String) = Regex(p, RegexOption.IGNORE_CASE)
    private val ASK = r("\\b(?:latest|newest|current|most recent|last)\\b.{0,40}\\b(?:release|version|build|update)\\b|\\b(?:release|version)\\b.{0,30}\\b(?:latest|newest|current)\\b|" +
        "\\bwhat version (?:of|is)\\b|\\bversion number of\\b")
    private val PLATFORM = mapOf("windows" to r("\\bwin(?:dows|32|64)?\\b|\\.exe\\b|\\.msi\\b"), "macos" to r("\\bmac(?:os)?\\b|darwin|\\.dmg\\b|osx"),
        "linux" to r("\\blinux\\b|\\.deb\\b|\\.rpm\\b|\\.appimage\\b|\\.tar\\.gz\\b"), "android" to r("\\bandroid\\b|\\.apk\\b"))
    private val NOISE = setOf("latest", "newest", "current", "most", "recent", "last", "stable", "release", "releases", "version", "versions", "build", "update",
        "for", "of", "the", "a", "an", "what", "which", "is", "are", "was", "find", "tell", "me", "check", "search", "look", "up", "please", "on", "download",
        "official", "number", "windows", "macos", "mac", "linux", "android", "ios", "pc", "app", "and", "its", "it", "date", "when", "released", "out", "now", "new")

    /** The product a release question is about ("Ollama"), or null when [query] doesn't ask for a release or version. */
    fun product(query: String): String? {
        if (!ASK.containsMatchIn(query)) return null
        val words = Regex("[\\p{L}\\p{N}][\\p{L}\\p{N}._+-]*").findAll(query).map { it.value.trimEnd('.') }.filter { it.lowercase() !in NOISE }.toList()
        // a name: capitalised or with a digit/dot ("Ollama", "llama.cpp", "Node.js"), else the one remaining word
        val named = words.filter { it.first().isUpperCase() || it.any { c -> c.isDigit() || c == '.' } }
        return (named.ifEmpty { words.takeIf { it.size == 1 }.orEmpty() }).take(2).joinToString(" ").ifBlank { null }
    }

    /** The platform asked about ("windows"), if any. */
    fun platform(query: String): String? = PLATFORM.entries.firstOrNull { (k, re) -> k != "linux" && re.containsMatchIn(query) || k == "linux" && r("\\blinux\\b").containsMatchIn(query) }?.key

    /** The release as a search hit, or null when it can't be found (no repository by that name, no release, network error). */
    suspend fun lookup(http: HttpFetcher, query: String): SearchHit? {
        val name = product(query) ?: return null
        val headers = mapOf("User-Agent" to USER_AGENT, "Accept" to "application/vnd.github+json", "X-GitHub-Api-Version" to "2022-11-28")
        val slug = name.replace(' ', '-')
        val s = runCatching { http.get("https://api.github.com/search/repositories?q=${enc("$slug in:name")}&sort=stars&order=desc&per_page=10", headers) }.getOrNull() ?: return null
        if (s.code != 200) return null
        val repo = pickRepo(s.body, slug) ?: return null
        val rel = runCatching { http.get("https://api.github.com/repos/${repo.fullName}/releases/latest", headers) }.getOrNull() ?: return null
        if (rel.code != 200) return null
        return parseRelease(rel.body, repo, platform(query))
    }

    data class Repo(val fullName: String, val stars: Int, val homepage: String?, val ownerIsName: Boolean)

    /** The repository named exactly [name] (ignoring case, "-", "_", "."), with the most stars; forks and archived ones excluded. */
    fun pickRepo(body: String, name: String): Repo? {
        val items = runCatching { CluJson.parseToJsonElement(body).jsonObject["items"]?.jsonArray }.getOrNull() ?: return null
        fun norm(s: String) = s.lowercase().replace(Regex("[-_. ]"), "")
        return items.mapNotNull { it as? JsonObject }.filter { o ->
            norm(o.s("name").orEmpty()) == norm(name) && o["fork"]?.jsonPrimitive?.booleanOrNull != true && o["archived"]?.jsonPrimitive?.booleanOrNull != true
        }.maxByOrNull { it["stargazers_count"]?.jsonPrimitive?.intOrNull ?: 0 }?.let { o ->
            val full = o.s("full_name") ?: return null
            Repo(full, o["stargazers_count"]?.jsonPrimitive?.intOrNull ?: 0, o.s("homepage"), norm(full.substringBefore('/')) == norm(name))
        }
    }

    fun parseRelease(body: String, repo: Repo, platform: String?): SearchHit? {
        val o = runCatching { CluJson.parseToJsonElement(body).jsonObject }.getOrNull() ?: return null
        if (o["draft"]?.jsonPrimitive?.booleanOrNull == true || o["prerelease"]?.jsonPrimitive?.booleanOrNull == true) return null
        val tag = o.s("tag_name") ?: return null
        val url = o.s("html_url") ?: "https://github.com/${repo.fullName}/releases/tag/$tag"
        val published = o.s("published_at")?.take(10)
        val assets = o["assets"]?.jsonArray.orEmpty().mapNotNull { (it as? JsonObject)?.s("name") }
        val forPlatform = platform?.let { p -> assets.filter { PLATFORM.getValue(p).containsMatchIn(it) } }
        val project = repo.fullName.substringAfter('/')
        val text = buildString {
            append("The latest stable release of $project on its GitHub repository ${repo.fullName} is ${o.s("name")?.takeIf { it != tag }?.let { "$it ($tag)" } ?: tag}")
            if (published != null) append(", published on $published")
            append(". GitHub marks it as the latest release (not a draft or pre-release).")
            when {
                platform == null -> if (assets.isNotEmpty()) append(" Files: ${assets.take(6).joinToString(", ")}.")
                forPlatform!!.isNotEmpty() -> append(" ${label(platform)} files in this release: ${forPlatform.take(4).joinToString(", ")}.")
                else -> append(" This release lists no file named for ${label(platform)}" + (if (assets.isNotEmpty()) " (files: ${assets.take(5).joinToString(", ")})" else "") +
                    "; ${label(platform)} builds may be published separately.")
            }
            if (!repo.ownerIsName) append(" (The repository is the most-starred one named $project; check that it is the official project.)")
            repo.homepage?.takeIf { it.startsWith("http") }?.let { append(" Project website: $it.") }
        }
        return SearchHit("$project $tag — GitHub release", url, text, "GitHub releases (${repo.fullName})", published = published?.let { "published $it" })
    }

    private fun label(p: String) = when (p) { "windows" -> "Windows"; "macos" -> "macOS"; "linux" -> "Linux"; else -> "Android" }
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
    private fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
}
