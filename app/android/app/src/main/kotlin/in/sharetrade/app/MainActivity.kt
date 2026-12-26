package `in`.sharetrade.app

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.WindowManager
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import kotlin.concurrent.thread

// the fingerprint prompt needs a FragmentActivity
class MainActivity : FlutterFragmentActivity() {
    private var waiting: MethodChannel.Result? = null
    private var tts: TextToSpeech? = null
    private var voice: MethodChannel? = null
    private var shown = false      // the app is on the screen
    private var stops = 0          // counts every stop, so a reading asked for before one never starts after it

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // the recent apps list must not show what you hold. Android 13 can hide just that picture; before it, the only way
        // also blocks screenshots
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false)
        } else {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "nafaniti/update").setMethodCallHandler { call, result ->
            when (call.method) {
                "version" -> result.success(packageManager.getPackageInfo(packageName, 0).versionName)
                "install" -> install(File(call.arguments as String), result)
                else -> result.notImplemented()
            }
        }
        voice = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "nafaniti/voice").also { ch ->
            ch.setMethodCallHandler { call, result ->
                when (call.method) {
                    "speak" -> { val asked = stops; withTts(result) { t ->
                        // The engine can take a moment to start: by then the app may be off the screen or the reading
                        // stopped. And only a voice that works on the phone itself: a network voice would send your
                        // figures away.
                        if (asked != stops || !shown || !useVoice(t)) {
                            result.success(false)
                        } else {
                            // the engine's limit is 4000 characters
                            t.speak((call.arguments as String).take(3900), TextToSpeech.QUEUE_FLUSH, null, "answer")
                            result.success(true)
                        }
                    } }
                    "stop" -> { stops++; tts?.stop(); result.success(null) }
                    "voices" -> withTts(result) { t ->
                        result.success(mapOf(
                            "chosen" to voicePrefs().getString("id", null),
                            "voices" to englishVoices(t).map { v ->
                                val kind = v.name.substringAfter("-x-", "").removeSuffix("-local")
                                mapOf("id" to v.name, "label" to v.locale.displayName + if (kind.isEmpty()) "" else " ($kind)")
                            },
                        ))
                    }
                    "rate" -> result.success(speechRate().toDouble())
                    "setRate" -> {
                        val rate = ((call.arguments as Number).toFloat()).coerceIn(0.5f, 1.5f)
                        voicePrefs().edit().putFloat("rate", rate).apply()
                        result.success(null)
                    }
                    "setVoice" -> {
                        val id = call.arguments as String?
                        voicePrefs().edit().apply { if (id == null) remove("id") else putString("id", id) }.apply()
                        tts?.let { useVoice(it) }
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    // Android's own text-to-speech, started the first time it is needed; the text never leaves the phone.
    // Answers null when the phone has no voice.
    private fun withTts(result: MethodChannel.Result, then: (TextToSpeech) -> Unit) {
        tts?.let { then(it); return }
        var made: TextToSpeech? = null
        made = TextToSpeech(applicationContext) { status ->
            val t = made
            if (status != TextToSpeech.SUCCESS || t == null) {
                result.success(null)
                return@TextToSpeech
            }
            t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) = ended()
                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) = ended()
                override fun onStop(id: String?, interrupted: Boolean) = ended()
            })
            tts = t
            then(t)
        }
    }

    private fun voicePrefs() = getSharedPreferences("voice", Context.MODE_PRIVATE)

    // how fast answers are read: 1.0 is the engine's own speed, which is quick for figures; a little slower by default
    private fun speechRate() = voicePrefs().getFloat("rate", 0.85f)

    // the English voices already on the phone (none that needs the network or a download)
    private fun englishVoices(t: TextToSpeech) = try {
        (t.voices ?: emptySet()).filter {
            it.locale.language == "en" && !it.isNetworkConnectionRequired &&
                it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true
        }.sortedBy { it.locale.displayName + it.name }
    } catch (e: Exception) {
        emptyList()
    }

    // The voice you chose while the phone still has it; else Indian English; else any English. Always one of the
    // voices that work on the phone itself. False when there is none: then nothing is read.
    private fun useVoice(t: TextToSpeech): Boolean {
        val voices = englishVoices(t)
        val saved = voicePrefs().getString("id", null)
        val pick = voices.firstOrNull { it.name == saved }
            ?: voices.firstOrNull { it.locale.country == "IN" }
            ?: voices.firstOrNull()
            ?: return false
        t.voice = pick
        t.setSpeechRate(speechRate())
        return t.voice?.isNetworkConnectionRequired == false
    }

    private fun ended() = runOnUiThread { voice?.invokeMethod("done", null) }

    // nothing is read aloud once the app is not on the screen
    override fun onStop() {
        shown = false
        stops++
        tts?.stop()
        super.onStop()
    }

    override fun onStart() {
        super.onStart()
        shown = true
    }

    override fun onDestroy() {
        if (InstallReceiver.heard === heard) InstallReceiver.heard = null
        tts?.shutdown()
        super.onDestroy()
    }

    private fun answer(text: String) {
        waiting?.success(text)
        waiting = null
    }

    // Android's own installer: it shows its question, and refuses a file that is not this app signed with the same key
    private fun install(apk: File, result: MethodChannel.Result) {
        answer("cancelled")   // an earlier question that was left open
        waiting = result
        InstallReceiver.heard = heard
        thread {
            try {
                val installer = packageManager.packageInstaller
                installer.mySessions.forEach { installer.abandonSession(it.sessionId) }
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                params.setAppPackageName(packageName)
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    session.openWrite("app", 0, apk.length()).use { out ->
                        apk.inputStream().use { it.copyTo(out) }
                        session.fsync(out)
                    }
                    apk.delete()
                    val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
                    val back = PendingIntent.getBroadcast(
                        this, id, Intent(this, InstallReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or mutable,
                    )
                    session.commit(back.intentSender)
                }
            } catch (e: Exception) {
                runOnUiThread { answer("Android could not read the file") }
            }
        }
    }

    private val heard: (Intent) -> Unit = { i ->
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (ask == null) answer("Android did not ask") else startActivity(ask)
            }
            PackageInstaller.STATUS_SUCCESS -> answer("ok")
            PackageInstaller.STATUS_FAILURE_ABORTED -> answer("cancelled")
            PackageInstaller.STATUS_FAILURE_CONFLICT -> answer("it is signed with a different key from the app you have")
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> answer("it is not made for this phone")
            PackageInstaller.STATUS_FAILURE_STORAGE -> answer("there is not enough free space")
            PackageInstaller.STATUS_FAILURE_BLOCKED -> answer("the phone blocked it")
            else -> answer("Android refused the file")
        }
    }
}

// Not exported (see the manifest), so only Android's answer to our own install reaches it
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        heard?.invoke(intent)
    }

    companion object {
        var heard: ((Intent) -> Unit)? = null
    }
}
