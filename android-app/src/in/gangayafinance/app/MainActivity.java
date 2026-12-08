package in.gangayafinance.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String BASE_URL = "https://gangaya-money-lending.vercel.app/";
    private static final String CHANNEL_ID = "gangaya_alerts";
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final int NOTIF_PERM_REQ = 1002;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    public class AndroidBridge {
        @JavascriptInterface
        public boolean isInstalled() {
            return true;
        }

        @JavascriptInterface
        public void notify(final String title, final String body, final String targetUrl) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showLocalNotification(title, body, targetUrl);
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window win = getWindow();
        if (win != null) {
            win.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            win.setStatusBarColor(Color.parseColor("#080808"));
            win.setNavigationBarColor(Color.parseColor("#080808"));
        }

        createNotificationChannel();
        requestNotificationPermissionIfNeeded();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#141414"));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " GangayaFinanceApp/1.5");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.setSafeBrowsingEnabled(true);
        }

        webView.addJavascriptInterface(new AndroidBridge(), "GangayaAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";

                if (!scheme.equals("http") && !scheme.equals("https")) {
                    return launchExternal(uri);
                }
                if (host.contains("wa.me") || host.contains("whatsapp.com")) {
                    return launchExternal(uri);
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showOfflineFallback(view);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, FILE_CHOOSER_REQ);
                } catch (Exception e) {
                    Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                    fallback.addCategory(Intent.CATEGORY_OPENABLE);
                    fallback.setType("image/*");
                    startActivityForResult(Intent.createChooser(fallback, "Select Photo"), FILE_CHOOSER_REQ);
                }
                return true;
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                WebView popup = new WebView(MainActivity.this);
                popup.getSettings().setJavaScriptEnabled(true);
                popup.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView pv, String url) {
                        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                        if (pm != null && url != null && url.equals("about:blank")) {
                            PrintDocumentAdapter adapter = pv.createPrintDocumentAdapter("Gangaya_Document");
                            pm.print("Gangaya_Document", adapter, new PrintAttributes.Builder().build());
                        }
                    }

                    @Override
                    public boolean shouldOverrideUrlLoading(WebView pv, WebResourceRequest req) {
                        launchExternal(req.getUrl());
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popup);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                launchExternal(Uri.parse(url));
            }
        });

        webView.loadUrl(resolveStartUrl(getIntent()));
    }

    private String resolveStartUrl(Intent intent) {
        if (intent != null) {
            Uri data = intent.getData();
            if (data != null) {
                String str = data.toString();
                if (str.startsWith("https://")) {
                    return str;
                }
                if (str.startsWith("gangayafinance://")) {
                    String host = data.getHost() != null ? data.getHost().toLowerCase() : "";
                    if (host.equals("admin") || str.contains("ac=adm")) {
                        return BASE_URL + "?ac=adm";
                    }
                    return BASE_URL;
                }
            }
            String extra = intent.getStringExtra("targetUrl");
            if (extra != null && extra.startsWith("https://")) {
                return extra;
            }
        }
        return BASE_URL;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (webView != null) {
            webView.loadUrl(resolveStartUrl(intent));
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Gangaya Finance Alerts", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Incoming loans, UPI proofs, KYC, and collection alerts");
                ch.enableVibration(true);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, NOTIF_PERM_REQ);
            }
        }
    }

    private void showLocalNotification(String title, String body, String targetUrl) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            Intent tapIntent = new Intent(this, MainActivity.class);
            tapIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (targetUrl != null && targetUrl.startsWith("https://")) {
                tapIntent.setData(Uri.parse(targetUrl));
            }
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(this, (int) System.currentTimeMillis(), tapIntent, piFlags);

            Notification.Builder b = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
            b.setSmallIcon(R.drawable.ic_stat_gangaya)
                .setColor(Color.parseColor("#E50914"))
                .setContentTitle(title != null && !title.isEmpty() ? title : "Gangaya Finance")
                .setContentText(body != null ? body : "New update in Gangaya Finance")
                .setAutoCancel(true)
                .setContentIntent(pi);
            nm.notify((int) (System.currentTimeMillis() & 0x7fffffff), b.build());
        } catch (Exception e) {}
    }

    private boolean launchExternal(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(i);
            return true;
        } catch (Exception e) {
            Toast.makeText(this, "No app found to open link", Toast.LENGTH_SHORT).show();
            return true;
        }
    }

    private void showOfflineFallback(WebView view) {
        String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>body{margin:0;min-height:100vh;background:#141414;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}"
            + ".box{max-width:420px;width:100%;background:#181818;border:1px solid #2e2e2e;border-top:4px solid #E50914;border-radius:8px;padding:26px}"
            + ".tag{display:inline-block;padding:4px 10px;background:#360D11;color:#FF4D4F;border-radius:4px;font-size:11px;font-weight:700}"
            + "h2{margin:12px 0 8px}p{color:#B3B3B3;font-size:14px;line-height:1.5}"
            + "button{width:100%;padding:12px;margin-top:14px;background:#E50914;color:#fff;border:none;border-radius:5px;font-weight:700;font-size:15px}"
            + "</style></head><body><div class='box'><span class='tag'>OFFLINE</span>"
            + "<h2>No Internet Connection</h2>"
            + "<p>Gangaya Finance could not connect to the cloud server. Turn on Mobile Data or Wi-Fi and tap Retry.</p>"
            + "<button onclick=\"location.href='" + BASE_URL + "'\">Retry Connection</button></div></body></html>";
        view.loadDataWithBaseURL(BASE_URL, html, "text/html", "utf-8", null);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
