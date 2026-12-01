import React, { useState, useEffect, useRef } from 'react';
import { 
  Sparkles, Upload, X, Copy, Download, Film, 
  Maximize2, RefreshCw, Layers, CheckCircle2, AlertCircle,
  Sliders, Square, Info, ChevronDown
} from 'lucide-react';
import { apiGenerate, apiMedia, downloadMedia, waitForImageTask } from '../api';
import { SizePickerModal, COMMON_RATIOS, SIZE_PRESETS } from './SizePickerModal';

interface ImageStudioProps {
  models?: string[];
  textToImageModel?: string;
  imageToImageModel?: string;
  userId?: number;
  userQuotaRemaining: number;
  quotaCost?: number;
  initialPrompt?: string;
  onRefreshUser: () => void;
  onSendToVideo: (imageUrl: string, prompt: string) => void;
  onRequireAuth?: () => void;
}

const PRESET_PROMPTS = [
  { label: '电商白底产品', prompt: '商业产品摄影，纯白极简背景，极柔和高级漫反射工作室灯光，超精细材质质感，8K大师级商业大片' },
  { label: '赛博朋克夜景', prompt: '赛博朋克霓虹未来都市，雨夜街道地面水洼反射，全息广告投影，微光流转，电影级色调，虚幻引擎5渲染' },
  { label: '写实肖像摄影', prompt: '近距离自然光女性写实肖像，眼神光细腻，微风拂动发丝，大光圈背景虚化，真实胶片颗粒感' },
  { label: '二次元插画', prompt: '唯美日系动漫场景，新海诚唯美治愈风格，蔚蓝天空流云与电线杆，微风拂过樱花树，色彩明亮纯净' },
  { label: '3D卡通概念', prompt: '可爱3D黏土风格盲盒角色，圆润造型，柔和明快色彩，皮克斯动画质感，精致微距光影' }
];

const DEFAULT_IMAGE_MODELS = ['gpt-image-2', 'gpt-image-2.5', 'grok-imagine-image-2.0'];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  models,
  textToImageModel = 'gpt-image-2',
  imageToImageModel = 'gpt-image-2',
  userId,
  userQuotaRemaining,
  quotaCost = 1,
  initialPrompt,
  onRefreshUser,
  onSendToVideo,
  onRequireAuth
}) => {
  const [modelChoices, setModelChoices] = useState<{ text?: string; image?: string }>({});
  useEffect(() => { setModelChoices({}); }, [userId]);

  const [prompt, setPrompt] = useState(() => {
    try {
      return localStorage.getItem('suberguo_image_prompt') || '';
    } catch {
      return '';
    }
  });

  const [aspectRatio, setAspectRatio] = useState(() => {
    try {
      return localStorage.getItem('suberguo_image_aspect_ratio') || '1:1';
    } catch {
      return '1:1';
    }
  });

  const [resolution, setResolution] = useState(() => {
    try {
      return localStorage.getItem('suberguo_image_resolution') || '1k';
    } catch {
      return '1k';
    }
  });

  const [customSize, setCustomSize] = useState<string>(() => {
    try {
      return localStorage.getItem('suberguo_image_custom_size') || '1024x1024';
    } catch {
      return '1024x1024';
    }
  });

  const [isSizeModalOpen, setIsSizeModalOpen] = useState(false);

  const [referenceImage, setReferenceImage] = useState<string | null>(() => {
    try {
      return localStorage.getItem('suberguo_image_ref') || null;
    } catch {
      return null;
    }
  });

  const [isUploading, setIsUploading] = useState(false);
  const availableModels = (models && models.length > 0) ? models : [];
  const imageMode = referenceImage ? 'image' : 'text';
  const defaultModel = referenceImage ? imageToImageModel : textToImageModel;
  const effectiveModel = modelChoices[imageMode] || (availableModels.includes(defaultModel) ? defaultModel : (availableModels[0] || ''));
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [generatedImage, setGeneratedImage] = useState<string | null>(() => {
    try {
      return localStorage.getItem('suberguo_image_result') || null;
    } catch {
      return null;
    }
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeTaskRef = useRef<string | null>(null);
  const cancelPendingRef = useRef(false);

  // Timer for elapsed generation seconds
  useEffect(() => {
    let timer: any = null;
    if (isGenerating) {
      setElapsedSeconds(0);
      const startTime = Date.now();
      timer = setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - startTime) / 1000));
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isGenerating]);

  // Sync state changes to localStorage
  useEffect(() => {
    if (initialPrompt) {
      setPrompt(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    try {
      if (prompt) {
        localStorage.setItem('suberguo_image_prompt', prompt);
      } else {
        localStorage.removeItem('suberguo_image_prompt');
      }
    } catch {}
  }, [prompt]);

  useEffect(() => {
    try {
      if (referenceImage) {
        localStorage.setItem('suberguo_image_ref', referenceImage);
      } else {
        localStorage.removeItem('suberguo_image_ref');
      }
    } catch {}
  }, [referenceImage]);

  useEffect(() => {
    try {
      localStorage.setItem('suberguo_image_aspect_ratio', aspectRatio);
      localStorage.setItem('suberguo_image_resolution', resolution);
      localStorage.setItem('suberguo_image_custom_size', customSize);
    } catch {}
  }, [aspectRatio, resolution, customSize]);

  useEffect(() => {
    try {
      if (generatedImage) {
        localStorage.setItem('suberguo_image_result', generatedImage);
      } else {
        localStorage.removeItem('suberguo_image_result');
      }
    } catch {}
  }, [generatedImage]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setErrorMsg(null);
    setCancelNotice(null);
    try {
      const res = await apiMedia.upload(file);
      setReferenceImage(res.url);
      try {
        localStorage.setItem('suberguo_image_ref', res.url);
      } catch {}
    } catch (err: any) {
      setErrorMsg(err.message || '上传参考图失败');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleGenerate = async () => {
    if (isUploading || isGenerating) return;
    if (!userId) {
      if (onRequireAuth) {
        onRequireAuth();
      } else {
        setErrorMsg('您尚未登录，请先点击右上角「登录/注册」账号后再生成图片');
      }
      return;
    }
    if (!prompt.trim()) {
      setErrorMsg('请输入描述提示词');
      return;
    }
    if (userQuotaRemaining <= 0) {
      setErrorMsg('您的 VIP 会员已到期或尚未开通，请点击右上角激活会员');
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setCancelNotice(null);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      const res = await apiGenerate.generateImage({
        prompt: prompt.trim(),
        model: effectiveModel,
        aspect_ratio: aspectRatio,
        resolution: resolution,
        size: customSize,
        reference_image: referenceImage || undefined
      }, abortController.signal);

      activeTaskRef.current = res.task_id;
      const final = res.status === 'processing' || res.status === 'pending' || res.status === 'queued'
        ? await waitForImageTask(res.task_id, abortController.signal)
        : res;
      if (final.status === 'cancelled') {
        setCancelNotice('任务已中止');
      } else if (final.result_url) {
        setGeneratedImage(final.result_url);
      } else {
        throw new Error('任务未返回图片地址');
      }
      onRefreshUser();
    } catch (err: any) {
      if (err.name === 'AbortError' || abortController.signal.aborted) {
        setCancelNotice(effectiveModel.toLowerCase().includes('muse') ? '任务已中止；上游可能仍在处理，结果将不再入库' : '已停止等待；请在作品库确认最终状态');
      } else {
        setErrorMsg(err.message || '生成图片失败');
      }
      onRefreshUser();
    } finally {
      setIsGenerating(false);
      abortControllerRef.current = null;
      activeTaskRef.current = null;
    }
  };

  const handleCancel = async () => {
    if (cancelPendingRef.current) return;
    const taskId = activeTaskRef.current;
    const controller = abortControllerRef.current;
    if (!taskId) {
      if (!effectiveModel.toLowerCase().includes('muse')) {
        controller?.abort();
        setCancelNotice('已停止等待；请在作品库确认最终状态');
      } else {
        setCancelNotice('正在提交任务，请等待任务编号返回后再中止');
      }
      return;
    }
    cancelPendingRef.current = true;
    try {
      const result = await apiGenerate.cancelTask(taskId);
      if (result.status === 'cancelled') {
        controller?.abort();
        setCancelNotice(result.message || '任务已中止');
      } else {
        setCancelNotice('任务已结束，正在获取最终结果');
      }
      onRefreshUser();
    } catch (err: any) {
      setErrorMsg(err.message || '中止失败，仍在查询任务状态');
    } finally {
      cancelPendingRef.current = false;
    }
  };

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 max-w-7xl mx-auto py-1 sm:py-4">
      {/* Left Control Panel (7 cols) */}
      <div className="lg:col-span-7 space-y-4 sm:space-y-6">
        <div className="glass-panel rounded-xl sm:rounded-2xl p-3.5 sm:p-6 shadow-xl space-y-4 sm:space-y-6">
          <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4">
            <div className="flex items-center gap-2 sm:gap-2.5">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-brand-400" />
              <h2 className="text-base sm:text-lg font-bold text-white tracking-wide">图片创作工坊</h2>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span className="font-mono text-[11px] text-slate-400">视觉创作引擎在线</span>
            </div>
          </div>

          {/* Prompt Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <label className="font-semibold flex items-center gap-1.5">
                <span>提示词 (Prompt)</span>
                <span className="text-red-400">*</span>
              </label>
              <div className="flex items-center gap-2">
                {prompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrompt('');
                      try {
                        localStorage.removeItem('suberguo_image_prompt');
                      } catch {}
                    }}
                    className="text-slate-500 hover:text-slate-300 text-[11px] transition-colors"
                  >
                    清空
                  </button>
                )}
                <span className="text-slate-500">{prompt.length} 字符</span>
              </div>
            </div>

            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="详细描述您想要生成的画面主体、风格、构图、光影及细节..."
              className="w-full bg-slate-900/90 border border-white/10 rounded-xl p-3 sm:p-3.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500 transition-all resize-none"
            />

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none flex-nowrap pt-1">
              <span className="text-[11px] text-slate-500 shrink-0 mr-1">灵感预设:</span>
              {PRESET_PROMPTS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setPrompt(p.prompt)}
                  className="shrink-0 px-2.5 py-1 rounded-md bg-slate-800/80 hover:bg-brand-500/20 text-slate-300 hover:text-brand-300 border border-white/5 text-[11px] transition-all whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Reference Image for Img2Img */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>参考底图 (可选，用于图生图)</span>
              </span>
              {referenceImage && (
                <button
                  onClick={() => setReferenceImage(null)}
                  className="text-red-400 hover:text-red-300 text-[11px] flex items-center gap-1"
                >
                  <X className="w-3 h-3" /> 移除参考图
                </button>
              )}
            </label>

            {referenceImage ? (
              <div className="relative w-32 h-32 rounded-xl overflow-hidden border border-brand-500/40 group">
                <img src={referenceImage} alt="Reference" className="w-full h-full object-cover" />
                <button
                  onClick={() => setReferenceImage(null)}
                  className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white hover:bg-red-600 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border border-dashed border-white/15 hover:border-brand-500/50 rounded-xl p-4 text-center cursor-pointer bg-slate-900/40 hover:bg-slate-900/80 transition-all flex flex-col items-center justify-center gap-1.5"
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept="image/*"
                  className="hidden"
                />
                <Upload className="w-5 h-5 text-slate-400" />
                <div className="text-xs text-slate-300 font-medium">
                  {isUploading ? '正在上传中...' : '点击或拖拽上传参考图 (JPG/PNG)'}
                </div>
                <div className="text-[10px] text-slate-500">将基于此图的结构与轮廓进行重绘与风格演变</div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="image-generation-model" className="text-xs font-semibold text-slate-300">
              {referenceImage ? '图生图模型' : '文生图模型'}
            </label>
            <div className="relative">
              <select id="image-generation-model" value={effectiveModel} disabled={isGenerating || isUploading || availableModels.length === 0}
                onChange={e => setModelChoices(previous => ({ ...previous, [imageMode]: e.target.value }))}
                style={{ colorScheme: 'dark' }}
                className="w-full appearance-none bg-slate-900 border border-white/10 rounded-xl p-2.5 pr-8 text-xs text-white focus:outline-none focus:border-brand-500 disabled:opacity-50">
                {availableModels.length > 0 ? (
                  availableModels.map(model => <option key={model} value={model}>{model}</option>)
                ) : (
                  <option value="" disabled>⚠️ 当前暂无开放的图片生成模型（已隐藏）</option>
                )}
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            </div>
            {availableModels.length === 0 ? (
              <p className="text-[11px] text-amber-400 font-medium">当前图片模型均已被管理员隐藏，暂不开放图片生成功能。</p>
            ) : (
              <p className="text-[11px] text-slate-500">可自由选择；文生图与图生图分别保留本次选择。</p>
            )}
          </div>

          {/* Aspect Ratio & Dimension Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300">图像比例与尺寸</label>
              <button
                type="button"
                onClick={() => setIsSizeModalOpen(true)}
                className="text-xs text-brand-400 hover:text-brand-300 flex items-center gap-1 font-medium transition-colors"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>详细尺寸设置 <span className="hidden sm:inline">(1K/2K/4K/自定义)</span></span>
              </button>
            </div>

            {/* Quick 8 Ratios */}
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 sm:gap-2">
              {COMMON_RATIOS.map((r) => {
                const [w, h] = r.id.split(':').map(Number);
                const isHorizontal = w > h;
                const isSquare = w === h;
                const isSelected = aspectRatio === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setAspectRatio(r.id);
                      const newSize = SIZE_PRESETS[resolution.toLowerCase()]?.[r.id] || '1024x1024';
                      setCustomSize(newSize);
                    }}
                    className={`p-1.5 sm:p-2 rounded-xl border text-center transition-all flex flex-col items-center justify-center gap-1 sm:gap-1.5 ${
                      isSelected
                        ? 'border-brand-500 bg-brand-500/15 text-white shadow-sm shadow-brand-500/30'
                        : 'border-white/5 bg-slate-900/60 text-slate-400 hover:border-white/20'
                    }`}
                  >
                    <div className="flex h-3.5 w-3.5 sm:h-4 sm:w-4 items-center justify-center">
                      <div
                        className="border-[1.5px] border-current rounded-[2px] opacity-70"
                        style={{
                          width: isHorizontal || isSquare ? '100%' : `${(w / h) * 100}%`,
                          height: !isHorizontal || isSquare ? '100%' : `${(h / w) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="text-[10px] sm:text-[11px] font-bold">{r.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cancel Notice Alert */}
          {cancelNotice && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{cancelNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCancelNotice(null)}
                className="text-amber-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Error Message Alert */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Generate / Stop Button Area */}
          {isGenerating ? (
            <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5">
              <button
                disabled
                className="flex-1 py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 bg-slate-800/90 border border-brand-500/30 text-brand-300 cursor-wait shadow-lg"
              >
                <RefreshCw className="w-4 h-4 animate-spin text-brand-400" />
                <span>AI 正在全力渲染生成中 ({elapsedSeconds}s)...</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="w-full sm:w-auto px-6 py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-1.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-white border border-rose-500/40 transition-all hover:scale-[1.02] shadow-lg shadow-rose-500/20 active:scale-95"
                title="立即停止当前生成"
              >
                <Square className="w-4 h-4 fill-current text-rose-400" />
                <span>停止生成</span>
              </button>
            </div>
          ) : (
            <button
              onClick={handleGenerate}
              disabled={isUploading || userQuotaRemaining <= 0 || availableModels.length === 0}
              className={`w-full py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-lg ${
                isUploading || userQuotaRemaining <= 0 || availableModels.length === 0
                  ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white shadow-brand-600/30 hover:shadow-brand-500/50 hover:scale-[1.01]'
              }`}
            >
              {availableModels.length === 0 ? (
                <>
                  <Sparkles className="w-4 h-4 text-slate-500" />
                  <span>暂无可用图片模型（已被管理员隐藏）</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>立即生成图片</span>
                  <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 text-xs font-semibold text-amber-300 border border-amber-500/30">
                    ⚡ VIP畅享 · 无限制
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Right Result Preview (5 cols) */}
      <div className="lg:col-span-5 space-y-4">
        <div className="glass-panel rounded-xl sm:rounded-2xl p-3.5 sm:p-6 shadow-xl h-full flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4 mb-3 sm:mb-4">
              <h3 className="text-sm font-bold text-slate-200">创作结果预览</h3>
              {generatedImage && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> 生成成功
                </span>
              )}
            </div>

            {/* Display Area */}
            <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-slate-950/80 border border-white/10 flex items-center justify-center group">
              {generatedImage ? (
                <>
                  <img
                    src={generatedImage}
                    alt="Generated Preview"
                    className="w-full h-full object-contain"
                  />
                  {/* Hover Overlay */}
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                    <a
                      href={generatedImage}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2.5 rounded-xl bg-slate-900/90 text-white hover:bg-brand-600 transition-colors shadow-lg"
                      title="查看原图"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      onClick={() => downloadMedia(generatedImage, `suberguo_${Date.now()}.png`)}
                      className="p-2.5 rounded-xl bg-slate-900/90 text-white hover:bg-brand-600 transition-colors shadow-lg"
                      title="下载保存"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  </div>
                </>
              ) : isGenerating ? (
                <div className="flex flex-col items-center justify-center gap-3 p-4 sm:p-6 text-center w-full px-4 sm:px-8">
                  <div className="w-12 h-12 rounded-2xl bg-brand-500/20 border border-brand-500/40 flex items-center justify-center text-brand-400 animate-pulse">
                    <RefreshCw className="w-6 h-6 animate-spin" />
                  </div>
                  <div className="text-xs text-slate-300 font-medium">正在请求上游供应商生成图片...</div>
                  <div className="text-xs font-mono text-brand-400 font-semibold bg-slate-900/80 px-3 py-1 rounded-full border border-white/5">
                    已耗时: {elapsedSeconds} 秒
                  </div>
                  <div className="text-[11px] text-slate-500">{effectiveModel.toLowerCase().includes('muse') ? 'MUSE 通常需要数分钟；已在后台处理，请勿重复提交' : '通常需要 10秒-50秒，请稍候'}</div>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="mt-2 px-4 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium flex items-center gap-1.5 transition-all hover:scale-105 active:scale-95"
                  >
                    <Square className="w-3 h-3 fill-current text-rose-400" />
                    <span>停止并取消当前生成</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-500">
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-white/5 flex items-center justify-center">
                    <Sparkles className="w-5 h-5 text-slate-600" />
                  </div>
                  <div className="text-xs">在左侧设置提示词并点击生成</div>
                  <div className="text-[11px]">生成的作品将自动持久化保存在作品画廊中</div>
                </div>
              )}
            </div>
          </div>

          {/* Action Bar when image generated */}
          {generatedImage && (
            <div className="mt-4 pt-4 border-t border-white/5 space-y-2">
              <button
                onClick={() => onSendToVideo(generatedImage, prompt)}
                className="w-full py-2.5 px-4 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-semibold flex items-center justify-center gap-2 transition-all hover:scale-[1.01]"
              >
                <Film className="w-4 h-4 text-indigo-400" />
                <span>一键以此图为首帧生成视频 (图生视频)</span>
              </button>

              <div className="flex gap-1.5 sm:gap-2">
                <a
                  href={generatedImage}
                  target="_blank"
                  rel="noreferrer"
                  className="sm:hidden px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center justify-center gap-1 border border-white/5 transition-colors shrink-0"
                  title="查看原图"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>看原图</span>
                </a>
                <button
                  onClick={handleCopyPrompt}
                  className="flex-1 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5 border border-white/5 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? '已复制' : '复制提示词'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadMedia(generatedImage, `suberguo_${Date.now()}.png`)}
                  className="flex-1 py-2 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-md shadow-brand-600/25 transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载原图</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dimension Picker Modal */}
      <SizePickerModal
        isOpen={isSizeModalOpen}
        onClose={() => setIsSizeModalOpen(false)}
        aspectRatio={aspectRatio}
        resolution={resolution}
        customSize={customSize}
        onApply={(r, res, size) => {
          setAspectRatio(r);
          setResolution(res);
          setCustomSize(size);
        }}
      />
    </div>
  );
};
