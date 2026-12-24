package space.kasvault.wallet

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings

/** Read the real system setting; only Android and the user can change it. */
internal object ZkasBatterySettings {
    fun isOptimized(context: Context): Boolean? = try {
        context.getSystemService(PowerManager::class.java)
            ?.let { !it.isIgnoringBatteryOptimizations(context.packageName) }
    } catch (_: RuntimeException) {
        null
    }

    fun open(activity: Activity): Boolean {
        if (activity.isFinishing || activity.isDestroyed) return false
        val options = listOf(
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.fromParts("package", activity.packageName, null)),
        )
        for (intent in options) {
            try {
                activity.startActivity(intent)
                return true
            } catch (_: ActivityNotFoundException) {
                // Some Android variants only expose the per-app info screen.
            } catch (_: SecurityException) {
                // A managed device may deny either screen.
            }
        }
        return false
    }
}
