# Moving to a new Android phone

A phone-to-phone transfer (Samsung Smart Switch, Google's cable or wireless copy) should leave
WeaselPlex on the new phone like a new install. The customer signs in again.

## Why the data isn't copied

Android can copy MMKV (`files/mmkv`: login token, device id, settings, downloads list),
SharedPreferences, databases and downloaded videos. It can't copy Keystore keys, so the logins that
`expo-secure-store` saved can't be read on the new phone. It never copies `no_backup`.

Up to 1.55 there were no rules, so the app opened already signed in, with the old phone's device id
and with downloads whose videos may not have come across.

## The three parts

1. **Rules** (`plugins/withAndroidBackupRules.ts`): nothing goes into a transfer or a cloud backup.
   `allowBackup="false"` alone isn't enough: since Android 12 a transfer may ignore it. Android
   applies the rules of the app on the **old** phone when copying and of the app on the **new**
   phone when restoring.
2. **Transfer guard** (`modules/transfer-guard`): for data copied by 1.55 or older, or by a tool
   that ignores the rules. It runs before the rest of the app and clears data only with two
   independent signs that it came from another phone:
   - data stamped by a version with the guard: the stamp is missing from `no_backup`, **and** the
     `ANDROID_ID` in it is another phone's;
   - unstamped data: the saved logins are older than this installation, **and** there is no
     Keystore key, **and** `no_backup` is empty, so the app has never run on this phone.

   So a customer who already opened 1.55 on the new phone keeps their login, on purpose: by then it
   can't be told apart from a phone in normal use.
3. **Downloads** (`providers/Downloads/missingVideos.ts`): on Android, an entry whose video is gone
   is left out, so the title streams instead of failing.

## Checking it

`scripts/android/check-transfer-rules.sh <apk>` reads the finished APK. `emulator-build.sh` runs it.

To copy the app on an emulator (Android 12 or newer) as a transfer does:

```bash
PKG=tv.theweasel.weaselplex.phone
adb shell bmgr enable true
adb shell settings put secure backup_local_transport_parameters 'is_device_transfer=true'
adb shell bmgr transport com.android.localtransport/.LocalTransport
adb shell bmgr backupnow $PKG
adb uninstall $PKG && adb install <apk>   # Android restores during the install
```

This is Android's own transfer code. It says nothing about Samsung Smart Switch, which may not use
it: only two real Galaxy phones can show that.
