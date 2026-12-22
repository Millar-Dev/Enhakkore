"""Emulator diagnosis only (android-check.yml, input "clock"): writes to the phone's log
every request for the colour of the clock and signs, and every change Android makes to it.
Usage: clock-log.py <apps/native>"""
import sys
from pathlib import Path

root = Path(sys.argv[1]) / 'node_modules'


def swap(path, old, new):
    text = path.read_text()
    if old not in text:
        raise SystemExit(f'{path}: expected text not found: {old!r}')
    path.write_text(text.replace(old, new, 1))


compat = root / 'react-native-keyboard-controller/android/src/main/java/com/reactnativekeyboardcontroller/modules/statusbar/StatusBarManagerCompatModuleImpl.kt'
swap(compat, '  fun setStyle(style: String) {\n', '''  private var watching = false
  private var seen = -1

  private fun watch() {
    if (watching) return
    watching = true
    val handler = android.os.Handler(android.os.Looper.getMainLooper())
    val look = object : Runnable {
      override fun run() {
        val now = mReactContext.currentActivity?.window?.insetsController?.systemBarsAppearance ?: -2
        if (now != seen) {
          seen = now
          android.util.Log.i("CLOCK", "android appearance=$now")
        }
        handler.postDelayed(this, 16)
      }
    }
    handler.post(look)
  }

  fun setStyle(style: String) {
    watch()
    android.util.Log.i("CLOCK", "app asks style=$style keyboardView=${isEnabled()}")
    val dark = if (style == "dark-content") 8 else 0
    fun now() = mReactContext.currentActivity?.window?.insetsController?.systemBarsAppearance
    fun kind() = mReactContext.currentActivity?.window?.insetsController?.javaClass?.simpleName
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
      android.util.Log.i("CLOCK", "through the helper: after=${now()} on ${kind()}")
      mReactContext.currentActivity?.window?.insetsController?.setSystemBarsAppearance(dark, 8)
      android.util.Log.i("CLOCK", "straight to Android: after=${now()}")
    }, 300)
''')
screens = root / 'react-native-screens/android/src/main/java/com/swmansion/rnscreens/ScreenWindowTraits.kt'
swap(screens, '            controller.isAppearanceLightStatusBars = style == "dark"\n', '''            controller.isAppearanceLightStatusBars = style == "dark"
            android.util.Log.i("CLOCK", "screens ask style=$style after=${window.insetsController?.systemBarsAppearance}")
''')
