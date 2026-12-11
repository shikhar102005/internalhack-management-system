import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';

interface MaintenancePhotoPickerProps {
  photo: File | null;
  onChange: (file: File | null) => void;
}

export function MaintenancePhotoPicker({ photo, onChange }: MaintenancePhotoPickerProps) {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewRef = useRef<HTMLImageElement | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');

  useEffect(() => {
    const preview = previewRef.current;
    if (!photo || !preview) return;
    const url = URL.createObjectURL(photo);
    preview.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo, cameraOpen]);

  function stopCameraStream() {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
  }

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraOpen]);

  async function handleOpenCamera() {
    setCameraError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch {
      setCameraError('Camera access unavailable; opening device photo capture.');
      cameraInputRef.current?.click();
    }
  }

  function handleCaptureFrame() {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const captured = new File([blob], `maintenance-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        onChange(captured);
        stopCameraStream();
      },
      'image/jpeg',
      0.9
    );
  }

  function handleClear() {
    onChange(null);
    if (galleryInputRef.current) galleryInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  return (
    <div className="dash-form">
      <div className="dash-row" style={{ flexWrap: 'wrap' }}>
        <label className="dash-button" style={{ cursor: 'pointer' }}>
          <ImagePlus aria-hidden="true" />
          <span>From Gallery (optional)</span>
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Choose maintenance photo from gallery"
            onChange={(e) => onChange(e.target.files?.[0] ?? null)}
            className="sr-only"
          />
        </label>

        <button
          type="button"
          onClick={() => void handleOpenCamera()}
          className="dash-button"
        >
          <Camera aria-hidden="true" />
          <span>Take Photo</span>
        </button>

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          aria-label="Capture maintenance photo with camera"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
          className="sr-only"
        />

        {photo && (
          <button
            type="button"
            aria-label="Remove selected photo"
            onClick={handleClear}
            className="dash-button"
          >
            <X aria-hidden="true" />
            <span>Remove ({photo.name})</span>
          </button>
        )}
      </div>

      {cameraError && <p className="dash-meta">{cameraError}</p>}

      {cameraOpen && (
        <div className="dash-card dash-form">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="max-h-56 w-full bg-black object-contain"
          />
          <div className="dash-row">
            <button
              type="button"
              onClick={handleCaptureFrame}
              className="dash-button dash-primary"
            >
              <Camera aria-hidden="true" />
              <span>Capture Photo</span>
            </button>
            <button
              type="button"
              onClick={stopCameraStream}
              className="dash-button"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {photo && !cameraOpen && (
        <div className="dash-card dash-row">
          <img
            ref={previewRef}
            alt="Selected maintenance issue preview"
            className="h-12 w-12 border-2 border-[#111] object-cover"
          />
          <span className="dash-meta truncate">{photo.name}</span>
        </div>
      )}
    </div>
  );
}
