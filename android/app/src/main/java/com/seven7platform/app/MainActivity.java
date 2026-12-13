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
 private boolean workspaceBootstrapped = false;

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
  settings.setJavaScriptCanOpenWindowsAutomatically(true);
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
  webView.setWebChromeClient(new WebChromeClient() {
   @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
    android.util.Log.e("SEVEN7-WebView", message.message() + " -- " +
     message.sourceId() + ":" + message.lineNumber());
    return true;
   }
  });
  webView.setWebViewClient(new WebViewClient() {
   @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (!"https".equalsIgnoreCase(uri.getScheme())) return true;
    if (!request.isForMainFrame()) return false;
    if (SITE_HOST.equalsIgnoreCase(uri.getHost()) && !isBotWorkspaceUrl(uri)) {
     view.loadUrl(startUrl);
     return true;
    }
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

   @Override public void onPageFinished(WebView view, String url) {
    super.onPageFinished(view, url);
    Uri uri = Uri.parse(url);
    // Enter through the SPA root document, then route inside the mounted React
    // app. This avoids depending on edge-server deep-link fallback for APKs.
    if (!workspaceBootstrapped && SITE_HOST.equalsIgnoreCase(uri.getHost()) &&
        (uri.getPath() == null || uri.getPath().isEmpty() || "/".equals(uri.getPath())) &&
        uri.getQueryParameter("code") == null && uri.getQueryParameter("error") == null) {
     workspaceBootstrapped = true;
     Uri targetUri = Uri.parse(startUrl);
     String target = targetUri.getPath() + (targetUri.getEncodedQuery() == null ? "" : "?" + targetUri.getEncodedQuery());
     String escapedTarget = target.replace("\\", "\\\\").replace("'", "\\'");
     view.evaluateJavascript(
      "(function(){history.replaceState({},'', '" + escapedTarget +
      "');window.dispatchEvent(new PopStateEvent('popstate'));})();", null);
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

  webView.loadUrl(BASE_URL + "/");
 }

 private boolean isBotWorkspaceUrl(Uri uri) {
  String path = uri.getPath() == null ? "/" : uri.getPath();
  if (!workspaceBootstrapped && ("/".equals(path) || path.isEmpty())) return true;
  if (("/".equals(path) || path.isEmpty()) &&
      (uri.getQueryParameter("code") != null || uri.getQueryParameter("error") != null)) {
   return true;
  }
  if (path.equals(workspacePath)) {
   if (BuildConfig.BOT_START_PATH.contains("bot=hybrid")) {
    return "hybrid".equals(uri.getQueryParameter("bot"));
   }
   return true;
  }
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
  webView.loadUrl(startUrl);
 }

 @Override protected void onPause() {
  if (webView != null) webView.onPause();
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
