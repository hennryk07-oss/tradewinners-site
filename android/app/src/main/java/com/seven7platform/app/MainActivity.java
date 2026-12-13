package com.seven7platform.app;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

public class MainActivity extends Activity {
 private static final String BASE_URL = "https://seven7platform.site";
 private WebView webView;
 @Override public void onCreate(Bundle savedInstanceState) {
  super.onCreate(savedInstanceState);
  webView = new WebView(this);
  webView.setLayoutParams(new android.view.ViewGroup.LayoutParams(
   android.view.ViewGroup.LayoutParams.MATCH_PARENT,
   android.view.ViewGroup.LayoutParams.MATCH_PARENT
  ));
  setContentView(webView);
  WebSettings settings = webView.getSettings();
  settings.setJavaScriptEnabled(true);
  settings.setDomStorageEnabled(true);
  settings.setDatabaseEnabled(true);
  settings.setLoadsImagesAutomatically(true);
  // Keep the existing responsive website at the phone's CSS viewport width.
  // Disable pinch zoom so dashboards never render as an oversized desktop canvas.
  settings.setUseWideViewPort(true);
  settings.setLoadWithOverviewMode(false);
  settings.setSupportZoom(false);
  settings.setBuiltInZoomControls(false);
  settings.setDisplayZoomControls(false);
  settings.setTextZoom(100);
  settings.setMediaPlaybackRequiresUserGesture(false);
  settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  settings.setSupportMultipleWindows(false);
  CookieManager cookies = CookieManager.getInstance();
  cookies.setAcceptCookie(true);
  cookies.setAcceptThirdPartyCookies(webView, true);
  webView.setWebChromeClient(new WebChromeClient());
  webView.setWebViewClient(new WebViewClient() {
   @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    return !"https".equalsIgnoreCase(request.getUrl().getScheme());
   }
  });
  webView.setDownloadListener(new DownloadListener() {
   @Override public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
    if (!url.startsWith("https://")) {
     Toast.makeText(MainActivity.this, "Secure downloads only.", Toast.LENGTH_LONG).show();
     return;
    }
    DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
    request.setMimeType(mimeType);
    request.addRequestHeader("User-Agent", userAgent);
    String cookie = CookieManager.getInstance().getCookie(url);
    if (cookie != null) request.addRequestHeader("Cookie", cookie);
    request.setTitle("SEVEN 7 Android app");
    request.setDescription("Downloading APK");
    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "SEVEN7-" + System.currentTimeMillis() + ".apk");
    ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
    Toast.makeText(MainActivity.this, "APK download started.", Toast.LENGTH_SHORT).show();
   }
  });
  webView.loadUrl(BASE_URL + BuildConfig.BOT_START_PATH);
 }
 @Override public void onBackPressed() {
  if (webView != null && webView.canGoBack()) webView.goBack(); else super.onBackPressed();
 }
 @Override protected void onDestroy() {
  if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
  super.onDestroy();
 }
}
