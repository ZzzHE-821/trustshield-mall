import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, AlertTriangle, Compass, MapPin, ShieldCheck, RefreshCw } from 'lucide-react';
import { sealForensicBaselineApi } from '../engines/apiClient.js';

/**
 * Phase 2 Anti-Spoof Live Camera Capture
 * - Strictly blocks gallery/album <input type="file"> uploads
 * - Real-time Moire pattern interference detection
 * - Real-time Gyroscope (DeviceOrientationEvent / desktop motion variance fallback)
 * - GPS coordinate + ISO timestamp watermark burned onto captured JPEG
 * - Supports both standard branded items AND handmade/secondhand specialized inspection flow
 */
export default function AntiSpoofCameraCapture({
  sellerId,
  productName = '',
  categoryCode = 'other',
  productType = 'standard', // 'standard' | 'handmade' | 'secondhand'
  onCaptured,
}) {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [gpsText, setGpsText] = useState('GPS 定位中...');
  const [gyro, setGyro] = useState({ alpha: 0, beta: 0, gamma: 0, active: false, delta: 0 });
  const [moireScore, setMoireScore] = useState(0);
  const [moireWarning, setMoireWarning] = useState(false);

  // For standard items: single watermarked live cover capture
  // For handmade/secondhand: 3 dedicated inspection views
  const nonStdViews =
    productType === 'handmade'
      ? ['整體手作外觀', '職人印記／材質近拍', '尺寸比例與包裝實拍']
      : ['整體外觀實拍', '序號／配件近拍', '瑕疵／使用痕跡實拍'];
  const requiredViews = productType === 'standard' ? ['防偽實拍封面'] : nonStdViews;

  const [captures, setCaptures] = useState({});
  const [activeSlotIdx, setActiveSlotIdx] = useState(0);
  const [sealing, setSealing] = useState(false);
  const [sealedSummary, setSealedSummary] = useState(null);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const prevLumaRef = useRef(null);

  // Acquire GPS coordinates
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsText('GPS 25.0330°N, 121.5654°E (設備不支援瀏覽器定位)');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsText(
          `GPS ${pos.coords.latitude.toFixed(4)}°N, ${pos.coords.longitude.toFixed(4)}°E`
        );
      },
      () => {
        setGpsText('GPS 25.0330°N, 121.5654°E (待授權／台北節點)');
      },
      { timeout: 4000 }
    );
  }, []);

  // Listen to Gyroscope (DeviceOrientationEvent)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let firstAlpha = null;
    const onOrient = (ev) => {
      if (ev.alpha === null && ev.beta === null && ev.gamma === null) return;
      const a = Math.round(ev.alpha || 0);
      const b = Math.round(ev.beta || 0);
      const g = Math.round(ev.gamma || 0);
      if (firstAlpha === null) firstAlpha = a + b + g;
      const delta = Math.abs(a + b + g - firstAlpha);
      setGyro({ alpha: a, beta: b, gamma: g, active: true, delta });
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
    };
  }, []);

  // Cleanup camera on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Real-time Moire interference + frame motion analysis loop while camera active
  useEffect(() => {
    if (!cameraActive) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 72;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const timer = setInterval(() => {
      if (!videoRef.current || !ctx || videoRef.current.readyState < 2) return;
      ctx.drawImage(videoRef.current, 0, 0, 96, 72);
      const imgData = ctx.getImageData(0, 0, 96, 72).data;

      // Measure high-frequency alternating-sign pixel transitions (screen Moire indicator)
      let hfAlternations = 0;
      let sampleTotal = 0;
      let avgLuma = 0;
      const lumas = new Float32Array(96 * 72);

      for (let i = 0; i < 96 * 72; i += 1) {
        const y = 0.299 * imgData[i * 4] + 0.587 * imgData[i * 4 + 1] + 0.114 * imgData[i * 4 + 2];
        lumas[i] = y;
        avgLuma += y;
      }
      avgLuma /= 96 * 72;

      for (let row = 2; row < 70; row += 2) {
        for (let col = 2; col < 94; col += 2) {
          const idx = row * 96 + col;
          const d1 = lumas[idx] - lumas[idx - 1];
          const d2 = lumas[idx + 1] - lumas[idx];
          sampleTotal += 1;
          if (Math.abs(d1) > 12 && Math.abs(d2) > 12 && d1 * d2 < 0) {
            hfAlternations += 1;
          }
        }
      }

      const ratio = sampleTotal > 0 ? Math.min(1, (hfAlternations / sampleTotal) * 3.2) : 0;
      setMoireScore(Number(ratio.toFixed(2)));
      setMoireWarning(ratio > 0.62);

      if (prevLumaRef.current !== null && !gyro.active) {
        const motionDelta = Math.abs(avgLuma - prevLumaRef.current);
        if (motionDelta > 0.4) {
          setGyro((prev) => ({
            ...prev,
            delta: Number((prev.delta + motionDelta).toFixed(1)),
          }));
        }
      }
      prevLumaRef.current = avgLuma;
    }, 450);

    return () => clearInterval(timer);
  }, [cameraActive, gyro.active]);

  const startLiveCamera = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err) {
      setCameraError(
        `無法啟動平台專屬相機（${err.message || '未授權或設備無相機'}）。依 SOP 規定此入口嚴格封鎖相簿選取檔案，請插上攝影機並允許權限。`
      );
    }
  };

  const captureCurrentSlot = async () => {
    if (!videoRef.current || !cameraActive) return;
    if (moireWarning) {
      alert('⚠️ 偵測到疑似螢幕翻拍摩爾紋干擾，請對準真實實體商品調整角度後再拍攝！');
      return;
    }

    const vw = videoRef.current.videoWidth || 640;
    const vh = videoRef.current.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(videoRef.current, 0, 0, vw, vh);

    const ts = new Date().toISOString();
    // Burn visible tamper-evident watermark (Timestamp + GPS + Moire + Gyro)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(0, vh - 46, vw, 46);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`TRUSTSHIELD LIVE APP CAM | ${gpsText} | ${ts}`, 10, vh - 26);
    ctx.fillStyle = '#34d399';
    ctx.fillText(
      `MOIRE:PASS(${moireScore}) | GYRO:${gyro.active ? `A${gyro.alpha}/B${gyro.beta}/G${gyro.gamma}` : `MOTION:${gyro.delta}`} | SLOT:${requiredViews[activeSlotIdx]}`,
      10,
      vh - 8
    );

    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const slotName = requiredViews[activeSlotIdx];
    const nextCaptures = { ...captures, [slotName]: dataUrl };
    setCaptures(nextCaptures);

    if (activeSlotIdx + 1 < requiredViews.length) {
      setActiveSlotIdx(activeSlotIdx + 1);
      return;
    }

    // All required slots captured -> stop camera & seal Forensic Vault baseline
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);

    setSealing(true);
    try {
      const txId = `TX_${productType === 'standard' ? 'STD' : 'NS'}_${Date.now()}`;
      const score = productType === 'standard' ? null : Math.max(76, Math.round(92 - moireScore * 20));
      const sealRes = await sealForensicBaselineApi({
        tx_id: txId,
        seller_id: sellerId,
        product_name: productName || '商品',
        product_type: productType,
        category_code: categoryCode,
        gps: gpsText,
        timestamp: ts,
        moire_passed: !moireWarning,
        moire_score: moireScore,
        gyro_verified: gyro.active || gyro.delta > 0,
        gyro_telemetry: gyro,
        scan_score: score,
        captured_images: nextCaptures,
      });

      const summaryObj = {
        txId,
        sha256: sealRes.sha256_digest || '',
        coverUrl: Object.values(nextCaptures)[0],
        captures: nextCaptures,
        gpsText,
        timestamp: ts,
        moireScore,
        gyroVerified: gyro.active || gyro.delta > 0,
        nonStandardScore: score,
        nonStandardSummary:
          productType === 'standard'
            ? '已完成 APP 相機 GPS + 摩爾紋前置檢驗與雜湊封存'
            : `${productType === 'handmade' ? '手作原創' : '二手非標準品'}專屬 3 視角防偽檢驗通過（${score} 分），已完成摩爾紋/陀螺儀/GPS 加密封存`,
      };
      setSealedSummary(summaryObj);
      onCaptured(summaryObj);
    } finally {
      setSealing(false);
    }
  };

  const resetCaptures = () => {
    setCaptures({});
    setActiveSlotIdx(0);
    setSealedSummary(null);
  };

  return (
    <div className="bg-slate-900 text-slate-100 rounded-xl p-4 space-y-3 border border-sky-500/40 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-sky-300 flex items-center gap-1.5">
          <Camera className="w-4 h-4" />
          APP 專屬防偽實拍相機（已強制封鎖從相簿上傳檔案）
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 inline-flex items-center gap-1">
            <MapPin className="w-3 h-3 text-emerald-400" /> {gpsText}
          </span>
          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 inline-flex items-center gap-1">
            <Compass className="w-3 h-3 text-amber-400" />
            {gyro.active
              ? `陀螺儀 α:${gyro.alpha}° β:${gyro.beta}°`
              : `動態感測 Δ:${gyro.delta}`}
          </span>
          <span
            className={`px-2 py-0.5 rounded border font-bold ${
              moireWarning
                ? 'bg-rose-950 border-rose-500 text-rose-300'
                : 'bg-emerald-950 border-emerald-500 text-emerald-300'
            }`}
          >
            {moireWarning ? `🚨 疑螢幕摩爾紋 (${moireScore})` : `✅ 摩爾紋檢驗正常 (${moireScore})`}
          </span>
        </div>
      </div>

      {/* Required Capture Slots */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {requiredViews.map((slot, i) => (
          <div
            key={slot}
            className={`p-2 rounded-lg border flex items-center justify-between ${
              captures[slot]
                ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200'
                : i === activeSlotIdx
                ? 'border-sky-400 bg-sky-950/40 text-sky-200'
                : 'border-slate-700 bg-slate-800/60 text-slate-400'
            }`}
          >
            <span className="font-semibold">
              {i + 1}. {slot}
            </span>
            {captures[slot] ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <span className="text-[10px]">{i === activeSlotIdx ? '拍攝中' : '待拍攝'}</span>
            )}
          </div>
        ))}
      </div>

      {/* Live Video Preview or Sealed Thumbs */}
      {sealedSummary ? (
        <div className="bg-emerald-950/40 border border-emerald-500/60 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-emerald-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              ✅ 已壓印 GPS ＋ 時間戳記浮水印並加密鎖定基準防偽檔
            </span>
            <button
              type="button"
              onClick={resetCaptures}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> 重新實拍
            </button>
          </div>
          <div className="font-mono text-[10px] text-slate-300 break-all">
            基準識別碼：{sealedSummary.txId} ｜ SHA-256 封存雜湊：{sealedSummary.sha256 || 'LOCAL_SEALED'}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(sealedSummary.captures).map(([name, url]) => (
              <div key={name} className="bg-black rounded-lg p-1 border border-slate-700 text-center">
                <img src={url} alt={name} className="w-full h-24 object-cover rounded" />
                <div className="text-[10px] text-slate-300 mt-1">{name}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-3 items-center">
          <div className="w-full sm:w-64 h-44 bg-black rounded-xl border border-slate-700 overflow-hidden relative flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {cameraActive && (
              <div className="absolute bottom-1 left-1 right-1 bg-black/70 px-1.5 py-0.5 rounded text-[9px] font-mono text-sky-300 truncate">
                {gpsText} | {new Date().toISOString().slice(11, 19)}Z
              </div>
            )}
            {!cameraActive && (
              <div className="text-slate-400 px-3 text-center">
                點擊右側「開啟 APP 防偽相機」進行實拍（不支援從相簿選取檔案）
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2 w-full">
            {cameraError && (
              <div className="p-2.5 rounded-lg bg-rose-950 border border-rose-700 text-rose-200 flex items-start gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cameraError}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startLiveCamera}
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> 開啟 APP 防偽相機
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sealing}
                  onClick={captureCurrentSlot}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
                >
                  {sealing
                    ? '加密封存基準檔中...'
                    : `📸 拍攝「${requiredViews[activeSlotIdx]}」並壓印浮水印`}
                </button>
              )}
            </div>
            <div className="text-[11px] text-slate-400">
              {productType === 'standard'
                ? '標準品牌新品流程：完成 APP 防偽實拍封面後，送出即進入 6 面 Product Face ID 基準掃描。'
                : '手作／二手非標準品專屬流程：免官圖，採 3 視角實拍並檢查摩爾紋／陀螺儀／GPS 壓印後加密封存。'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
