package id.regulabank.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import com.tom_roush.pdfbox.android.PDFBoxResourceLoader;
import com.tom_roush.pdfbox.pdmodel.PDDocument;
import com.tom_roush.pdfbox.text.PDFTextStripper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import android.webkit.WebView;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

public final class AppBridge {
    private static final String INDEX_FILE = ".search-index.txt";
    private static final int MAX_INDEX_CHARS = 6_000_000;
    private static final int MAX_QUERY_LENGTH = 160;

    private final Activity activity;
    private final File pdfRoot;

    AppBridge(Activity activity, WebView webView) {
        this.webView = webView;
        this.activity = activity;
        this.pdfRoot = new File(activity.getFilesDir(), "pdfs");
        PDFBoxResourceLoader.init(activity.getApplicationContext());
    }

    @JavascriptInterface
    public void copyText(String label, String text) {
        if (text == null || text.isEmpty()) return;
        activity.runOnUiThread(() -> {
            ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText(safeLabel(label), text));
                Toast.makeText(activity, "Sitasi disalin.", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @JavascriptInterface
    public void shareText(String title, String text) {
        if (text == null || text.isEmpty()) return;
        activity.runOnUiThread(() -> {
            Intent share = new Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, safeLabel(title))
                    .putExtra(Intent.EXTRA_TEXT, text);
            activity.startActivity(Intent.createChooser(share, "Bagikan ketentuan"));
        });
    }

    private synchronized int prepareOfflineIndex(String regulationId) {
        String safeId = sanitizeId(regulationId);
        if (safeId.isEmpty()) return 0;

        File directory = regulationDirectory(safeId);
        List<File> pdfs = listPdfs(directory);
        if (pdfs.isEmpty()) return 0;

        File index = new File(directory, INDEX_FILE);
        File partial = new File(directory, INDEX_FILE + ".part");
        int indexed = 0;
        int characters = 0;

        try (BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(
                new BufferedOutputStream(new FileOutputStream(partial)), StandardCharsets.UTF_8))) {
            writer.write("# NARADA offline PDF index\n");
            for (File pdf : pdfs) {
                if (characters >= MAX_INDEX_CHARS) break;
                try (PDDocument document = PDDocument.load(pdf)) {
                    if (document.isEncrypted()) continue;
                    PDFTextStripper stripper = new PDFTextStripper();
                    stripper.setSortByPosition(true);
                    String text = stripper.getText(document);
                    if (text == null || text.trim().isEmpty()) continue;
                    int remaining = MAX_INDEX_CHARS - characters;
                    if (text.length() > remaining) text = text.substring(0, remaining);
                    writer.write("\n# FILE: ");
                    writer.write(pdf.getName());
                    writer.write("\n");
                    writer.write(text);
                    characters += text.length();
                    indexed++;
                } catch (Exception ignored) {
                    // A damaged or image-only attachment must not prevent other PDFs from being indexed.
                }
            }
        } catch (IOException error) {
            if (partial.exists()) partial.delete();
            return 0;
        }

        if (indexed == 0) {
            partial.delete();
            return 0;
        }
        if (index.exists() && !index.delete()) {
            partial.delete();
            return 0;
        }
        if (!partial.renameTo(index)) {
            try {
                copyFile(partial, index);
            } catch (IOException error) {
                partial.delete();
                return 0;
            }
            partial.delete();
        }
        return indexed;
    }

    private final ExecutorService reader = Executors.newSingleThreadExecutor();
    private final WebView webView;
    private volatile int latest;
    private volatile boolean closed;

    void destroy() {
        closed = true;
        reader.shutdownNow();
    }

    /** Empty id searches the library. A selected id returns one bounded reading section. */
    @JavascriptInterface
    public void findText(int request, String id, String raw, int hit, int offset) {
        latest = request;
        if (closed || id == null || raw == null) return;
        String selected = sanitizeId(id);
        if (!id.isEmpty() && selected.isEmpty()) return;
        String query = raw.substring(0, Math.min(raw.length(), MAX_QUERY_LENGTH)).trim();
        reader.execute(() -> {
            if (closed || latest != request) return;
            JSONObject result = new JSONObject();
            JSONArray matches = new JSONArray();
            int searchable = 0, unavailable = 0;
            try {
                File[] directories = selected.isEmpty()
                        ? pdfRoot.listFiles(File::isDirectory) : new File[]{regulationDirectory(selected)};
                if (directories != null) for (File directory : directories) {
                    if (closed || latest != request) return;
                    String safeId = sanitizeId(directory.getName());
                    if (safeId.isEmpty()) continue;
                    List<File> pdfs = listPdfs(directory);
                    if (pdfs.isEmpty()) continue;
                    File index = new File(directory, INDEX_FILE);
                    if ((!index.isFile() || index.lastModified() < newestModified(pdfs))
                            && prepareOfflineIndex(safeId) == 0) {
                        unavailable++;
                        continue;
                    }
                    String text;
                    try {
                        text = readText(index);
                    } catch (IOException ignored) {
                        unavailable++;
                        continue;
                    }
                    searchable++;
                    PdfText.Passage part = PdfText.read(text, query, hit, offset);
                    if (part == null) continue;
                    JSONObject match = new JSONObject();
                    match.put("id", safeId);
                    match.put("count", part.count);
                    match.put("file", part.file);
                    if (selected.isEmpty()) {
                        int start = Math.max(0, part.mark - 70);
                        int end = Math.min(part.text.length(), part.mark + part.length + 120);
                        match.put("snippet", part.text.substring(start, end).trim());
                    } else {
                        match.put("text", part.text);
                        match.put("mark", part.mark);
                        match.put("length", part.length);
                        match.put("previous", part.previous);
                        match.put("next", part.next);
                        match.put("previousFile", part.previousFile);
                        match.put("nextFile", part.nextFile);
                    }
                    matches.put(match);
                }
                result.put("matches", matches);
                result.put("searchable", searchable);
                result.put("unavailable", unavailable);
            } catch (JSONException | RuntimeException ignored) {
                deliver(request, "null");
                return;
            }
            deliver(request, result.toString());
        });
    }

    private void deliver(int request, String json) {
        activity.runOnUiThread(() -> {
            if (closed || latest != request) return;
            String data = JSONObject.quote(json).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
            webView.evaluateJavascript("window.onReaderResult && window.onReaderResult("
                    + request + ", JSON.parse(" + data + "))", null);
        });
    }

    @JavascriptInterface
    public String getOfflineStorageStats() {
        StorageStats stats = collectStats(pdfRoot);
        JSONObject result = new JSONObject();
        try {
            result.put("bytes", stats.bytes);
            result.put("pdfFiles", stats.pdfFiles);
            result.put("indexFiles", stats.indexFiles);
            result.put("formattedBytes", formatBytes(stats.bytes));
        } catch (JSONException ignored) {
            return "{\"bytes\":0,\"pdfFiles\":0,\"indexFiles\":0,\"formattedBytes\":\"0 KB\"}";
        }
        return result.toString();
    }

    @JavascriptInterface
    public synchronized int clearOfflineData() {
        latest++;
        if (!pdfRoot.exists()) return 0;
        return deleteChildren(pdfRoot);
    }

    private File regulationDirectory(String regulationId) {
        String safeId = sanitizeId(regulationId);
        if (safeId.isEmpty()) return new File(pdfRoot, "__invalid__");
        return new File(pdfRoot, safeId);
    }

    private String sanitizeId(String value) {
        return SecurityPolicy.sanitizeRegulationId(value);
    }

    private String safeLabel(String value) {
        if (value == null || value.trim().isEmpty()) return "NARADA";
        return value.length() > 100 ? value.substring(0, 100) : value;
    }

    private List<File> listPdfs(File directory) {
        File[] files = directory.listFiles(file ->
                file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".pdf")
        );
        List<File> result = new ArrayList<>();
        if (files != null) Collections.addAll(result, files);
        result.sort(Comparator.comparing(File::getName, String.CASE_INSENSITIVE_ORDER));
        return result;
    }

    private long newestModified(List<File> files) {
        long newest = 0;
        for (File file : files) newest = Math.max(newest, file.lastModified());
        return newest;
    }

    private String readText(File file) throws IOException {
        StringBuilder output = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new BufferedInputStream(new FileInputStream(file)), StandardCharsets.UTF_8))) {
            char[] buffer = new char[8192];
            int read;
            while ((read = reader.read(buffer)) != -1 && output.length() < MAX_INDEX_CHARS) {
                int allowed = Math.min(read, MAX_INDEX_CHARS - output.length());
                output.append(buffer, 0, allowed);
            }
        }
        return output.toString();
    }

    private void copyFile(File source, File destination) throws IOException {
        try (BufferedInputStream input = new BufferedInputStream(new FileInputStream(source));
             BufferedOutputStream output = new BufferedOutputStream(new FileOutputStream(destination))) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
        }
    }

    private StorageStats collectStats(File file) {
        StorageStats stats = new StorageStats();
        if (!file.exists()) return stats;
        File[] files = file.listFiles();
        if (files == null) return stats;
        for (File child : files) {
            if (child.isDirectory()) {
                stats.add(collectStats(child));
            } else {
                stats.bytes += child.length();
                String name = child.getName().toLowerCase(Locale.ROOT);
                if (name.endsWith(".pdf")) stats.pdfFiles++;
                else if (INDEX_FILE.equals(name)) stats.indexFiles++;
            }
        }
        return stats;
    }

    private int deleteChildren(File directory) {
        int deleted = 0;
        File[] files = directory.listFiles();
        if (files == null) return 0;
        for (File file : files) {
            if (file.isDirectory()) deleted += deleteChildren(file);
            if (file.delete()) deleted++;
        }
        return deleted;
    }

    private String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double kilobytes = bytes / 1024.0;
        if (kilobytes < 1024) return String.format(Locale.US, "%.1f KB", kilobytes);
        return String.format(Locale.US, "%.1f MB", kilobytes / 1024.0);
    }

    private static final class StorageStats {
        long bytes;
        int pdfFiles;
        int indexFiles;

        void add(StorageStats other) {
            bytes += other.bytes;
            pdfFiles += other.pdfFiles;
            indexFiles += other.indexFiles;
        }
    }
}
