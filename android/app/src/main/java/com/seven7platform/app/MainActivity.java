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
 private static final String SITE_HOST = "seven7platform.site";
 private WebView webView;
 private String startUrl;
 private String workspacePath;

 @Override public void onCreate(Bundle savedInstanceState) {
  super.onCreate(savedInstanceState);
  startUrl = BASE_URL + BuildConfig.BOT_START_PATH;
  workspacePath = Uri.parse(startUrl).getPath();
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
    Uri uri = request.getUrl();
    if (!"https".equalsIgnoreCase(uri.getScheme())) return true;
    if (!request.isForMainFrame()) return false;
    if (SITE_HOST.equalsIgnoreCase(uri.getHost()) && !isBotWorkspaceUrl(uri)) {
     view.loadUrl(startUrl);
     return true;
    }
    // Keep Deriv's HTTPS authorization pages inside this dedicated app.
    return false;
   }

   @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
    super.onPageStarted(view, url, favicon);
    Uri uri = Uri.parse(url);
    if (SITE_HOST.equalsIgnoreCase(uri.getHost()) && !isBotWorkspaceUrl(uri)) {
     view.stopLoading();
     view.post(() -> view.loadUrl(startUrl));
    }
   }
  });

  webView.setDownloadListener(new DownloadListener() {
   @Override public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
    if (!url.startsWith("https://") || !SITE_HOST.equalsIgnoreCase(Uri.parse(url).getHost())) {
     Toast.makeText(MainActivity.this, "Only secure SEVEN 7 downloads are allowed.", Toast.LENGTH_LONG).show();
     return;
    }
    DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
    request.setMimeType(mimeType);
    request.addRequestHeader("User-Agent", userAgent);
    String cookie = CookieManager.getInstance().getCookie(url);
    if (cookie != null) request.addRequestHeader("Cookie", cookie);
    request.setTitle("SEVEN 7 " + getString(com.seven7platform.app.R.string.app_name));
    request.setDescription("Downloading bot app");
    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "SEVEN7-" + System.currentTimeMillis() + ".apk");
    ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
    Toast.makeText(MainActivity.this, "Download started.", Toast.LENGTH_SHORT).show();
   }
  });

  webView.loadUrl(startUrl);
 }

 private boolean isBotWorkspaceUrl(Uri uri) {
  String path = uri.getPath() == null ? "/" : uri.getPath();
  if (path.equals(workspacePath)) {
   // Hybrid AI is a dedicated mode on the Smart Trader route. Keep its bot selector pinned.
   if (BuildConfig.BOT_START_PATH.contains("bot=hybrid")) {
    return "hybrid".equals(uri.getQueryParameter("bot"));
   }
   return true;
  }
  // Deriv returns to these same-origin callback endpoints after the user approves OAuth.
  // The member route hosts SEVEN 7 sign-in, registration and account recovery.
  // Dedicated bot APKs must allow it; blocking it caused the WebView guard to
  // bounce users back to the bot whenever they tried to authenticate.
  return path.equals("/member") || path.equals("/callback") ||
   path.equals("/logged_inws.html") || path.equals("/en/logged_inws.html");
 }

 @Override public void onBackPressed() {
  if (webView == null) return;
  if (webView.canGoBack()) {
   android.webkit.WebBackForwardList history = webView.copyBackForwardList();
   int previousIndex = history.getCurrentIndex() - 1;
   if (previousIndex >= 0) {
    Uri previous = Uri.parse(history.getItemAtIndex(previousIndex).getUrl());
    if (!SITE_HOST.equalsIgnoreCase(previous.getHost()) || isBotWorkspaceUrl(previous)) {
     webView.goBack();
     return;
    }
   }
  }
  // Never let Android Back expose the platform homepage or another bot workspace.
  webView.loadUrl(startUrl);
 }

 @Override protected void onPause() {
  if (webView != null) webView.onPause();
  // Flush the WebView cookie jar so a successful SEVEN 7 login survives
  // activity recreation and normal app restarts.
  CookieManager.getInstance().flush();
  super.onPause();
 }

 @Override protected void onResume() {
  super.onResume();
  if (webView != null) webView.onResume();
 }

 @Override protected void onDestroy() {
  if (webView != null) {
   webView.stopLoading();
   webView.destroy();
   webView = null;
  }
  super.onDestroy();
 }
}
