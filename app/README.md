# Share Trade phone app (stage 3: look only)

Android only. It reads from your server over Tailscale and shows Home, Ideas, Practice, More, a Stock page and Search.
It cannot stop, approve or reject anything yet (that is stage 4), and it never holds Groww keys or talks to Groww.

## Build and install on Windows

1. Install Flutter (stable) and the Android SDK, then run `flutter doctor` and fix anything it marks with a red cross.
2. In this folder: `flutter pub get`, then `flutter analyze` and `flutter test` (both must be clean).
3. Plug in the phone (USB debugging on) and run `flutter run --release`, or build a file to copy across:
   `flutter build apk --release`, then install `build/app/outputs/flutter-apk/app-release.apk`.

## The rules the code keeps

- Plain `http` is allowed only to Tailscale addresses (100.64.0.0/10 and fd7a:115c:a1e0::/48). Any other `http` address is refused before anything is sent.
- The device secret lives only in Android's encrypted storage. It is never logged or shown after pairing.
- Sample data in tests is invented.

The look comes from `lib/theme/tokens.dart` (the same numbers as the laptop's `tokens.css`; a test keeps the text readable).
Fonts: Inter (SIL Open Font License, `assets/fonts/LICENSE.txt`).
