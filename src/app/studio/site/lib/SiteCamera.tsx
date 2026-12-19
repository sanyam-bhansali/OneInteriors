'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The camera inside the site app (18 Dec 2026).
 *
 * `<input capture>` hands the photo to the phone's own camera app. On a phone
 * short of memory Android then closes our app behind it, and on the way back
 * the photo and everything typed are gone ("Unable to complete previous
 * operation due to low memory"). Here the picture is taken in the page
 * itself, so the app never goes to the background.
 *
 * When the browser gives no camera (permission refused, an old browser), the
 * supervisor can still use the phone's camera, as before.
 */

const WORDS = {
  take: { en: 'Take photo', hi: 'फ़ोटो लें', mr: 'फोटो घ्या' },
  close: { en: 'Close', hi: 'बंद करें', mr: 'बंद करा' },
  starting: { en: 'Opening the camera…', hi: 'कैमरा खुल रहा है…', mr: 'कॅमेरा उघडत आहे…' },
  none: {
    en: 'The camera did not open here. Allow the camera for this app, or use the phone camera.',
    hi: 'कैमरा यहाँ नहीं खुला। इस ऐप को कैमरा की अनुमति दें, या फ़ोन का कैमरा इस्तेमाल करें।',
    mr: 'कॅमेरा इथे उघडला नाही. या ॲपला कॅमेऱ्याची परवानगी द्या, किंवा फोनचा कॅमेरा वापरा.',
  },
  phone: { en: 'Use the phone camera', hi: 'फ़ोन का कैमरा इस्तेमाल करें', mr: 'फोनचा कॅमेरा वापरा' },
} as const;

const MAX_EDGE = 1600;

export function canUseSiteCamera(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

export function SiteCamera({
  lang,
  onShot,
  onPhoneCamera,
  onClose,
}: {
  lang: string;
  /** One photo, as a JPEG file. The camera stays open for the next one only if the caller keeps it open. */
  onShot: (file: File) => void;
  /** Fall back to the phone's own camera app. */
  onPhoneCamera: () => void;
  onClose: () => void;
}) {
  const w = (k: keyof typeof WORDS) => WORDS[k][(lang as 'en' | 'hi' | 'mr') in WORDS[k] ? (lang as 'en' | 'hi' | 'mr') : 'en'];
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<'starting' | 'live' | 'failed'>('starting');
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let gone = false;
    const start = async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        setState('live');
      } catch {
        if (!gone) setState('failed');
      }
    };
    void start();
    return () => {
      gone = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, []);

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, MAX_EDGE / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return setState('failed');
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    canvas.toBlob(
      (blob) => {
        if (!blob) return setState('failed');
        onShot(new File([blob], `site-${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
      },
      'image/jpeg',
      0.85,
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={w('take')} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: '#000', display: 'flex', flexDirection: 'column' }}>
      <video ref={video} playsInline muted autoPlay style={{ flex: 1, minHeight: 0, width: '100%', objectFit: 'contain', background: '#000', opacity: flash ? 0.3 : 1 }} />
      {state !== 'live' ? (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', color: '#fff', fontSize: 16 }}>
          {state === 'starting' ? (
            <span>{w('starting')}</span>
          ) : (
            <div style={{ display: 'grid', gap: 16, maxWidth: 320 }}>
              <span>{w('none')}</span>
              <button type="button" onClick={onPhoneCamera} className="st-big" style={{ minHeight: 52, fontSize: 15, borderRadius: 14 }}>
                {w('phone')}
              </button>
            </div>
          )}
        </div>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '16px 20px calc(16px + env(safe-area-inset-bottom))', background: '#000' }}>
        <button type="button" onClick={onClose} style={{ minWidth: 72, minHeight: 44, color: '#fff', background: 'transparent', border: 0, fontSize: 16 }}>
          {w('close')}
        </button>
        <button
          type="button"
          onClick={take}
          disabled={state !== 'live'}
          aria-label={w('take')}
          style={{ width: 72, height: 72, borderRadius: '50%', border: '4px solid #fff', background: state === 'live' ? '#fff' : '#555', boxShadow: 'inset 0 0 0 4px #000' }}
        />
        <button type="button" onClick={onPhoneCamera} style={{ minWidth: 72, minHeight: 44, color: '#fff', background: 'transparent', border: 0, fontSize: 13 }}>
          {w('phone')}
        </button>
      </div>
    </div>
  );
}
