package com.enhakkore.systembars

import android.os.Build
import android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
import android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The colour of the phone's own clock, signs and navigation buttons over the app.
 *
 * The libraries the app uses for this go through an AndroidX helper that, on the Android
 * versions this was seen on, sets only the old flag; Android then ignores it and the clock
 * stays white on a white page. This asks Android itself. Before Android 11 the old flag is
 * the one that counts, so there is nothing to do here.
 */
class SystemBarsModule : Module() {
  private var darkSigns: Boolean? = null

  override fun definition() = ModuleDefinition {
    Name("EnhakkoreSystemBars")

    AsyncFunction("setDarkSigns") { dark: Boolean ->
      darkSigns = dark
      apply()
    }.runOnQueue(Queues.MAIN)

    // A new window (the app closed with Back and opened again) starts with Android's own choice.
    OnActivityEntersForeground {
      apply()
    }
  }

  private fun apply() {
    val dark = darkSigns ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val both = APPEARANCE_LIGHT_STATUS_BARS or APPEARANCE_LIGHT_NAVIGATION_BARS
    appContext.currentActivity?.window?.insetsController?.setSystemBarsAppearance(if (dark) both else 0, both)
  }
}
