# Youth Brief Android

Android app shell for the Youth Brief dashboard.\n\nBuild workflow: `.github/workflows/build-youth-brief-android.yml`.

- Application ID: `io.github.youthdeveloping.youthbrief`
- Minimum Android: 6.0 (API 23)
- Dashboard: https://youthdeveloping.github.io/brief/
- Native Android WebView container with JavaScript and persistent web storage.
- Location access is requested only when the dashboard asks for geolocation.
- The first build is a debug/testing APK, not a Play Store release or signed production APK.

## Build

Open this directory in Android Studio or run with Gradle 8.9 and JDK 17:

```bash
gradle assembleDebug
```

APK: `app/build/outputs/apk/debug/app-debug.apk`

GitHub Actions publishes the APK as the artifact `youth-brief-android-debug-apk`.
