import React, { useState, useEffect } from 'react';
import { X, Sliders } from 'lucide-react';

interface SizePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  aspectRatio: string;
  resolution: string;
  customSize?: string;
  onApply: (ratio: string, res: string, size: string) => void;
}

export type SizeTier = '1k' | '2k' | '4k';

export const COMMON_RATIOS = [
  { id: '1:1', label: '1:1' },
  { id: '3:2', label: '3:2' },
  { id: '2:3', label: '2:3' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '4:3', label: '4:3' },
  { id: '3:4', label: '3:4' },
  { id: '21:9', label: '21:9' },
];

export const SIZE_PRESETS: Record<string, Record<string, string>> = {
  '1k': {
    '1:1': '1024x1024',
    '3:2': '1536x1024',
    '2:3': '1024x1536',
    '16:9': '1280x720',
    '9:16': '720x1280',
    '4:3': '1024x768',
    '3:4': '768x1024',
    '21:9': '1280x544',
  },
  '2k': {
    '1:1': '2048x2048',
    '3:2': '2160x1440',
    '2:3': '1440x2160',
    '16:9': '2560x1440',
    '9:16': '1440x2560',
    '4:3': '2048x1536',
    '3:4': '1536x2048',
    '21:9': '2560x1088',
  },
  '4k': {
    '1:1': '2880x2880',
    '3:2': '3456x2304',
    '2:3': '2304x3456',
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '4:3': '3200x2400',
    '3:4': '2400x3200',
    '21:9': '3840x1600',
  },
};

export const SizePickerModal: React.FC<SizePickerModalProps> = ({
  isOpen,
  onClose,
  aspectRatio,
  resolution,
  customSize,
  onApply,
}) => {
  const [mode, setMode] = useState<'ratio' | 'custom'>('ratio');
  const [selectedRatio, setSelectedRatio] = useState(aspectRatio || '1:1');
  const [selectedTier, setSelectedTier] = useState<string>(resolution.toLowerCase() || '1k');
  const [customW, setCustomW] = useState<number>(1024);
  const [customH, setCustomH] = useState<number>(1024);

  useEffect(() => {
    if (isOpen) {
      setSelectedRatio(aspectRatio || '1:1');
      setSelectedTier(resolution.toLowerCase() || '1k');
      if (customSize && customSize.includes('x')) {
        const [w, h] = customSize.split('x').map(Number);
        if (w && h) {
          setCustomW(w);
          setCustomH(h);
        }
      }
    }
  }, [isOpen, aspectRatio, resolution, customSize]);

  if (!isOpen) return null;

  const currentSizeDisplay =
    mode === 'ratio'
      ? SIZE_PRESETS[selectedTier]?.[selectedRatio] || '1024x1024'
      : `${customW}x${customH}`;

  const handleConfirm = () => {
    if (mode === 'ratio') {
      const sizeStr = SIZE_PRESETS[selectedTier]?.[selectedRatio] || '1024x1024';
      onApply(selectedRatio, selectedTier, sizeStr);
    } else {
      // align custom to 16
      const round16 = (val: number) => Math.max(256, Math.round(val / 16) * 16);
      const rw = round16(customW || 1024);
      const rh = round16(customH || 1024);
      onApply(selectedRatio, selectedTier, `${rw}x${rh}`);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="relative w-full max-w-md glass-panel bg-slate-900/95 border border-white/10 rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-2xl space-y-4 sm:space-y-5 max-h-[92dvh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/5 pb-3">
          <div>
            <h3 className="text-base font-bold text-white tracking-wide">设置图像尺寸</h3>
            <p className="text-xs text-slate-400 font-mono mt-0.5">当前：{currentSizeDisplay}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Toggle Tabs */}
        <div className="grid grid-cols-2 p-1 bg-slate-950/80 rounded-xl border border-white/5">
          <button
            type="button"
            onClick={() => setMode('ratio')}
            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
              mode === 'ratio'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            按比例
          </button>
          <button
            type="button"
            onClick={() => setMode('custom')}
            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
              mode === 'custom'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            自定义宽高
          </button>
        </div>

        {mode === 'ratio' ? (
          <div className="space-y-4">
            {/* Resolution Tier */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-slate-400">基准分辨率</span>
              <div className="grid grid-cols-3 gap-2">
                {['1k', '2k', '4k'].map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setSelectedTier(tier)}
                    className={`py-2.5 rounded-xl border text-center text-xs font-bold transition-all ${
                      selectedTier === tier
                        ? 'border-brand-500 bg-brand-500/20 text-white shadow-sm shadow-brand-500/30'
                        : 'border-white/5 bg-slate-800/50 text-slate-400 hover:border-white/15'
                    }`}
                  >
                    {tier.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            {/* Aspect Ratios Grid */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-slate-400">图像比例</span>
              <div className="grid grid-cols-4 gap-2">
                {COMMON_RATIOS.map((item) => {
                  const [w, h] = item.id.split(':').map(Number);
                  const isHorizontal = w > h;
                  const isSquare = w === h;
                  const isSelected = selectedRatio === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedRatio(item.id)}
                      className={`p-2.5 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all ${
                        isSelected
                          ? 'border-brand-500 bg-brand-500/20 text-white shadow-sm shadow-brand-500/30'
                          : 'border-white/5 bg-slate-800/50 text-slate-400 hover:border-white/15'
                      }`}
                    >
                      <div className="flex h-5 w-5 items-center justify-center">
                        <div
                          className="border-[1.5px] border-current rounded-[3px] opacity-70"
                          style={{
                            width: isHorizontal || isSquare ? '100%' : `${(w / h) * 100}%`,
                            height: !isHorizontal || isSquare ? '100%' : `${(h / w) * 100}%`,
                          }}
                        />
                      </div>
                      <span className="text-xs font-semibold">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <span className="text-xs font-medium text-slate-400">输入具体像素值 (建议为 16 的倍数)</span>
            <div className="flex items-center gap-3">
              <div className="flex-1 space-y-1">
                <span className="text-[11px] text-slate-500">宽度 (Width)</span>
                <input
                  type="number"
                  step="16"
                  min="256"
                  max="4096"
                  value={customW}
                  onChange={(e) => setCustomW(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-brand-500 font-mono"
                />
              </div>
              <span className="text-slate-500 mt-5 font-bold">×</span>
              <div className="flex-1 space-y-1">
                <span className="text-[11px] text-slate-500">高度 (Height)</span>
                <input
                  type="number"
                  step="16"
                  min="256"
                  max="4096"
                  value={customH}
                  onChange={(e) => setCustomH(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-brand-500 font-mono"
                />
              </div>
            </div>
            <div className="text-[11px] text-slate-400 bg-slate-950/60 p-3 rounded-xl border border-white/5">
              提示：gpt-image-2 与主流生图模型支持最大 3840px 像素与长宽比限制，建议使用标准预设或 16 的倍数。
            </div>
          </div>
        )}

        {/* Selected preview bar */}
        <div className="rounded-xl bg-slate-950/80 border border-white/5 px-4 py-3 flex items-center justify-between">
          <span className="text-xs text-slate-400">将使用分辨率</span>
          <span className="font-mono text-base font-bold text-brand-300">
            {currentSizeDisplay}
          </span>
        </div>

        {/* Footer Actions */}
        <div className="flex gap-2 pt-2 border-t border-white/5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs font-bold transition-all shadow-md shadow-brand-600/30"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
};
