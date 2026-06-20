const multer = require('multer');

// LinkedIn accepts JPG/PNG/GIF. We also let users drop a WEBP and convert it
// downstream (sharp re-encodes to PNG/JPEG before upload). Anything else is
// rejected up front.
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

// 12MB request cap. Large/huge-resolution images are downscaled by sharp after
// this gate; the cap just stops absurd payloads from being buffered in memory.
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    cb(new Error('Unsupported image type. Use JPG, PNG, GIF or WEBP.'));
  },
});

/**
 * Single-image upload middleware (field name "image") with friendly error
 * mapping. Multer errors normally bubble to the global handler as 500s; here we
 * translate the common ones into 400s so the client gets a useful message.
 */
function uploadSingleImage(req, res, next) {
  multerUpload.single('image')(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Image is too large. Maximum size is 12MB.'
          : `Upload failed: ${err.message}`;
      return res.status(400).json({ success: false, message });
    }
    // Plain Error (e.g. fileFilter rejection) — surface its message.
    return res.status(400).json({ success: false, message: err.message || 'Upload failed.' });
  });
}

module.exports = { uploadSingleImage };
