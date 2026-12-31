package uk.caramel623.calibrewebreader;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "StorageDir")
public class StorageDirPlugin extends Plugin {

    @PluginMethod
    public void pickDirectory(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onDirectoryPicked");
    }

    @ActivityCallback
    public void onDirectoryPicked(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK
            || result.getData() == null
            || result.getData().getData() == null) {
            call.reject("cancelled");
            return;
        }
        Uri treeUri = result.getData().getData();
        try {
            getContext()
                .getContentResolver()
                .takePersistableUriPermission(
                    treeUri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                );
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
        ret.put("path", uriToPath(treeUri, true));
        call.resolve(ret);
    }

    static String uriToPath(Uri uri, boolean tree) {
        String docId = tree
            ? DocumentsContract.getTreeDocumentId(uri)
            : DocumentsContract.getDocumentId(uri);
        int colon = docId.indexOf(':');
        if (colon < 0) return docId;
        String volume = docId.substring(0, colon);
        String rest = docId.substring(colon + 1);
        String suffix = rest.isEmpty() ? "" : "/" + rest;
        if ("primary".equals(volume) || "home".equals(volume)) {
            return "/storage/emulated/0" + suffix;
        }
        return "/storage/" + volume + suffix;
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        String treeUriStr = call.getString("treeUri");
        String name = call.getString("name");
        String dataB64 = call.getString("data");
        if (treeUriStr == null || name == null || dataB64 == null) {
            call.reject("missing arguments");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri treeUri = Uri.parse(treeUriStr);
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
            try (
                Cursor cursor = resolver.query(
                    children,
                    new String[] {
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME
                    },
                    null,
                    null,
                    null
                )
            ) {
                while (cursor != null && cursor.moveToNext()) {
                    if (name.equals(cursor.getString(1))) {
                        Uri existing = DocumentsContract.buildDocumentUriUsingTree(
                            treeUri,
                            cursor.getString(0)
                        );
                        DocumentsContract.deleteDocument(resolver, existing);
                    }
                }
            }
            String mimeType = name.toLowerCase().endsWith(".pdf")
                ? "application/pdf"
                : "application/epub+zip";
            Uri newDoc = DocumentsContract.createDocument(
                resolver,
                children,
                mimeType,
                name
            );
            if (newDoc == null) {
                call.reject("createDocument failed");
                return;
            }
            try (OutputStream os = resolver.openOutputStream(newDoc, "wt")) {
                os.write(Base64.decode(dataB64, Base64.NO_WRAP));
            }
            JSObject ret = new JSObject();
            ret.put("uri", newDoc.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void createFile(PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.isEmpty()) name = "export.json";
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "onFileCreated");
    }

    @ActivityCallback
    public void onFileCreated(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK
            || result.getData() == null
            || result.getData().getData() == null) {
            call.reject("cancelled");
            return;
        }
        Uri uri = result.getData().getData();
        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        ret.put("path", uriToPath(uri, false));
        call.resolve(ret);
    }

    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        startActivityForResult(call, intent, "onFilePicked");
    }

    @ActivityCallback
    public void onFilePicked(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK
            || result.getData() == null
            || result.getData().getData() == null) {
            call.reject("cancelled");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("uri", result.getData().getData().toString());
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("missing uri");
            return;
        }
        try {
            DocumentsContract.deleteDocument(
                getContext().getContentResolver(),
                Uri.parse(uriStr)
            );
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void writeText(PluginCall call) {
        String uriStr = call.getString("uri");
        String text = call.getString("text");
        if (uriStr == null || text == null) {
            call.reject("missing arguments");
            return;
        }
        try (OutputStream os = getContext().getContentResolver().openOutputStream(Uri.parse(uriStr), "wt")) {
            os.write(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void readText(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("missing uri");
            return;
        }
        try (
            InputStream is = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
            ByteArrayOutputStream bos = new ByteArrayOutputStream()
        ) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            JSObject ret = new JSObject();
            ret.put("data", new String(bos.toByteArray(), java.nio.charset.StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        String treeUriStr = call.getString("treeUri");
        if (treeUriStr == null) {
            call.reject("missing treeUri");
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            Uri treeUri = Uri.parse(treeUriStr);
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
            org.json.JSONArray arr = new org.json.JSONArray();
            try (
                Cursor cursor = resolver.query(
                    children,
                    new String[] {
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_SIZE
                    },
                    null,
                    null,
                    null
                )
            ) {
                while (cursor != null && cursor.moveToNext()) {
                    JSObject file = new JSObject();
                    file.put(
                        "uri",
                        DocumentsContract.buildDocumentUriUsingTree(treeUri, cursor.getString(0)).toString()
                    );
                    file.put("name", cursor.getString(1));
                    if (!cursor.isNull(2)) file.put("size", cursor.getLong(2));
                    arr.put(file);
                }
            }
            JSObject ret = new JSObject();
            ret.put("files", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(
            Intent.EXTRA_MIME_TYPES,
            new String[] { "application/epub+zip", "application/pdf", "text/plain" }
        );
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "onFilesPicked");
    }

    @ActivityCallback
    public void onFilesPicked(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("cancelled");
            return;
        }
        try {
            java.util.List<Uri> uris = new java.util.ArrayList<>();
            if (result.getData().getClipData() != null) {
                android.content.ClipData clip = result.getData().getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            } else if (result.getData().getData() != null) {
                uris.add(result.getData().getData());
            }
            ContentResolver resolver = getContext().getContentResolver();
            org.json.JSONArray arr = new org.json.JSONArray();
            for (Uri uri : uris) {
                String name = uri.getLastPathSegment();
                try (
                    Cursor cursor = resolver.query(
                        uri,
                        new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME },
                        null,
                        null,
                        null
                    )
                ) {
                    if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
                }
                JSObject file = new JSObject();
                file.put("uri", uri.toString());
                file.put("name", name);
                arr.put(file);
            }
            JSObject ret = new JSObject();
            ret.put("files", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) {
            call.reject("missing uri");
            return;
        }
        try (
            InputStream is = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
            ByteArrayOutputStream bos = new ByteArrayOutputStream()
        ) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }
}
