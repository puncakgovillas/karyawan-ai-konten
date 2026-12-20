package com.puncakgovillas.admin;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import java.io.File;
import java.util.ArrayList;

/**
 * Aplikasi PGV Admin: buka halaman admin puncakgovillas.com (login admin / mitra).
 * Semua data tetap di website; aplikasi ini cuma "jendela" ke /admin + bisa ambil foto dari galeri/kamera.
 */
public class MainActivity extends Activity {
    private static final String HOST = "puncakgovillas.com";
    private static final String AWAL = "https://puncakgovillas.com/admin";
    private static final int PILIH_FILE = 1;
    private static final int IZIN_KAMERA = 2;

    private WebView web;
    private SwipeRefreshLayout tarik;
    private ValueCallback<Uri[]> tungguFile;
    private WebChromeClient.FileChooserParams tungguParams;
    private Uri fotoKamera;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        tarik = new SwipeRefreshLayout(this);
        tarik.setColorSchemeColors(0xff1f4a33);
        tarik.addView(web);
        setContentView(tarik);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // login disimpan di localStorage (pgvTok)
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setSupportMultipleWindows(false);     // window.open (mis. link WhatsApp) diarahkan ke shouldOverrideUrlLoading
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " PGVAdminApp/" + BuildConfigVersi.nama(this));
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        // Tarik ke bawah buat refresh cuma kalau halaman lagi di paling atas
        tarik.setOnChildScrollUpCallback((p, c) -> web.getScrollY() > 0);
        tarik.setOnRefreshListener(() -> web.reload());

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return bukaLuar(req.getUrl());
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap f) { tarik.setRefreshing(true); }

            @Override
            public void onPageFinished(WebView v, String url) {
                tarik.setRefreshing(false);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (!req.isForMainFrame()) return;
                tarik.setRefreshing(false);
                v.loadDataWithBaseURL(AWAL, "<html><meta name=viewport content='width=device-width'>"
                        + "<body style='font-family:sans-serif;text-align:center;padding:60px 24px;color:#1f4a33'>"
                        + "<h2>Nggak ada internet</h2><p>Cek koneksi HP, terus tarik layar ke bawah atau tekan tombol ini.</p>"
                        + "<p><a href='" + AWAL + "' style='display:inline-block;padding:12px 22px;background:#1f4a33;color:#fff;border-radius:8px;text-decoration:none'>Coba lagi</a></p>"
                        + "</body></html>", "text/html", "utf-8", AWAL);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (tungguFile != null) tungguFile.onReceiveValue(null);
                tungguFile = cb;
                tungguParams = p;
                if (butuhKamera(p) && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, IZIN_KAMERA);
                } else {
                    bukaPemilih();
                }
                return true;
            }
        });

        web.setDownloadListener((url, ua, cd, mime, len) -> {
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                String nama = URLUtil.guessFileName(url, cd, mime);
                r.setMimeType(mime);
                r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, nama);
                ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(this, "Download " + nama, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                bukaLuar(Uri.parse(url));
            }
        });

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(AWAL);
    }

    /** Link ke luar website (WhatsApp, telepon, maps, dll) dibuka di aplikasinya sendiri. */
    private boolean bukaLuar(Uri u) {
        String h = u.getHost() == null ? "" : u.getHost();
        boolean webSendiri = ("https".equals(u.getScheme()) || "http".equals(u.getScheme()))
                && (h.equals(HOST) || h.endsWith("." + HOST));
        if (webSendiri) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Nggak ada aplikasi buat buka link ini", Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    private boolean butuhKamera(WebChromeClient.FileChooserParams p) {
        for (String t : p.getAcceptTypes()) if (t != null && t.startsWith("image")) return true;
        return false;
    }

    private void bukaPemilih() {
        WebChromeClient.FileChooserParams p = tungguParams;
        Intent pilih = new Intent(Intent.ACTION_GET_CONTENT);
        pilih.addCategory(Intent.CATEGORY_OPENABLE);
        String[] jenis = p.getAcceptTypes();
        String mime = jenis.length > 0 && jenis[0] != null && !jenis[0].isEmpty() ? jenis[0] : "*/*";
        if (mime.startsWith(".")) mime = "*/*";
        pilih.setType(mime);
        if (p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
            pilih.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);

        ArrayList<Intent> tambahan = new ArrayList<>();
        fotoKamera = null;
        if (butuhKamera(p) && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            try {
                File dir = new File(getCacheDir(), "kamera");
                dir.mkdirs();
                File f = new File(dir, "foto-" + System.currentTimeMillis() + ".jpg");
                fotoKamera = FileProvider.getUriForFile(this, "com.puncakgovillas.admin.files", f);
                Intent kam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                kam.putExtra(MediaStore.EXTRA_OUTPUT, fotoKamera);
                kam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                tambahan.add(kam);
            } catch (Exception ignored) {
                fotoKamera = null;
            }
        }
        Intent c = Intent.createChooser(pilih, "Pilih foto / file");
        c.putExtra(Intent.EXTRA_INITIAL_INTENTS, tambahan.toArray(new Intent[0]));
        try {
            startActivityForResult(c, PILIH_FILE);
        } catch (ActivityNotFoundException e) {
            tungguFile.onReceiveValue(null);
            tungguFile = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] hasil) {
        if (code == IZIN_KAMERA && tungguFile != null) bukaPemilih();
    }

    @Override
    protected void onActivityResult(int code, int res, Intent data) {
        if (code != PILIH_FILE || tungguFile == null) { super.onActivityResult(code, res, data); return; }
        Uri[] hasil = null;
        if (res == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                hasil = new Uri[n];
                for (int i = 0; i < n; i++) hasil[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                hasil = new Uri[]{data.getData()};
            } else if (fotoKamera != null) {
                hasil = new Uri[]{fotoKamera};   // foto dari kamera
            }
        }
        tungguFile.onReceiveValue(hasil);
        tungguFile = null;
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
