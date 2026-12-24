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
import java.util.Locale
import kotlin.concurrent.thread

// the fingerprint prompt needs a FragmentActivity
class MainActivity : FlutterFragmentActivity() {
    private var waiting: MethodChannel.Result? = null
    private var tts: TextToSpeech? = null
    private var voice: MethodChannel? = null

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
                    "speak" -> speak(call.arguments as String, result)
                    "stop" -> { tts?.stop(); result.success(null) }
                    else -> result.notImplemented()
                }
            }
        }
    }

    // Android's own text-to-speech, started the first time something is read; the text never leaves the phone
    private fun speak(text: String, result: MethodChannel.Result) {
        val say = { t: TextToSpeech ->
            t.speak(text.take(3900), TextToSpeech.QUEUE_FLUSH, null, "answer")   // the engine's limit is 4000 characters
            result.success(true)
        }
        tts?.let { say(it); return }
        var made: TextToSpeech? = null
        made = TextToSpeech(applicationContext) { status ->
            val t = made
            if (status != TextToSpeech.SUCCESS || t == null) {
                result.success(false)
                return@TextToSpeech
            }
            val indian = Locale("en", "IN")
            if (t.isLanguageAvailable(indian) >= TextToSpeech.LANG_AVAILABLE) t.language = indian
            t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {}
                override fun onDone(id: String?) = ended()
                @Deprecated("Deprecated in Java")
                override fun onError(id: String?) = ended()
                override fun onStop(id: String?, interrupted: Boolean) = ended()
            })
            tts = t
            say(t)
        }
    }

    private fun ended() = runOnUiThread { voice?.invokeMethod("done", null) }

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
