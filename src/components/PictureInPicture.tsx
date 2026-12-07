import React, { useRef } from 'react';
import { PipPosition } from '../types/news';
import { Upload, Camera } from 'lucide-react';
import { optimizeUploadedImage } from '../utils/imageOptimizer';

interface PictureInPictureProps {
  show: boolean;
  title: string;
  subtitle: string;
  tag: string;
  imageUrl: string;
  position?: PipPosition;
  onUploadImage?: (dataUrl: string) => void;
  className?: string;
}

export const PictureInPicture: React.FC<PictureInPictureProps> = ({
  show,
  title,
  subtitle,
  tag,
  imageUrl,
  position = 'top_right',
  onUploadImage,
  className = '',
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!show) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && onUploadImage) {
      try {
        const dataUrl = await optimizeUploadedImage(file, 960, 720, 0.88);
        if (dataUrl) onUploadImage(dataUrl);
      } catch (err) {
        console.warn('PiP overlay upload error:', err);
      }
    }
  };

  let posStyles = 'top-[74px] right-6 w-[340px]';
  let imageHeightClass = 'h-[175px]';
  if (position === 'top_left') {
    posStyles = 'top-[74px] left-6 w-[340px]';
    imageHeightClass = 'h-[175px]';
  } else if (position === 'corner_large') {
    posStyles = 'top-[74px] right-6 w-[410px]';
    imageHeightClass = 'h-[210px]';
  } else if (position === 'split_screen') {
    posStyles = 'top-[74px] right-6 w-[510px]';
    imageHeightClass = 'h-[310px]';
  }

  return (
    <div
      className={`absolute z-30 transition-all duration-500 ease-out transform ${posStyles} ${className}`}
    >
      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        onChange={handleFileUpload}
        className="hidden"
      />

      <div className="relative rounded-xl overflow-hidden shadow-2xl border-2 border-slate-700/80 bg-slate-900/95 backdrop-blur-md group">
        {/* Glow border ring */}
        <div className="absolute -inset-0.5 bg-gradient-to-r from-red-600 via-sky-500 to-indigo-600 rounded-xl opacity-40 blur-sm" />

        <div className="relative">
          {/* Main Visual Image Area */}
          <div className={`relative w-full ${imageHeightClass} bg-slate-950 overflow-hidden group/image`}>
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={title}
                className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                onError={(e) => {
                  (e.target as HTMLElement).style.display = 'none';
                }}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-slate-900">
                <Camera className="w-8 h-8 text-sky-400 mb-2" />
                <span className="text-xs text-white font-bold">Nessuna Immagine PiP</span>
                <span className="text-[10px] text-slate-400 mt-1">Carica una foto dal tuo computer</span>
              </div>
            )}

            {/* Dark gradient for text readability */}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent pointer-events-none" />

            {/* LIVE / TOPIC BADGE */}
            {tag && (
              <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded bg-red-600/95 text-white font-mono text-[10px] font-bold tracking-wider shadow-lg pointer-events-none">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                <span>{tag.toUpperCase()}</span>
              </div>
            )}

            {/* DIRECT PC UPLOAD BUTTON ON PiP */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="absolute top-2.5 right-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-600/90 hover:bg-sky-500 text-white font-mono text-[11px] font-bold shadow-lg transition-all border border-sky-400/30 backdrop-blur-xs cursor-pointer z-20 pointer-events-auto"
              title="Carica una foto dal tuo computer per il riquadro PiP"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Carica Foto PC</span>
            </button>
          </div>

          {/* LOWER CAPTION BAR */}
          <div className="px-3 py-2.5 bg-gradient-to-b from-slate-900 to-slate-950 border-t border-slate-800">
            <h4 className="text-white font-black text-sm tracking-wide uppercase line-clamp-1 drop-shadow">
              {title || 'IMMAGINE FOCUS'}
            </h4>
            {subtitle && (
              <p className="text-slate-200 text-xs mt-0.5 line-clamp-1 font-semibold">
                {subtitle}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
