package com.muhammadrizwan.prosecurity;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

/** v3.3.7: TOTP QR scan — Camera2 preview + ZXing core decode, offline. */
public class QrScanActivity extends Activity {
    public static final String EXTRA_QR_TEXT = "qrText";
    private TextureView preview;
    private CameraDevice camera;
    private CameraCaptureSession session;
    private ImageReader reader;
    private HandlerThread thread;
    private Handler bg;
    private volatile boolean done;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        ScreenshotPolicy.apply(this);
        FrameLayout root = new FrameLayout(this);
        preview = new TextureView(this);
        root.addView(preview, new FrameLayout.LayoutParams(-1, -1));
        TextView hint = new TextView(this);
        hint.setText("Point camera at the 2FA QR code");
        hint.setTextColor(0xFFFFFFFF);
        hint.setTextSize(16);
        hint.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams hp = new FrameLayout.LayoutParams(-1, -2);
        hp.gravity = Gravity.BOTTOM;
        hp.bottomMargin = 64;
        root.addView(hint, hp);
        setContentView(root);
        if (checkSelfPermission(Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
        } else {
            startWhenReady();
        }
    }

    @Override public void onRequestPermissionsResult(int rc, String[] p, int[] g) {
        if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) startWhenReady();
        else {
            Toast.makeText(this, "Camera permission needed to scan QR", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private void startWhenReady() {
        if (preview.isAvailable()) openCamera();
        else preview.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            public void onSurfaceTextureAvailable(SurfaceTexture s, int w, int h) { openCamera(); }
            public void onSurfaceTextureSizeChanged(SurfaceTexture s, int w, int h) {}
            public boolean onSurfaceTextureDestroyed(SurfaceTexture s) { return true; }
            public void onSurfaceTextureUpdated(SurfaceTexture s) {}
        });
    }

    private void openCamera() {
        try {
            thread = new HandlerThread("qr");
            thread.start();
            bg = new Handler(thread.getLooper());
            CameraManager cm = (CameraManager) getSystemService(CAMERA_SERVICE);
            String id = null;
            for (String cid : cm.getCameraIdList()) {
                Integer facing = cm.getCameraCharacteristics(cid)
                        .get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    id = cid; break;
                }
            }
            if (id == null && cm.getCameraIdList().length > 0) id = cm.getCameraIdList()[0];
            reader = ImageReader.newInstance(1280, 720, ImageFormat.YUV_420_888, 2);
            reader.setOnImageAvailableListener(this::onFrame, bg);
            cm.openCamera(id, new CameraDevice.StateCallback() {
                public void onOpened(CameraDevice c) { camera = c; startSession(); }
                public void onDisconnected(CameraDevice c) { c.close(); }
                public void onError(CameraDevice c, int e) { c.close(); finish(); }
            }, bg);
        } catch (Exception e) {
            Toast.makeText(this, "Camera did not open", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private void startSession() {
        try {
            SurfaceTexture st = preview.getSurfaceTexture();
            st.setDefaultBufferSize(1280, 720);
            Surface previewSurface = new Surface(st);
            camera.createCaptureSession(
                    Arrays.asList(previewSurface, reader.getSurface()),
                    new CameraCaptureSession.StateCallback() {
                        public void onConfigured(CameraCaptureSession s) {
                            session = s;
                            try {
                                CaptureRequest.Builder req = camera.createCaptureRequest(
                                        CameraDevice.TEMPLATE_PREVIEW);
                                req.addTarget(previewSurface);
                                req.addTarget(reader.getSurface());
                                req.set(CaptureRequest.CONTROL_AF_MODE,
                                        CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                                s.setRepeatingRequest(req.build(), null, bg);
                            } catch (Exception ignored) {}
                        }
                        public void onConfigureFailed(CameraCaptureSession s) { finish(); }
                    }, bg);
        } catch (Exception e) { finish(); }
    }

    private void onFrame(ImageReader r) {
        Image img = null;
        try {
            img = r.acquireLatestImage();
            if (img == null || done) return;
            Image.Plane plane = img.getPlanes()[0];
            ByteBuffer buf = plane.getBuffer();
            int rowStride = plane.getRowStride();
            int w = img.getWidth(), h = img.getHeight();
            byte[] data = new byte[buf.remaining()];
            buf.get(data);
            // Repack rows without stride padding for ZXing.
            byte[] packed = new byte[w * h];
            for (int y = 0; y < h; y++)
                System.arraycopy(data, y * rowStride, packed, y * w, w);
            Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
            hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
            hints.put(DecodeHintType.POSSIBLE_FORMATS,
                    Collections.singletonList(com.google.zxing.BarcodeFormat.QR_CODE));
            QRCodeReader qr = new QRCodeReader();
            String text = null;
            for (boolean invert : new boolean[]{false, true}) {
                try {
                    PlanarYUVLuminanceSource src = new PlanarYUVLuminanceSource(
                            packed, w, h, 0, 0, w, h, false);
                    BinaryBitmap bmp = new BinaryBitmap(new HybridBinarizer(
                            invert ? src.invert() : src));
                    Result res = qr.decode(bmp, hints);
                    text = res.getText();
                    break;
                } catch (Exception ignored) {}
            }
            if (text != null && !text.isEmpty()) {
                done = true;
                Intent out = new Intent();
                out.putExtra(EXTRA_QR_TEXT, text);
                setResult(RESULT_OK, out);
                runOnUiThread(this::finish);
            }
        } catch (Exception ignored) {
        } finally {
            if (img != null) img.close();
        }
    }

    @Override protected void onDestroy() {
        done = true;
        try { if (session != null) session.close(); } catch (Exception ignored) {}
        try { if (camera != null) camera.close(); } catch (Exception ignored) {}
        try { if (reader != null) reader.close(); } catch (Exception ignored) {}
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }
}
