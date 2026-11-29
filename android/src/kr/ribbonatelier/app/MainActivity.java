package kr.ribbonatelier.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final String URL = "https://darkru2004.github.io/Ribbon/";
    private static final Uri ORIGIN = Uri.parse("https://darkru2004.github.io");
    private static final int IMPORT = 1;
    private static final int EXPORT = 2;
    private WebView web;
    private ValueCallback<Uri[]> filePicker;
    private Uri captureUri;
    private String pendingExport;
    private WebMessagePort exportPort;
    private boolean loaded;
    private boolean showingError;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !isRibbon(request.getUrl());
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                loaded = false;
                if (exportPort != null) {
                    exportPort.close();
                    exportPort = null;
                }
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (!isRibbon(Uri.parse(url)) || showingError) return;
                loaded = true;
                installBackupExport();
                checkVersion(true);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showLoadError();
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showLoadError();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams options) {
                if (!loaded || filePicker != null || pendingExport != null) return false;
                boolean image = false;
                boolean camera = options.isCaptureEnabled();
                for (String type : options.getAcceptTypes()) {
                    image |= type.startsWith("image/");
                    camera |= "image/jpeg".equals(type);
                }
                Intent intent = new Intent(image ? Intent.ACTION_GET_CONTENT : Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType(image ? "image/*" : "application/json");
                filePicker = callback;
                try {
                    if (image && camera) {
                        captureUri = PhotoProvider.create(MainActivity.this);
                        intent = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
                            .putExtra(android.provider.MediaStore.EXTRA_OUTPUT,captureUri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        intent.setClipData(android.content.ClipData.newRawUri("photo",captureUri));
                    }
                    startActivityForResult(intent, IMPORT);
                } catch (Exception error) {
                    captureUri = null;
                    filePicker = null;
                    callback.onReceiveValue(null);
                    if (image) Toast.makeText(MainActivity.this, camera ? "카메라를 열 수 없어요." : "사진 선택 화면을 열 수 없어요.", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.loadUrl(URL);
    }

    private static boolean isRibbon(Uri uri) {
        return "https".equals(uri.getScheme()) && ORIGIN.getHost().equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && "/Ribbon/".equals(uri.getPath());
    }

    private void checkVersion(boolean initial) {
        web.evaluateJavascript("(async()=>{try{const r=await fetch(location.href,"
            + "{method:'HEAD',cache:'no-store'});if(!r.ok)return;"
            + "const v=r.headers.get('etag')||r.headers.get('last-modified');"
            + "if(v&&window.ribbonApkVersion&&v!==window.ribbonApkVersion&&!" + initial
            + "){location.reload();return;}if(v)window.ribbonApkVersion=v;}catch{}})()", null);
    }

    @Override protected void onResume() {
        super.onResume();
        if (loaded && filePicker == null && pendingExport == null) checkVersion(false);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    private void showLoadError() {
        if (showingError || isFinishing()) return;
        showingError = true;
        new AlertDialog.Builder(this).setTitle("리본 아틀리에에 연결할 수 없어요")
            .setMessage("인터넷 연결을 확인한 뒤 다시 시도해 주세요.")
            .setPositiveButton("다시 시도", (dialog, which) -> {
                showingError = false;
                web.loadUrl(URL);
            }).setNegativeButton("닫기", (dialog, which) -> finish())
            .setCancelable(false).show();
    }

    private void installBackupExport() {
        final WebMessagePort[] ports = web.createWebMessageChannel();
        exportPort = ports[0];
        ports[0].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port == exportPort && loaded && isRibbon(Uri.parse(web.getUrl()))) {
                    openExport(message.getData());
                }
            }
        });
        String script = """
            (()=> {
              if(window.ribbonApkExport) return;
              window.ribbonApkExport=true;
              window.addEventListener('message', event => {
                if(event.data!=='ribbon-apk-export' || event.ports.length!==1) return;
                const port=event.ports[0];
                document.addEventListener('click', async event => {
                  const link=event.target.closest?.('a[download]');
                  if(!link || !link.href.startsWith('blob:'+location.origin+'/') ||
                     !/^(ribbon-atelier-backup-\\d{4}-\\d{2}-\\d{2}|english-word-notebook-backup)\\.json$/.test(link.download)) return;
                  event.preventDefault();
                  try {
                    const content=await (await fetch(link.href)).text();
                    port.postMessage(JSON.stringify({name:link.download,content}));
                  } catch { alert('백업 파일을 읽을 수 없어요.'); }
                }, true);
              }, {once:true});
            })()
            """;
        web.evaluateJavascript(script, ignored -> {
            if (exportPort == ports[0] && loaded) {
                web.postWebMessage(new WebMessage("ribbon-apk-export", new WebMessagePort[]{ports[1]}), ORIGIN);
            } else {
                ports[1].close();
            }
        });
    }

    private void openExport(String data) {
        if (filePicker != null || pendingExport != null || data == null || data.length() > 16_000_000) return;
        try {
            JSONObject file = new JSONObject(data);
            String name = file.getString("name");
            if (!name.matches("(ribbon-atelier-backup-[0-9]{4}-[0-9]{2}-[0-9]{2}|english-word-notebook-backup)\\.json")) return;
            pendingExport = file.getString("content");
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(intent, EXPORT);
        } catch (Exception error) {
            pendingExport = null;
            Toast.makeText(this, "백업 저장 화면을 열지 못했어요.", Toast.LENGTH_LONG).show();
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == IMPORT && filePicker != null) {
            ValueCallback<Uri[]> callback = filePicker;
            filePicker = null;
            if (captureUri != null) {
                Uri photo = captureUri;
                captureUri = null;
                revokeUriPermission(photo, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                callback.onReceiveValue(result == RESULT_OK ? new Uri[]{photo} : null);
            } else callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        }
        if (request == EXPORT && pendingExport != null) {
            String content = pendingExport;
            pendingExport = null;
            if (result != RESULT_OK || data == null || data.getData() == null) return;
            try (OutputStream stream = getContentResolver().openOutputStream(data.getData(), "wt")) {
                if (stream == null) throw new java.io.IOException("No output stream");
                stream.write(content.getBytes(StandardCharsets.UTF_8));
                Toast.makeText(this, "백업을 저장했어요.", Toast.LENGTH_SHORT).show();
            } catch (Exception error) {
                Toast.makeText(this, "백업을 저장하지 못했어요.", Toast.LENGTH_LONG).show();
            }
        }
    }
}
