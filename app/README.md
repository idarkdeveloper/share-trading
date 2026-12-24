# Share Trade phone app (stage 3: look only)

Android only. It reads from your server over Tailscale and shows Home, Markets, Portfolio, Intelligence and Activity, a Stock page, Search and Settings.
It cannot stop, approve or reject anything yet (that is stage 4), and it never holds Groww keys or talks to Groww.

## Build and install on Windows

1. Install Flutter (stable) and the Android SDK, then run `flutter doctor` and fix anything it marks with a red cross.
2. In this folder: `flutter pub get`, then `flutter analyze` and `flutter test` (both must be clean).
3. Plug in the phone (USB debugging on) and run `flutter run --release`, or build a file to copy across:
   `flutter build apk --release`, then install `build/app/outputs/flutter-apk/app-release.apk`.

## Publish an update

The app looks for updates in this repo's GitHub Releases (Settings, App update) and installs one through Android's own installer.

1. Raise **both** numbers of `version:` in `pubspec.yaml` (`1.2.0+3` becomes `1.3.0+4`). Android refuses a lower number after the `+`.
2. `flutter build apk --release --split-per-abi --target-platform android-arm64` on the laptop that built the installed app.
   Android accepts an update only with the same signing key (`%USERPROFILE%\.android\debug.keystore`). Keep a private copy of that
   file: without it every phone must uninstall, and pair again. Never put it in this repo.
3. On GitHub: Releases, Draft a new release, tag `app-v1.2.0` (the same number), attach the one `.apk`, write what changed, Publish.

## The rules the code keeps

- Plain `http` is allowed only to Tailscale addresses (100.64.0.0/10 and fd7a:115c:a1e0::/48). Any other `http` address is refused before anything is sent.
- The update check is the one exception: `https` to GitHub, on a connection of its own that never carries the device secret.
- The device secret lives only in Android's encrypted storage. It is never logged or shown after pairing.
- Sample data in tests is invented.

The look comes from `lib/theme/tokens.dart` (the same numbers as the laptop's `tokens.css`; a test keeps the text readable).
Fonts: Inter (SIL Open Font License, `assets/fonts/LICENSE.txt`).
