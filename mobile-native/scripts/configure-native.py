from pathlib import Path
import json,plistlib,re
root=Path(__file__).resolve().parent.parent
apps=json.loads((root/'apps.config.json').read_text())
for name,c in apps.items():
 app=root/'apps'/name; ios=app/'ios/App/App'
 info=plistlib.loads((ios/'Info.plist').read_bytes())
 info.update({'CFBundleDevelopmentRegion':'ar','CFBundleLocalizations':['ar','en'],
 'NSCameraUsageDescription':'نستخدم الكاميرا عند اختيارك التقاط صورة لتجربة الطرحة أو إرسالها في الشات.',
 'NSPhotoLibraryUsageDescription':'يمكنك اختيار صورة لتجربة الطرحة أو إرفاقها برسالة.',
 'NSPhotoLibraryAddUsageDescription':'يمكنك حفظ صورة تجربة الطرحة عند اختيارك ذلك.',
 'FirebaseMessagingAutoInitEnabled':False,'UIBackgroundModes':['remote-notification']})
 (ios/'Info.plist').write_bytes(plistlib.dumps(info,sort_keys=False))
 (ios/'App.entitlements').write_bytes(plistlib.dumps({'aps-environment':'$(APS_ENVIRONMENT)'}))
 privacy={'NSPrivacyAccessedAPITypes':[{'NSPrivacyAccessedAPIType':'NSPrivacyAccessedAPICategoryFileTimestamp','NSPrivacyAccessedAPITypeReasons':['C617.1']}]}
 (ios/'PrivacyInfo.xcprivacy').write_bytes(plistlib.dumps(privacy))
 p=ios/'AppDelegate.swift'; s=p.read_text()
 if 'didRegisterForRemoteNotificationsWithDeviceToken' not in s:
  s=s.rsplit('}',1)[0]+'''    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any], fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        NotificationCenter.default.post(name: Notification.Name("didReceiveRemoteNotification"), object: completionHandler, userInfo: userInfo)
    }
}
'''; p.write_text(s)
 p=app/'ios/App/App.xcodeproj/project.pbxproj';s=p.read_text()
 if 'PrivacyInfo.xcprivacy' not in s:
  s=s.replace('/* End PBXBuildFile section */','\t\tEE0000000000000000000001 /* PrivacyInfo.xcprivacy in Resources */ = {isa = PBXBuildFile; fileRef = EE0000000000000000000002 /* PrivacyInfo.xcprivacy */; };\n/* End PBXBuildFile section */')
  s=s.replace('/* End PBXFileReference section */','\t\tEE0000000000000000000002 /* PrivacyInfo.xcprivacy */ = {isa = PBXFileReference; lastKnownFileType = text.xml; path = PrivacyInfo.xcprivacy; sourceTree = "<group>"; };\n/* End PBXFileReference section */')
  s=s.replace('504EC3131FED79650016851F /* Info.plist */,','504EC3131FED79650016851F /* Info.plist */,\n\t\t\t\tEE0000000000000000000002 /* PrivacyInfo.xcprivacy */,')
  s=s.replace('504EC30F1FED79650016851F /* Assets.xcassets in Resources */,','504EC30F1FED79650016851F /* Assets.xcassets in Resources */,\n\t\t\t\tEE0000000000000000000001 /* PrivacyInfo.xcprivacy in Resources */,')
 if 'CODE_SIGN_ENTITLEMENTS' not in s:
  s=s.replace('INFOPLIST_FILE = App/Info.plist;', 'INFOPLIST_FILE = App/Info.plist;\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n\t\t\t\tAPS_ENVIRONMENT = development;')
  # Distribution signing must request the production APNs environment.
  release=s.rfind('name = Release;'); start=s.rfind('buildSettings = {',0,release)
  s=s[:start]+s[start:].replace('APS_ENVIRONMENT = development;', 'APS_ENVIRONMENT = production;',1)
 p.write_text(s)
 p=app/'android/app/src/main/AndroidManifest.xml';s=p.read_text().replace('android:allowBackup="true"','android:allowBackup="false" android:usesCleartextTraffic="false"')
 if 'firebase_messaging_auto_init_enabled' not in s:
  s=s.replace('    </application>','''        <meta-data android:name="firebase_messaging_auto_init_enabled" android:value="false" />
        <meta-data android:name="firebase_analytics_collection_enabled" android:value="false" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_notification" />
    </application>''')
 if 'android.permission.CAMERA' not in s:
  s=s.replace('</manifest>','''    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
</manifest>''')
 p.write_text(s)
 drawable=app/'android/app/src/main/res/drawable';drawable.mkdir(exist_ok=True)
 (app/'android/app/src/main/res/xml/file_paths.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-files-path name="camera_images" path="Pictures/" />
    <cache-path name="shared_images" path="shared-images/" />
</paths>
''')
 (drawable/'ic_stat_notification.xml').write_text('''<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24"><path android:fillColor="#FFFFFFFF" android:pathData="M12,2C8.7,2 6,4.7 6,8v6l-2,2v1h16v-1l-2,-2V8c0,-3.3 -2.7,-6 -6,-6zM10,19a2,2 0,0 0,4 0z"/></vector>''')
 main=app/'android/app/src/main/java'/Path(c['appId'].replace('.','/'))/'MainActivity.java'
 main.write_text(f'''package {c['appId']};
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {{
    @Override public void onCreate(Bundle state) {{
        // Black title bar = ActionBar: set the NoActionBar theme before super.onCreate, then hide it explicitly.
        setTheme(R.style.AppTheme_NoActionBar);
        EdgeToEdge.enable(this);
        registerPlugin(DevicePrivacyPlugin.class);
        super.onCreate(state);
        if (getSupportActionBar() != null) getSupportActionBar().hide();
    }}
}}
''')
 (main.parent/'DevicePrivacyPlugin.java').write_text(f'''package {c['appId']};
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;
@CapacitorPlugin(name = "DevicePrivacy")
public class DevicePrivacyPlugin extends Plugin {{
    @PluginMethod public void revokePush(PluginCall call) {{
        try {{
            FirebaseMessaging messaging = FirebaseMessaging.getInstance();
            messaging.setAutoInitEnabled(false);
            messaging.deleteToken().addOnCompleteListener(task -> {{
                if (task.isSuccessful()) call.resolve();
                else call.reject("Token cleanup failed; retry when connected");
            }});
        }} catch (Exception exception) {{
            call.reject("Native messaging is unavailable");
        }}
    }}
}}
''')
 # Environment-only signing. No keystore or passwords are committed to this package.
 p=app/'android/app/build.gradle';s=p.read_text()
 if 'firebase-messaging:25.0.1' not in s:
  s=s.replace('dependencies {', 'dependencies {\n    implementation "com.google.firebase:firebase-messaging:25.0.1"')
 if 'ECHARPE_KEYSTORE_PATH' not in s:
  s=s.replace('    buildTypes {','''    signingConfigs {
        release {
            if (System.getenv('ECHARPE_KEYSTORE_PATH')) {
                storeFile file(System.getenv('ECHARPE_KEYSTORE_PATH'))
                storePassword System.getenv('ECHARPE_KEYSTORE_PASSWORD')
                keyAlias System.getenv('ECHARPE_KEY_ALIAS')
                keyPassword System.getenv('ECHARPE_KEY_PASSWORD')
            }
        }
    }
    buildTypes {''').replace('        release {\n            minifyEnabled','        release {\n            signingConfig signingConfigs.release\n            minifyEnabled')
 p.write_text(s)
 print('Configured',name,'native privacy, permissions, APNs callbacks, backup policy, edge-to-edge, signing inputs')
