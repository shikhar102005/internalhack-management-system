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

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded border border-[#3f3f4d] bg-black px-3 text-xs text-[#d4d4dc] hover:border-[#6e6e82] hover:text-white">
          <ImagePlus className="h-3.5 w-3.5 text-[#fdd633]" aria-hidden="true" />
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
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded border border-[#3f3f4d] bg-black px-3 text-xs text-[#d4d4dc] hover:border-[#6e6e82] hover:text-white"
        >
          <Camera className="h-3.5 w-3.5 text-[#4ca1fe]" aria-hidden="true" />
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
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded border border-[#3f3f4d] px-2.5 text-xs text-[#ff9aa2] hover:bg-[#2a0c10]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Remove ({photo.name})</span>
          </button>
        )}
      </div>

      {cameraError && <p className="text-[11px] text-[#fdd633]">{cameraError}</p>}

      {cameraOpen && (
        <div className="space-y-2 rounded border border-[#4ca1fe]/60 bg-black p-2.5">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="max-h-56 w-full rounded bg-black object-contain"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCaptureFrame}
              className="vitsy-btn inline-flex h-8 cursor-pointer items-center gap-1.5 rounded bg-[#4ca1fe] px-3 text-xs font-bold text-black hover:bg-[#6eb3ff]"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Capture Photo</span>
            </button>
            <button
              type="button"
              onClick={stopCameraStream}
              className="inline-flex h-8 cursor-pointer items-center rounded border border-[#3f3f4d] px-3 text-xs text-[#d4d4dc] hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {previewUrl && !cameraOpen && (
        <div className="flex items-center gap-2 rounded border border-[#272730] bg-black/60 p-2">
          <img
            src={previewUrl}
            alt="Selected maintenance issue preview"
            className="h-12 w-12 rounded object-cover"
          />
          <span className="truncate text-[11px] text-[#d4d4dc]">{photo?.name}</span>
        </div>
      )}
    </div>
  );
}
