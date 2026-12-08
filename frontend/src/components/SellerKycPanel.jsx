import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ShieldCheck, Upload, RefreshCw } from 'lucide-react';
import { uploadMediaFile } from '../engines/apiClient.js';

/**
 * SOP Phase 1 Step 1: 雙重 KYC 與活體辨識驗證
 * - Upload Business Registration + Responsible Person ID + Tax ID (統編)
 * - Front-camera live webcam capture with random 4-digit liveness challenge
 */
export default function SellerKycPanel({ seller, onCompleteKyc }) {
  const [taxId, setTaxId] = useState(seller.taxId || '');
  const [bizDoc, setBizDoc] = useState(null);
  const [idCardDoc, setIdCardDoc] = useState(null);
  const [challengeCode, setChallengeCode] = useState(() =>
    String(Math.floor(1000 + Math.random() * 9000))
  );
  const [livenessActionDone, setLivenessActionDone] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [liveSnapshot, setLiveSnapshot] = useState(null);

  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const startFrontCamera = async () => {
    setCameraError('');
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        '目前瀏覽器不支援即時相機 API。依防偽規範，活體驗證強制使用鏡頭實拍（不支援從相簿上傳），請改用 HTTPS 瀏覽器並接上攝影機。'
      );
      setCameraActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err) {
      setCameraError(
        `無法開啟前置鏡頭（${err.message || '未授權或無鏡頭'}）。依防偽規範，活體自拍強制透過鏡頭即時拍攝，不支援從相簿上傳照片，請允許瀏覽器權限後重試。`
      );
      setCameraActive(false);
    }
  };

  useEffect(() => {
    if (!seller.kycVerified && !liveSnapshot) {
      startFrontCamera();
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [seller.kycVerified]);

  const captureLivenessFrame = () => {
    if (!videoRef.current || !cameraActive) return;
    const vw = videoRef.current.videoWidth || 640;
    const vh = videoRef.current.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(videoRef.current, 0, 0, vw, vh);
    // Stamp verification challenge & timestamp onto snapshot
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, vh - 36, vw, 36);
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(
      `eKYC LIVE | CODE:${challengeCode} | ${new Date().toISOString()}`,
      12,
      vh - 13
    );
    setLiveSnapshot(canvas.toDataURL('image/jpeg', 0.85));
    setLivenessActionDone(true);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (taxId.trim() && !/^\d{8}$/.test(taxId.trim())) {
      alert('若有填寫公司統一編號，請輸入正確的 8 碼數字（個人賣家可留空）');
      return;
    }
    if (!idCardDoc) {
      alert('請上傳身分證件（營業登記證明為選填）');
      return;
    }
    if (!liveSnapshot) {
      alert('請先完成前置鏡頭活體辨識擷取');
      return;
    }
    onCompleteKyc(seller.id, {
      taxId: taxId.trim(),
      bizDocUrl: bizDoc?.url || '',
      idCardDocUrl: idCardDoc.url,
      liveSnapshot,
      challengeCode,
      verifiedAt: new Date().toISOString(),
    });
  };

  if (seller.kycVerified) {
    return (
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-emerald-900">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <div>
            <div className="font-bold text-sm">✅ 雙重 eKYC 與活體辨識驗證已通過</div>
            <div className="text-emerald-700 mt-0.5">
              統一編號：{seller.taxId || '個人賣家（未登記統編）'} ・ 活體隨機驗證碼：{seller.kycData?.challengeCode} ・ 已解鎖商品上架權限
            </div>
          </div>
        </div>
        {seller.kycData?.liveSnapshot && (
          <img
            src={seller.kycData.liveSnapshot}
            alt="eKYC 活體快照"
            className="w-16 h-12 object-cover rounded-lg border border-emerald-300"
          />
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white rounded-2xl border-2 border-amber-300 p-5 space-y-4 shadow-sm text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-amber-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              第一階段：雙重 KYC 與前置鏡頭活體辨識驗證（未驗證前鎖定商品上架）
            </h3>
            <p className="text-slate-500">
              請上傳身分證件並開啟前置鏡頭讀出隨機 4 位數完成活體採樣（公司統編與營業登記證明為選填，非企業賣家可免附）
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">
          尚未驗證
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block font-semibold text-slate-700 mb-1">公司統一編號（選填，8 碼）</label>
          <input
            type="text"
            maxLength={8}
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
            placeholder="個人賣家可留空；例如 24581920"
            className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
          />
        </div>

        <div>
          <label className="block font-semibold text-slate-700 mb-1">營業登記證明文件（選填）</label>
          <label className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
            <Upload className="w-4 h-4 text-sky-600" />
            <span className="truncate">{bizDoc ? `✅ ${bizDoc.name}` : '點擊上傳營業登記（選填）'}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => setBizDoc(await uploadMediaFile(e.target.files?.[0]))}
            />
          </label>
        </div>

        <div>
          <label className="block font-semibold text-slate-700 mb-1">身分證件 *</label>
          <label className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
            <Upload className="w-4 h-4 text-sky-600" />
            <span className="truncate">{idCardDoc ? `✅ ${idCardDoc.name}` : '點擊上傳身分證件'}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => setIdCardDoc(await uploadMediaFile(e.target.files?.[0]))}
            />
          </label>
        </div>
      </div>

      {/* Front Camera Liveness Widget */}
      <div className="bg-slate-900 text-slate-100 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-bold text-sky-400">📷 前置鏡頭活體動作驗證：</span>
            請轉動臉部並大聲讀出隨機驗證碼
            <span className="ml-2 px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono font-extrabold text-sm">
              {challengeCode}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setChallengeCode(String(Math.floor(1000 + Math.random() * 9000)))}
            className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 換一組數字
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4">
          <div className="w-full sm:w-64 h-44 bg-black rounded-xl border border-slate-700 overflow-hidden flex items-center justify-center">
            {liveSnapshot ? (
              <img src={liveSnapshot} alt="活體擷取" className="w-full h-full object-cover" />
            ) : (
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
            )}
            {!cameraActive && !liveSnapshot && (
              <span className="text-slate-400 text-xs px-3 text-center">
                尚未開啟前置鏡頭
              </span>
            )}
          </div>

          <div className="flex-1 space-y-2 w-full">
            {cameraError && (
              <div className="p-2.5 rounded-lg bg-rose-950 border border-rose-700 text-rose-200">
                {cameraError}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!cameraActive && !liveSnapshot && (
                <button
                  type="button"
                  onClick={startFrontCamera}
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-600 text-slate-950 font-bold inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> 開啟／重新開啟前置鏡頭
                </button>
              )}
              {cameraActive && (
                <button
                  type="button"
                  onClick={captureLivenessFrame}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold"
                >
                  ✅ 確認完成轉頭/讀數並擷取活體影像
                </button>
              )}
              {liveSnapshot && (
                <button
                  type="button"
                  onClick={() => {
                    setLiveSnapshot(null);
                    setLivenessActionDone(false);
                    startFrontCamera();
                  }}
                  className="px-3.5 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-semibold"
                >
                  🔄 重新開啟鏡頭重拍
                </button>
              )}
            </div>
            {livenessActionDone && (
              <div className="text-emerald-400 font-semibold">
                ✅ 活體影像已擷取並壓印驗證碼與時間戳記
              </div>
            )}
          </div>
        </div>
      </div>

      <button
        type="submit"
        className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm"
      >
        送出雙重 eKYC 與活體驗證並解鎖商品上架
      </button>
    </form>
  );
}
