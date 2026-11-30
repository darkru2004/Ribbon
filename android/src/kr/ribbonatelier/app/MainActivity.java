package kr.ribbonatelier.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.PermissionRequest;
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
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.Locale;

import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final String URL = "https://darkru2004.github.io/Ribbon/";
    private static final Uri ORIGIN = Uri.parse("https://darkru2004.github.io");
    private static final int IMPORT = 1;
    private static final int EXPORT = 2;
    private static final int PHOTO = 3;
    private static final int CAMERA = 4;
    private static final int MAX_PHOTO_EDGE = 4200;
    private WebView web;
    private TextToSpeech speech;
    private boolean speechInitialized;
    private boolean speechAvailable;
    private Runnable pendingSpeech;
    private WebMessagePort photoRequester;
    private Uri nativeCapture;
    private ValueCallback<Uri[]> filePicker;
    private Uri captureUri;
    private String pendingExport;
    private WebMessagePort exportPort;
    private boolean loaded;
    private boolean showingError;
    private PermissionRequest pendingCameraRequest;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        speech = new TextToSpeech(this, status -> web.post(() -> initializeSpeech(status)));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !isRibbon(request.getUrl());
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                stopSpeech();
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
            // 폭발 고양이 QR 스캔용 카메라. 리본 주소의 요청만, 사용자가 앱 권한을 허용했을 때만 넘겨 준다.
            @Override public void onPermissionRequest(final PermissionRequest request) {
                boolean video = false, other = false;
                for (String r : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) video = true; else other = true;
                }
                if (!video || other || !isRibbonOrigin(request.getOrigin())) { request.deny(); return; }
                if (checkSelfPermission(android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    if (pendingCameraRequest != null) pendingCameraRequest.deny();
                    pendingCameraRequest = request;
                    requestPermissions(new String[]{android.Manifest.permission.CAMERA}, CAMERA);
                }
            }

            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingCameraRequest == request) pendingCameraRequest = null;
            }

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

    private static boolean isRibbonOrigin(Uri origin) {
        return "https".equals(origin.getScheme()) && ORIGIN.getHost().equals(origin.getHost())
            && (origin.getPort() == -1 || origin.getPort() == 443);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != CAMERA || pendingCameraRequest == null) return;
        PermissionRequest request = pendingCameraRequest;
        pendingCameraRequest = null;
        if (results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            request.deny();
            Toast.makeText(this, "카메라 권한이 없어서 QR을 읽을 수 없어요. 코드를 붙여넣어 연결하세요.", Toast.LENGTH_LONG).show();
        }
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
        if (loaded && filePicker == null && pendingExport == null && photoRequester == null) checkVersion(false);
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
                    String command = message.getData();
                    if ("photo:camera".equals(command) || "photo:gallery".equals(command)) {
                        openPhoto(port, "photo:camera".equals(command));
                    } else if ("speech:stop".equals(command)) {
                        stopSpeech();
                    } else if (command != null && command.startsWith("speech:play:")) {
                        requestSpeech(command.substring("speech:play:".length()));
                    } else {
                        openExport(command);
                    }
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
                let photoCallback;
                let speechId = 0;
                let speechCallback;
                window.ribbonStopSpeech = () => {
                  speechCallback = null;
                  port.postMessage('speech:stop');
                };
                window.ribbonSpeak = (text, rate, onError) => {
                  speechCallback = onError;
                  port.postMessage('speech:play:' + JSON.stringify({text, rate, id:String(++speechId)}));
                };
                port.onmessage = ({data}) => {
                  const result = JSON.parse(data);
                  if (result.type === 'speech') {
                    if (result.id === String(speechId)) speechCallback?.(result.error);
                    return;
                  }
                  const callback = photoCallback;
                  photoCallback = null;
                  callback?.(result);
                };
                window.ribbonRequestPhoto = (camera, callback) => {
                  if(photoCallback) return false;
                  photoCallback = callback;
                  port.postMessage(camera ? 'photo:camera' : 'photo:gallery');
                  return true;
                };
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

    private void initializeSpeech(int status) {
        if (speech == null) return;
        speechInitialized = true;
        if (status == TextToSpeech.SUCCESS) {
            speechAvailable = speech.setLanguage(Locale.US) >= TextToSpeech.LANG_AVAILABLE
                || speech.setLanguage(Locale.ENGLISH) >= TextToSpeech.LANG_AVAILABLE;
            speech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) {}
                @Override public void onError(String id) {
                    runOnUiThread(() -> speechError(id, "영어 발음을 재생하지 못했어요. 태블릿의 영어 음성을 확인해 주세요."));
                }
            });
        }
        Runnable request = pendingSpeech;
        pendingSpeech = null;
        if (request != null) request.run();
    }

    private void requestSpeech(String command) {
        if (command.length() > 8000) return;
        try {
            JSONObject request = new JSONObject(command);
            String text = request.getString("text").trim();
            String id = request.getString("id");
            if (text.isEmpty() || text.length() > TextToSpeech.getMaxSpeechInputLength()
                    || !id.matches("[0-9]{1,12}")) return;
            double rate = request.optDouble("rate", 1);
            Runnable play = () -> {
                if (!speechAvailable) {
                    speechError(id, "태블릿 설정의 텍스트 읽어주기에서 영어 음성을 설치해 주세요.");
                    return;
                }
                speech.setSpeechRate((float) Math.max(0.5, Math.min(1.5, rate)));
                if (speech.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.ERROR) {
                    speechError(id, "영어 발음을 재생하지 못했어요.");
                }
            };
            if (speechInitialized) play.run();
            else pendingSpeech = play;
        } catch (org.json.JSONException ignored) {}
    }

    private void speechError(String id, String message) {
        if (exportPort == null || !loaded) return;
        exportPort.postMessage(new WebMessage("{\"type\":\"speech\",\"id\":" + JSONObject.quote(id)
            + ",\"error\":" + JSONObject.quote(message) + "}"));
    }

    private void stopSpeech() {
        pendingSpeech = null;
        if (speechInitialized) speech.stop();
    }

    @Override protected void onPause() {
        stopSpeech();
        super.onPause();
    }

    @Override protected void onDestroy() {
        pendingSpeech = null;
        if (speech != null) {
            speech.shutdown();
            speech = null;
            speechInitialized = false;
        }
        super.onDestroy();
    }

    private void openPhoto(WebMessagePort port, boolean camera) {
        if (photoRequester != null || filePicker != null || pendingExport != null) {
            replyPhoto(port, "error", "다른 파일 화면을 먼저 닫아 주세요.");
            return;
        }
        photoRequester = port;
        try {
            Intent intent;
            if (camera) {
                nativeCapture = PhotoProvider.create(this);
                intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, nativeCapture)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                intent.setClipData(android.content.ClipData.newRawUri("photo", nativeCapture));
            } else if (Build.VERSION.SDK_INT >= 33) {
                intent = new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
            } else {
                intent = galleryIntent();
            }
            try {
                startActivityForResult(intent, PHOTO);
            } catch (android.content.ActivityNotFoundException error) {
                if (camera || Build.VERSION.SDK_INT < 33) throw error;
                startActivityForResult(galleryIntent(), PHOTO);
            }
        } catch (Exception error) {
            nativeCapture = null;
            photoRequester = null;
            replyPhoto(port, "error", camera ? "카메라 앱을 열 수 없어요." : "사진 선택기를 열 수 없어요.");
        }
    }

    private static Intent galleryIntent() {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
    }

    private void replyPhoto(WebMessagePort port, String status, String value) {
        if (port == exportPort && loaded) {
            port.postMessage(new WebMessage("{\"status\":" + JSONObject.quote(status)
                + ",\"value\":" + JSONObject.quote(value) + "}"));
        }
    }

    private Bitmap decodePhoto(Uri uri) throws IOException {
        if (Build.VERSION.SDK_INT >= 28) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (decoder, info, source) -> {
                int width = info.getSize().getWidth();
                int height = info.getSize().getHeight();
                double scale = Math.min(1.0, (double) MAX_PHOTO_EDGE / Math.max(width, height));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setTargetSize(Math.max(1, (int) (width * scale)), Math.max(1, (int) (height * scale)));
            });
        }
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            BitmapFactory.decodeStream(input, null, options);
        }
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > MAX_PHOTO_EDGE) {
            options.inSampleSize *= 2;
        }
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            return BitmapFactory.decodeStream(input, null, options);
        }
    }

    private void finishPhoto(int result, Intent data) {
        WebMessagePort port = photoRequester;
        if (port == null) return;
        Uri captured = nativeCapture;
        nativeCapture = null;
        if (captured != null) {
            revokeUriPermission(captured, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }
        if (result != RESULT_OK) {
            replyPhoto(port, "cancel", "");
            photoRequester = null;
            return;
        }
        Uri uri = captured != null ? captured : data == null ? null : data.getData();
        new Thread(() -> {
            String status = "error";
            String value = "선택한 사진을 읽을 수 없어요. 다른 사진을 골라 주세요.";
            try {
                if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("Missing photo");
                Bitmap bitmap = decodePhoto(uri);
                if (bitmap == null) throw new IOException("Invalid photo");
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                try {
                    if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 97, output)) throw new IOException("Invalid photo");
                } finally {
                    bitmap.recycle();
                }
                value = "data:image/jpeg;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
                status = "ok";
            } catch (Exception ignored) {}
            String replyStatus = status;
            String replyValue = value;
            runOnUiThread(() -> {
                replyPhoto(port, replyStatus, replyValue);
                photoRequester = null;
            });
        }, "ribbon-photo").start();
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
        if (request == PHOTO) {
            finishPhoto(result, data);
            return;
        }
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
