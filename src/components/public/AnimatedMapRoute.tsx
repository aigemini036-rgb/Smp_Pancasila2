import React, { useState, useRef } from 'react';
import { motion, useInView } from 'motion/react';
import { MapPin, Navigation, Compass, Layers, Car } from 'lucide-react';

interface AnimatedMapRouteProps {
  address: string;
  phone: string;
}

export default function AnimatedMapRoute({ address }: AnimatedMapRouteProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isInView = useInView(containerRef, { once: true, margin: '-40px' });
  const [mapType, setMapType] = useState<'roadmap' | 'satellite'>('roadmap');
  const [isIframeLoaded, setIsIframeLoaded] = useState(false);

  // Exact Google Maps query embed for SMP Pancasila Ponokawan, Krian, Sidoarjo
  const mapEmbedUrl = mapType === 'satellite'
    ? 'https://maps.google.com/maps?q=SMP+Pancasila+Ponokawan+Krian+Sidoarjo&t=k&z=17&ie=UTF8&iwloc=B&output=embed'
    : 'https://maps.google.com/maps?q=SMP+Pancasila+Ponokawan+Krian+Sidoarjo&t=m&z=17&ie=UTF8&iwloc=B&output=embed';

  const googleMapsDirectionsUrl =
    'https://www.google.com/maps/dir/?api=1&destination=SMP+Pancasila+Ponokawan+Krian+Sidoarjo';

  const handleMapTypeChange = (type: 'roadmap' | 'satellite') => {
    if (type !== mapType) {
      setIsIframeLoaded(false);
      setMapType(type);
    }
  };

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0, y: 24 }}
      animate={isInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
      transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
      className="bg-slate-900 rounded-3xl p-5 sm:p-7 md:p-8 border border-slate-800 shadow-xl space-y-5 sm:space-y-6 text-white overflow-hidden relative"
    >
      {/* 
        ========================================================================
        HEADER: Peta & Titik Lokasi Resmi
        ========================================================================
      */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="inline-flex items-center gap-2 text-yellow-500 text-xs font-black uppercase tracking-wider mb-1">
            <Compass className="w-3.5 h-3.5 shrink-0" />
            <span>Peta & Titik Lokasi Resmi</span>
          </div>
          <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight">
            Akses Menuju SMP Pancasila
          </h3>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Map Layer Switcher (Standard vs Satellite) */}
          <div className="inline-flex items-center rounded-xl bg-slate-800/90 p-1 border border-slate-700 text-xs font-semibold">
            <button
              type="button"
              onClick={() => handleMapTypeChange('roadmap')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                mapType === 'roadmap'
                  ? 'bg-yellow-500 text-slate-950 font-bold shadow-xs'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Peta Jalan</span>
            </button>
            <button
              type="button"
              onClick={() => handleMapTypeChange('satellite')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                mapType === 'satellite'
                  ? 'bg-yellow-500 text-slate-950 font-bold shadow-xs'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Satelit</span>
            </button>
          </div>

          {/* Primary CTA: Real Turn-by-Turn Directions in Google Maps */}
          <a
            href={googleMapsDirectionsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-yellow-500 hover:bg-yellow-400 text-slate-950 font-bold text-xs transition-all shadow-md active:scale-95 shrink-0"
          >
            <Navigation className="w-3.5 h-3.5 shrink-0" />
            <span>Petunjuk Arah (Google Maps)</span>
          </a>
        </div>
      </div>

      {/* 
        ========================================================================
        CLEAN INTERACTIVE GOOGLE MAPS EMBED (Unobstructed Exact School Pin)
        ========================================================================
      */}
      <div className="relative w-full h-[360px] sm:h-[420px] md:h-[460px] rounded-2xl bg-slate-950 border border-slate-800 overflow-hidden shadow-inner">
        {/* Loading placeholder skeleton while iframe connects */}
        {!isIframeLoaded && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950 text-slate-400 gap-3">
            <div className="w-8 h-8 rounded-full border-2 border-yellow-500 border-t-transparent animate-spin" />
            <span className="text-xs font-mono">Memuat peta lokasi geografis...</span>
          </div>
        )}

        {/* Real Embedded Location Map */}
        <iframe
          key={mapType}
          title="Peta Geografis Lokasi SMP Pancasila Ponokawan Sidoarjo"
          src={mapEmbedUrl}
          onLoad={() => setIsIframeLoaded(true)}
          className="w-full h-full border-0 relative z-0"
          loading="lazy"
          allowFullScreen
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>

      {/* 
        ========================================================================
        REALISTIC ROAD ACCESS & NAVIGATION GUIDE
        Provides genuine geographical context along actual roads
        ========================================================================
      */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-yellow-400">
            <Car className="w-4 h-4 shrink-0 text-yellow-500" />
            <span>Dari Arah Sidoarjo / Surabaya</span>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            Melalui Bypass Krian atau Jl. Raya Trosobo, arahkan kendaraan ke pusat Krian, belok menuju Jl. Raya Ponokawan (±400m dari simpang jalan utama).
          </p>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-yellow-400">
            <Car className="w-4 h-4 shrink-0 text-yellow-500" />
            <span>Dari Arah Mojokerto / Tarik</span>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            Melewati Jalan Raya Surabaya-Mojokerto menuju Simpang Lima Krian, masuk ke koridor Jl. Raya Ponokawan dengan akses jalan beraspal halus.
          </p>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-yellow-400">
            <MapPin className="w-4 h-4 shrink-0 text-yellow-500" />
            <span>Patokan Lingkungan Sekolah</span>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            Dekat dengan Balai Desa Ponokawan, Masjid Jami Ponokawan, dan ±1.5 km dari Stasiun Kereta Api Krian.
          </p>
        </div>
      </div>

      {/* 
        ========================================================================
        ADDRESS PANEL: Full Address with Location Icon & Wrapping
        ========================================================================
      */}
      <div className="p-4 sm:p-5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs text-slate-300">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-xl bg-yellow-500/10 text-yellow-500 flex items-center justify-center shrink-0 border border-yellow-500/20 mt-0.5">
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-yellow-500 tracking-wider block">
              Alamat Resmi
            </span>
            <p className="text-white text-xs sm:text-sm font-medium mt-0.5 leading-relaxed">
              {address}
            </p>
          </div>
        </div>
        <div className="text-slate-400 text-[11px] md:text-right shrink-0 pl-11 md:pl-0 border-t md:border-t-0 border-slate-800/80 pt-2 md:pt-0 w-full md:w-auto">
          <span className="block font-semibold text-slate-300">Kecamatan Krian, Kabupaten Sidoarjo</span>
          <span className="block text-slate-500">Provinsi Jawa Timur 61262</span>
        </div>
      </div>
    </motion.div>
  );
}

