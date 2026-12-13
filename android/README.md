# SEVEN 7 Android apps

This project packages the existing production web workspaces. It does not reimplement trading strategies, membership checks, Deriv credentials, or payment processing. Login, authorization, and checkout continue to use the existing HTTPS website and backend.

## APK variants
- SmartTrader.apk — Smart Trader
- HybridAI.apk — Hybrid AI
- FlashAI.apk — Flash AI
- SpeedBot.apk — Speed Bot
- ClassicBot.apk — Classic Bot
- SpinBot.apk — Spin Bot
- SEVEN7-All-Bots.apk — combined platform app

## Build
Requires JDK 17, Android SDK 35, and Gradle 8.9.

```sh
cd android
gradle :app:assembleSmartTraderRelease :app:assembleHybridAiRelease :app:assembleFlashAiRelease :app:assembleSpeedBotRelease :app:assembleClassicBotRelease :app:assembleSpinBotRelease :app:assembleSeven7Release
```

GitHub Actions builds all variants on manual dispatch and tags named `android-v*`. Tagged builds publish debug-signed APKs as GitHub Release assets for device testing. The debug signing identity is not a stable production signing key; configure a protected release keystore and GitHub Actions secrets before public distribution or Play Store submission. The app loads `https://seven7platform.site` and relies on the website for login, entitlement checks, administrator recognition, Deriv authorization, and payment checkout.
