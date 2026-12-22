import { useEffect, useState } from 'react';
import { File, Music } from 'lucide-react';

function normalizeSafeMediaUrl(uri: string): string | null {
  const trimmed = uri.trim();
  if (trimmed.startsWith('ipfs://')) {
    const cid = trimmed.slice('ipfs://'.length).replace(/^ipfs\//, '');
    return cid ? `https://ipfs.io/ipfs/${cid}` : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export function getProxiedMediaUrl(uri: string): string | null {
  const trimmed = uri.trim();
  if (trimmed.startsWith('ipfs://')) {
    const cid = trimmed.slice('ipfs://'.length).replace(/^ipfs\//, '').trim();
    return cid ? `/api/media?url=${encodeURIComponent(`ipfs://${cid}`)}` : null;
  }
  const safe = normalizeSafeMediaUrl(trimmed);
  if (!safe) return null;
  return `/api/media?url=${encodeURIComponent(safe)}`;
}

function getMediaKind(uri: string): 'image' | 'audio' | 'file' {
  const clean = uri.split('?')[0]?.split('#')[0]?.toLowerCase() ?? '';
  if (/\.(png|jpe?g|gif|webp|bmp)$/.test(clean)) return 'image';
  if (/\.(mp3|wav|ogg|m4a|flac)$/.test(clean)) return 'audio';
  return 'file';
}

const PROBED_KIND_CACHE = new Map<string, 'image' | 'audio' | 'file'>();

interface NftPreviewProps {
  uri: string;
  alt: string;
  className?: string;
}

export function NftPreview({ uri, alt, className = '' }: NftPreviewProps) {
  const [failed, setFailed] = useState(false);
  const proxiedUrl = getProxiedMediaUrl(uri);
  const extKind = getMediaKind(uri);
  const [probedKind, setProbedKind] = useState<'image' | 'audio' | 'file' | null>(() =>
    proxiedUrl && extKind === 'file' ? (PROBED_KIND_CACHE.get(proxiedUrl) ?? null) : null,
  );

  useEffect(() => {
    setFailed(false);
    if (!proxiedUrl || extKind !== 'file') {
      setProbedKind(null);
      return;
    }
    const cached = PROBED_KIND_CACHE.get(proxiedUrl);
    if (cached) {
      setProbedKind(cached);
      return;
    }
    setProbedKind(null);
    let active = true;
    void fetch(proxiedUrl, { method: 'HEAD' })
      .then((res) => {
        if (!active) return;
        const ct = res.ok ? (res.headers.get('content-type')?.toLowerCase() ?? '') : '';
        const resolved = ct.startsWith('image/') ? 'image' : ct.startsWith('audio/') ? 'audio' : 'file';
        if (res.ok) PROBED_KIND_CACHE.set(proxiedUrl, resolved);
        setProbedKind(resolved);
      })
      .catch(() => {
        if (active) setProbedKind('file');
      });
    return () => {
      active = false;
    };
  }, [proxiedUrl, extKind]);

  if (proxiedUrl && extKind === 'file' && probedKind === null && !failed) {
    return (
      <div
        className={`flex aspect-square w-full animate-pulse items-center justify-center rounded-xl bg-stone-200 dark:bg-stone-800 ${className}`}
      />
    );
  }

  const kind = extKind !== 'file' ? extKind : (probedKind ?? 'file');

  if (!proxiedUrl || kind === 'file' || failed) {
    return (
      <div
        className={`flex aspect-square w-full items-center justify-center rounded-xl bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500 ${className}`}
      >
        <File className="h-12 w-12" />
      </div>
    );
  }

  if (kind === 'audio') {
    return (
      <div
        className={`flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-xl bg-linear-to-br from-amber-100 to-stone-100 p-3 dark:from-amber-950/60 dark:to-stone-800 ${className}`}
      >
        <Music className="h-10 w-10 text-amber-700 dark:text-amber-400" />
        <audio controls preload="none" src={proxiedUrl} onError={() => setFailed(true)} className="w-full" />
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-square w-full overflow-hidden rounded-xl bg-stone-100 dark:bg-stone-800 ${className}`}
    >
      <img
        src={proxiedUrl}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </div>
  );
}

export { normalizeSafeMediaUrl };
