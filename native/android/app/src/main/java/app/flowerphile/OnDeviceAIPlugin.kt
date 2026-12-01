package app.flowerphile

// Developer-only on-device AI test (S1). Wraps the ML Kit GenAI Prompt API (Gemini Nano via AICore).
// Nothing here is called by the normal app; only native/dev/aitest.js uses it.
import android.graphics.BitmapFactory
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@CapacitorPlugin(name = "OnDeviceAI")
class OnDeviceAIPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val model by lazy { Generation.getClient() }

    private fun base(): JSObject = JSObject()
        .put("platform", "android")
        .put("engine", "ML Kit GenAI Prompt API (Gemini Nano, AICore)")
        .put("device", Build.MANUFACTURER + " " + Build.MODEL)
        .put("os", "Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")")

    private fun statusName(s: Int): String = when (s) {
        FeatureStatus.AVAILABLE -> "available"
        FeatureStatus.DOWNLOADABLE -> "downloadable"
        FeatureStatus.DOWNLOADING -> "downloading"
        FeatureStatus.UNAVAILABLE -> "unavailable"
        else -> "unknown($s)"
    }

    @PluginMethod
    fun status(call: PluginCall) {
        scope.launch {
            val r = base()
            try {
                r.put("status", statusName(model.checkStatus()))
            } catch (e: Exception) {
                r.put("status", "error").put("reason", e.toString())
            }
            call.resolve(r)
        }
    }

    @PluginMethod
    fun download(call: PluginCall) {
        scope.launch {
            var last = "nothing reported"
            try {
                model.download().collect { s ->
                    last = when (s) {
                        is DownloadStatus.DownloadStarted -> "started"
                        is DownloadStatus.DownloadProgress -> "progress " + s.totalBytesDownloaded + " bytes"
                        is DownloadStatus.DownloadFailed -> "failed: " + s.e.message
                        else -> "completed"
                    }
                }
                call.resolve(JSObject().put("result", last))
            } catch (e: Exception) {
                call.resolve(JSObject().put("result", "error: " + e + " (last: " + last + ")"))
            }
        }
    }

    @PluginMethod
    fun generate(call: PluginCall) {
        val prompt = call.getString("prompt") ?: ""
        val image = call.getString("image")
        scope.launch {
            val t0 = SystemClock.elapsedRealtime()
            val r = JSObject()
            try {
                val resp = withContext(Dispatchers.Default) {
                    if (image.isNullOrEmpty()) {
                        model.generateContent(prompt)
                    } else {
                        val bytes = Base64.decode(image, Base64.DEFAULT)
                        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                        model.generateContent(generateContentRequest(ImagePart(bmp), TextPart(prompt)) { })
                    }
                }
                r.put("outcome", "ok").put("text", resp.candidates.firstOrNull()?.text ?: "")
            } catch (e: Exception) {
                val msg = e.toString()
                val kind = if (Regex("(?i)safety|block|policy|harm").containsMatchIn(msg)) "blocked" else "error"
                r.put("outcome", kind).put("error", msg)
            }
            r.put("ms", SystemClock.elapsedRealtime() - t0)
            call.resolve(r)
        }
    }
}
