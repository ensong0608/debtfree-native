const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('@expo/config-plugins');

function ensureWidgetManifest(manifest) {
  const application = manifest.manifest.application?.[0];
  if (!application) throw new Error('Android manifest has no application element.');
  const receivers = application.receiver || (application.receiver = []);
  const receiver = {
    $: { 'android:name': '.DFNBitLessWidgetProvider', 'android:exported': 'true', 'android:label': 'BitLess Safe to Spend' },
    'intent-filter': [{ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }] }],
    'meta-data': [{ $: { 'android:name': 'android.appwidget.provider', 'android:resource': '@xml/dfn_bitless_widget_info' } }],
  };
  const index = receivers.findIndex((item) => item.$?.['android:name'] === receiver.$['android:name']);
  if (index < 0) receivers.push(receiver); else receivers[index] = receiver;
  return manifest;
}

function ensureWidgetMainApplicationRegistration(contents) {
  if (contents.includes('DFNWidgetStoragePackage()')) return contents;
  const marker = 'PackageList(this).packages.apply {';
  const index = contents.indexOf(marker);
  if (index < 0) throw new Error('Unable to locate PackageList(this).packages.apply block in MainApplication.kt.');
  const pos = index + marker.length;
  return `${contents.slice(0, pos)}\n          add(DFNWidgetStoragePackage())${contents.slice(pos)}`;
}

function buildWidgetProviderKotlin(packageName, scheme) {
  return `package ${packageName}

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

class DFNBitLessWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { updateWidget(context, manager, it) }
  }

  companion object {
    fun updateAllWidgets(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, DFNBitLessWidgetProvider::class.java))
      ids.forEach { updateWidget(context, manager, it) }
    }

    private fun updateWidget(context: Context, manager: AppWidgetManager, id: Int) {
      val prefs = context.getSharedPreferences("dfn_home_widget", Context.MODE_PRIVATE)
      val views = RemoteViews(context.packageName, R.layout.dfn_bitless_widget)
      views.setTextViewText(R.id.dfn_widget_value, prefs.getString("safeToSpend", "--"))
      views.setTextViewText(R.id.dfn_widget_subtitle, prefs.getString("subtitle", "Open BitLess to sync"))
      views.setTextViewText(R.id.dfn_widget_status, prefs.getString("statusLabel", "Safe to Spend"))
      views.setTextViewText(R.id.dfn_widget_updated, prefs.getString("updatedAt", ""))
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: Intent(context, MainActivity::class.java)
      views.setOnClickPendingIntent(R.id.dfn_widget_card, PendingIntent.getActivity(context, 0, launch,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      val add = Intent(Intent.ACTION_VIEW, Uri.parse(${JSON.stringify(`${scheme}://add-expense`)}))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      views.setOnClickPendingIntent(R.id.dfn_widget_add, PendingIntent.getActivity(context, 1, add,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      manager.updateAppWidget(id, views)
    }
  }
}
`;
}

function buildWidgetModuleKotlin(packageName) {
  return `package ${packageName}

import android.content.Context
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class DFNWidgetStorageModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "DFNWidgetBridge"

  @ReactMethod
  fun updateWidgetSnapshot(safeToSpendText: String, subtitleText: String, statusLabel: String, updatedAtText: String) {
    context.getSharedPreferences("dfn_home_widget", Context.MODE_PRIVATE).edit()
      .putString("safeToSpend", safeToSpendText).putString("subtitle", subtitleText)
      .putString("statusLabel", statusLabel).putString("updatedAt", updatedAtText).apply()
    DFNBitLessWidgetProvider.updateAllWidgets(context)
  }

  @ReactMethod
  fun clearWidgetSnapshot() {
    context.getSharedPreferences("dfn_home_widget", Context.MODE_PRIVATE).edit().clear().apply()
    DFNBitLessWidgetProvider.updateAllWidgets(context)
  }
}
`;
}

function buildWidgetPackageKotlin(packageName) {
  return `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class DFNWidgetStoragePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(DFNWidgetStorageModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
`;
}

function buildWidgetInfoXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp" android:minHeight="110dp" android:targetCellWidth="4" android:targetCellHeight="2"
    android:updatePeriodMillis="1800000" android:initialLayout="@layout/dfn_bitless_widget"
    android:resizeMode="horizontal|vertical" android:widgetCategory="home_screen" />
`;
}

function buildWidgetLayoutXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/dfn_widget_card" android:layout_width="match_parent" android:layout_height="match_parent"
    android:orientation="vertical" android:padding="16dp" android:background="@drawable/dfn_widget_bg">
    <TextView android:layout_width="match_parent" android:layout_height="wrap_content"
        android:text="BitLess" android:textColor="#A7F3D0" android:textStyle="bold" android:textSize="12sp" />
    <TextView android:id="@+id/dfn_widget_status" android:layout_width="match_parent" android:layout_height="wrap_content"
        android:text="Safe to Spend" android:textColor="#A7F3D0" android:textSize="12sp" />
    <TextView android:id="@+id/dfn_widget_value" android:layout_width="match_parent" android:layout_height="wrap_content"
        android:text="--" android:textColor="#FFFFFF" android:textStyle="bold" android:textSize="26sp" />
    <TextView android:id="@+id/dfn_widget_subtitle" android:layout_width="match_parent" android:layout_height="wrap_content"
        android:text="Open BitLess to sync" android:textColor="#D1D5DB" android:textSize="12sp" />
    <TextView android:id="@+id/dfn_widget_updated" android:layout_width="match_parent" android:layout_height="wrap_content"
        android:text="" android:textColor="#9CA3AF" android:textSize="10sp" />
    <TextView android:id="@+id/dfn_widget_add" android:layout_width="wrap_content" android:layout_height="wrap_content"
        android:layout_marginTop="6dp" android:background="@drawable/dfn_widget_button_bg" android:paddingLeft="14dp"
        android:paddingRight="14dp" android:paddingTop="6dp" android:paddingBottom="6dp"
        android:text="+ Add Expense" android:textColor="#111827" android:textStyle="bold" android:textSize="12sp" />
</LinearLayout>
`;
}

function withAndroidHomeWidget(config) {
  const packageName = config.android?.package || 'com.debtfree.nativetest';
  const scheme = config.scheme || 'com.debtfree.native.test';
  if (typeof scheme !== 'string' || !/^[A-Za-z][A-Za-z0-9+.-]*$/.test(scheme)) throw new Error('Widget requires a valid single URL scheme.');
  config = withDangerousMod(config, ['android', async (modConfig) => {
    const root = path.join(modConfig.modRequest.platformProjectRoot, 'app', 'src', 'main');
    const java = path.join(root, 'java', ...packageName.split('.'));
    const resources = path.join(root, 'res');
    const files = [
      [java, 'DFNBitLessWidgetProvider.kt', buildWidgetProviderKotlin(packageName, scheme)],
      [java, 'DFNWidgetStorageModule.kt', buildWidgetModuleKotlin(packageName)],
      [java, 'DFNWidgetStoragePackage.kt', buildWidgetPackageKotlin(packageName)],
      [path.join(resources, 'xml'), 'dfn_bitless_widget_info.xml', buildWidgetInfoXml()],
      [path.join(resources, 'layout'), 'dfn_bitless_widget.xml', buildWidgetLayoutXml()],
      [path.join(resources, 'drawable'), 'dfn_widget_bg.xml', '<?xml version="1.0" encoding="utf-8"?><shape xmlns:android="http://schemas.android.com/apk/res/android"><solid android:color="#111827"/><corners android:radius="18dp"/><stroke android:width="1dp" android:color="#1F2937"/></shape>'],
      [path.join(resources, 'drawable'), 'dfn_widget_button_bg.xml', '<?xml version="1.0" encoding="utf-8"?><shape xmlns:android="http://schemas.android.com/apk/res/android"><solid android:color="#49CC68"/><corners android:radius="999dp"/></shape>'],
    ];
    files.forEach(([dir, name, contents]) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), contents, 'utf8'); });
    return modConfig;
  }]);
  config = withAndroidManifest(config, (modConfig) => { modConfig.modResults = ensureWidgetManifest(modConfig.modResults); return modConfig; });
  return withMainApplication(config, (modConfig) => { modConfig.modResults.contents = ensureWidgetMainApplicationRegistration(modConfig.modResults.contents); return modConfig; });
}

Object.assign(withAndroidHomeWidget, { ensureWidgetManifest, ensureWidgetMainApplicationRegistration, buildWidgetProviderKotlin, buildWidgetModuleKotlin, buildWidgetLayoutXml, buildWidgetInfoXml });
module.exports = withAndroidHomeWidget;
