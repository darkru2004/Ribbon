package kr.ribbonatelier.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** Only camera output files with an explicit, temporary URI grant are exposed. */
public final class PhotoProvider extends ContentProvider {
    static Uri create(Context context) throws IOException {
        File directory = new File(context.getCacheDir(), "camera");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Camera directory unavailable");
        File[] old = directory.listFiles();
        if (old != null) for (File file : old) {
            if (file.lastModified() < System.currentTimeMillis()-86400000L) file.delete();
        }
        File file = File.createTempFile("photo", ".jpg", directory);
        return new Uri.Builder().scheme("content").authority(context.getPackageName()+".camera")
            .appendPath(file.getName()).build();
    }

    private File resolve(Uri uri) {
        String name = uri.getLastPathSegment();
        if (uri.getPathSegments().size()!=1 || name==null || !name.matches("photo[0-9A-Za-z-]+\\.jpg"))
            throw new IllegalArgumentException("Invalid photo");
        return new File(new File(getContext().getCacheDir(),"camera"),name);
    }
    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "image/jpeg"; }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri,String[] columns,String s,String[] args,String order) {
        File file=resolve(uri);
        if(columns==null) columns=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor=new MatrixCursor(columns);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for(String column:columns) row.add(OpenableColumns.DISPLAY_NAME.equals(column)?file.getName():
            OpenableColumns.SIZE.equals(column)?Long.valueOf(file.length()):null);
        return cursor;
    }
    @Override public Uri insert(Uri u, ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
