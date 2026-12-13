const APK_ASSETS: Record<string, string> = {
  "SmartTrader.apk": "SmartTrader.apk",
  "HybridAI.apk": "HybridAI.apk",
  "FlashAI.apk": "FlashAI.apk",
  "SpeedBot.apk": "SpeedBot.apk",
  "ClassicBot.apk": "ClassicBot.apk",
  "SpinBot.apk": "SpinBot.apk",
  "SEVEN7-All-Bots.apk": "SEVEN7-All-Bots.apk",
};

/**
 * Streams published APK assets through seven7platform.site so customers never
 * have to visit GitHub. The allowlist prevents this endpoint becoming an open proxy.
 */
export async function androidApkDownloadApi(request: Request, url: URL): Promise<Response | null> {
  const match = url.pathname.match(/^\/downloads\/android\/([A-Za-z0-9-]+\.apk)$/);
  if (!match) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const fileName = APK_ASSETS[match[1]];
  if (!fileName) return new Response("APK not found.", { status: 404 });
  try {
    const upstream = await fetch(
      "https://github.com/hennryk07-oss/tradewinners-site/releases/latest/download/" + encodeURIComponent(fileName),
      { method: request.method, redirect: "follow", headers: request.headers.has("Range") ? { Range: request.headers.get("Range")! } : undefined },
    );
    if (!upstream.ok) {
      return new Response(upstream.status === 404 ? "This bot's Android APK is not published yet." : "Android download is temporarily unavailable.", {
        status: upstream.status === 404 ? 404 : 502,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
    const headers = new Headers({
      "content-type": "application/vnd.android.package-archive",
      "content-disposition": 'attachment; filename="' + fileName + '"',
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
    });
    for (const name of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response("Android download is temporarily unavailable. Please try again.", {
      status: 502, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
}
