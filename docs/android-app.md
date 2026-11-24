# SEVEN 7 SmartTrader for Android

This branch introduces the first Android packaging foundation using Capacitor.

- Display name: SEVEN 7 SmartTrader
- Android application ID: `com.seven7.smarttrader`
- Web build output: `dist/`
- Native wrapper: Capacitor 7
- Build artifact: unsigned/debug APK for device testing

## Build an APK

Run the GitHub Actions workflow **Build SEVEN 7 Android APK** from the Actions tab, or push a change to this branch. Download the `seven7-smarttrader-debug-apk` artifact from the completed workflow run.

The workflow installs Capacitor as temporary CI tooling and generates the Android project during the run. It does not alter the production deployment configuration or commit generated Android build files.

## Important authentication and release work still required

The existing Deriv OAuth flow currently uses HTTPS website redirect URLs and browser storage. A packaged Android app needs a verified return path into the app, secure handling of OAuth state/PKCE across the external browser hand-off, and testing of Deriv WebSocket behavior inside Android WebView. Do not assume live Deriv login or trading works in this first debug wrapper.

Before public APK distribution, complete and test the Android OAuth return flow, app-link or approved custom-scheme configuration, signing with a securely stored release keystore, and end-to-end demo-account tests. Never put Deriv tokens, API keys, keystore passwords, or signing files in the repository.

The website and production Worker remain the authoritative backend; this packaging work must not create a second trading engine or bypass existing server-side risk controls.
